import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Jest runs the receipt's native side through a double, so what the Kotlin module answers is read from
// its source here and held to what src/wallet/receiptOut.ts understands. Each check also finds something
// it must find, so a path or a pattern that drifts fails instead of passing on an empty match.

const ROOT = join(__dirname, '..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const FOLDER = 'android/app/src/main/java/app/usevoltz/receipt'
const MODULE = code(read(`${FOLDER}/NativeVoltzReceiptModule.kt`))
const flat = (source: string): string => source.replace(/\s+/g, ' ')

// The branches of the `when` that turn a platform's constant into a word, as [constant, word].
const branches = (source: string, prefix: string): string[][] =>
  [...source.matchAll(new RegExp(`${prefix}(\\w+)\\s*->\\s*"(\\w+)"`, 'g'))].map(match => [match[1], match[2]])

test('the module registers under the name the spec asks for, in the package the app lists', () => {
  const asked = /TurboModuleRegistry\.get<Spec>\('([^']+)'\)/.exec(read('specs/NativeVoltzReceipt.ts'))?.[1]
  expect(asked).toBe('NativeVoltzReceipt')
  expect(MODULE).toContain(`class ${asked}Module(`)
  expect(MODULE).toContain(`const val NAME = ${asked}Spec.NAME`)
  expect(code(read('android/app/src/main/java/app/usevoltz/MainApplication.kt'))).toContain(`add(${asked}Package())`)
})

test('each lock state goes over in its own word, and only no lock at all goes over as none (I7)', () => {
  expect(branches(MODULE, 'ActivityManager\\.LOCK_TASK_MODE_')).toEqual([
    ['NONE', 'none'],
    ['PINNED', 'pinned'],
    ['LOCKED', 'locked'],
  ])
  expect(MODULE).toMatch(/else -> "unknown"/)
})

test('the PDF is the image alone at its size on paper, on a page never smaller than it', () => {
  const source = flat(MODULE)
  expect(source).toContain('PageInfo.Builder(ceil(image.width).toInt(), ceil(image.height).toInt(), 1)')
  expect(source).toContain('image.draw(page.canvas, 0f, 1f)')
  // One drawing for every output, so no text and no shape is laid out here.
  expect(source).not.toMatch(/drawText|drawLine|drawRect/)
})

test('a PDF that could not be written whole is removed before the failure goes over', () => {
  const source = flat(MODULE)
  expect(source).toMatch(/file\.delete\(\) promise\.reject\(E_FAILED/)
})
