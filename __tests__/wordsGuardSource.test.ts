import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// W11. A screen reads a wallet's words only through wallet/wordsGuard.ts. The modules below read the seed
// for what never reaches the screen (connecting, the wallet's identity, an exit's fee key) or are the
// guard itself; any other file that names the readers, or takes the seed module whole, fails here.

const ROOT = join(__dirname, '..')
const ALLOWED = new Set([
  'src/wallet/seed.ts',
  'src/wallet/spark.ts',
  'src/wallet/wallet.ts',
  'src/wallet/exitPass.ts',
  'src/wallet/wordsGuard.ts',
])
const READERS = /\b(loadSeedFor|loadPassphraseFor)\b/
// `import * as seed from './seed'`, or a require of it, which would reach the readers by another name.
const WHOLE_SEED = /import\s+\*\s+as\s+\w+\s+from\s+['"][./]*(?:wallet\/)?seed['"]|require\(\s*['"][./]*(?:wallet\/)?seed['"]\s*\)/

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sources(path)
    }
    return /\.(ts|tsx|js|jsx)$/.test(name) ? [path] : []
  })
}

const files = [...sources(join(ROOT, 'src')), join(ROOT, 'App.tsx'), join(ROOT, 'index.js')].map(path => ({
  name: relative(ROOT, path),
  text: readFileSync(path, 'utf8'),
}))

test('the scan reads the app source, the screens and the guard among it', () => {
  const names = files.map(file => file.name)
  expect(names.length).toBeGreaterThan(100)
  expect(names).toEqual(expect.arrayContaining(['App.tsx', 'src/screens/PasskeyWordsScreen.tsx', 'src/wallet/wordsGuard.ts']))
})

test('only the allowed modules name the seed readers', () => {
  const naming = files.filter(file => READERS.test(file.text)).map(file => file.name)
  expect(naming.filter(name => !ALLOWED.has(name))).toEqual([])
  // Each allowed one still reads, so the list does not outlive its reason.
  expect([...ALLOWED].filter(name => !naming.includes(name))).toEqual([])
})

test('no module takes the seed module whole', () => {
  expect(files.filter(file => WHOLE_SEED.test(file.text)).map(file => file.name)).toEqual([])
})

test('the check fails on a screen that reads the seed itself', () => {
  const screen = "import { loadSeedFor } from '../wallet/seed'\nloadSeedFor(id)"
  expect(READERS.test(screen)).toBe(true)
  expect(WHOLE_SEED.test("import * as seed from '../wallet/seed'")).toBe(true)
  expect(WHOLE_SEED.test("const seed = require('./seed')")).toBe(true)
})
