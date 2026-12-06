import { useEffect, useRef, useState } from 'react'

interface Nv12PreviewCanvasProps {
  active: boolean
  dimmed: boolean
  port: number
  token: string
}

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  gl_Position = vec4(p, 0.0, 1.0);
  // Top-down NV12 texture coordinates (y=0 at top)
  v_uv = vec2((p.x + 1.0) * 0.5, 1.0 - (p.y + 1.0) * 0.5);
}
`

const FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_y;
uniform sampler2D u_uv;
in vec2 v_uv;
out vec4 outColor;

void main() {
  float y = (texture(u_y, v_uv).r - (16.0 / 255.0)) * (255.0 / 219.0);
  vec2 uv = (texture(u_uv, v_uv).rg - (128.0 / 255.0)) * (255.0 / 224.0);
  // BT.709 YUV -> RGB
  float r = y + 1.5748 * uv.y;
  float g = y - 0.1873 * uv.x - 0.4681 * uv.y;
  float b = y + 1.8556 * uv.x;
  outColor = vec4(clamp(vec3(r, g, b), 0.0, 1.0), 1.0);
}
`

/**
 * Renders the exact canonical 16:9 NV12 frame streamed from the native C# CameraCompositor.
 * Zero CSS transforms — what appears here is bit-for-bit identical to the "Webmera" OS camera.
 * Recovers automatically from GPU resets via webglcontextlost/webglcontextrestored.
 */
export function Nv12PreviewCanvas({ active, dimmed, port, token }: Nv12PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [glUnavailable, setGlUnavailable] = useState(false)

  useEffect(() => {
    if (!active || port <= 0 || !token) return
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) {
      console.error('WebGL2 context unavailable for camera preview')
      setGlUnavailable(true)
      return
    }
    setGlUnavailable(false)

    let program: WebGLProgram | null = null
    let yTex: WebGLTexture | null = null
    let uvTex: WebGLTexture | null = null
    let contextLost = false
    let curW = 0
    let curH = 0
    let lastPacket: ArrayBuffer | null = null

    const initPipeline = (): boolean => {
      const vs = gl.createShader(gl.VERTEX_SHADER)
      const fs = gl.createShader(gl.FRAGMENT_SHADER)
      const nextProgram = gl.createProgram()
      if (!vs || !fs || !nextProgram) return false

      gl.shaderSource(vs, VERT_SRC)
      gl.compileShader(vs)
      gl.shaderSource(fs, FRAG_SRC)
      gl.compileShader(fs)
      gl.attachShader(nextProgram, vs)
      gl.attachShader(nextProgram, fs)
      gl.linkProgram(nextProgram)
      gl.deleteShader(vs)
      gl.deleteShader(fs)

      const nextY = gl.createTexture()
      const nextUv = gl.createTexture()
      if (!nextY || !nextUv) {
        gl.deleteProgram(nextProgram)
        return false
      }

      const setupTex = (tex: WebGLTexture, unit: number) => {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      }

      setupTex(nextY, 0)
      setupTex(nextUv, 1)

      gl.useProgram(nextProgram)
      gl.uniform1i(gl.getUniformLocation(nextProgram, 'u_y'), 0)
      gl.uniform1i(gl.getUniformLocation(nextProgram, 'u_uv'), 1)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

      program = nextProgram
      yTex = nextY
      uvTex = nextUv
      curW = 0
      curH = 0
      return true
    }

    if (!initPipeline()) {
      console.error('WebGL2 pipeline initialization failed for camera preview')
      setGlUnavailable(true)
      return
    }

    let disposed = false
    let ws: WebSocket | null = null
    let reconnectTimer = 0

    const renderPacket = (buf: ArrayBuffer) => {
      if (disposed || buf.byteLength <= 8) return
      lastPacket = buf
      if (contextLost || !program || !yTex || !uvTex || gl.isContextLost()) return

      const dv = new DataView(buf)
      const w = dv.getInt32(0, true)
      const h = dv.getInt32(4, true)
      const yBytes = w * h
      const expected = (yBytes * 3) / 2
      if (w <= 0 || h <= 0 || buf.byteLength < 8 + expected) return

      const yPlane = new Uint8Array(buf, 8, yBytes)
      const uvPlane = new Uint8Array(buf, 8 + yBytes, yBytes / 2)

      const resized = w !== curW || h !== curH
      if (resized) {
        curW = w
        curH = h
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }

      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, yTex)
      if (resized) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, yPlane)
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, yPlane)
      }

      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, uvTex)
      if (resized) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, w / 2, h / 2, 0, gl.RG, gl.UNSIGNED_BYTE, uvPlane)
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w / 2, h / 2, gl.RG, gl.UNSIGNED_BYTE, uvPlane)
      }

      gl.useProgram(program)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    const onContextLost = (e: Event) => {
      e.preventDefault()
      contextLost = true
      program = null
      yTex = null
      uvTex = null
    }

    const onContextRestored = () => {
      if (disposed) return
      contextLost = false
      if (initPipeline() && lastPacket) {
        renderPacket(lastPacket)
      }
    }

    canvas.addEventListener('webglcontextlost', onContextLost)
    canvas.addEventListener('webglcontextrestored', onContextRestored)

    const connect = () => {
      if (disposed) return
      const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`)
      socket.binaryType = 'arraybuffer'
      socket.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) renderPacket(ev.data)
      }
      socket.onclose = () => {
        if (!disposed) reconnectTimer = window.setTimeout(connect, 350)
      }
      socket.onerror = () => {
        socket.close()
      }
      ws = socket
    }

    connect()

    return () => {
      disposed = true
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      if (ws) {
        ws.onmessage = null
        ws.onclose = null
        ws.onerror = null
        ws.close()
      }
      if (yTex) gl.deleteTexture(yTex)
      if (uvTex) gl.deleteTexture(uvTex)
      if (program) gl.deleteProgram(program)
    }
  }, [active, port, token])

  if (glUnavailable) {
    return (
      <div className="camera-video" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ba3b7', fontSize: 14 }}>
        WebGL2 preview unavailable (virtual camera output still active)
      </div>
    )
  }

  return <canvas ref={canvasRef} className={`camera-video ${dimmed ? 'is-dimmed' : ''}`} />
}
