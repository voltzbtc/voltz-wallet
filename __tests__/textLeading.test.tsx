import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Platform, StyleSheet, Text as NativeText, type TextStyle } from 'react-native'
import { AddressCard } from '../src/components/AddressCard'
import { Amount } from '../src/components/Amount'
import { PaperReceipt } from '../src/components/PaperReceipt'
import { ReceiptCard } from '../src/components/ReceiptCard'
import { FontScaleProvider, Text } from '../src/components/Text'
import { Txt, roles, type Role } from '../src/components/Txt'
import { textSizes } from '../src/textSize'
import { font } from '../src/theme'
import { TABLE_SCALES, tableAt, type TableScale } from './support/textSizeTables'
import { restoreWindow, setWindow } from './support/window'

// What the device draws with, moved by a test as the person moves the text size.
let mockDrawn: (() => number[]) | null = null
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockDrawn && { drawnSizes: mockDrawn }
  },
}))

let tree: ReactTestRenderer.ReactTestRenderer | null = null

function draw(node: React.JSX.Element): ReactTestRenderer.ReactTestInstance {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<FontScaleProvider>{node}</FontScaleProvider>)
  })
  return tree!.root
}

function textSize(scale: number, table: boolean): void {
  mockDrawn = table ? () => tableAt(scale as TableScale) : null
  setWindow(411, 891, scale)
}

const os = Platform.OS
beforeEach(() => {
  // The platform that has the table. A figure on iOS sits half a point under its line.
  Platform.OS = 'android'
  textSize(1, false)
})

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  mockDrawn = null
  Platform.OS = os
  restoreWindow()
})

const styleOf = (root: ReactTestRenderer.ReactTestInstance): TextStyle =>
  StyleSheet.flatten(root.findAllByType(NativeText)[0]!.props.style)

const LED = (Object.keys(roles) as Role[]).filter(role => 'lineHeight' in roles[role])

describe.each(TABLE_SCALES)('at %s on Android 14 or later', scale => {
  const sizes = textSizes(scale, tableAt(scale))

  test.each(LED)('%s keeps its lines as far apart for its type as at the default size', role => {
    textSize(scale, true)
    const { fontSize, lineHeight } = styleOf(draw(<Txt role={role}>words</Txt>))
    const written = roles[role] as { fontSize: number; lineHeight: number }
    expect(fontSize).toBe(written.fontSize)
    expect(sizes.drawn(lineHeight!) / sizes.drawn(fontSize!)).toBeCloseTo(written.lineHeight / written.fontSize, 6)
  })

  // The cap holds the type and never the leading, which the system grows in full.
  test.each([false, true])('under a cap too, whole words %s', whole => {
    textSize(scale, true)
    const cap = 1.2
    const { lineHeight } = styleOf(draw(<Txt role="body" wholeWords={whole} maxFontSizeMultiplier={cap}>words</Txt>))
    expect(sizes.drawn(lineHeight!) / sizes.drawn(font.size.base, cap)).toBeCloseTo(font.leading.base / font.size.base, 6)
  })

  test('a figure with a smaller unit takes the line of the figure', () => {
    textSize(scale, true)
    const { fontSize, lineHeight } = styleOf(draw(<Amount role="display" value="21" unit="sats" />))
    expect(fontSize).toBeLessThan(font.size.display)
    expect(sizes.drawn(lineHeight!) / sizes.drawn(font.size.display)).toBeCloseTo(font.leading.display / font.size.display, 6)
  })
})

test.each([false, true])('a text on the line of a larger one across from it takes that line, whole words %s', whole => {
  textSize(2, true)
  const across = styleOf(draw(<Txt role="body">price</Txt>))
  ReactTestRenderer.act(() => tree?.unmount())
  const borrowed = styleOf(
    draw(
      <Txt role="caption" wholeWords={whole} leadingOf={font.size.base} style={{ lineHeight: font.leading.base }}>
        24h
      </Txt>,
    ),
  )
  expect(borrowed.fontSize).toBe(font.size.sm)
  expect(borrowed.lineHeight).toBeCloseTo(across.lineHeight!, 6)
})

test.each([1, 1.3, 2, 3.12])('where one multiplier says it all a text keeps the style it was given, at %s', scale => {
  textSize(scale, false)
  const style = { fontSize: 16, lineHeight: 24 }
  expect(draw(<Text style={style}>words</Text>).findByType(NativeText).props.style).toBe(style)
})

describe('a cap where one multiplier says it all', () => {
  const capped = (whole: boolean) => (
    <Txt role="body" wholeWords={whole} maxFontSizeMultiplier={1.4}>
      words
    </Txt>
  )

  test.each([false, true])('holds the leading on Android as it holds the type, whole words %s', whole => {
    textSize(2, false)
    expect(styleOf(draw(capped(whole))).lineHeight! * 2).toBeCloseTo(font.leading.base * 1.4, 6)
  })

  test.each([false, true])('leaves it to iOS, which holds both, whole words %s', whole => {
    Platform.OS = 'ios'
    textSize(2, false)
    expect(styleOf(draw(capped(whole))).lineHeight).toBe(font.leading.base)
  })

  test('changes nothing at a text size under it', () => {
    textSize(1.3, false)
    expect(styleOf(draw(capped(false))).lineHeight).toBe(font.leading.base)
  })
})

test('a style with no leading is given none, and one that names no size has the default one', () => {
  textSize(2, true)
  expect(styleOf(draw(<Txt role="display">21</Txt>)).lineHeight).toBeUndefined()
  const sizes = textSizes(2, tableAt(2))
  const { lineHeight } = styleOf(draw(<Text style={{ lineHeight: 21 }}>words</Text>))
  expect(sizes.drawn(lineHeight!)).toBeCloseTo(sizes.drawn(14) * 1.5, 6)
})

test('a size chosen while the app is open is asked for again', () => {
  const root = draw(<Txt role="body">words</Txt>)
  expect(styleOf(root).lineHeight).toBe(font.leading.base)
  textSize(2, true)
  expect(textSizes(2, tableAt(2)).drawn(styleOf(root).lineHeight!)).toBeCloseTo(42, 6)
  textSize(1.3, true)
  expect(textSizes(1.3, tableAt(1.3)).drawn(styleOf(root).lineHeight!)).toBeCloseTo(20.2 * 1.5, 6)
  textSize(1, false)
  expect(styleOf(root).lineHeight).toBe(font.leading.base)
})

test('a native side that fails leaves the text as the multiplier has it', () => {
  textSize(2, false)
  mockDrawn = () => {
    throw new Error('no scale')
  }
  expect(styleOf(draw(<Txt role="body">words</Txt>)).lineHeight).toBe(font.leading.base)
})

describe('a label that keeps its words whole', () => {
  const broken = (root: ReactTestRenderer.ReactTestInstance, lines: string[]) =>
    ReactTestRenderer.act(() =>
      root.findByType(NativeText).props.onTextLayout({ nativeEvent: { lines: lines.map(text => ({ text })) } }),
    )

  test.each([16, 20, 28, 40])('comes down to its default size of %s and never under it', size => {
    textSize(2, true)
    const sizes = textSizes(2, tableAt(2))
    const root = draw(
      <Text wholeWords style={{ fontSize: size, lineHeight: size * 1.5 }}>
        Wiederherstellung
      </Text>,
    )
    broken(root, ['Wied', 'erherstellung'])
    const { fontSize, lineHeight } = styleOf(root)
    expect(sizes.drawn(fontSize!)).toBeCloseTo(size, 6)
    expect(sizes.drawn(lineHeight!)).toBeCloseTo(size * 1.5, 6)
  })
})

describe('what is made to be shared or printed does not follow the text size', () => {
  const view = {
    shop: 'Padaria 21',
    title: 'Payment receipt',
    amount: 'R$ 21,00',
    rows: [{ label: 'Amount in sats', value: '7 852 sats' }],
    ids: [],
    qr: null,
    footnote: 'Not a tax document.',
  }
  const drawn = (node: React.JSX.Element) => {
    draw(node)
    return JSON.stringify(tree!.toJSON())
  }

  test.each([
    ['the receipt on paper and in the PDF', <PaperReceipt view={view} width={384} mark="brand" label="receipt" />],
    ["the receipt's picture", <ReceiptCard view={view} width={340} label="receipt" />],
    ['the address card', <AddressCard address="alice@example.com" qrValue="alice@example.com" invite="Pay me" size={340} label="card" />],
  ])('%s', (_, node) => {
    const before = drawn(node as React.JSX.Element)
    ReactTestRenderer.act(() => tree?.unmount())
    textSize(2, true)
    expect(drawn(node as React.JSX.Element)).toBe(before)
  })
})
