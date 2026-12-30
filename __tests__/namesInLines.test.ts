import i18n from 'i18next'
import '../src/i18n'
import { isDataLine } from '../src/i18n'
import { asData, holdAmountsInLine, holdPlacedInLine, openLineRTL, opensRTL, withoutIsolates } from '../src/i18n/direction'
import { LANGUAGES, isRTL } from '../src/i18n/languages'
import { brokenWord } from '../src/components/Text'
import { newCharge } from '../src/wallet/merchant'
import { configureFiatFormats, formatFiat } from '../src/wallet/fiat'
import { chargeReceiptFor, receiptText, textWidth } from '../src/wallet/receipt'
import { savedWalletName, walletEditChanged } from '../src/wallet/walletEdit'

// A name in a line that reads right to left. A digit or a mark at its end takes the line's direction, so
// `21@usevoltz.app` reads `usevoltz.app@21`, and the line holds it in a first strong isolate where it stands
// (holdPlacedInLine). What leaves the app carries no character nobody typed.

const FSI = '\u2068'
const PDI = '\u2069'
const RLM = '\u200F'
const LRM = '\u200E'
const held = (name: string) => `${FSI}${name}${PDI}`

// The placeholders that carry a name, an address, a domain or a host.
const NAMES = ['name', 'wallet', 'last', 'id', 'fingerprint', 'subject', 'provider', 'address', 'support', 'domain', 'host', 'suggestion', 'target']
const MONEY = ['amount', 'price', 'min', 'max', 'fee', 'sats', 'change', 'fiat', 'limit', 'limitNow', 'sent']

const COMES_APART = ['21@usevoltz.app', '21.lab@usevoltz.app', '21 Club', 'Ana!', '(loja)', '\u{1F680} Ana', 'דנה!', 'سارة Ana', '٢١ Club', 'Ana ٢١', '.']
const READS_WHOLE = ['Alice', 'alice@usevoltz.app', 'C&A', 'pay.example.com', 'דנה כהן', 'سارة 21', '21', '']

type Line = { lng: string; key: string; template: string; asks: string[] }

const flat = (node: object, prefix = ''): [string, string][] =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value] as [string, string]] : flat(value, `${prefix}${key}.`),
  )
const LINES: Line[] = LANGUAGES.flatMap(({ code }) =>
  flat(i18n.getResourceBundle(code, 'translation')).map(([key, template]) => ({
    lng: code,
    key,
    template,
    asks: [...new Set([...template.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]!))],
  })),
)
const named = LINES.filter(({ asks }) => asks.some(ask => NAMES.includes(ask)))
const fill = (template: string, values: Record<string, unknown>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_match, ask: string) => String(values[ask]))
const valuesOf = ({ asks }: Line, name: string, money = '21'): Record<string, string> =>
  Object.fromEntries(asks.map(ask => [ask, NAMES.includes(ask) ? name : MONEY.includes(ask) ? money : 'Voltz']))
// A template whose placeholder already stands in an isolate of its own.
const without = (template: string) => template.replace(/[\u2066-\u2068]\{\{\w+\}\}\u2069/g, '')
const count = (text: string, part: string) => text.split(part).length - 1

// The one template with no words of its own, so the name says which way it runs.
const NAME_ALONE = 'decoy.walletWithId'
const drawnRTL = named.filter(({ lng, key }) => isRTL(lng) && !isDataLine(key) && key !== NAME_ALONE)

afterEach(async () => {
  await i18n.changeLanguage('en-US')
})

describe('N1, a drawn line keeps every name in one piece', () => {
  test('the locales have the lines this reads', () => {
    expect(new Set(drawnRTL.map(({ lng }) => lng))).toEqual(new Set(['ar', 'he', 'ur']))
    expect(drawnRTL.length).toBeGreaterThan(240)
    // Every placeholder of the list is asked for by a line, but the target of a DNS record in one that only leaves.
    expect(new Set(named.flatMap(({ asks }) => asks.filter(ask => NAMES.includes(ask))))).toEqual(new Set(NAMES))
  })

  test.each(COMES_APART)('`%s` is held in every one of them, once', name => {
    for (const line of drawnRTL) {
      const places = [...line.template.matchAll(/\{\{(\w+)\}\}/g)].filter(([, ask]) => NAMES.includes(ask!)).length
      const said = i18n.t(line.key, { ...valuesOf(line, name), lng: line.lng })
      expect([line.lng, line.key, count(said, held(name))]).toEqual([line.lng, line.key, places])
      expect(said).not.toContain(`${FSI}${FSI}`)
    }
  })

  // The figure these lines are filled with is held where the template gives it a unit, and only there.
  test.each(READS_WHOLE)('`%s` reads whole as it is, and the line takes no isolate for it', name => {
    for (const line of drawnRTL.filter(({ template }) => without(template) === template)) {
      const said = i18n.t(line.key, { ...valuesOf(line, name), lng: line.lng })
      const amounts = count(line.template, '}}\u00A0sats')
      expect([line.lng, line.key, count(said, held('21\u00A0sats'))]).toEqual([line.lng, line.key, amounts])
      expect(said.replaceAll(held('21\u00A0sats'), '')).not.toMatch(/[\u2066-\u2069]/)
    }
  })

  test('a value its caller already held is left as it is', () => {
    for (const line of drawnRTL.filter(({ template }) => without(template) === template)) {
      const said = i18n.t(line.key, { ...valuesOf(line, held('21 Club')), lng: line.lng })
      expect(said).not.toContain(`${FSI}${FSI}`)
      expect(said).toContain(held('21 Club'))
    }
  })

  test('the name is found by its place, not by its letters', () => {
    expect(holdPlacedInLine('שלום. (.)', 'שלום. ({{name}})', { name: '.' })).toBe(`שלום. (${held('.')})`)
  })

  test('a value that is no text, and a line that is not the template filled, pass untouched', () => {
    expect(holdPlacedInLine('שלום 21', 'שלום {{name}}', { name: 21 })).toBe('שלום 21')
    expect(holdPlacedInLine('שלום {{name}}', 'שלום {{name}}', { name: undefined })).toBe('שלום {{name}}')
    expect(holdPlacedInLine('אחר 21 Club', 'שלום {{name}}', { name: '21 Club' })).toBe('אחר 21 Club')
  })
})

describe('N2, what leaves holds only what was written', () => {
  test('a line on the list is its template and its values', () => {
    const leaving = LINES.filter(({ lng, key }) => isRTL(lng) && isDataLine(key))
    expect(leaving.length).toBeGreaterThan(30)
    for (const line of leaving) {
      const values = Object.fromEntries(line.asks.map(ask => [ask, '21.lab@usevoltz.app']))
      expect(i18n.t(line.key, { ...values, lng: line.lng })).toBe(fill(line.template, values))
    }
  })

  test('and so is any line said by asData, the figures in it included', async () => {
    for (const lng of ['ar', 'he', 'ur']) {
      await i18n.changeLanguage(lng)
      const said = asData(i18n.t.bind(i18n) as never)
      for (const line of LINES.filter(({ lng: of }) => of === lng)) {
        const values = valuesOf(line, '21 Club', '-21 US$')
        expect(said(line.key, values)).toBe(fill(line.template, values))
      }
    }
  })

  test('the invitation in Urdu opens with the address, so the first character pasted is typed', () => {
    const address = '21@usevoltz.app'
    expect(i18n.t('receive.lnShareMessage', { address, lng: 'ur' }).startsWith(address)).toBe(true)
    expect(i18n.t('receive.lnShareMessageLink', { address, link: 'https://x', lng: 'ur' }).startsWith(address)).toBe(true)
  })

  test.each(['ar', 'he', 'ur'])('the text of a charge receipt in %s takes the isolates of its figures off', async lng => {
    configureFiatFormats(
      [
        { id: 'CHF', symbol: 'CHF', fractionSize: 2 },
        { id: 'SAR', symbol: '.\u0631.\u0633', fractionSize: 2 },
      ] as never,
      lng,
    )
    await i18n.changeLanguage(lng)
    const t = i18n.t.bind(i18n) as never
    for (const currency of ['CHF', 'SAR']) {
      const at = 1_800_000_000
      const charge = newCharge('lnbc210n1invoice', 21_000, { typed: '21.00', currency, rate: 100_000 }, at * 1000)
      const paid = {
        direction: 'receive',
        completed: true,
        invoice: charge.invoice,
        amountSat: 21_000,
        paymentHash: 'ab'.repeat(32),
        preimage: null,
        madeAt: at,
      } as const
      const shop = { shopName: '21 Club', shopLine: 'Rua 21' }
      const receipt = chargeReceiptFor(charge, paid, shop, t, { locale: lng, use24Hour: true, language: lng } as never)!
      // The card holds its figures, so its text has something to take off.
      expect([receipt.amount, ...receipt.rows.map(row => row.value)].join()).toMatch(/[\u2066-\u2069]/)
      const text = receiptText(receipt, asData(t))
      expect(text).not.toMatch(/[\u2066-\u2069]/)
      expect(text).toContain(formatFiat(21, currency))
      expect(text).toContain(formatFiat(100_000, currency))
      // CLDR writes marks of its own in an amount and in an Arabic date.
      const written = [formatFiat(21, currency), formatFiat(100_000, currency), receipt.rows.find(({ key }) => key === 'madeOn')!.value]
      const own = count(written.join(), RLM)
      expect(count(text, RLM)).toBe(own)
    }
  })
})

describe('N3, money beside a name is held as it was', () => {
  const both = drawnRTL.filter(({ asks }) => asks.some(ask => MONEY.includes(ask)))

  test.each(['USD', 'EUR', 'CHF', 'SAR'])('%s, beside a name that reads whole and one that does not', async currency => {
    expect(both.length).toBeGreaterThan(10)
    for (const lng of ['ar', 'he', 'ur']) {
      await i18n.changeLanguage(lng)
      configureFiatFormats(
        [
          { id: 'EUR', symbol: '€', fractionSize: 2 },
          { id: 'CHF', symbol: 'CHF', fractionSize: 2 },
          { id: 'SAR', symbol: '.\u0631.\u0633', fractionSize: 2 },
        ] as never,
        lng,
      )
      const money = formatFiat(48_628.89, currency)
      for (const line of both.filter(({ lng: of }) => of === lng)) {
        const values = valuesOf(line, 'alice@usevoltz.app', money)
        // The line as the amounts alone leave it.
        const loose = i18n.t(line.key, { ...values, applyPostProcessor: false })
        const whole = i18n.t(line.key, values)
        expect(whole).toBe(holdAmountsInLine(openLineRTL(loose, line.template), values))
        const tricky = i18n.t(line.key, valuesOf(line, '21@usevoltz.app', money))
        // A line that opens with the held name takes its side from the words after it, and needs no mark for it.
        const rest = (text: string) => text.replace(/^\u200F/, '')
        expect(rest(tricky.replaceAll(held('21@usevoltz.app'), 'alice@usevoltz.app'))).toBe(rest(whole))
      }
    }
  })
})

describe('N4, no other language changes', () => {
  test('each of its lines is its template and its values, byte for byte', () => {
    const others = named.filter(({ lng }) => !isRTL(lng))
    expect(new Set(others.map(({ lng }) => lng)).size).toBe(LANGUAGES.length - 3)
    for (const line of others) {
      for (const name of [...COMES_APART, ...READS_WHOLE]) {
        const values = valuesOf(line, name, '-21 US$')
        expect(i18n.t(line.key, { ...values, lng: line.lng })).toBe(fill(line.template, values))
      }
    }
  })
})

describe('N5, the line keeps its side', () => {
  test.each([...COMES_APART, ...READS_WHOLE])('a sentence with `%s` in it runs from the right', name => {
    for (const line of drawnRTL.filter(({ template }) => /[\u0590-\u06FF]/.test(template))) {
      expect(opensRTL(i18n.t(line.key, { ...valuesOf(line, name), lng: line.lng }))).toBe(true)
    }
  })

  // Nothing but the name says which way this line runs, and an isolate hides the name from the paragraph.
  test.each([
    ['דנה!', 'ab12', `${RLM}${held('דנה!')} (ab12)`],
    ['סניף (א)', '21ab', `${RLM}${held('סניף (א)')} (${held('21ab')})`],
    ['דנה', 'ab12', 'דנה (ab12)'],
    ['Alice', 'ab12', 'Alice (ab12)'],
    ['21 Club', 'ab12', '21 Club (ab12)'],
    ['Ana!', '21ab', 'Ana! (21ab)'],
    ['Voltz سارة', '2121', `${held('Voltz سارة')} (2121)`],
    ['Voltz دנה', 'דנה', `${LRM}${held('Voltz دנה')} (דנה)`],
  ])('a line that is `%s` and its id `%s`', (name, id, line) => {
    for (const lng of ['ar', 'he', 'ur']) {
      expect(i18n.t(NAME_ALONE, { name, id, lng })).toBe(line)
      expect(opensRTL(line)).toBe(opensRTL(`${name} (${id})`))
    }
  })
})

describe('N6, a held line is read as if it had no marks', () => {
  const line = i18n.t('store.namePrice', { name: '21@usevoltz.app', price: '21', lng: 'he' })

  test('it is as wide as the line without them', () => {
    expect(line).toContain(held('21@usevoltz.app'))
    expect(textWidth(line, 21)).toBe(textWidth(line.replace(/[\u200E\u200F\u2066-\u2069]/g, ''), 21))
  })

  test('a word broken in it is found, and one that ends between words is not', () => {
    const at = line.indexOf('usevoltz')
    expect(brokenWord(line, [line.slice(0, at), line.slice(at)])?.word).toContain('21@usevoltz.app')
    const between = line.indexOf(' ') + 1
    expect(brokenWord(line, [line.slice(0, between), line.slice(between)])).toBeNull()
  })

  test.each(['ar', 'he', 'ur'])('the default name put in the field and read back in %s is no name of its own', lng => {
    const defaultName = i18n.t('drawer.walletName', { lng })
    expect(defaultName).not.toMatch(/[\u200E\u200F\u2066-\u2069]/)
    expect(savedWalletName(defaultName, defaultName)).toBe('')
    const read = { name: defaultName, color: null, imagePath: null, imageCrop: null }
    expect(walletEditChanged(read, { ...read, name: '' }, defaultName)).toBe(false)
  })

  test('a figure goes back to what was written', () => {
    expect(withoutIsolates(`${RLM}-21 ${held('US$')}`)).toBe(`${RLM}-21 US$`)
  })
})
