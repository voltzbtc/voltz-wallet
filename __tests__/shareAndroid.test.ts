import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Jest runs the share through a double, so the Kotlin module's own list of file types is read from its
// source here and held to what the app hands it and to what the double accepts. Each check also finds
// something it must find, so a path or pattern that drifts fails instead of passing on an empty match.

const ROOT = join(__dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const KOTLIN = 'android/app/src/main/java/app/usevoltz/share/NativeVoltzShareModule.kt'
const CALLER = 'src/wallet/addressCard.ts'
const DOUBLE = 'specs/__mocks__/NativeVoltzShare.ts'

const quoted = (list: string) => [...list.matchAll(/"([^"]+)"|'([^']+)'/g)].map(match => match[1] ?? match[2]).sort()

test('the Kotlin module shares exactly the types the app hands it, and the double accepts the same', () => {
  const kotlin = /SHARED_TYPES\s*=\s*setOf\(([^)]*)\)/.exec(code(read(KOTLIN)))
  const double = /SHARED_TYPES\s*(?::[^=]+)?=\s*\[([^\]]*)\]/.exec(code(read(DOUBLE)))
  const handed = [...code(read(CALLER)).matchAll(/NativeVoltzShare\.shareFile\(\s*\w+,\s*'([^']+)'/g)].map(m => m[1])

  expect(kotlin).not.toBeNull()
  expect(double).not.toBeNull()
  expect(handed.length).toBeGreaterThanOrEqual(2)
  expect(quoted(kotlin![1])).toEqual([...new Set(handed)].sort())
  expect(quoted(double![1])).toEqual(quoted(kotlin![1]))
})

test('the Kotlin module refuses a type outside its list before it builds the intent', () => {
  const source = code(read(KOTLIN))
  const refusal = source.indexOf('mime !in SHARED_TYPES')
  expect(refusal).toBeGreaterThan(-1)
  expect(refusal).toBeLessThan(source.indexOf('Intent(Intent.ACTION_SEND)'))
})
