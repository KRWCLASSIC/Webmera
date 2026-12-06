import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CSPROJ = resolve(ROOT, 'src/AppClient/App/App.csproj')
const REPO = 'KRWCLASSIC/Native2WebForms'

function readVersionFromCsproj() {
  const xml = readFileSync(CSPROJ, 'utf8')
  const match = xml.match(/<Native2WebFormsVersion>([^<]+)<\/Native2WebFormsVersion>/)
  if (!match) {
    throw new Error(`Could not find <Native2WebFormsVersion> in ${CSPROJ}`)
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
  const version = (process.argv[2] || readVersionFromCsproj()).replace(/^v/, '')
  const tag = `v${version}`
  const fileName = `Native2WebForms.${version}.nupkg`
  // The folder is used as a local NuGet source by App.csproj (RestoreAdditionalProjectSources).
  const destDir = resolve(ROOT, '.temp/deps/native2webforms', tag)
  const pkgPath = resolve(destDir, fileName)
  const stampPath = resolve(destDir, '.sha256')

  if (existsSync(pkgPath) && existsSync(stampPath)) {
    const expected = readFileSync(stampPath, 'utf8').trim().toLowerCase()
    const actual = sha256Hex(readFileSync(pkgPath))
    if (actual === expected) {
      console.log(`Native2WebForms ${tag} cached and verified (${pkgPath})`)
      return
    }
  }

  const baseUrl = `https://github.com/${REPO}/releases/download/${tag}`
  console.log(`Downloading Native2WebForms ${tag} from ${baseUrl}...`)

  const sumsText = (await fetchBuffer(`${baseUrl}/SHA256SUMS.txt`)).toString('utf8')
  const expectedHash = parseChecksum(sumsText, fileName)
  if (!expectedHash) {
    throw new Error(`${fileName} entry missing from ${baseUrl}/SHA256SUMS.txt`)
  }

  const pkgBuf = await fetchBuffer(`${baseUrl}/${fileName}`)
  const actualHash = sha256Hex(pkgBuf)
  if (actualHash !== expectedHash) {
    throw new Error(`SHA-256 mismatch for ${fileName}: expected ${expectedHash}, got ${actualHash}`)
  }

  mkdirSync(destDir, { recursive: true })
  const pkgTmp = `${pkgPath}.tmp`
  writeFileSync(pkgTmp, pkgBuf)
  renameSync(pkgTmp, pkgPath)
  writeFileSync(stampPath, `${actualHash}\n`, 'utf8')

  console.log(`Fetched and verified Native2WebForms ${tag} (${pkgBuf.length} bytes, sha256:${actualHash.slice(0, 12)})`)
}

main().catch((err) => {
  console.error(`error: ${err.message}`)
  process.exit(1)
})
