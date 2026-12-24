import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRINT_ANSWERS } from '../src/wallet/receiptOut'
import { RELOCK_AFTER_OWN_MS } from '../src/wallet/relock'

// Jest runs the receipt's native side through a double, so what the Kotlin module answers is read from
// its source here and held to what src/wallet/receiptOut.ts understands. Each check also finds something
// it must find, so a path or a pattern that drifts fails instead of passing on an empty match.

const ROOT = join(__dirname, '..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const FOLDER = 'android/app/src/main/java/app/usevoltz/receipt'
const MODULE = code(read(`${FOLDER}/NativeVoltzReceiptModule.kt`))
const PRINT = code(read(`${FOLDER}/ReceiptPrint.kt`))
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

test('each lock state goes over in its own word, and only no lock at all goes over as none', () => {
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

// The follower of a print job, apart from the page it prints.
const WATCH = flat(PRINT.slice(PRINT.indexOf('class PrintJobWatch(')))
// What the follower does with the first text and before the second, both of which it must hold once.
const between = (from: string, to: string): string => {
  expect(WATCH.split(from)).toHaveLength(2)
  const rest = WATCH.slice(WATCH.indexOf(from) + from.length)
  expect(rest.split(to)).toHaveLength(2)
  return rest.slice(0, rest.indexOf(to)).trim()
}
const constant = (name: string): number =>
  Number(new RegExp(`const val ${name} = ([\\d_]+)L`).exec(WATCH)?.[1].replace(/_/g, ''))

test('the words a job goes over in are the ones receiptOut.ts knows, and no other', () => {
  const said = [...WATCH.matchAll(/(?:->|return|else) "(\w+)"/g)].map(match => match[1])
  expect([...new Set(said)].sort()).toEqual([...PRINT_ANSWERS].sort())
  // No word but these is a string here, the print screen's own printer aside.
  expect([...new Set([...WATCH.matchAll(/"([^"]*)"/g)].map(match => match[1]))].sort()).toEqual(
    [...PRINT_ANSWERS, 'PDF printer'].sort(),
  )
})

test('a job is completed only at a printer, and one the print screen saved as a file is saved', () => {
  expect(WATCH).toContain(
    'PrintJobInfo.STATE_COMPLETED -> return when (info.printerId?.localId) { null, PDF_PRINTER -> "saved" else -> "completed" }',
  )
  // The id AOSP's PrintActivity gives its own printer, createFakePdfPrinter, from Android 7 to 16.
  expect(WATCH).toContain('const val PDF_PRINTER = "PDF printer"')
  expect(PRINT.match(/"completed"/g)).toHaveLength(1)
  expect(MODULE).not.toContain('"completed"')
})

test('a job the person cancelled goes over as that at once', () => {
  expect(WATCH).toContain('PrintJobInfo.STATE_CANCELED -> return "cancelled"')
})

test('a job is at a printer only from the states the print screen leaves behind it', () => {
  // The whole list, since a created job among these is one the print screen never sent.
  expect(between('PrintJobInfo.STATE_CANCELED -> return "cancelled"', '-> if (!sent) { sent = true since = now } }')).toBe(
    'PrintJobInfo.STATE_QUEUED, PrintJobInfo.STATE_STARTED, PrintJobInfo.STATE_BLOCKED',
  )
  expect(WATCH.match(/sent = true/g)).toHaveLength(1)
})

test('the printer is said not to answer only of a job it has, thirty seconds after it took it', () => {
  expect(between('if (sent) { return when {', '} } return when {')).toBe(
    [
      'info?.state == PrintJobInfo.STATE_FAILED -> "failed"',
      'waited < WAIT_MS && !last -> null',
      'info?.state == PrintJobInfo.STATE_BLOCKED -> "blocked"',
      'else -> "noAnswer"',
    ].join(' '),
  )
  expect(WATCH.match(/"(?:blocked|noAnswer)"/g)).toHaveLength(2)
  expect(constant('WAIT_MS')).toBe(30_000)
})

test('a job no printer has is unsent once the app is back, and failed where no print screen came up', () => {
  expect(WATCH.slice(WATCH.indexOf('} } return when {'), WATCH.indexOf('private companion'))).toBe(
    [
      '} } return when {',
      'waited < (if (left) SETTLE_MS else WAIT_MS) -> null',
      'info?.state == PrintJobInfo.STATE_FAILED -> "failed"',
      'info?.state == PrintJobInfo.STATE_CREATED && !left -> "failed"',
      'else -> "unsent" } } ',
    ].join(' '),
  )
  expect(constant('SETTLE_MS')).toBe(3_000)
})

test('nothing is said of a job from behind the print screen, and the wait begins at the return', () => {
  const source = between('if (!front && !last) {', 'val info =')
  expect(source).toBe('if (!sent) { left = true since = null } return null }')
  expect(WATCH).toContain('val waited = now - (since ?: now.also { since = it })')
  expect(WATCH.match(/left = true/g)).toHaveLength(1)
  // The state is read once, below that return.
  expect(WATCH.match(/job\.info/g)).toHaveLength(1)
  expect(WATCH.indexOf('job.info')).toBeGreaterThan(WATCH.indexOf('if (!front && !last)'))
  expect(flat(MODULE)).toContain('inFront = { reactApplicationContext.lifecycleState == LifecycleState.RESUMED }')
})

test('the watch ends with the activity it holds, and after the time away that locks the app', () => {
  expect(WATCH).toContain('if (front) { frontAt = now }')
  expect(WATCH).toContain('val last = gone() || now - frontAt >= AWAY_MS if (last && !sent) { return "unsent" }')
  expect(constant('AWAY_MS')).toBe(RELOCK_AFTER_OWN_MS)
  expect(flat(MODULE)).toContain('gone = { activity?.isDestroyed != false }')
})

test('the watch goes on only while it has no answer, so it gives one and ends', () => {
  expect(between('override fun run() {', 'private fun answer()')).toBe(
    'val answer = answer() if (answer == null) { handler.postDelayed(this, POLL_MS) } else { onAnswer(answer) } }',
  )
})

test('a print keeps its size on paper, shrinks only to fit and never grows', () => {
  expect(flat(PRINT)).toContain(
    'val scale = minOf(1f, area.width() / image.width, area.height() / image.height)',
  )
})

test('a print is asked for once, and only by a call from JS', () => {
  expect(MODULE.match(/\?\.print\(/g)).toHaveLength(1)
  expect(PRINT).not.toMatch(/\.restart\(|\.print\(/)
  // Nor is one the person queued ever taken back.
  expect(MODULE + PRINT).not.toMatch(/\bjob\??\.cancel\(/)
})
