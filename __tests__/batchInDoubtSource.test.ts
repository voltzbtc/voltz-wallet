import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// A token batch has no idempotency key, so the record of one whose outcome is unknown is written only
// by `sparkSendBatch`, before `sendBatch`, and cleared only by its own ticket. A second writer would
// note a batch the send never made, or open a send whose record nothing clears, and any other importer
// of `noteBatchInFlight` fails here.

const ROOT = join(__dirname, '..')
const ALLOWED = new Set(['src/wallet/batchInDoubt.ts', 'src/wallet/spark.ts'])
const NAME = /\bnoteBatchInFlight\b/
// The module taken whole reaches the writer by another name.
const WHOLE_MODULE =
  /import\s+\*\s+as\s+\w+\s+from\s+['"][./]*(?:wallet\/)?batchInDoubt['"]|require\(\s*['"][./]*(?:wallet\/)?batchInDoubt['"]\s*\)/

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

test('the scan reads the app source, the writer and its one caller among it', () => {
  const names = files.map(file => file.name)
  expect(names.length).toBeGreaterThan(100)
  expect(names).toEqual(expect.arrayContaining(['src/wallet/batchInDoubt.ts', 'src/wallet/spark.ts', 'App.tsx']))
})

test('only the writer and spark.ts name noteBatchInFlight, and each still does', () => {
  const naming = files.filter(file => NAME.test(file.text)).map(file => file.name)
  expect(naming.filter(name => !ALLOWED.has(name))).toEqual([])
  expect([...ALLOWED].filter(name => !naming.includes(name))).toEqual([])
})

test('no module takes the whole batchInDoubt module under another name', () => {
  expect(files.filter(file => WHOLE_MODULE.test(file.text)).map(file => file.name)).toEqual([])
})

test('the check fails on a screen that notes a batch itself', () => {
  expect(NAME.test("import { noteBatchInFlight } from '../wallet/batchInDoubt'")).toBe(true)
  expect(WHOLE_MODULE.test("import * as doubt from '../wallet/batchInDoubt'")).toBe(true)
  expect(WHOLE_MODULE.test("import { readBatchInDoubt } from '../wallet/batchInDoubt'")).toBe(false)
})
