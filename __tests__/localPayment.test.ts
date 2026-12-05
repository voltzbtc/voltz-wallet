import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// A payment method on the screen is a promise. Pix is named by one string, the method of the Pix
// provider on Buy (buy.methodPix), which Buy draws only once that provider's partner id is set
// (buyScreen.test.tsx); no other string in any locale names it, while the Bitcoin token DePix keeps
// its name.
const DIR = join(__dirname, '../src/i18n/locales')
const locales = readdirSync(DIR).map(file => file.replace('.json', ''))
const LOCAL_METHOD = /(?<![a-z])pix/i

function strings(node: unknown, prefix = ''): [string, string][] {
  if (typeof node === 'string') {
    return [[prefix, node]]
  }
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    strings(value, prefix ? `${prefix}.${key}` : key),
  )
}

const read = (locale: string) => JSON.parse(readFileSync(join(DIR, `${locale}.json`), 'utf8'))

test('reads all 24 locales', () => {
  expect(locales).toHaveLength(24)
})

const PIX_PROVIDER = 'buy.methodPix'

test.each(locales)('%s names PIX only as the Pix provider\'s method', locale => {
  const named = strings(read(locale)).filter(([, text]) => LOCAL_METHOD.test(text))
  expect(named.map(([key]) => key)).toEqual([PIX_PROVIDER])
})

test('the pattern reads a name beside Japanese text and leaves DePix alone', () => {
  expect('PIXまたはカード').toMatch(LOCAL_METHOD)
  expect('DePix').not.toMatch(LOCAL_METHOD)
})
