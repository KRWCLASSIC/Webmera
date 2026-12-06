import { existsSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export function removePath(absPath) {
  if (!existsSync(absPath)) return false
  rmSync(absPath, { recursive: true, force: true })
  console.log(`  removed ${relative(ROOT, absPath) || '.'}`)
  return true
}

export function findDirsByName(baseDir, targetNames, skipNames = new Set(['node_modules', '.git'])) {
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
      if (!entry.isDirectory()) continue
      const full = join(current, entry.name)
      if (targetNames.has(entry.name)) {
        results.push(full)
      } else if (!skipNames.has(entry.name)) {
        stack.push(full)
      }
    }
  }
  return results
}

export function cleanOutputs() {
  let removed = 0
  const fixedTargets = [
    resolve(ROOT, 'dist'),
    resolve(ROOT, '.temp', 'artifacts', 'bin'),
    resolve(ROOT, 'src', 'AppClient', 'UI', 'dist'),
    resolve(ROOT, 'src', 'WebClient', 'UI', 'dist'),
  ]

  for (const target of fixedTargets) {
    if (removePath(target)) removed++
  }

  for (const strayBin of findDirsByName(resolve(ROOT, 'src'), new Set(['bin']))) {
    if (removePath(strayBin)) removed++
  }

  return removed
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  console.log('Cleaning build outputs (keeping obj/ and node_modules/ warm)...')
  const count = cleanOutputs()
  console.log(count > 0 ? `Clean complete (${count} removed).` : 'Already clean.')
}
