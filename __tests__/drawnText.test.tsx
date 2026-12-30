import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Platform } from 'react-native'
import { getCurrencies } from 'react-native-localize'
import { Text as SvgText, TextPath, TSpan } from 'react-native-svg'
import i18n from '../src/i18n'
import { opensRTL } from '../src/i18n/direction'
import { isRTL, LANGUAGES } from '../src/i18n/languages'
import { AddressCard } from '../src/components/AddressCard'
import { DrawnText } from '../src/components/DrawnText'
import { PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import { ReceiptCard, type ReceiptCardView } from '../src/components/ReceiptCard'
import { configureFiatFormats, setLocalCurrency } from '../src/wallet/fiat'
import { newCharge } from '../src/wallet/merchant'
import {
  chargeReceiptFor,
  receiptIdLabel,
  receiptQrNote,
  receiptRowLabel,
  textWidth,
  type ReceiptIdKey,
  type ReceiptQrKind,
  type ReceiptRowKey,
} from '../src/wallet/receipt'
import { NO_RECEIPT_PREFS } from '../src/wallet/settings'

// The images the app hands out are drawn by react-native-svg, which places each letter by itself unless
// the line carries an `inlineSize`. The scripts whose letters join, reorder or stack come out wrong that
// way, and nothing but the picture shows it, so these hold the path every line takes.

const RLM = '\u200F'
const LRM = '\u200E'
const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
// Independent of the ranges DrawnText decides with. The baht sign is a Thai letter only by its script.
const SHAPED = /[\p{Script=Arabic}\p{Script=Devanagari}\p{M}]|(?!\u0E3F)\p{Script=Thai}/u

const ROWS: ReceiptRowKey[] = ['fee', 'madeOn', 'network', 'destination', 'output', 'amountInSats', 'received', 'priceUsed']
const IDS: ReceiptIdKey[] = ['preimage', 'paymentHash', 'txid', 'tokenTx', 'paymentId']
const NOTES: ReceiptQrKind[] = ['proof', 'mempool', 'sparkscan']

const t = (key: string, options?: Record<string, unknown>): string => i18n.t(key, options)

function viewIn(shop: string | null = null): ReceiptCardView {
  return {
    shop,
    title: t('receipt.counterTitle'),
    amount: '21\u00A0000 sats',
    rows: ROWS.map(key => ({ label: receiptRowLabel(key, t), value: 'seunome@usevoltz.app' })),
    ids: IDS.map(key => ({ label: receiptIdLabel(key, t), value: HASH })),
    qr: { payload: 'https://mempool.space/tx/21', level: 'M', note: receiptQrNote('proof', t) },
    compare: t('receipt.compare'),
    footnote: t('receipt.notTax'),
  }
}

// `follows` is the path the line is told to follow, which nothing in the drawing defines.
type Line = { text: string; props: Record<string, unknown>; inlineSize: number | undefined; follows: string | undefined }
type Inner = React.ReactElement<{ inlineSize?: number; href?: string; children: string | Inner }>

const trees: ReactTestRenderer.ReactTestRenderer[] = []

// Every line of text under `element`, however it is drawn.
function linesOf(element: React.ReactElement): Line[] {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element)
  })
  trees.push(tree)
  return tree.root.findAllByType(SvgText).map(node => {
    let inner: string | Inner = node.props.children
    let follows: string | undefined
    let inlineSize: number | undefined
    while (typeof inner !== 'string') {
      follows = inner.type === TextPath ? inner.props.href : follows
      inlineSize = inner.type === TSpan ? inner.props.inlineSize : inlineSize
      inner = inner.props.children
    }
    return { text: inner, props: node.props, inlineSize, follows }
  })
}

function speak(code: string): Promise<unknown> {
  jest.replaceProperty(I18nManager, 'isRTL', isRTL(code))
  return i18n.changeLanguage(code)
}

function on(os: 'android' | 'ios'): void {
  jest.replaceProperty(Platform, 'OS', os)
}

afterEach(() => {
  ReactTestRenderer.act(() => trees.splice(0).forEach(tree => tree.unmount()))
  jest.restoreAllMocks()
})

afterAll(() => i18n.changeLanguage('en-US'))

describe('the three cards, in every language', () => {
  const everywhere = (['android', 'ios'] as const).flatMap(os => LANGUAGES.map(({ code }) => [code, os] as const))

  test.each(everywhere)('%s goes whole to the platform where its letters need it, on %s', async (code, os) => {
    on(os)
    await speak(code)
    const view = viewIn()
    const lines = [
      ...linesOf(<ReceiptCard view={view} width={280} label="receipt" />),
      ...linesOf(<PaperReceipt view={view} width={384} mark="brand" label="receipt" />),
      ...linesOf(
        <AddressCard address="seunome@usevoltz.app" qrValue="LNURL1" invite={t('receive.lnShareInvite')} size={280} label="card" />,
      ),
    ]
    const shaped = lines.filter(line => SHAPED.test(line.text))
    expect(shaped.filter(line => line.inlineSize === undefined).map(line => line.text)).toEqual([])
    // Two titles, an invite, the notes and each label twice, so a card that stops drawing its labels
    // through here does not pass by drawing none.
    expect(shaped.length > 25).toBe(['ar', 'ur', 'hi', 'th'].includes(code))
    const whole = lines.filter(line => line.inlineSize !== undefined)
    expect(whole.filter(line => (line.follows === undefined) !== (os === 'ios')).map(line => line.text)).toEqual([])
    for (const line of shaped) {
      expect(line.inlineSize).toBeGreaterThan(textWidth(line.text, line.props.fontSize as number) * 1.4)
    }
  })

  test.each(LANGUAGES.map(language => language.code).filter(code => !['ja', 'zh', 'zh-TW'].includes(code)))(
    '%s breaks what the app says on paper at its spaces alone',
    async code => {
      await speak(code)
      for (const kind of NOTES) {
        const base = viewIn()
        const { lines } = paperReceiptLayout({ ...base, qr: { ...base.qr!, note: receiptQrNote(kind, t) } })
        const said = (part: string): string => lines.filter(line => line.part === part).map(line => line.text).join(' ')
        expect(said('title')).toBe(t('receipt.counterTitle'))
        expect(said('label')).toBe([...ROWS.map(key => receiptRowLabel(key, t)), ...IDS.map(key => receiptIdLabel(key, t))].join(' '))
        expect(said('note')).toBe(`${receiptQrNote(kind, t)} ${t('receipt.compare')}`)
        expect(said('footnote')).toBe(t('receipt.notTax'))
      }
    },
  )
})

describe('a line', () => {
  const draw = (props: Partial<React.ComponentProps<typeof DrawnText>> & { children: string }): Line =>
    linesOf(<DrawnText x={100} y={50} anchor="left" size={10} fill="#000" {...props} />)[0]!

  test.each(['android', 'ios'] as const)('of letters that stand apart is placed as it is, at its own edge, on %s', os => {
    on(os)
    for (const text of ['Fee', 'R$\u00A021,00', '7\u00A0852 sats', 'Ξενία Йод', 'Mạng', '受取済み', '결제', '₪21', '฿21.00', 'a@b.app']) {
      const line = draw({ children: text, anchor: 'right' })
      expect([line.text, line.inlineSize, line.props.x, line.props.textAnchor]).toEqual([text, undefined, 100, 'end'])
    }
  })

  test.each(['android', 'ios'] as const)('with a mark goes whole to the platform, on %s', os => {
    on(os)
    for (const text of ['cafe\u0301', 'שָׁלוֹם', 'शुल्क', 'ค่าธรรมเนียม', 'কফি']) {
      expect([text, draw({ children: text }).inlineSize]).toEqual([text, expect.any(Number)])
    }
  })

  test.each(['android', 'ios'] as const)('with an emoji among letters that stand apart keeps its drawing, on %s', os => {
    on(os)
    const texts = ['Pizza 🍕', '🍕', '☕️ Voltz', '❤️ 喫茶', '⏰ 24h →', 'Bar 1️⃣', 'Brasil 🇧🇷', '👨‍👩‍👧', 'Ok 👍🏽', 'Pub 🏴󠁧󠁢󠁥󠁮󠁧󠁿', '㊗ 開店', 'Кафе ⭐']
    for (const text of texts) {
      const kept = draw({ children: text, anchor: 'middle' })
      expect([kept.text, kept.inlineSize, kept.props.x, kept.props.textAnchor]).toEqual([text, undefined, 100, 'middle'])
    }
  })

  // Turned around with the letters on Android, the two halves of an emoji trade places and neither draws.
  test.each(['android', 'ios'] as const)('with an emoji goes whole to the platform where the line turns or its letters join, on %s', os => {
    on(os)
    for (const text of ['פיצה 🍕', 'مقهى ☕️', 'चाय 🍕', 'กาแฟ 🍕', 'cafe\u0301 ☕️', '\u2066R$\u2069 🍕']) {
      expect([text, draw({ children: text }).inlineSize]).toEqual([text, expect.any(Number)])
    }
    // The last line of a name that opened right to left.
    expect(draw({ children: 'Voltz 🥐', rtl: true }).inlineSize).toEqual(expect.any(Number))
  })

  // Android's library walks the letters of a line it hands to the platform too, and draws an emoji on the
  // way. Every such line follows a path that is not there, which ends the walk before it starts.
  test('handed to the platform on Android is told to follow a path that nothing defines', () => {
    on('android')
    for (const anchor of ['left', 'middle', 'right'] as const) {
      for (const text of ['चाय ☕️', 'مقهى 🍕', 'กาแฟ', 'الرسوم']) {
        const line = draw({ children: text, anchor })
        expect([text, line.inlineSize, line.follows]).toEqual([text, expect.any(Number), '#none'])
      }
    }
    on('ios')
    expect(draw({ children: 'चाय ☕️' }).follows).toBeUndefined()
  })

  // The two platforms part here. Android thickens bold Latin on its own layout, and orders these right
  // without it. iOS draws a line that carries a mark twice.
  test('of Hebrew letters or with a direction mark keeps its drawing on Android and goes whole on iOS', () => {
    for (const text of ['עמלה', `${RLM}21.00\u00A0₪`, '1 BTC = \u2066Rs\u00A021.00\u2069']) {
      on('android')
      const kept = draw({ children: text, anchor: 'right' })
      expect([kept.text, kept.inlineSize, kept.props.x, kept.props.textAnchor]).toEqual([text, undefined, 100, 'end'])
      on('ios')
      expect([text, draw({ children: text }).inlineSize]).toEqual([text, expect.any(Number)])
    }
  })

  test('told to read right to left says so to the letter by letter path too', () => {
    on('android')
    expect(draw({ children: 'QR עם הוכחה', rtl: true }).text).toBe(`${RLM}QR עם הוכחה`)
    expect(draw({ children: 'עם QR', rtl: true }).text).toBe('עם QR')
  })

  test.each([
    ['android', 'left', 'end'],
    ['android', 'right', 'start'],
    ['ios', 'left', 'start'],
    ['ios', 'right', 'end'],
  ] as const)('that reads right to left, on %s, stays at the %s edge', (os, anchor, textAnchor) => {
    on(os)
    const line = draw({ children: 'الرسوم', anchor })
    expect(line.text).toBe(`${RLM}الرسوم`)
    expect(line.props.textAnchor).toBe(textAnchor)
    expect(line.props.x).toBe(anchor === 'left' ? 100 : 100 - line.inlineSize!)
  })

  test('that reads left to right has its sides the same on both platforms', () => {
    for (const os of ['android', 'ios'] as const) {
      on(os)
      const line = draw({ children: 'शुल्क', anchor: 'right' })
      expect([line.text, line.props.textAnchor, line.props.x]).toEqual([`${LRM}शुल्क`, 'end', 100 - line.inlineSize!])
    }
  })

  test('held by its middle has the platform centre it there', () => {
    const line = draw({ children: 'الرسوم', anchor: 'middle' })
    expect([line.props.textAnchor, line.props.x]).toEqual(['middle', 100 - line.inlineSize! / 2])
  })
})

describe('the direction a line reads in', () => {
  test('is the language’s for what the app says, even opening with a Latin word', async () => {
    await speak('ur')
    const note = receiptQrNote('mempool', t)
    expect(note).toMatch(/^\u200FQR /)
    const view = viewIn()
    const lines = linesOf(<ReceiptCard view={{ ...view, qr: { ...view.qr!, note } }} width={280} label="receipt" />)
    expect(lines.map(line => line.text)).toContain(RLM + note)
    const invite = t('receive.lnShareInvite')
    const card = linesOf(<AddressCard address="seunome@usevoltz.app" qrValue="LNURL1" invite={invite} size={280} label="card" />)
    expect(card.map(line => line.text)).toEqual([RLM + invite, 'seunome@usevoltz.app'])
  })

  test('is the text’s own for a value, whatever the language', async () => {
    await speak('ar')
    const amount = `${RLM}21.00\u00A0ر.س`
    const lines = linesOf(<PaperReceipt view={{ ...viewIn(), amount }} width={384} mark="brand" label="receipt" />)
    expect(lines.map(line => line.text)).toContain(RLM + amount)
    expect(lines.filter(line => line.text === 'seunome@usevoltz.app')).toHaveLength(ROWS.length)
  })

  test('is one for every line of a name', () => {
    const shop = 'مقهى الحي القديم في الرياض Voltz Coffee Roasters'
    const lines = paperReceiptLayout(viewIn(shop)).lines.filter(line => line.part === 'shop')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map(line => line.rtl)).toEqual(lines.map(() => true))
    expect(lines.some(line => !opensRTL(line.text))).toBe(true)
  })

  // Loose, `03 123 4567` reads `4567 123 03` there.
  test('of the shop’s line is its own, with a phone in it held left to right', () => {
    const shopLine = (text: string) =>
      paperReceiptLayout({ ...viewIn(), shopLine: text }).lines.filter(line => line.part === 'shopLine')
    expect(shopLine('רחוב הרצל 21, 03 123 4567')).toMatchObject([
      { rtl: true, text: 'רחוב הרצל 21, \u206603 123 4567\u2069' },
    ])
    const long = shopLine('رقم 21، شارع الملك عبد العزيز، حي العليا، 011 212 3456')
    expect(long).toHaveLength(2)
    expect(long.map(line => [line.rtl, line.text])).toEqual([
      [true, expect.not.stringMatching(/[\u2066-\u2069]/)],
      [true, expect.stringMatching(/\u2066011 212 3456\u2069$/)],
    ])
    // In a line that reads left to right the groups stand in order.
    expect(shopLine('Herzl 21, 03 123 4567')).toMatchObject([{ rtl: false, text: 'Herzl 21, 03 123 4567' }])
  })

  test('follows the first strong letter, past figures, marks of width none and what an isolate holds', () => {
    for (const text of ['الرسوم', 'עמלה', '21 كافيه Voltz', `${RLM}21.00`, '\u2066US$\u2069 ر.س', '(אחים) Voltz']) {
      expect([text, opensRTL(text)]).toEqual([text, true])
    }
    for (const text of ['Voltz الرياض', '21 000', '', '٢١', '\u2067ر.س\u2069 Voltz', `${LRM}الرياض`, '1 BTC = \u2067ر.س\u2069']) {
      expect([text, opensRTL(text)]).toEqual([text, false])
    }
  })
})

// A figure with its marks made visible. `(` opens a piece held left to right and `{` one that takes the
// direction of its own first letter, `)` closes either, `<` is the right-to-left mark and `_` a no-break space.
const MARKS: Record<string, string> = { '\u2066': '(', '\u2068': '{', '\u2069': ')', [RLM]: '<', '\u00A0': '_' }
const spelled = (text: string): string => text.replace(/[\u2066\u2068\u2069\u200F\u00A0]/g, mark => MARKS[mark]!)

describe('a symbol that mixes letters and signs, on a charge’s receipt', () => {
  const COINS = [
    { id: 'USD', symbol: '$', fractionSize: 2 },
    { id: 'BRL', symbol: 'R$', fractionSize: 2 },
    { id: 'AUD', symbol: 'A$', fractionSize: 2 },
    { id: 'ILS', symbol: '₪', fractionSize: 2 },
    { id: 'SAR', symbol: 'ر.س', fractionSize: 2 },
  ]

  // Off a phone whose own currency is the dollar, USD is written US$ in every language.
  beforeEach(() => setLocalCurrency(['EUR']))
  afterEach(() => {
    setLocalCurrency(getCurrencies())
    configureFiatFormats([], 'en-US')
  })

  async function figures(code: string, currency: string): Promise<[string, string]> {
    await speak(code)
    configureFiatFormats(COINS, code)
    const charge = newCharge('lnbc21', 7852, { typed: '21.00', currency, rate: 267449 }, 0)
    const paid = { direction: 'receive', completed: true, invoice: 'lnbc21', amountSat: 7853, paymentHash: HASH, preimage: null, madeAt: null } as const
    const receipt = chargeReceiptFor(charge, paid, NO_RECEIPT_PREFS, t, { locale: code, use24Hour: true, language: code })!
    const view = { ...viewIn(), amount: receipt.amount, rows: receipt.rows.map(({ key, value }) => ({ label: receiptRowLabel(key, t), value })) }
    const drawn = linesOf(<PaperReceipt view={view} width={384} mark="brand" label="receipt" />).map(line => line.text)
    const price = receipt.rows.find(row => row.key === 'priceUsed')!.value
    // The amount is one line. A price too long for the paper breaks after the equals sign.
    expect(drawn.some(text => text.endsWith(receipt.amount))).toBe(true)
    expect(drawn.join(' ')).toContain(price)
    // Sats and a word beside figures hold together, and carry no mark.
    expect(receipt.rows.filter(row => row.key !== 'priceUsed').map(row => row.value).join()).not.toMatch(/[\u2066-\u2069]/)
    return [spelled(receipt.amount), spelled(price)]
  }

  // Where the figure reads right to left, the symbol after it is held whole, or `US$` reads `$US`.
  test.each([
    ['ar', 'USD', '<21.00_(US$)', '1_BTC = {<267,449.00_(US$))'],
    ['ar', 'BRL', '<21.00_(R$)', '1_BTC = {<267,449.00_(R$))'],
    ['ar', 'AUD', '<21.00_(A$)', '1_BTC = {<267,449.00_(A$))'],
    ['ar', 'SAR', '<21.00_ر.س', '1_BTC = {<267,449.00_ر.س)'],
    ['he', 'USD', '<21.00_<(US$)', '1_BTC = {<267,449.00_<(US$))'],
    ['he', 'BRL', '<21.00_<(R$)', '1_BTC = {<267,449.00_<(R$))'],
    ['he', 'AUD', '<21.00_<(A$)', '1_BTC = {<267,449.00_<(A$))'],
    ['he', 'ILS', '<21.00_<₪', '1_BTC = {<267,449.00_<₪)'],
    // Urdu writes the symbol first, so the figure opens and reads left to right, as `1 BTC` does.
    ['ur', 'USD', 'US$21.00', '1_BTC = (US$267,449.00)'],
    ['ur', 'BRL', 'R$21.00', '1_BTC = (R$267,449.00)'],
    ['ur', 'AUD', 'A$21.00', '1_BTC = (A$267,449.00)'],
    ['ur', 'ILS', '₪21.00', '1_BTC = ₪267,449.00'],
    ['pt-BR', 'USD', 'US$_21,00', '1_BTC = US$_267.449,00'],
    ['pt-BR', 'BRL', 'R$_21,00', '1_BTC = R$_267.449,00'],
    ['de', 'AUD', '21,00_A$', '1_BTC = 267.449,00_A$'],
  ])('%s, %s', async (code, currency, amount, price) => {
    expect(await figures(code, currency)).toEqual([amount, price])
  })
})
