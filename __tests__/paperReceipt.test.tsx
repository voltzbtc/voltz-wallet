import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager } from 'react-native'
import Svg, { G, Path, Text as SvgText } from 'react-native-svg'
import { PAPER_DOTS, PAPER_GAPS, PAPER_WIDTH, PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import type { ReceiptCardView } from '../src/components/ReceiptCard'
import { BOLT_D, LETTERS_D } from '../src/components/wordmark'
import { LANGUAGES } from '../src/i18n/languages'
import { font, palettes, rhythm, space } from '../src/theme'
import { textWidth } from '../src/wallet/receipt'
import { SHOP_LINE_MAX } from '../src/wallet/settings'
import { LINK } from './support/receiptProof'

// The receipt drawn for paper: one column on white, in black, with everything it states whole.

const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
const INNER = PAPER_WIDTH - space.md * 2

const VIEW: ReceiptCardView = {
  shop: 'Padaria 21',
  title: 'Payment receipt',
  amount: 'R$ 21,00',
  rows: [
    { label: 'Amount in sats', value: '7 852 sats' },
    { label: 'Bitcoin price used', value: '1 BTC = R$ 267.449,00' },
  ],
  ids: [{ label: 'Payment hash', value: HASH }],
  qr: null,
  footnote: 'Not a tax document.',
}

const texts = (view: ReceiptCardView, part: string): string[] =>
  paperReceiptLayout(view)
    .lines.filter(line => line.part === part)
    .map(line => line.text)

let tree: ReactTestRenderer.ReactTestRenderer | null = null

function draw(props: Partial<React.ComponentProps<typeof PaperReceipt>> = {}): ReactTestRenderer.ReactTestInstance {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<PaperReceipt view={VIEW} width={PAPER_WIDTH} mark="brand" label="receipt" {...props} />)
  })
  return tree!.root
}

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  jest.restoreAllMocks()
})

describe('what it states', () => {
  test('the parts in order, from the shop’s name to the line that closes it', () => {
    const { lines } = paperReceiptLayout(VIEW)
    expect(lines.map(line => line.part)).toEqual([
      'shop', 'title', 'amount', 'label', 'value', 'label', 'value', 'label', 'id', 'id', 'id', 'footnote',
    ])
    for (let at = 1; at < lines.length; at += 1) {
      expect(lines[at]!.top).toBeGreaterThan(lines[at - 1]!.top)
    }
  })

  test('the payment hash in full over three lines', () => {
    expect(texts(VIEW, 'id')).toHaveLength(3)
    expect(texts(VIEW, 'id').join('')).toBe(HASH)
  })

  test('no line for a shop with no name, nor for a missing footnote', () => {
    const bare = { ...VIEW, shop: null, footnote: null }
    expect(texts(bare, 'shop')).toEqual([])
    expect(texts(bare, 'footnote')).toEqual([])
    expect(paperReceiptLayout(bare).height).toBeLessThan(paperReceiptLayout(VIEW).height)
  })

  test('a long name wraps at its spaces and none of it is cut', () => {
    const shop = 'Padaria e Confeitaria Nossa Senhora do Ó'
    const lines = texts({ ...VIEW, shop }, 'shop')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join(' ')).toBe(shop)
    for (const line of lines) {
      expect(textWidth(line, font.size.xxl)).toBeLessThanOrEqual(INNER)
    }
  })

  test('the shop’s line stands close under its name, and where the name would be without one', () => {
    const shopLine = 'Rua das Laranjeiras, 21'
    const [name, line, title] = paperReceiptLayout({ ...VIEW, shopLine }).lines
    expect(line).toMatchObject({ part: 'shopLine', text: shopLine, size: font.size.xl })
    expect(line!.top - name!.top).toBe(font.leading.xxl + space.xs)
    expect(title!.top - line!.top).toBe(font.leading.xxl + space.sm)
    const [alone, next] = paperReceiptLayout({ ...VIEW, shop: null, shopLine }).lines
    expect(alone).toMatchObject({ part: 'shopLine', text: shopLine, top: name!.top })
    expect(next!.part).toBe('title')
    const root = draw({ view: { ...VIEW, shopLine } })
    const [drawn] = root.findAll(node => node.type === SvgText && node.props.testID === 'paper-receipt-shopLine')
    expect(drawn!.props).toMatchObject({ x: PAPER_WIDTH / 2, textAnchor: 'middle', fontSize: font.size.xl })
  })

  test('no shop’s line leaves the paper as it is', () => {
    expect(paperReceiptLayout({ ...VIEW, shopLine: null })).toEqual(paperReceiptLayout(VIEW))
  })

  // Each of SHOP_LINE_MAX characters or a few less, and too wide for two lines at the line's own size.
  test.each([
    'Rua das Laranjeiras, 2100, loja 21, Vila Madalena, São Paulo',
    'AV. DAS NACOES UNIDAS, 21000, LOJA 21, VILA OLIMPIA, SP',
    'улица Большая Никитская, дом 21, строение 2, офис 21, Москва',
    'Friedrich-Wilhelm-Straße 21, 10117 Berlin, +49 30 2121212121',
    '東京都渋谷区神南一丁目二十一番地二十一号珈琲焙煎所ビル二階二十一号室電話〇三',
  ])('the shop’s line takes two lines and none of it is cut: %s', shopLine => {
    expect(Array.from(shopLine).length).toBeLessThanOrEqual(SHOP_LINE_MAX)
    const lines = paperReceiptLayout({ ...VIEW, shopLine }).lines.filter(line => line.part === 'shopLine')
    expect(lines).toHaveLength(2)
    expect(lines[0]!.size).toBeLessThan(font.size.xl)
    expect(lines.map(line => line.text).join('').replaceAll(' ', '')).toBe(shopLine.replaceAll(' ', ''))
    for (const { text, size } of lines) {
      expect(size).toBeGreaterThanOrEqual(font.size.base)
      expect(textWidth(text, size)).toBeLessThanOrEqual(INNER)
    }
  })

  // Half of a phone on each line reads as no phone.
  test.each([
    ['Rua das Laranjeiras, 21, (21) 92121-2121', ['(21) 92121-2121']],
    ['Rua das Laranjeiras 21 (21) 92121-2121', ['(21) 92121-2121']],
    ['Mercearia Laranjeiras, loja 21 · (11) 2121-2121', ['(11) 2121-2121']],
    ['Friedrich-Wilhelm-Straße 21, 10117 Berlin, +49 30 2121212121', ['+49 30 2121212121']],
    ['רחוב דיזנגוף 121, תל אביב, 03 123 4567', ['03 123 4567']],
    ['(11) 2121-2121 / (11) 92121-2121', ['(11) 2121-2121', '(11) 92121-2121']],
    ['(11) 92121-2121/(11) 92121-2122', ['(11) 92121-2121', '(11) 92121-2122']],
    ['(212) 212-1212 / (212) 212-1213', ['(212) 212-1212', '(212) 212-1213']],
    ['01 21 21 21 21 / 06 21 21 21 21', ['01 21 21 21 21', '06 21 21 21 21']],
    ['טל 03 212 1212 / 052 212 1212 / 054 212 1212', ['03 212 1212', '052 212 1212', '054 212 1212']],
  ])('each phone in the shop’s line is whole on one line of the paper: %s', (shopLine, phones) => {
    const drawnLines = paperReceiptLayout({ ...VIEW, shopLine })
      .lines.filter(line => line.part === 'shopLine')
      .map(line => line.text)
    expect(drawnLines).toHaveLength(2)
    for (const phone of phones) {
      expect(drawnLines.filter(text => text.includes(phone))).toHaveLength(1)
    }
    expect(drawnLines.every(text => text === text.trim() && !text.includes('\u00A0'))).toBe(true)
  })

  // Phones with only a space between them are joined as one, which fits at a smaller size.
  test('a size at which the phones fit whole comes before one that breaks them', () => {
    const shopLine = '03 212 1212 052 212 1212 054 212 1212'
    const drawnLines = paperReceiptLayout({ ...VIEW, shopLine }).lines.filter(line => line.part === 'shopLine')
    expect(textWidth(shopLine, font.size.xl)).toBeGreaterThan(INNER)
    expect(drawnLines.map(line => line.text)).toEqual([shopLine])
  })

  test('a phone too wide for the paper at every size breaks between its groups', () => {
    const shopLine = `(${'2'.repeat(12)}) ${'21'.repeat(9)} ${'12'.repeat(9)}`
    const drawnLines = paperReceiptLayout({ ...VIEW, shopLine })
      .lines.filter(line => line.part === 'shopLine')
      .map(line => line.text)
    expect(drawnLines.join(' ')).toBe(shopLine)
  })

  test('a shop’s line too wide for two lines at any size takes as many as it needs, whole', () => {
    const shopLine = '京'.repeat(SHOP_LINE_MAX)
    const lines = paperReceiptLayout({ ...VIEW, shopLine }).lines.filter(line => line.part === 'shopLine')
    expect(lines.map(line => line.text).join('')).toBe(shopLine)
    expect(lines).toHaveLength(3)
    // Two lines of 22 at the least size, so three, and at the largest size that takes three.
    expect(lines[0]!.size).toBe(18)
  })

  test('a name of joined emoji wraps between them, none of them split', () => {
    const couple = '👨\u200D👩'
    const lines = texts({ ...VIEW, shop: couple.repeat(40) }, 'shop')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map(line => line.replaceAll(couple, ''))).toEqual(lines.map(() => ''))
  })

  test('a name written without spaces wraps between letters, each kept with its marks', () => {
    const japanese = '東京都渋谷区神南一丁目二十一番地珈琲焙煎所'
    const lines = texts({ ...VIEW, shop: japanese }, 'shop')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe(japanese)
    // Every second character is a mark, so a line filled to the last character would end between the two.
    const thai = 'กิ'.repeat(40)
    const thaiLines = texts({ ...VIEW, shop: thai }, 'shop')
    expect(thaiLines.length).toBeGreaterThan(1)
    expect(thaiLines.join('')).toBe(thai)
    for (const line of thaiLines) {
      expect(line).not.toMatch(/^\p{M}/u)
    }
  })

  test('the largest figure a currency writes stays whole, at a smaller size', () => {
    const amount = 'IDR 1.700.000.000,00'
    const [line] = paperReceiptLayout({ ...VIEW, amount }).lines.filter(entry => entry.part === 'amount')
    expect(line!.text).toBe(amount)
    expect(line!.size).toBeLessThan(font.size.display)
    expect(textWidth(line!.text, line!.size)).toBeLessThanOrEqual(INNER)
  })
})

// A row's value states where the money went, so a line that ends inside the ending of an address would read as
// another address.
describe('a value too wide for the paper', () => {
  const drawn = (value: string): { size: number; text: string }[] =>
    paperReceiptLayout({ ...VIEW, rows: [{ label: 'Destination', value }] })
      .lines.filter(line => line.part === 'value')
      .map(({ size, text }) => ({ size, text }))

  function whole(value: string): { sizes: number[]; lines: string[] } {
    const lines = drawn(value)
    expect(lines.map(line => line.text).join('')).toBe(value)
    for (const { text, size } of lines) {
      expect([text, textWidth(text, size) <= INNER]).toEqual([text, true])
      // Never under the identifiers, the smallest text of the paper.
      expect(size).toBeGreaterThanOrEqual(font.size.xl)
    }
    return { sizes: [...new Set(lines.map(line => line.size))], lines: lines.map(line => line.text) }
  }

  test('keeps its size and its line when it fits', () => {
    expect(whole('seunome@usevoltz.app')).toEqual({ sizes: [font.size.xxl], lines: ['seunome@usevoltz.app'] })
  })

  test('shrinks on one line when it is a little too wide, and is drawn at that size', () => {
    const address = 'mellowpanda55@usevoltz.app'
    expect(textWidth(address, font.size.xxl)).toBeGreaterThan(INNER)
    const { sizes, lines } = whole(address)
    expect(lines).toEqual([address])
    // The largest size at which it fits.
    expect(textWidth(address, sizes[0]! + 1)).toBeGreaterThan(INNER)
    const view = { ...VIEW, rows: [{ label: 'Destination', value: address }] }
    const [text] = draw({ view }).findAll(node => node.type === SvgText && node.props.testID === 'paper-receipt-value')
    expect(text!.props.fontSize).toBe(sizes[0])
  })

  test.each([
    ['umnomebemlonguinho@usevoltz.app', ['umnomebemlonguinho@', 'usevoltz.app']],
    ['umnomebemcomprido@restaurantedobairro.com.br', ['umnomebemcomprido@', 'restaurantedobairro.com.br']],
    // Its name fits a line of its own only at a smaller size.
    ['nomebemcompridodeverdade@restaurante.com.br', ['nomebemcompridodeverdade@', 'restaurante.com.br']],
    ['caixa@umrestaurantemuitocomprido.bairro.com.br', ['caixa@', 'umrestaurantemuitocomprido.', 'bairro.com.br']],
  ])('%s breaks after its marks, with each part whole', (address, lines) => {
    expect(whole(address).lines).toEqual(lines)
  })

  test('a part wider than the paper breaks between letters, and the parts after it stay whole', () => {
    const { lines } = whole(`${'nome'.repeat(12)}@usevoltz.app`)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.at(-1)).toMatch(/usevoltz\.app$/)
  })

  test('one with no mark, as an invoice or an on-chain address is, fills as many lines as it needs', () => {
    const invoice = `lnbc210u1p${'q7'.repeat(150)}`
    expect(whole(invoice).lines.length).toBeGreaterThan(5)
    const taproot = 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'
    // A smaller size would take three lines too.
    expect(whole(taproot)).toMatchObject({ sizes: [font.size.xxl], lines: { length: 3 } })
  })

  test('of several words wraps at its spaces and keeps its size', () => {
    const lines = drawn('1\u00a0BTC = IDR\u00a01.700.000.000,00')
    expect(lines).toEqual([
      { size: font.size.xxl, text: '1\u00a0BTC =' },
      { size: font.size.xxl, text: 'IDR\u00a01.700.000.000,00' },
    ])
  })

  test('a name of one word over it keeps the size and the breaks of a name', () => {
    const shop = 'www.padariadonamariadobairro.com.br'
    const lines = paperReceiptLayout({ ...VIEW, shop }).lines.filter(line => line.part === 'shop')
    expect(lines.map(line => line.text)).toEqual(['www.padariadonamariadobai', 'rro.com.br'])
    expect(lines.map(line => line.size)).toEqual([font.size.xxl, font.size.xxl])
  })
})

describe('how it is laid out', () => {
  test('takes each space from space or rhythm, and draws the parts that far apart', () => {
    const tokens = new Set<number>([...Object.values(space), ...Object.values(rhythm)])
    for (const [name, value] of Object.entries(PAPER_GAPS)) {
      expect([name, tokens.has(value)]).toEqual([name, true])
    }
    const { lines, markTop, height } = paperReceiptLayout(VIEW)
    expect(markTop).toBe(space.xl)
    const [shop, title, amount, label, value, next] = lines
    expect(title!.top - shop!.top).toBe(font.leading.xxl + space.sm)
    expect(amount!.top - title!.top).toBe(font.leading.xxl + space.sm)
    expect(label!.top - amount!.top).toBe(font.leading.display + rhythm.titleToContent)
    expect(value!.top - label!.top).toBe(font.leading.xxl + space.xs)
    expect(next!.top - value!.top).toBe(font.leading.xxl + space.md)
    expect(height - lines[lines.length - 1]!.top).toBe(font.leading.xxl + space.xl)
  })

  test('is one layout for both papers, scaled to the width', () => {
    expect(PAPER_DOTS).toEqual({ 58: 384, 80: 576 })
    const { height } = paperReceiptLayout(VIEW)
    for (const width of Object.values(PAPER_DOTS)) {
      const svg = draw({ width }).findByType(Svg)
      expect(svg.props.viewBox).toBe(`0 0 384 ${height}`)
      expect(svg.props.width).toBe(width)
      expect(svg.props.height).toBe((width * height) / 384)
    }
  })

  test('starts its lines at the right edge in a right to left language', () => {
    const value = (): { x: number; textAnchor: string } =>
      draw().findAll(node => node.type === SvgText && node.props.testID === 'paper-receipt-value')[0]!.props as never
    expect(value()).toMatchObject({ x: space.md, textAnchor: 'start' })
    jest.replaceProperty(I18nManager, 'isRTL', true)
    expect(value()).toMatchObject({ x: PAPER_WIDTH - space.md, textAnchor: 'end' })
  })

  test('a QR takes whole dots for each module, over the line that says what it holds', () => {
    const qr = { payload: LINK, level: 'L' as const, note: 'Scan to check the proof.' }
    const layout = paperReceiptLayout({ ...VIEW, qr })
    // 65 modules of five dots.
    expect(layout.qr!.side).toBe(325)
    const note = layout.lines.find(line => line.part === 'note')!
    expect(note.top).toBe(layout.qr!.top + layout.qr!.side + space.xl)
    expect(draw({ view: { ...VIEW, qr } }).findAllByProps({ testID: 'paper-receipt-qr' }).length).toBeGreaterThan(0)
    expect(draw().findAllByProps({ testID: 'paper-receipt-qr' })).toEqual([])
  })

  // The width a sentence is taken to have is over what is drawn, so at its full size its last word can fall alone
  // on a second line.
  test.each(LANGUAGES.map(({ code }) => code))('%s keeps the line under the QR to one line', code => {
    const note: string = require(`../src/i18n/locales/${code}.json`).receipt.qrProof
    const view = { ...VIEW, qr: { payload: LINK, level: 'L' as const, note } }
    const lines = paperReceiptLayout(view).lines.filter(line => line.part === 'note')
    expect(lines.map(line => line.text).join(' ')).toBe(note)
    const [{ size }] = lines
    expect(lines).toHaveLength(1)
    // The largest size at which it fits.
    expect(textWidth(note, size)).toBeLessThanOrEqual(INNER)
    expect(size === font.size.xl || textWidth(note, size + 1) > INNER).toBe(true)
    const [drawn] = draw({ view }).findAll(node => node.type === SvgText && node.props.testID === 'paper-receipt-note')
    expect(drawn!.props.fontSize).toBe(size)
  })

  test('a line under the QR too long for one line at every size keeps the size of the lines around it', () => {
    const note = 'Scan to open the page that checks this proof here.'
    expect(textWidth(note, font.size.base)).toBeGreaterThan(INNER)
    const lines = paperReceiptLayout({ ...VIEW, qr: { payload: LINK, level: 'L', note } }).lines.filter(
      line => line.part === 'note',
    )
    expect(lines.map(line => line.size)).toEqual([font.size.xl, font.size.xl])
    expect(lines.map(line => line.text).join(' ')).toBe(note)
  })

  test('what the customer compares stands under the QR’s line, and where the QR would be without one', () => {
    const qr = { payload: LINK, level: 'L' as const, note: 'Scan to check the proof.' }
    const compare = 'Check the preimage and the amount in sats in your wallet.'
    const layout = paperReceiptLayout({ ...VIEW, qr, compare })
    const [scan, ...asked] = layout.lines.filter(line => line.part === 'note')
    expect(scan!.text).toBe(qr.note)
    expect(asked.map(line => line.text).join(' ')).toBe(compare)
    expect(asked[0]!.top - scan!.top).toBe(font.leading.xxl + space.md)
    expect(layout.lines.at(-1)!.top - asked.at(-1)!.top).toBe(font.leading.xxl + rhythm.titleToContent)
    const bare = paperReceiptLayout({ ...VIEW, compare }).lines
    const [first] = bare.filter(line => line.part === 'note')
    const above = bare.filter(line => line.part === 'id').at(-1)!
    expect(first!.top - above.top).toBe(font.leading.xxl + rhythm.titleToContent)
  })

  // An odd side has no whole middle, and a code that starts on half a dot prints with its edges uneven.
  test('a QR starts on a whole dot, with four modules of white on every side', () => {
    const qr = { payload: LINK, level: 'L' as const, note: 'Scan to check the proof.' }
    const view = { ...VIEW, qr }
    const { lines, qr: at } = paperReceiptLayout(view)
    const root = draw({ view })
    const code = root.findAllByProps({ testID: 'paper-receipt-qr' })[0]!
    const box = root.findAll(node => node.type === G && node.findAll(inner => inner === code).length > 0).at(-1)!
    expect(box.props.transform).toBe(`translate(29 ${at!.top})`)
    expect(Number.isInteger(at!.top)).toBe(true)
    const quiet = 4 * (at!.side / 65)
    const above = lines.filter(line => line.part === 'id').at(-1)!
    const note = lines.find(line => line.part === 'note')!
    for (const white of [29, PAPER_WIDTH - 29 - at!.side, at!.top - above.top - font.leading.xxl, note.top - at!.top - at!.side]) {
      expect(white).toBeGreaterThanOrEqual(quiet)
    }
  })
})

// A thermal head has one ink, so nothing between black and white reaches the paper. The wordmark is the
// brand's orange on an image and black only on printed paper.
describe('its colours', () => {
  const fills = (root: ReactTestRenderer.ReactTestInstance): string[] => [
    ...new Set(root.findAll(node => typeof node.props.fill === 'string').map(node => node.props.fill as string)),
  ]
  const markFills = (root: ReactTestRenderer.ReactTestInstance): string[] =>
    root
      .findAll(node => node.type === Path && (node.props.d === LETTERS_D || node.props.d === BOLT_D))
      .map(node => node.props.fill as string)

  test('orange wordmark on an image, black text on white', () => {
    const root = draw({ mark: 'brand' })
    expect(markFills(root)).toEqual([palettes.light.primary, palettes.light.primary])
    expect(fills(root).sort()).toEqual(['#000000', '#ffffff', palettes.light.primary].sort())
  })

  test('black and white alone on printed paper', () => {
    const root = draw({ mark: 'ink' })
    expect(markFills(root)).toEqual(['#000000', '#000000'])
    expect(fills(root).sort()).toEqual(['#000000', '#ffffff'])
  })
})
