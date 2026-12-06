import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanOutputs, findDirsByName, removePath, ROOT } from './clean.mjs'

function findFilesBySuffix(baseDir, suffix, skipNames = new Set(['node_modules', '.git'])) {
  const results = []
  if (!existsSync(baseDir)) return results

  const stack = [baseDir]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!skipNames.has(entry.name)) stack.push(full)
      } else if (entry.name.endsWith(suffix)) {
        results.push(full)
      }
    }
  }
  return results
}

export function clearAll() {
  let removed = cleanOutputs()

  const cacheTargets = [
    resolve(ROOT, '.temp'),
    resolve(ROOT, 'node_modules'),
  ]

  for (const target of cacheTargets) {
    if (removePath(target)) removed++
  }

  const strayCacheDirs = findDirsByName(
    resolve(ROOT, 'src'),
    new Set(['obj', 'bin', 'node_modules', '.vite']),
    new Set(['.git']),
  )
  for (const dir of strayCacheDirs) {
    if (removePath(dir)) removed++
  }

  for (const tsInfo of findFilesBySuffix(resolve(ROOT, 'src'), '.tsbuildinfo')) {
    if (removePath(tsInfo)) removed++
  }

  if (process.platform === 'win32') {
    const res = spawnSync('wsl', ['bash', '-lc', 'rm -rf "$HOME/.cache/webmera-artifacts"'], {
      stdio: 'ignore',
    })
    if (res.status === 0) {
      console.log('  cleared WSL ~/.cache/webmera-artifacts')
      removed++
    }
  }

  return removed
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  console.log('Deep clearing build outputs, C# obj/ caches, and node_modules...')
  const count = clearAll()
  console.log(count > 0 ? `Clear complete (${count} removed). Run "npm install" before building.` : 'Already clear.')
}
