import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CSPROJ = resolve(ROOT, 'src/AppClient/App/App.csproj')
const REPO = 'KRWCLASSIC/SharpCam'

function readVersionFromCsproj() {
  const xml = readFileSync(CSPROJ, 'utf8')
  const match = xml.match(/<SharpCamVersion>([^<]+)<\/SharpCamVersion>/)
  if (!match) {
    throw new Error(`Could not find <SharpCamVersion> in ${CSPROJ}`)
  }
  return match[1].trim()
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Webmera-Build' },
    redirect: 'follow',
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`)
  }
  return Buffer.from(await res.arrayBuffer())
}

function parseChecksum(sumsText, filename) {
  for (const line of sumsText.split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/)
    if (m && m[2].trim() === filename) {
      return m[1].toLowerCase()
    }
  }
  return null
}

async function main() {
  const version = process.argv[2] || readVersionFromCsproj()
  const tag = version.startsWith('v') ? version : `v${version}`
  const destDir = resolve(ROOT, '.temp/deps/sharpcam', tag)
  const dllPath = resolve(destDir, 'SharpCam.dll')
  const xmlPath = resolve(destDir, 'SharpCam.xml')
  const stampPath = resolve(destDir, '.sha256')

  if (existsSync(dllPath) && existsSync(stampPath)) {
    const expected = readFileSync(stampPath, 'utf8').trim().toLowerCase()
    const actual = sha256Hex(readFileSync(dllPath))
    if (actual === expected) {
      console.log(`SharpCam ${tag} cached and verified (${dllPath})`)
      return
    }
  }

  const baseUrl = `https://github.com/${REPO}/releases/download/${tag}`
  console.log(`Downloading SharpCam ${tag} from ${baseUrl}...`)

  const sumsText = (await fetchBuffer(`${baseUrl}/SHA256SUMS.txt`)).toString('utf8')
  const expectedDllHash = parseChecksum(sumsText, 'SharpCam.dll')
  if (!expectedDllHash) {
    throw new Error(`SharpCam.dll entry missing from ${baseUrl}/SHA256SUMS.txt`)
  }

  const dllBuf = await fetchBuffer(`${baseUrl}/SharpCam.dll`)
  const actualDllHash = sha256Hex(dllBuf)
  if (actualDllHash !== expectedDllHash) {
    throw new Error(`SHA-256 mismatch for SharpCam.dll: expected ${expectedDllHash}, got ${actualDllHash}`)
  }

  const xmlBuf = await fetchBuffer(`${baseUrl}/SharpCam.xml`)
  const expectedXmlHash = parseChecksum(sumsText, 'SharpCam.xml')
  if (expectedXmlHash && sha256Hex(xmlBuf) !== expectedXmlHash) {
    throw new Error(`SHA-256 mismatch for SharpCam.xml`)
  }

  mkdirSync(destDir, { recursive: true })
  const dllTmp = `${dllPath}.tmp`
  const xmlTmp = `${xmlPath}.tmp`
  writeFileSync(dllTmp, dllBuf)
  writeFileSync(xmlTmp, xmlBuf)
  renameSync(dllTmp, dllPath)
  renameSync(xmlTmp, xmlPath)
  writeFileSync(stampPath, `${actualDllHash}\n`, 'utf8')

  console.log(`Fetched and verified SharpCam ${tag} (${dllBuf.length} bytes, sha256:${actualDllHash.slice(0, 12)})`)
}

main().catch((err) => {
  console.error(`error: ${err.message}`)
  process.exit(1)
})
