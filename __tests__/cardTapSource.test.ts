import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'

// One code goes to one card's server, with the invoice its own tap was made with. These hold what no run
// can show. The identities `cardStep` checks make the tap's invoice and the screen's equal at that
// point, so a callback built from the wrong one of the two passes every other test.

const ROOT = join(__dirname, '..')
const CARD_TAP = 'src/wallet/cardTap.ts'
// The charge screen's hook, the one owner of a tap.
const HOOK = 'src/hooks/useChargeCard.ts'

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
const textOf = (name: string): string => files.find(file => file.name === name)?.text ?? ''
const cardTap = textOf(CARD_TAP)
const hook = textOf(HOOK)

const IMPORTS_CARD_TAP = /(?:from|require\(|import\()\s*['"][./]*(?:wallet\/)?cardTap['"]/
// A callback URL being put together. The comments that name the parameter have no `=` after it.
const WITHDRAW_CALLBACK = /k1=/

// What each `invoice:` in an object is given. A type's own line is left out.
const invoicesGiven = (text: string): string[] =>
  [...text.matchAll(/\binvoice:\s*([\w.]+)/g)].map(match => match[1]).filter(given => given !== 'string')

// Every use of an invoice read from the screen's code that is more than a comparison.
const screenInvoiceUses = (text: string): string[] =>
  [...text.matchAll(/^.*\bcode\.invoice\b.*$/gm)]
    .map(match => match[0].trim())
    .filter(line => !/[!=]== code\.invoice\b/.test(line))

// The lines that set the current tap, less the one inside `write`.
function tapWritesOutsideWrite(text: string): string[] {
  const write = /\b(?:const write = |function write\b)[\s\S]*?\n {2}\}/.exec(text)?.[0] ?? ''
  return [...text.replace(write, '').matchAll(/^.*tapNow\.current =(?!=).*$/gm)].map(match => match[0].trim())
}

// What each call of `sendChargeToCard` is given.
const handedToServer = (text: string): string[] =>
  [...text.matchAll(/\bsendChargeToCard\(([^)]*)\)/g)].map(match => match[1])

test('the scan reads the app source, the card module and its hook among it', () => {
  expect(files.length).toBeGreaterThan(100)
  expect(files.map(file => file.name)).toEqual(expect.arrayContaining([CARD_TAP, HOOK, 'App.tsx']))
})

test("only the charge screen's hook takes the card module", () => {
  const importers = files.filter(file => IMPORTS_CARD_TAP.test(file.text)).map(file => file.name)
  expect(importers).toEqual([HOOK])
})

test('one request goes to a card server, and only one module builds its callback', () => {
  expect(cardTap.match(/\bfetch\(/g)).toHaveLength(1)
  expect(cardTap).not.toMatch(/XMLHttpRequest|WebSocket|sendBeacon/)
  expect(files.filter(file => WITHDRAW_CALLBACK.test(file.text)).map(file => file.name)).toEqual([CARD_TAP])
})

test('the card module writes no charge and logs nothing', () => {
  expect(cardTap).not.toMatch(/merchantMode'/)
  expect(cardTap).not.toMatch(/\bconsole\b/)
})

test('the invoice a card server is sent is the one its tap was made with', () => {
  expect(invoicesGiven(cardTap)).toEqual(['from.invoice'])
  expect(screenInvoiceUses(cardTap)).toEqual([])
  expect(cardTap.match(/pr=[^`]*/g)).toEqual(['pr=${encodeURIComponent(invoice)}'])
  expect(handedToServer(hook)).toEqual(['out.send'])
})

test('the current tap is written in one place, the hook', () => {
  const writers = files.filter(file => /tapNow\.current =(?!=)/.test(file.text)).map(file => file.name)
  expect(writers).toEqual([HOOK])
  expect(tapWritesOutsideWrite(hook)).toEqual([])
})

test('the hook names the code only through what the screen hands it', () => {
  expect(hook).not.toMatch(/\.charge\.invoice|phaseNow/)
})

test('the checks fail on what they are for', () => {
  expect(IMPORTS_CARD_TAP.test("import { cardStep } from '../wallet/cardTap'")).toBe(true)
  expect(IMPORTS_CARD_TAP.test("import type { Tap } from './cardTap'")).toBe(true)
  expect(IMPORTS_CARD_TAP.test("const tap = require('../wallet/cardTap')")).toBe(true)
  expect(IMPORTS_CARD_TAP.test("import { useChargeCard } from '../hooks/useChargeCard'")).toBe(false)

  expect(invoicesGiven('send: { callback, k1, invoice: code.invoice }')).toEqual(['code.invoice'])
  expect(screenInvoiceUses('  const invoice = code.invoice')).toEqual(['const invoice = code.invoice'])
  expect(screenInvoiceUses('  return tap.invoice === code.invoice')).toEqual([])

  expect(handedToServer('sendChargeToCard({ ...out.send, invoice: now.invoice })')).toEqual([
    '{ ...out.send, invoice: now.invoice }',
  ])

  const write = 'const write = useCallback((next: Tap | null) => {\n    tapNow.current = next\n    setTap(next)\n  }, [])\n'
  expect(tapWritesOutsideWrite(write)).toEqual([])
  expect(tapWritesOutsideWrite(`${write}  tapNow.current = null\n`)).toEqual(['tapNow.current = null'])
  expect(tapWritesOutsideWrite('  if (tapNow.current === null) {\n')).toEqual([])
})
