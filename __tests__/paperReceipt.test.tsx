import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager } from 'react-native'
import Svg, { Path, Text as SvgText } from 'react-native-svg'
import { PAPER_DOTS, PAPER_GAPS, PAPER_WIDTH, PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import type { ReceiptCardView } from '../src/components/ReceiptCard'
import { BOLT_D, LETTERS_D } from '../src/components/wordmark'
import { font, palettes, rhythm, space } from '../src/theme'
import { textWidth } from '../src/wallet/receipt'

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
    const qr = { payload: `Invoice: lnbc21${'0'.repeat(300)}`, level: 'L' as const, note: 'The QR holds the invoice.' }
    const layout = paperReceiptLayout({ ...VIEW, qr })
    expect(layout.qr!.side).toBeLessThanOrEqual(INNER)
    expect(layout.qr!.side).toBeGreaterThan(INNER / 2)
    expect(Number.isInteger(layout.qr!.side)).toBe(true)
    const note = layout.lines.find(line => line.part === 'note')!
    expect(note.top).toBe(layout.qr!.top + layout.qr!.side + space.sm)
    expect(draw({ view: { ...VIEW, qr } }).findAllByProps({ testID: 'paper-receipt-qr' }).length).toBeGreaterThan(0)
    expect(draw().findAllByProps({ testID: 'paper-receipt-qr' })).toEqual([])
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
