import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PKG = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
const APP_VERSION = String(process.env.WEBMERA_VERSION || PKG.version || '').trim()
if (!/^\d+\.\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/.test(APP_VERSION)) {
  console.error(`error: Invalid or missing "version" in root package.json: "${APP_VERSION}"`)
  process.exit(1)
}
const CORE_VERSION = APP_VERSION.split('-')[0]
const VERSION_INFO = /^\d+\.\d+\.\d+\.\d+$/.test(CORE_VERSION) ? CORE_VERSION : `${CORE_VERSION}.0`

const VALID_OS = new Set(['windows', 'linux', 'all'])
const VALID_TARGET = new Set(['all', 'appclient', 'webclient', 'app', 'api', 'ui', 'backend', 'installer'])
const VALID_CONF = new Set(['release', 'debug', 'all'])

const OS_ALIASES = { win: 'windows', win32: 'windows', lin: 'linux' }
const TARGET_ALIASES = { server: 'api', web: 'webclient', cs: 'backend', csharp: 'backend', setup: 'installer' }
const CONF_ALIASES = { rel: 'release', dbg: 'debug', both: 'all' }

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
}

function printHelp() {
  const info = PKG['scripts-info'] ?? {}
  console.log(`\n${C.bold}${C.cyan}Webmera Build CLI${C.reset}\n`)

  console.log(`${C.bold}NPM Scripts:${C.reset}`)
  for (const name of Object.keys(PKG.scripts ?? {})) {
    const desc = info[name] ?? PKG.scripts[name]
    console.log(`  ${C.green}npm run ${name.padEnd(7)}${C.reset} ${desc}`)
  }

  console.log(`
${C.bold}Build Usage:${C.reset}
  ${C.green}npm run build${C.reset} ${C.dim}[-- os:<val> target:<val> conf:<val>]${C.reset}

${C.bold}Selectors ${C.dim}(default: all everywhere, comma-separated lists supported)${C.reset}${C.bold}:${C.reset}
  ${C.cyan}os:${C.reset}      windows ${C.dim}(win)${C.reset} | linux | all
  ${C.cyan}target:${C.reset}  all | appclient | webclient ${C.dim}(web)${C.reset} | app | api ${C.dim}(server)${C.reset} | ui | backend ${C.dim}(cs)${C.reset} | installer ${C.dim}(setup)${C.reset}
  ${C.cyan}conf:${C.reset}    release ${C.dim}(rel)${C.reset} | debug ${C.dim}(dbg)${C.reset} | all ${C.dim}(both)${C.reset}

${C.bold}Target Details:${C.reset}
  ${C.cyan}all${C.reset}        Builds everything (all npm frontends, C# binaries, and Windows installer)
  ${C.cyan}appclient${C.reset}  Builds the entire desktop app (src/AppClient/UI + src/AppClient/App)
  ${C.cyan}webclient${C.reset}  Builds the entire web client + server (src/WebClient/UI + src/WebClient/API)
  ${C.cyan}app${C.reset}        Builds the desktop app binary only (src/AppClient/App)
  ${C.cyan}api${C.reset}        Builds the API server binary only (src/WebClient/API)
  ${C.cyan}ui${C.reset}         Builds all npm/Vite frontend projects (src/WebClient/UI + src/AppClient/UI)
  ${C.cyan}backend${C.reset}    Builds both C# binaries only (src/WebClient/API + src/AppClient/App)
  ${C.cyan}installer${C.reset}  Builds Windows Inno Setup installer (scripts/WebmeraSetup.iss)

${C.bold}Examples:${C.reset}
  ${C.dim}npm run build${C.reset}                                            Everything (Windows + Linux, Release + Debug)
  ${C.dim}npm run build -- conf:release${C.reset}                            All Release outputs
  ${C.dim}npm run build -- os:windows target:appclient conf:release${C.reset}
  ${C.dim}npm run build -- os:linux target:webclient conf:release${C.reset}
  ${C.dim}npm run build -- target:ui${C.reset}                               All npm/Vite frontends only
  ${C.dim}npm run build -- target:backend conf:release${C.reset}             Both C# binaries only
`)
}

function fail(msg) {
  console.error(`${C.red}error:${C.reset} ${msg}\nRun ${C.cyan}npm run help${C.reset} for usage.`)
  process.exit(1)
}

function parseList(rawValue, validSet, aliases, keyName) {
  const parts = rawValue
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => aliases[s] ?? s)

  if (parts.length === 0) {
    fail(`Missing value for "${keyName}:".`)
  }
  for (const p of parts) {
    if (!validSet.has(p)) {
      fail(`Invalid value "${p}" for "${keyName}:". Allowed: ${[...validSet].join(', ')}`)
    }
  }
  return new Set(parts)
}

function run(cmd, args, label) {
  console.log(`\n${C.bold}${C.cyan}==> ${label}${C.reset}`)
  let bin = cmd
  let finalArgs = args
  if (cmd === 'npm' && process.env.npm_execpath) {
    bin = process.execPath
    finalArgs = [process.env.npm_execpath, ...args]
  } else if (process.platform === 'win32' && cmd === 'npm') {
    bin = 'cmd.exe'
    finalArgs = ['/d', '/s', '/c', 'npm', ...args]
  }
  const res = spawnSync(bin, finalArgs, {
    cwd: ROOT,
    stdio: 'inherit',
  })
  if (res.error) {
    console.error(`${C.red}Failed to launch ${cmd}:${C.reset} ${res.error.message}`)
    process.exit(1)
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
}

const rawArgs = process.argv.slice(2)
if (rawArgs.some((a) => a === 'help' || a === '--help' || a === '-h')) {
  printHelp()
  process.exit(0)
}

let osSet = new Set(['all'])
let targetSet = new Set(['all'])
let confSet = new Set(['all'])

for (const arg of rawArgs) {
  const colonIdx = arg.indexOf(':')
  if (colonIdx === -1) {
    fail(`Unknown argument "${arg}". Expected key:value (e.g. os:windows target:appclient conf:release).`)
  }

  const key = arg.slice(0, colonIdx).toLowerCase()
  const val = arg.slice(colonIdx + 1)

  if (key === 'os') {
    osSet = parseList(val, VALID_OS, OS_ALIASES, 'os')
  } else if (key === 'target' || key === 't') {
    targetSet = parseList(val, VALID_TARGET, TARGET_ALIASES, 'target')
  } else if (key === 'conf' || key === 'config' || key === 'c') {
    confSet = parseList(val, VALID_CONF, CONF_ALIASES, 'conf')
  } else {
    fail(`Unknown option "${key}:". Allowed keys: os, target, conf.`)
  }
}

const oses = osSet.has('all') ? ['windows', 'linux'] : [...osSet]
const confs = confSet.has('all') ? ['Release', 'Debug'] : [...confSet].map((c) => (c === 'debug' ? 'Debug' : 'Release'))

const isAll = targetSet.has('all')
const isUi = targetSet.has('ui')
const isBackend = targetSet.has('backend')

const buildWebClient = isAll || isUi || targetSet.has('webclient')
const buildAppUi = isAll || isUi || (targetSet.has('appclient') && oses.includes('windows'))
const publishApp = isAll || isBackend || targetSet.has('appclient') || targetSet.has('app')
const publishApi = isAll || isBackend || targetSet.has('api') || targetSet.has('webclient')
const buildInstaller = (isAll || targetSet.has('installer')) && oses.includes('windows')

function findIscc() {
  const candidates = [
    process.env.ISCC_PATH,
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  ].filter(Boolean)
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  const probe = spawnSync('where.exe', ['ISCC.exe'], { encoding: 'utf8' })
  if (probe.status === 0 && probe.stdout) {
    const first = probe.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean)
    if (first && existsSync(first)) return first
  }
  return null
}

console.log(
  `${C.bold}Webmera Build Plan:${C.reset} ${C.dim}os=${oses.join(',')}  target=${[...targetSet].join(',')}  conf=${confs.map((c) => c.toLowerCase()).join(',')}${C.reset}`,
)

const startedAt = Date.now()

if (buildWebClient) {
  run('npm', ['-w', 'src/WebClient/UI', 'run', 'build'], 'Build WebClient/UI (Vite)')
}

if (buildAppUi) {
  run('npm', ['-w', 'src/AppClient/UI', 'run', 'build'], 'Build AppClient/UI (Vite)')
}

if (publishApp) {
  if (oses.includes('windows')) {
    run(process.execPath, ['scripts/fetch-native2webforms.mjs'], 'Ensure Native2WebForms release dependency (.temp/deps/native2webforms)')
    run(process.execPath, ['scripts/fetch-sharpcam.mjs'], 'Ensure SharpCam release dependency (.temp/deps/sharpcam)')
    for (const conf of confs) {
      const tier = conf.toLowerCase()
      run(
        'dotnet',
        ['publish', 'src/AppClient/App/App.csproj', '-c', conf, '-r', 'win-x64', `-p:Version=${APP_VERSION}`, '-o', `dist/${tier}/app`],
        `Publish AppClient/App (Windows ${conf} v${APP_VERSION}) -> dist/${tier}/app`,
      )
    }
  }
  if (oses.includes('linux') && !oses.includes('windows') && (targetSet.has('appclient') || targetSet.has('app'))) {
    console.log(`\n${C.yellow}note:${C.reset} AppClient does not have a Linux desktop host yet (Windows-only).`)
  }
}

if (publishApi) {
  if (oses.includes('windows')) {
    for (const conf of confs) {
      const tier = conf.toLowerCase()
      run(
        'dotnet',
        ['publish', 'src/WebClient/API/Api.csproj', '-c', conf, '-r', 'win-x64', `-p:Version=${APP_VERSION}`, '-o', `dist/${tier}/server/win-x64`],
        `Publish WebClient/API (Windows ${conf}) -> dist/${tier}/server/win-x64`,
      )
    }
  }

  if (oses.includes('linux')) {
    for (const conf of confs) {
      const tier = conf.toLowerCase()
      if (process.platform === 'win32') {
        run('wsl', ['bash', 'scripts/build-linux.sh', conf, APP_VERSION], `Publish WebClient/API (Linux ${conf} v${APP_VERSION} via WSL) -> dist/${tier}/server/linux-x64`)
      } else {
        run('bash', ['scripts/build-linux.sh', conf, APP_VERSION], `Publish WebClient/API (Linux ${conf} v${APP_VERSION}) -> dist/${tier}/server/linux-x64`)
      }
    }
  }
}

if (buildInstaller) {
  if (process.platform !== 'win32') {
    if (targetSet.has('installer')) {
      fail('Inno Setup installer build is only supported on Windows.')
    }
    console.log(`\n${C.yellow}note:${C.reset} Skipping Windows Inno Setup installer on non-Windows host.`)
  } else {
    const iscc = findIscc()
    if (!iscc) {
      fail('Inno Setup compiler (ISCC.exe) not found. Install Inno Setup 6 or set ISCC_PATH.')
    }
    for (const conf of confs) {
      const tier = conf.toLowerCase()
      const exePath = resolve(ROOT, `dist/${tier}/app/Webmera.exe`)
      if (!existsSync(exePath)) {
        fail(`Missing ${exePath}. Build the app first (e.g. npm run build -- os:windows target:appclient conf:${tier}).`)
      }
      const suffix = conf === 'Debug' ? '-debug' : ''
      run(
        iscc,
        [
          `/DMyAppVersion=${APP_VERSION}`,
          `/DVersionInfoVersion=${VERSION_INFO}`,
          `/DSourceDir=..\\dist\\${tier}\\app`,
          `/DOutputDir=..\\dist\\${tier}\\installer`,
          `/DOutputFilename=Webmera-v${APP_VERSION}-win-x64${suffix}-Setup`,
          'scripts\\WebmeraSetup.iss',
        ],
        `Build Inno Setup Installer (Windows ${conf} v${APP_VERSION}) -> dist/${tier}/installer`,
      )
    }
  }
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(`\n${C.green}${C.bold}Build complete${C.reset} ${C.dim}(${elapsedSec}s)${C.reset}`)
