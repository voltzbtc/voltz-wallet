import fs from 'fs'
import path from 'path'
import i18n from 'i18next'
import ts from 'typescript'
import '../src/i18n'
import { isDataLine } from '../src/i18n'
import { asData, holdAmountsInLine, holdDirection, holdPlacedInLine, openLineRTL, opensRTL } from '../src/i18n/direction'
import { LANGUAGES, isRTL } from '../src/i18n/languages'
import { brokenWord } from '../src/components/Text'
import { withUnit } from '../src/wallet/amount'
import { configureFiatFormats, formatFiat } from '../src/wallet/fiat'
import { newCharge } from '../src/wallet/merchant'
import { chargeReceiptFor, receiptText, textWidth } from '../src/wallet/receipt'

// An amount in sats or in a token, in a line that reads right to left. Loose after a letter of the language its digits
// no longer go with its unit, and `21 000 sats` reads `sats 21 000` (ICU and CoreText), so the line holds the two in
// one isolate where they stand (holdPlacedInLine), as it holds a name.

const N = '\u00A0'
const RLM = '\u200F'
const ANY_ISOLATE = /[\u2066-\u2069]/
const held = (text: string) => `\u2068${text}\u2069`
const count = (text: string, part: string) => text.split(part).length - 1

const RTL = ['ar', 'he', 'ur']
const NATIVE_LETTER = /(?=\p{L})[\u0590-\u08FF]/u
const UNIT = String.raw`(?:(?:sats?|BTC)(?!\p{L})|\{\{(?:ticker|asset|token)\}\})`
// A figure of a template with its unit after it.
const WITH_UNIT = new RegExp(String.raw`(?:\{\{(\w+)\}\}|\d[\d.,]*)${N}${UNIT}`, 'gu')
const FIAT_ALONE = ['price', 'fiat', 'change', 'limit', 'limitNow', 'sent']
// The placeholders an amount goes under with its unit in the value.
const IN_VALUE = ['amount', 'min', 'max', 'fee', 'sats', 'total', 'used', 'per', 'balance', 'rest', 'remaining']

type Line = { lng: string; key: string; template: string; asks: string[]; bare: string[] }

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
    bare: [...template.matchAll(WITH_UNIT)].flatMap(([, ask]) => (ask === undefined ? [] : [ask])),
  })),
)
const fill = (template: string, values: Record<string, unknown>): string =>
  template.replace(/\{\{(\w+)\}\}/g, (_match, ask: string) => String(values[ask]))

// A line filled with one figure and one unit, whichever of the two ways it takes them.
const valuesOf = ({ asks, bare }: Line, figure: string, unit: string, name = 'Voltz'): Record<string, string> =>
  Object.fromEntries(
    asks.map(ask => [
      ask,
      bare.includes(ask)
        ? figure
        : ['ticker', 'asset', 'token'].includes(ask)
        ? unit
        : IN_VALUE.includes(ask)
        ? withUnit(figure, unit)
        : ask === 'date'
        ? '09/12/2026'
        : ask === 'count'
        ? '21'
        : name,
    ]),
  )

const carries = ({ template, asks }: Line) =>
  template.match(WITH_UNIT) !== null || asks.some(ask => IN_VALUE.includes(ask))
// The lines of a sentence that carry one. The line that holds its amount in the template is on its own below.
const sentences = LINES.filter(
  line =>
    RTL.includes(line.lng) &&
    !isDataLine(line.key) &&
    NATIVE_LETTER.test(line.template) &&
    !ANY_ISOLATE.test(line.template) &&
    carries(line),
)

afterEach(async () => {
  await i18n.changeLanguage('en-US')
})

describe('A1, a drawn line keeps each figure with its unit', () => {
  test('the locales have the lines this reads', () => {
    for (const lng of RTL) {
      expect(sentences.filter(line => line.lng === lng).length).toBeGreaterThan(80)
    }
    expect(new Set(sentences.flatMap(({ asks }) => asks.filter(ask => IN_VALUE.includes(ask))))).toEqual(new Set(IN_VALUE))
  })

  test.each([
    [`21${N}000`, 'sats'],
    ['1', 'sats'],
    ['0.05', 'USDB'],
    ['1,234.56', '$WIF'],
    ['0.05', 'C++'],
    ['5', '1INCH'],
    ['0.05', '$$'],
    ['••••', 'sats'],
  ])('`%s %s` is held in every one of them, wherever it stands', (figure, unit) => {
    for (const line of sentences) {
      for (const name of ['Alice', 'דנה', '21@usevoltz.app']) {
        const said = i18n.t(line.key, { ...valuesOf(line, figure, unit, name), lng: line.lng })
        const inside = [...said.matchAll(/\u2068([^\u2068\u2069]*)\u2069/g)].map(match => match[1]!)
        const outside = said.replace(/\u2068[^\u2068\u2069]*\u2069/g, '')
        // Each place of the template that carries one.
        const places = [...line.template.matchAll(new RegExp(String.raw`${WITH_UNIT.source}|\{\{(\w+)\}\}`, 'gu'))]
          .filter(([, , ask]) => ask === undefined || IN_VALUE.includes(ask))
          .map(([place]) => fill(place, valuesOf(line, figure, unit, name)))
        const amounts = inside.map(text => text.replace(/^[≈+]\s/, '')).filter(text => text !== name)
        expect([line.lng, line.key, amounts]).toEqual([line.lng, line.key, places])
        expect(outside).not.toMatch(ANY_ISOLATE)
      }
    }
  })

  const said = (key: string, lng: string, values: Record<string, string>) => i18n.t(key, { ...values, lng })
  const template = (key: string, lng: string) => LINES.find(line => line.lng === lng && line.key === key)!.template

  test.each(RTL)('two amounts in one line are held each on its own in %s, one a digit of the other', lng => {
    const [amount, fee] = [`21${N}000`, '1']
    expect(said('deposits.refundPreview', lng, { amount, fee })).toBe(
      template('deposits.refundPreview', lng)
        .replace(`{{amount}}${N}sats`, held(`21${N}000${N}sats`))
        .replace(`{{fee}}${N}sats`, held(`1${N}sats`)),
    )
  })

  // The line that showed the defect. Loose, the name before the figure decided whether it read with its unit.
  test.each(RTL.flatMap(lng => ['owedUnchecked', 'owedRefused', 'owedNotGranted'].map(key => [key, lng] as const)))(
    'deleteData.%s in %s holds the amount beside a name and a date, whatever the name is',
    (key, lng) => {
      const filled = (subject: string) =>
        template(`deleteData.${key}`, lng)
          .replace('{{subject}}', subject)
          .replace(`{{sats}}${N}sats`, held(`21${N}000${N}sats`))
          .replace('{{date}}', '09/12/2026')
      const values = { sats: `21${N}000`, date: '09/12/2026' }
      const line = (subject: string) => said(`deleteData.${key}`, lng, { ...values, subject })
      expect(line('21@usevoltz.app')).toBe(filled(held('21@usevoltz.app')))
      expect(line('דנה')).toBe(filled('דנה'))
      expect(line('alice@usevoltz.app')).toBe(RLM + filled('alice@usevoltz.app'))
    },
  )

  test('a sign or an approximation before the figure stays before it', () => {
    expect(said('deposits.arrivingAmount', 'ar', { amount: '21' })).toBe(
      template('deposits.arrivingAmount', 'ar').replace(`≈ {{amount}}${N}sats`, held(`≈ 21${N}sats`)),
    )
    expect(said('send.plusFee', 'ur', { fee: '21' })).toBe(
      template('send.plusFee', 'ur').replace(`+ {{fee}}${N}sats`, held(`+ 21${N}sats`)),
    )
    for (const amount of [`-21${N}sats`, `−21${N}000${N}sats`, `+0.05${N}USDB`, `≈ 0.05${N}$WIF`]) {
      expect(said('emergencyExit.homeArrives', 'he', { amount })).toBe(
        template('emergencyExit.homeArrives', 'he').replace('{{amount}}', held(amount)),
      )
    }
  })

  // Held with the figure it would read as a minus.
  test('a hyphen that joins a Hebrew preposition to the figure stays with the preposition', () => {
    expect(said('receive.dollarMinimum', 'he', { amount: '21' })).toContain(`ל-${held(`21${N}sats`)}`)
    expect(said('allowance.charge.confirm', 'he', { name: 'Alice', amount: `0.05${N}USDB` })).toContain(`ב-${held(`0.05${N}USDB`)}`)
  })

  // Nothing before the figure runs from the right, and its unit gives the line its side.
  test('a line that is the amount, or that reads left to right up to it, keeps every character', () => {
    for (const { lng, key, template: written, asks, bare } of LINES.filter(line => RTL.includes(line.lng) && carries(line))) {
      if (NATIVE_LETTER.test(written) || asks.includes('label')) {
        continue
      }
      for (const [figure, unit] of [[`21${N}000`, 'sats'], ['0.05', 'USDB'], ['1', 'BTC']] as const) {
        const values = valuesOf({ lng, key, template: written, asks, bare }, figure, unit)
        expect(i18n.t(key, { ...values, lng })).toBe(fill(written, values))
      }
    }
    expect(said('notice.withFiat', 'ur', { amount: `21${N}sats`, fiat: 'ر.س 21' })).toMatch(/^21\u00A0sats \(≈ /)
  })

  test('after a letter that runs from the right, a figure is held in any line', () => {
    expect(holdPlacedInLine(`Voltz דנה · 21${N}sats`, `{{label}} · {{amount}}${N}sats`, { label: 'Voltz דנה', amount: '21' })).toBe(
      `Voltz דנה · ${held(`21${N}sats`)}`,
    )
    expect(said('home.balanceFigureLabel', 'ar', { label: 'الرصيد', amount: '21 sats' })).toBe(`الرصيد، ${held('21 sats')}`)
  })

  test('what is no amount is left loose', () => {
    const loose: [string, Record<string, unknown>][] = [
      ['יש {{count}} אנשים', { count: `21${N}sats` }],
      ['עד {{amount}}', { amount: `21${N}000` }],
      ['עד {{amount}}', { amount: '21' }],
      ['שינוי {{change}}', { change: '5.61%' }],
      ['ב-{{date}} {{time}}', { date: `9${N}Dec`, time: `9:41${N}PM` }],
      ['עד {{limit}} Face ID', { limit: '21' }],
      ['הטוקן {{ticker}} כאן', { ticker: '$WIF' }],
      ['פתחו את {{rest}} ואת {{last}}', { rest: '21 Club, Ana', last: 'Alice' }],
      ['עד {{amount}} שם', { amount: `0.05${N}דש` }],
    ]
    for (const [line, values] of loose) {
      const filled = fill(line, values)
      expect(holdPlacedInLine(filled, line, values)).toBe(filled)
    }
  })

  test('one that its caller or the template holds is held once', () => {
    const amount = held(`21${N}sats`)
    expect(said('emergencyExit.homeArrives', 'ar', { amount })).toBe(template('emergencyExit.homeArrives', 'ar').replace('{{amount}}', amount))
    expect(count(said('history.rowFrom', 'ar', { amount: `21${N}sats` }), '\u2068')).toBe(1)
  })

  // Read by what joins them, so a plain space would leave a unit loose.
  test('every unit in the locales is joined to its figure by a no-break space', () => {
    const apart = new RegExp(String.raw`(?:\}\}|\d)(?:(?!${N})\s)*${UNIT}`, 'u')
    expect(apart.test('{{amount}} sats')).toBe(true)
    expect(apart.test(`{{amount}}${N}sats`)).toBe(false)
    expect(LINES.filter(({ template: written }) => apart.test(written)).map(({ lng, key }) => [lng, key])).toEqual([])
  })

  // Read from the callers, so an amount passed under a name that no line holds is found.
  test('every placeholder a caller puts an amount under is one the line holds', () => {
    const files = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : [],
      )
    const amount = /^(?:withUnit|usdbFigure|amountOf|sats)\(|^t\('\w+\.(?:sats|tokenFee|usdbBalance|limitSats)'/
    const under = new Set<string>()
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && /(^|\.)t$/.test(node.expression.getText()) && node.arguments[1]) {
        ts.forEachChild(node.arguments[1], given => {
          if (ts.isPropertyAssignment(given) && amount.test(given.initializer.getText())) {
            under.add(given.name.getText())
          }
        })
      }
      ts.forEachChild(node, visit)
    }
    for (const file of files(path.join(__dirname, '..', 'src'))) {
      const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind))
    }
    expect(under.size).toBeGreaterThan(6)
    for (const name of under) {
      const value = `21${N}sats`
      expect([name, holdPlacedInLine(`יש ${value} כאן`, `יש {{${name}}} כאן`, { [name]: value })]).toEqual([name, `יש ${held(value)} כאן`])
    }
  })
})

const COINS = [
  { id: 'EUR', symbol: '€', fractionSize: 2 },
  { id: 'CHF', symbol: 'CHF', fractionSize: 2 },
  { id: 'SAR', symbol: '.\u0631.\u0633', fractionSize: 2 },
  { id: 'AFN', symbol: '\u060B', fractionSize: 2 },
]

describe('A2, an amount of a currency is held as it was', () => {
  test.each(RTL)('in %s, in every line that takes one', async lng => {
    await i18n.changeLanguage(lng)
    configureFiatFormats(COINS as never, lng)
    const lines = LINES.filter(line => line.lng === lng && !isDataLine(line.key) && line.bare.length === 0 && !line.template.match(WITH_UNIT))
      .filter(({ asks }) => asks.some(ask => [...IN_VALUE, ...FIAT_ALONE].includes(ask)))
    expect(lines.length).toBeGreaterThan(80)
    for (const currency of ['USD', 'BRL', 'EUR', 'CHF', 'SAR', 'AFN']) {
      for (const line of lines) {
        for (const money of [formatFiat(48_628.89, currency), formatFiat(-21, currency)]) {
          const values = Object.fromEntries(line.asks.map(ask => [ask, [...IN_VALUE, ...FIAT_ALONE].includes(ask) ? money : 'Alice']))
          const loose = i18n.t(line.key, { ...values, applyPostProcessor: false })
          expect(i18n.t(line.key, values)).toBe(holdAmountsInLine(openLineRTL(loose, line.template), values))
        }
      }
    }
  })

  // The store writes its price for the phone or for its own country, whatever language the app is in.
  test.each(RTL)('in %s, a price the store wrote reads as the store shows it', async lng => {
    await i18n.changeLanguage(lng)
    for (const [key, ask] of [['store.namePrice', 'name'], ['useDomain.priceLine', 'domain']] as const) {
      for (const price of [`4,99${N}€`, `4,99${N}zł`, `4,99${N}CHF`, `1${N}234,50${N}€`]) {
        const line = i18n.t(key, { [ask]: 'Voltz', price })
        expect(count(line, held(price))).toBe(1)
        expect(count(line, '\u2068')).toBe(1)
      }
      for (const price of ['$4.99', `AED${N}4.99`]) {
        expect(i18n.t(key, { [ask]: 'Voltz', price })).not.toContain('\u2068')
      }
    }
  })
})

describe('A3, what leaves the app holds only what was written', () => {
  test('a line said by asData, and one on the list', async () => {
    for (const lng of RTL) {
      await i18n.changeLanguage(lng)
      const plain = asData(i18n.t.bind(i18n) as never)
      for (const line of LINES.filter(({ lng: of }) => of === lng)) {
        const values = valuesOf(line, `21${N}000`, '$WIF', '21 Club')
        expect(plain(line.key, values)).toBe(fill(line.template, values))
        if (isDataLine(line.key)) {
          expect(i18n.t(line.key, values)).toBe(fill(line.template, values))
        }
      }
    }
  })

  test.each(RTL)('the text of a receipt in sats, in %s', async lng => {
    await i18n.changeLanguage(lng)
    const t = i18n.t.bind(i18n) as never
    const at = 1_800_000_000
    const charge = newCharge('lnbc210n1invoice', 21_000, null, at * 1000)
    const paid = {
      direction: 'receive',
      completed: true,
      invoice: charge.invoice,
      amountSat: 21_001,
      paymentHash: 'ab'.repeat(32),
      preimage: null,
      madeAt: null,
    } as const
    const shop = { shopName: 'Voltz', shopLine: 'Rua 21' }
    const receipt = chargeReceiptFor(charge, paid, shop, t, { locale: lng, use24Hour: true, language: lng } as never)!
    const text = receiptText(receipt, asData(t))
    expect(text).toContain(`21${N}000${N}sats`)
    expect(text).toContain(`21${N}001${N}sats`)
    expect(text).not.toMatch(/[\u200E\u200F\u2066-\u2069]/)
  })
})

describe('A4, no other language changes', () => {
  test('each of its lines is its template and its values, byte for byte', () => {
    const others = LINES.filter(({ lng }) => !isRTL(lng))
    expect(new Set(others.map(({ lng }) => lng)).size).toBe(LANGUAGES.length - 3)
    for (const line of others) {
      for (const [figure, unit] of [[`21${N}000`, 'sats'], ['-0.05', 'C++']] as const) {
        const values = valuesOf(line, figure, unit, 'דנה')
        expect(i18n.t(line.key, { ...values, lng: line.lng })).toBe(fill(line.template, values))
      }
    }
  })
})

describe('A5, the line keeps its side', () => {
  test('a sentence runs from the right, and any other line as its values make it', () => {
    for (const line of LINES.filter(({ lng, key }) => RTL.includes(lng) && !isDataLine(key))) {
      for (const name of ['Alice', 'דנה', 'Voltz דנה', '21']) {
        const values = valuesOf(line, `21${N}000`, 'sats', name)
        const runs = NATIVE_LETTER.test(line.template) || opensRTL(fill(line.template, values))
        expect([line.key, opensRTL(i18n.t(line.key, { ...values, lng: line.lng }))]).toEqual([line.key, runs])
      }
    }
  })
})

describe('A6, a held line is read as if it had no marks', () => {
  const bare = (text: string) => text.replace(/[\u200E\u200F\u2066-\u2069]/g, '')

  test('Figure changes nothing in an amount it holds, and it is as wide as the line without them', () => {
    for (const line of sentences) {
      for (const [figure, unit] of [[`21${N}000`, 'sats'], ['0.05', '$WIF']] as const) {
        const said = i18n.t(line.key, { ...valuesOf(line, figure, unit), lng: line.lng })
        const amounts = said.match(/\u2068[^\u2069]*\u2069/g)!
        expect(amounts.length).toBeGreaterThan(0)
        expect(holdDirection(said).match(/\u2068[^\u2069]*\u2069/g)).toEqual(amounts)
        expect(textWidth(said, 21)).toBe(textWidth(bare(said), 21))
      }
    }
  })

  test('a line that ends before the amount breaks no word, and one that ends inside its digits breaks the same one', () => {
    const line = i18n.t('emergencyExit.fundBody', { amount: `21${N}000`, lng: 'he' })
    const at = line.indexOf('\u2068')
    expect(brokenWord(line, [line.slice(0, at), line.slice(at)])).toBeNull()
    const inside = brokenWord(line, [line.slice(0, at + 2), line.slice(at + 2)])
    const plain = bare(line)
    expect(plain.slice(at, at + 2)).toBe('21')
    const loose = brokenWord(plain, [plain.slice(0, at + 1), plain.slice(at + 1)])
    expect(loose?.word).toBe('21')
    expect(bare(inside!.word)).toBe(loose!.word)
  })
})
