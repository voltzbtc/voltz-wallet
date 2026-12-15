import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// A pull prepared again for the same pair can charge twice, so the record of one whose outcome is
// unknown is written and taken away only by pullInDoubt.ts, on behalf of spark.ts, and only spark.ts
// calls the SDK's prepare and pull. Another writer could note a pull never sent, or clear one still
// landing; another caller of `pullPayment` would send a pull no record covers.

const ROOT = join(__dirname, '..')
const ALLOWED = new Set(['src/wallet/pullInDoubt.ts', 'src/wallet/spark.ts'])
const WRITERS =
  /\b(?:notePullInFlight|beginPullResume|endPull|clearPullInDoubt|setAsidePullInDoubt)\b/
// The module taken whole reaches the writers by another name.
const WHOLE_MODULE =
  /import\s+\*\s+as\s+\w+\s+from\s+['"][./]*(?:wallet\/)?pullInDoubt['"]|require\(\s*['"][./]*(?:wallet\/)?pullInDoubt['"]\s*\)/
const PULL_CALL = /\.(?:preparePullPayment|pullPayment)\(/

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sources(path)
    }
    return /\.(ts|tsx|js|jsx)$/.test(name) ? [path] : []
  })
}

const files = [...sources(join(ROOT, 'src')), join(ROOT, 'App.tsx'), join(ROOT, 'index.js')].map(
  path => ({
    name: relative(ROOT, path),
    text: readFileSync(path, 'utf8'),
  }),
)

test('the scan reads the app source, the writer and its caller among it', () => {
  const names = files.map(file => file.name)
  expect(names.length).toBeGreaterThan(100)
  expect(names).toEqual(
    expect.arrayContaining(['src/wallet/pullInDoubt.ts', 'src/wallet/spark.ts', 'App.tsx']),
  )
})

test('only the writer and spark.ts name its writers, and the writer still does', () => {
  const naming = files.filter(file => WRITERS.test(file.text)).map(file => file.name)
  expect(naming.filter(name => !ALLOWED.has(name))).toEqual([])
  expect(naming).toContain('src/wallet/pullInDoubt.ts')
})

test('no module takes the whole pullInDoubt module under another name', () => {
  expect(files.filter(file => WHOLE_MODULE.test(file.text)).map(file => file.name)).toEqual([])
})

test("only spark.ts calls the SDK's prepare and pull", () => {
  expect(files.filter(file => PULL_CALL.test(file.text)).map(file => file.name)).toEqual([
    'src/wallet/spark.ts',
  ])
})

test('the check fails on a screen that writes a record or pulls itself', () => {
  expect(WRITERS.test("import { notePullInFlight } from '../wallet/pullInDoubt'")).toBe(true)
  expect(WRITERS.test("import { clearPullInDoubt } from '../wallet/pullInDoubt'")).toBe(true)
  expect(WRITERS.test("import { readPullInDoubt } from '../wallet/pullInDoubt'")).toBe(false)
  expect(WHOLE_MODULE.test("import * as doubt from '../wallet/pullInDoubt'")).toBe(true)
  expect(WHOLE_MODULE.test("const doubt = require('./pullInDoubt')")).toBe(true)
  expect(WHOLE_MODULE.test("import { readPullInDoubt } from '../wallet/pullInDoubt'")).toBe(false)
  expect(PULL_CALL.test('await sdk.pullPayment({ prepareResponse })')).toBe(true)
  expect(PULL_CALL.test('await sdk.preparePullPayment(request)')).toBe(true)
})
