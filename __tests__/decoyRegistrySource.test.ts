import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// In the decoy session (R1) loadRegistry answers the decoy wallet alone, and the whole list is read only
// through loadAllWallets, by the modules below: each keeps per wallet records whole or decides what
// exists (adding, the boot, the erase, the PIN check, the decoy's own rules). A screen that read the whole
// list would show the other wallets (I1), and a module that pruned per wallet records from the session's
// view would drop the other wallets' records (I2), so any other importer fails here.

const ROOT = join(__dirname, '..')
const ALLOWED = new Set([
  'src/wallet/walletRegistry.ts',
  'src/wallet/backupMark.ts',
  'src/wallet/deletionMark.ts',
  'src/wallet/passkey.ts',
  'src/wallet/storePurchase.ts',
  'src/wallet/tokenPrefs.ts',
  'src/wallet/walletRemoval.ts',
  'src/wallet/wallet.ts',
  'src/wallet/pin.ts',
  'src/wallet/decoy.ts',
])
const NAMES = /\bloadAllWallets\b/
// The registry taken whole reaches loadAllWallets by another name.
const WHOLE_REGISTRY =
  /import\s+\*\s+as\s+\w+\s+from\s+['"][./]*(?:wallet\/)?walletRegistry['"]|require\(\s*['"][./]*(?:wallet\/)?walletRegistry['"]\s*\)/
const SCREEN_DIRS = ['src/screens/', 'src/components/', 'src/navigation/']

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

test('the scan reads the app source, the screens and the registry among it', () => {
  const names = files.map(file => file.name)
  expect(names.length).toBeGreaterThan(100)
  expect(names).toEqual(
    expect.arrayContaining(['App.tsx', 'src/screens/HomeScreen.tsx', 'src/wallet/walletRegistry.ts']),
  )
})

test('only the closed list names loadAllWallets, and each on it still does', () => {
  const naming = files.filter(file => NAMES.test(file.text)).map(file => file.name)
  expect(naming.filter(name => !ALLOWED.has(name))).toEqual([])
  expect([...ALLOWED].filter(name => !naming.includes(name))).toEqual([])
})

test('no screen, component, navigator or App.tsx reads the whole list', () => {
  const screens = files.filter(file => file.name === 'App.tsx' || SCREEN_DIRS.some(dir => file.name.startsWith(dir)))
  expect(screens.length).toBeGreaterThan(50)
  expect(screens.filter(file => NAMES.test(file.text)).map(file => file.name)).toEqual([])
})

test('no module takes the registry whole', () => {
  expect(files.filter(file => WHOLE_REGISTRY.test(file.text)).map(file => file.name)).toEqual([])
})

test('the check fails on a screen that reads the whole list', () => {
  expect(NAMES.test("import { loadAllWallets } from '../wallet/walletRegistry'")).toBe(true)
  expect(WHOLE_REGISTRY.test("import * as registry from '../wallet/walletRegistry'")).toBe(true)
  expect(WHOLE_REGISTRY.test("const registry = require('./walletRegistry')")).toBe(true)
})
