import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet } from 'react-native'
import { AMOUNT_KEYPAD } from '../src/components/AmountKeypad'
import { assetRowHeight } from '../src/components/assetRowHeight'
import { ChargeCardLine } from '../src/components/ChargeCardLine'
import { Field } from '../src/components/Field'
import { priceCardHeight } from '../src/components/PriceCard'
import { priceStripHeight } from '../src/components/PriceStrip'
import { indexFloor } from '../src/components/SeedWordGrid'
import { Skeleton } from '../src/components/Skeleton'
import { FontScaleProvider, TextInput, useProvidedSizes, useTextSizes } from '../src/components/Text'
import { walletCardHeight } from '../src/components/walletCardHeight'
import { WalletRowsSkeleton } from '../src/components/WalletRowsSkeleton'
import {
  amountLayout,
  confirm,
  figureBox,
  figureCap,
  largeShares,
  line,
  selector,
  type AmountLines,
} from '../src/hooks/useAmountLayout'
import { amountStart, chargeLayout, codeLeast, saidHeight, stepStart } from '../src/hooks/useChargeLayout'
import { pinLayout } from '../src/hooks/usePinLayout'
import { useSideBySide } from '../src/hooks/useSideBySide'
import { panes, windowLayout } from '../src/hooks/useWindowLayout'
import { tabBarHeight } from '../src/navigation/HomeTabs'
import { textSizes, type TextSizes } from '../src/textSize'
import { font, layout, textScale } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'
import { tableAt, type TableScale } from './support/textSizeTables'

// The room each layout holds for its texts, under the tables of Android 14 and later. Every figure here is
// worked out by hand from what the system draws, so a layout is never compared with itself.

let mockDrawn: (() => number[]) | null = null
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockDrawn && { drawnSizes: mockDrawn }
  },
}))

type Hand = {
  // The points 14, 16, 18 and 40 are drawn at.
  sm: number
  base: number
  lg: number
  display: number
  // A line of 11 on 16, 14 on 20, 16 on 24, 18 on 24, 24 on 28 and 40 on 48, each leading times drawn over size.
  lines: { xs: number; sm: number; base: number; lg: number; xxl: number; display: number }
  // The selector's 24 of padding and the action's 28 over 1.2 times their type, or their floors of 48 and 52.
  selector: number
  confirm: number
}

const HANDS: [TableScale, Hand][] = [
  [1.15, {
    sm: 16.4, base: 18.1, lg: 19.8, display: 40,
    lines: { xs: 18.4, sm: 23.43, base: 27.15, lg: 26.4, xxl: 29.4, display: 48 },
    selector: 48, confirm: 52,
  }],
  [1.3, {
    sm: 18.8, base: 20.2, lg: 21.6, display: 40,
    lines: { xs: 20.8, sm: 26.86, base: 30.3, lg: 28.8, xxl: 30.8, display: 48 },
    selector: 48, confirm: 52.24,
  }],
  [1.5, {
    sm: 22, base: 23, lg: 24, display: 40,
    lines: { xs: 24, sm: 31.43, base: 34.5, lg: 32, xxl: 32.67, display: 48 },
    selector: 50.4, confirm: 55.6,
  }],
  [2, {
    sm: 26, base: 28, lg: 30, display: 46.86,
    lines: { xs: 32, sm: 37.14, base: 42, lg: 40, xxl: 42, display: 56.23 },
    selector: 55.2, confirm: 61.6,
  }],
]

const within = (found: number, byHand: number): void => {
  expect(Math.abs(found - byHand)).toBeLessThanOrEqual(1)
}

const FULL: AmountLines = { units: true, kinds: false, limits: true, available: true, useAll: true, note: true }
const NONE: AmountLines = { units: false, kinds: false, limits: false, available: false, useAll: false, note: false }

type Window = Record<'width' | 'height' | 'top' | 'bottom', number>
const largeIn = (usable: number, sizes: TextSizes) =>
  Math.min(usable, layout.column) / sizes.growth(font.size.base) < textScale.sideBySideFrom
const amountIn = ({ width, height, top, bottom }: Window, sizes: TextSizes, lines: AmountLines) =>
  amountLayout({ height, top, bottom, usable: width, sizes, large: largeIn(width, sizes), lines })
const chargeIn = ({ width, height, top, bottom }: Window, sizes: TextSizes) =>
  chargeLayout({
    page: windowLayout({ width, height }, { left: 0, right: 0 }, false),
    top,
    bottom,
    sizes,
    large: largeIn(width, sizes),
  })

describe.each(HANDS)('at %s from Android 14', (scale, hand) => {
  const sizes = textSizes(scale, tableAt(scale))
  const { lines } = hand

  test('the tables draw what the hand counts from', () => {
    expect(sizes.drawn(font.size.sm)).toBeCloseTo(hand.sm, 1)
    expect(sizes.drawn(font.size.base)).toBeCloseTo(hand.base, 1)
    expect(sizes.drawn(font.size.lg)).toBeCloseTo(hand.lg, 1)
    expect(sizes.drawn(font.size.display)).toBeCloseTo(hand.display, 1)
  })

  test('a line, a selector, Confirm and a figure', () => {
    within(line(sizes), lines.sm)
    within(selector(sizes), hand.selector)
    within(confirm(sizes), hand.confirm)
    within(figureBox(sizes), lines.display)
  })

  test('the rows of the lists and the numbers of the words', () => {
    // 28 of padding and gap over two lines of the name and one of the figure.
    within(assetRowHeight(false, sizes), 28 + 3 * lines.base)
    expect(assetRowHeight(true, sizes)).toBe(60)
    // 24 round one line of the name and one of the id.
    within(walletCardHeight(sizes), 24 + lines.base + lines.sm)
    within(indexFloor(sizes), (24 * hand.sm) / 14)
    within(indexFloor(sizes, 1), 24)
  })

  test('the price, on its card and on its band', () => {
    // Each line on a whole pixel, as the platform rounds it up. The card has 32 of padding, the price a 4 under
    // its label, a chart of 132 with 8 on each side, and the periods' track.
    const [sm, base, lg, xxl] = [lines.sm, lines.base, lines.lg, lines.xxl].map(Math.ceil) as [number, number, number, number]
    const track = Math.max(48, 24 + Math.ceil(1.2 * hand.sm))
    expect(priceCardHeight(sizes, true)).toBe(32 + sm + 4 + xxl + 148 + track)
    expect(priceCardHeight(sizes, false)).toBe(32 + 2 * sm + 4 + xxl + 4 + base + 148 + track)
    expect(priceStripHeight(sizes, true)).toBe(16 + lg + base)
    expect(priceStripHeight(sizes, false)).toBe(16 + 2 * lg + 4 + base)
  })

  test('the tab bar grows by its labels', () => {
    within(tabBarHeight(24, sizes, 'android'), 49 + 24 + (lines.xs - 16))
    expect(tabBarHeight(24, sizes, 'ios')).toBe(49 + 24)
  })

  test("the PIN's error stands in two lines of its own", () => {
    const { error } = pinLayout({ height: 780, covered: 48, usable: 360, sizes, title: 24 })
    within(error, 2 * lines.sm)
  })

  test("what a step of a charge says under its figure", () => {
    within(saidHeight({ sizes }, { money: true }), 4 + lines.sm)
    within(saidHeight({ sizes }, { money: true, waiting: true }), 4 + lines.sm + 12 + lines.sm + 8 + lines.sm)
    within(saidHeight({ sizes }, { money: false, notice: true }), 4 + 32 + lines.sm)
  })

  test('the room over Confirm holds the error that comes to it', () => {
    within(largeShares({ height: 1100 }, sizes, 48).overConfirm, lines.sm + 16)
  })
})

// Every window from a split one to a tablet. The figure is money, so what it stands in is either its whole line,
// with its unit whole beside it, or a box its type is capped to.
test('no figure of money is taller than its box in any form, and no key or Confirm is under its size', () => {
  const forms: Record<string, number> = {}
  for (const [scale, hand] of HANDS) {
    const sizes = textSizes(scale, tableAt(scale))
    const whole = hand.lines.display
    // What the figure takes at the cap its box gives it, and the unit beside it at the same one.
    const holds = (box: number) => {
      const cap = figureCap(box, sizes)
      const takes = 48 * Math.min(hand.display / 40, cap)
      return {
        box: box >= 48 && box <= whole + 0.01,
        figure: takes <= box + 0.01,
        unit: box < whole - 0.01 || Math.abs(sizes.drawn(font.size.lg, cap) - hand.lg) < 0.05,
      }
    }
    const kept = { box: true, figure: true, unit: true }
    for (let width = 320; width <= 1300; width += 49) {
      for (let height = 300; height <= 1300; height += 23) {
        for (const [top, bottom] of [[24, 48], [47, 34], [0, 0]] as const) {
          const window = { width, height, top, bottom }
          const where = { scale, ...window }
          for (const said of [FULL, NONE]) {
            const amount = amountIn(window, sizes, said)
            const form = `amount ${amount?.form ?? 'own'}`
            forms[form] = (forms[form] ?? 0) + 1
            if (amount) {
              expect({ ...where, ...holds(amount.figure) }).toEqual({ ...where, ...kept })
              // A row drawn under 44 is pressed at 44, which takes the rest out of the 8 between rows.
              const short = Math.max(0, 44 - amount.keyHeight)
              expect(short).toBeLessThanOrEqual(amount.narrow ? 4 : 0)
              const { height: tall } = amount.halves ?? { height: Infinity }
              const keys = 4 * (amount.keyHeight + short) + 3 * (8 - short)
              expect(tall - keys - amount.gaps.confirm).toBeGreaterThanOrEqual(hand.confirm - 0.1)
            }
          }
          const charge = chargeIn(window, sizes)
          const form = `charge ${charge?.form ?? 'own'}`
          forms[form] = (forms[form] ?? 0) + 1
          if (charge === null) {
            continue
          }
          const steps: { figure: number }[] =
            charge.form === 'last'
              ? [charge]
              : charge.form === 'least'
                ? [charge, codeLeast(charge, 1), codeLeast(charge, 2)]
                : [1, 2, 3].map(buttons => stepStart(charge, 4 + hand.lines.sm, buttons))
          if (charge.form === 'halves' || charge.form === 'narrow') {
            steps.push(amountStart(charge))
          }
          for (const step of steps) {
            expect({ ...where, ...holds(step.figure) }).toEqual({ ...where, ...kept })
          }
          if (charge.form === 'least') {
            // The keys at their floor over Charge, whole, with a touch target of the scroll in sight.
            const scroll = charge.height - 4 - AMOUNT_KEYPAD.floor - 8 - hand.confirm - charge.figure
            expect(scroll - (charge.headerHeld ? charge.header : 0)).toBeGreaterThanOrEqual(44 - 0.1)
          } else if (charge.form === 'last') {
            // The line under the figure is whole, over a touch target of the scroll.
            within(charge.line, hand.lines.sm)
            expect(height - top - bottom - 4 - charge.figure - charge.line).toBeGreaterThanOrEqual(44 - 0.1)
          } else {
            // A row of the narrow halves is drawn down to 40, and pressed at 44 (amountKeypad.test.tsx).
            expect(charge.keyHeight).toBeGreaterThanOrEqual(charge.form === 'narrow' ? 40 : 44)
          }
        }
      }
    }
  }
  // Each form was met, so none passes for not having been drawn.
  for (const form of ['amount close', 'amount halves', 'amount least', 'charge wide', 'charge halves', 'charge least', 'charge narrow', 'charge last']) {
    expect({ form, met: (forms[form] ?? 0) > 20 }).toEqual({ form, met: true })
  }
})

// Body text is drawn 1.13 times its size at 115% and 1.26 at 130%, past the 1.2 where a title and Exit no longer
// share a row.
test.each([
  [1.15, false],
  [1.3, true],
] as const)('at %s the header of a half is in two rows, %s', (scale, stacked) => {
  const lying = { width: 891, height: 411, top: 24, bottom: 48 }
  expect(chargeIn(lying, textSizes(scale, tableAt(scale)))).toMatchObject({ form: 'halves', stacked })
})

test('a low box caps the figure and its unit alike, and a whole one leaves the unit its own size', () => {
  const sizes = textSizes(2, tableAt(2))
  expect(figureCap(50.4, sizes)).toBeCloseTo(50.4 / 48)
  // 18 is drawn at 30, more than the 1.17 the figure beside it grows.
  expect(figureCap(figureBox(sizes), sizes)).toBeCloseTo(30 / 18)
  // By one multiplier the box and the unit say the same.
  for (const scale of [1, 1.3, 2, 3.12]) {
    const even = textSizes(scale, null)
    expect(figureCap(figureBox(even), even)).toBe(Math.min(scale, 2))
  }
  expect(figureCap(48, textSizes(0.85, null))).toBe(1)
})

// Between two of its tables the system draws halfway between them. At 140% the body text of a row is drawn 1.35
// times its size, so what has room for it by that would not by the 1.4.
const at140 = () => tableAt(1.3).map((drawn, i) => (drawn + tableAt(1.5)[i]!) / 2)

test('two panes go by the growth of the body text their rows are written in', () => {
  const page = windowLayout({ width: 1280, height: 800 }, { left: 0, right: 0 }, false)
  expect(panes(page, textSizes(1.4, at140()))).not.toBeNull()
  expect(panes(page, textSizes(1.4, null))).toBeNull()
})

test.each(HANDS)('at %s the pieces that keep a place hold the height of the line that comes to it', (scale, { base, lines }) => {
  mockDrawn = () => tableAt(scale)
  // Too narrow at any of these for a label beside its figure, where a note's box follows its lines.
  setWindow(320, 640, scale)
  const none = () => undefined
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <WalletRowsSkeleton count={1} />
        <ChargeCardLine line={null} expired={false} onPlace={none} onAnswer={none} />
        <Field value="" onChangeText={none} placeholder="Note" multiline />
      </FontScaleProvider>,
    )
  })
  try {
    const flat = (node: ReactTestRenderer.ReactTestInstance) => StyleSheet.flatten(node.props.style) ?? {}
    const [, name, id] = tree.root.findAllByType(Skeleton).map(bar => Number(bar.props.height))
    within(name!, lines.base)
    within(id!, lines.sm)
    // Two lines of an answer in 32 of air, and three of a note in 24.
    within(Number(flat(tree.root.findByProps({ testID: 'card-line' })).minHeight), 32 + 2 * lines.sm)
    const note = flat(tree.root.findByType(TextInput))
    within(Number(note.height), 24 + 3 * lines.base)
    // The width of four letters is kept for what is typed.
    within(Number(note.minWidth), 4 * base)
  } finally {
    ReactTestRenderer.act(() => tree.unmount())
    mockDrawn = null
    restoreWindow()
  }
})

describe('the sizes a layout reads', () => {
  let read: { window: TextSizes; provided: TextSizes; beside: boolean } | null = null
  const Reader = () => {
    read = { window: useTextSizes(), provided: useProvidedSizes(), beside: useSideBySide() }
    return null
  }
  let tree: ReactTestRenderer.ReactTestRenderer
  const draw = (node: React.JSX.Element) => {
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(node)
    })
    return read!
  }

  afterEach(() => {
    ReactTestRenderer.act(() => tree.unmount())
    read = null
    mockDrawn = null
    restoreWindow()
  })

  test('are the ones every text draws by, asked for once', () => {
    const asked = jest.fn(() => tableAt(2))
    mockDrawn = asked
    setWindow(411, 891, 2)
    const { window, provided } = draw(<FontScaleProvider><Reader /></FontScaleProvider>)
    expect(window).toBe(provided)
    expect(window.even).toBe(false)
    expect(window.drawn(font.size.sm)).toBeCloseTo(26)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  test('put a label and its figure side by side by the growth of the body text', () => {
    setWindow(411, 891, 1.4)
    expect(draw(<Reader />).beside).toBe(false)
    ReactTestRenderer.act(() => tree.unmount())
    mockDrawn = at140
    expect(draw(<Reader />).beside).toBe(true)
    // At 150% body text is drawn 1.44 times its size, while a 40pt figure does not grow at all.
    ReactTestRenderer.act(() => tree.unmount())
    mockDrawn = () => tableAt(1.5)
    setWindow(411, 891, 1.5)
    expect(draw(<Reader />).beside).toBe(false)
  })

  test("outside the provider are the window's own, where a text alone is drawn at its size", () => {
    setWindow(411, 891, 1.3)
    expect(draw(<Reader />).window.drawn(20)).toBe(26)
    expect(read!.provided.drawn(20)).toBe(20)
    mockDrawn = () => tableAt(1.3)
    ReactTestRenderer.act(() => tree.unmount())
    expect(draw(<Reader />).window.drawn(font.size.sm)).toBeCloseTo(18.8)
  })
})
