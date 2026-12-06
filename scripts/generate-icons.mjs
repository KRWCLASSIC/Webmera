import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_SVG = resolve(ROOT, 'assets', 'webmera-logo.svg')
const OUT_ICO = resolve(ROOT, 'assets', 'webmera.ico')
const FAVICON_TARGETS = [
  resolve(ROOT, 'src', 'WebClient', 'UI', 'public', 'favicon.svg'),
  resolve(ROOT, 'src', 'AppClient', 'UI', 'public', 'favicon.svg'),
]
const WEB_PNG_TARGETS = [
  { path: resolve(ROOT, 'src', 'WebClient', 'UI', 'public', 'og-icon.png'), size: 512 },
  { path: resolve(ROOT, 'src', 'WebClient', 'UI', 'public', 'apple-touch-icon.png'), size: 180 },
]

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const DARK_BG = '#a8c7fa'
const DARK_FG = '#062e6f'
const LIGHT_BG = '#0b57d0'
const LIGHT_FG = '#ffffff'

function buildStaticSvg(source, bg, fg) {
  return source.replace(
    /<style>[\s\S]*?<\/style>/,
    `<style>.bg{fill:${bg}}.fg{fill:${fg}}</style>`,
  )
}

function buildAdaptiveFaviconSvg(source) {
  const adaptiveStyle = `<style>
    .bg { fill: var(--logo-bg, ${DARK_BG}); }
    .fg { fill: var(--logo-fg, ${DARK_FG}); }
    @media (prefers-color-scheme: light) {
      .bg { fill: var(--logo-bg, ${LIGHT_BG}); }
      .fg { fill: var(--logo-fg, ${LIGHT_FG}); }
    }
  </style>`
  return source.replace(/<style>[\s\S]*?<\/style>/, adaptiveStyle)
}

/** Packs PNG buffers into a standard multi-size Windows .ico binary (Vista+ PNG-in-ICO). */
function packIco(entries) {
  const count = entries.length
  const headerSize = 6 + count * 16
  let offset = headerSize

  const header = Buffer.alloc(headerSize)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: 1 = icon
  header.writeUInt16LE(count, 4)

  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i]
    const entryOffset = 6 + i * 16
    const dim = size >= 256 ? 0 : size
    header.writeUInt8(dim, entryOffset + 0)
    header.writeUInt8(dim, entryOffset + 1)
    header.writeUInt8(0, entryOffset + 2) // color palette
    header.writeUInt8(0, entryOffset + 3) // reserved
    header.writeUInt16LE(1, entryOffset + 4) // color planes
    header.writeUInt16LE(32, entryOffset + 6) // bits per pixel
    header.writeUInt32LE(png.length, entryOffset + 8)
    header.writeUInt32LE(offset, entryOffset + 12)
    offset += png.length
  }

  return Buffer.concat([header, ...entries.map((e) => e.png)])
}

const sourceSvg = readFileSync(SOURCE_SVG, 'utf8')
const icoSvg = buildStaticSvg(sourceSvg, DARK_BG, DARK_FG)

const pngEntries = ICO_SIZES.map((size) => {
  const resvg = new Resvg(icoSvg, {
    fitTo: { mode: 'width', value: size },
  })
  return { size, png: Buffer.from(resvg.render().asPng()) }
})

mkdirSync(dirname(OUT_ICO), { recursive: true })
writeFileSync(OUT_ICO, packIco(pngEntries))
console.log(`Generated ${OUT_ICO} (${ICO_SIZES.join(', ')} px)`)

const adaptiveSvg = buildAdaptiveFaviconSvg(sourceSvg)
for (const target of FAVICON_TARGETS) {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, adaptiveSvg, 'utf8')
  console.log(`Synced ${target}`)
}

for (const { path, size } of WEB_PNG_TARGETS) {
  const resvg = new Resvg(icoSvg, {
    fitTo: { mode: 'width', value: size },
  })
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.from(resvg.render().asPng()))
  console.log(`Generated ${path} (${size} px)`)
}
