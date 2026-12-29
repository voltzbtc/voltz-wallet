import React from 'react'
import ReactTestRenderer, { type ReactTestInstance } from 'react-test-renderer'
import { I18nManager, ScrollView, StyleSheet, Text, View } from 'react-native'
import { initialWindowMetrics } from 'react-native-safe-area-context'
import i18n from '../src/i18n'
import { pinLayout, type PinLayout } from '../src/hooks/usePinLayout'
import { PinScreen } from '../src/screens/PinScreen'
import { getBiometryKind, lockBiometricsAllowed, unlockWithBiometrics } from '../src/wallet/biometrics'
import { enterPin, pinWaitLeft } from '../src/wallet/pin'
import { textSizes } from '../src/textSize'
import { palettes } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

jest.mock('../src/wallet/pin', () => ({
  enterPin: jest.fn(async () => ({ ok: false, waitMs: 0 })),
  pinWaitLeft: jest.fn(async () => 0),
  clearPinFailures: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/biometrics', () => ({
  isBiometricUnlockEnabled: jest.fn(async () => true),
  lockBiometricsAllowed: jest.fn(async () => true),
  getBiometryKind: jest.fn(async () => 'face'),
  unlockWithBiometrics: jest.fn(async () => false),
}))

type Insets = { top: number; bottom: number; left: number; right: number }
type Case = Insets & { name: string; width: number; height: number }
const at = (name: string, width: number, height: number, insets: Partial<Insets>): Case => ({
  name,
  width,
  height,
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
  ...insets,
})

// Windows and insets as the platforms report them.
const ANDROID_LYING = at('an Android phone lying down, its bar at the bottom', 891, 411, { top: 24, bottom: 48 })
const ANDROID_LYING_SIDE = at('the same with its bar at the side', 891, 411, { top: 24, right: 48 })
const SMALL_LYING = at('a small Android phone lying down, its bar at the bottom', 640, 360, { top: 24, bottom: 48 })
const SMALL_LYING_SIDE = at('the same with its bar at the side', 640, 360, { top: 24, right: 48 })
const DUO_LYING = at('a closed Duo lying down', 678, 466, { bottom: 34, left: 84 })
const DUO = at('a closed Duo', 466, 678, { bottom: 34, right: 84 })
const DUO_OPEN_LYING = at('an open Duo lying down', 951, 669, { bottom: 34, right: 84 })
const DUO_OPEN = at('an open Duo', 669, 951, { top: 82, bottom: 34 })
const SMALL = at('a small Android phone', 360, 640, { top: 24, bottom: 48 })
const PHONE_720 = at('an Android phone 720 high', 360, 720, { top: 24, bottom: 48 })
const SE = at('an iPhone SE', 375, 667, { top: 20 })
const PHONE = at('an Android phone', 411, 891, { top: 24, bottom: 48 })
const LEAST = at('the least window the app takes', 320, 360, { top: 24 })
const TABLET = at('a tablet lying down', 1280, 800, { top: 24, bottom: 56 })
const WINDOWS = [
  ANDROID_LYING,
  ANDROID_LYING_SIDE,
  SMALL_LYING,
  SMALL_LYING_SIDE,
  DUO_LYING,
  DUO,
  DUO_OPEN_LYING,
  DUO_OPEN,
  SMALL,
  PHONE_720,
  SE,
  PHONE,
  LEAST,
  TABLET,
]

type Part = { from: number; to: number }
type Drawn = { title: Part; dots: Part; error: Part; keys: Part; biometric: Part; forgot: Part; total: number }

// Where each part stands from the top of the screen's box, added up from the figures of the drawing. The
// answer of the layout is only which gaps are drawn and how tall a key is.
const GAPS = {
  column: { title: 24, dots: 16, error: 28 },
  tight: { title: 12, dots: 8, error: 8 },
  folded: { title: 12, dots: 8, error: 8 },
  split: { title: 24, dots: 16, error: 0 },
}
function stack(heights: number[], start: number): Part[] {
  let y = start
  return heights
    .map((height, i) => {
      const from = y
      y += height
      return i % 2 === 0 ? { from, to: from + height } : null
    })
    .filter((part): part is Part => part !== null)
}
function drawnBy(l: PinLayout, height: number, title: number, text: number): Drawn {
  const gap = GAPS[l.arrangement]
  const error = 40 * Math.max(1, text)
  const forgot = Math.max(44, 20 * text)
  const keys = 4 * l.keyHeight + 36
  const sum = (parts: number[]) => parts.reduce((all, part) => all + part, 0)
  const room = height - l.top - l.bottom
  if (l.arrangement === 'split') {
    const parts = [title, gap.title, 16, gap.dots, error, 24, 50, 12, forgot]
    const spare = Math.max(0, room - sum(parts)) / 2
    const [t, d, e, b, f] = stack(parts, l.top + spare)
    const from = l.top + Math.max(0, room - keys) / 2
    const total = l.top + Math.max(room, sum(parts), keys) + l.bottom
    return { title: t, dots: d, error: e, keys: { from, to: from + keys }, biometric: b, forgot: f, total }
  }
  const parts = [title, gap.title, 16, gap.dots, error, gap.error, keys, 24, 50, 12, forgot]
  const spare = l.arrangement === 'folded' ? 0 : Math.max(0, room - sum(parts)) / 2
  const [t, d, e, k, b, f] = stack(parts, l.top + spare)
  return { title: t, dots: d, error: e, keys: k, biometric: b, forgot: f, total: l.top + sum(parts) + l.bottom }
}

// A title of so many lines, 20pt type at 1.2 to a line.
const titleOf = (lines: number, text: number) => 24 * text * lines
// The asked column at its least, the keypad, the gap between them and the two gutters.
const PAIR = 200 + 24 + 240 + 48
function check(height: number, covered: number, usable: number, text: number, title: number): Drawn {
  const l = pinLayout({ height, covered, usable, sizes: textSizes(text, null), title })
  const box = height - covered
  const drawn = drawnBy(l, height, title, text)
  const error = 40 * Math.max(1, text)

  expect(l.keyHeight).toBeGreaterThanOrEqual(44)
  expect(l.keyHeight).toBeLessThanOrEqual(72)
  if (l.arrangement === 'split') {
    expect(usable).toBeGreaterThanOrEqual(PAIR)
  }

  const beside = usable >= PAIR && box >= Math.max(236, 12 + title + 24 + 16 + 12)
  const under = box >= 8 + title + 12 + 16 + 8 + error + 8 + 212
  if (beside || (usable < PAIR && under)) {
    for (const part of [drawn.title, drawn.dots, drawn.keys]) {
      expect(part.from).toBeGreaterThanOrEqual(0)
      expect(part.to).toBeLessThanOrEqual(box + 1e-6)
    }
  }
  // What is past the box is in the scroll, and nothing is above its start.
  for (const part of Object.values(drawn)) {
    if (typeof part !== 'number') {
      expect(part.from).toBeGreaterThanOrEqual(0)
      expect(part.to).toBeLessThanOrEqual(Math.max(drawn.total, height) + 1e-6)
    }
  }
  if (l.arrangement === 'column' || l.arrangement === 'tight') {
    expect(drawn.total).toBeLessThanOrEqual(height + 1e-6)
  }

  // What holds everything at its full size draws it so, centred in the height the screen gets.
  const full = title + 24 + 16 + 16 + error + 28 + 324 + 24 + 50 + 12 + Math.max(44, 20 * text)
  if (full + 24 <= height) {
    expect(l.keyHeight).toBe(72)
    expect(drawn.title.from).toBeCloseTo((height - full) / 2)
    expect(drawn.keys.from).toBeCloseTo((height - full) / 2 + title + 24 + 16 + 16 + error + 28)
    expect(drawn.forgot.to).toBeCloseTo((height + full) / 2)
  }
  return drawn
}

describe('what the box holds', () => {
  const TEXTS = [1, 1.3, 2]
  const cases = WINDOWS.flatMap(window =>
    TEXTS.flatMap(text => [1, 2].map(lines => [`${window.name}, text ${text}, title of ${lines}`, window, text, lines] as const)),
  )

  test.each(cases)('%s', (_name, w, text, lines) => {
    const usable = w.width - w.left - w.right
    // The lock, whose stage ends above the bottom inset, and a stack screen, which runs under it.
    check(w.height - w.top - w.bottom, 0, usable, text, titleOf(lines, text))
    check(w.height - w.top - 56, w.bottom, usable, text, titleOf(lines, text))
  })

  test('every height between them', () => {
    for (const usable of [320, 360, 466, 511, 512, 594, 891]) {
      for (const text of TEXTS) {
        for (let height = 0; height <= 900; height += 1) {
          check(height, 0, usable, text, titleOf(1, text))
          check(height, Math.min(height, 48), usable, text, titleOf(1, text))
        }
      }
    }
  })

  test.each([
    [ANDROID_LYING, 'split', 69.75],
    [ANDROID_LYING_SIDE, 'split', 72],
    [SMALL_LYING, 'split', 57],
    [SMALL_LYING_SIDE, 'split', 69],
    [DUO_LYING, 'split', 72],
    [DUO, 'column', 72],
    [DUO_OPEN_LYING, 'column', 72],
    [DUO_OPEN, 'column', 72],
    [SMALL, 'column', 57.5],
    [PHONE_720, 'column', 72],
    [SE, 'column', 72],
    [PHONE, 'column', 72],
    [LEAST, 'folded', 44],
    [TABLET, 'column', 72],
  ] as const)('$name at the default text size', (w, arrangement, keyHeight) => {
    const height = w.height - w.top - w.bottom
    const l = pinLayout({ height, covered: 0, usable: w.width - w.left - w.right, sizes: textSizes(1, null), title: 24 })
    expect(l).toMatchObject({ arrangement, keyHeight })
  })

  test('the least window draws its keys from 140 to 352', () => {
    const { keys } = check(336, 0, 320, 1, 24)
    expect(keys).toEqual({ from: 116, to: 328 })
  })

  test('two columns from 236 high, one from 328, and never the pair where it does not fit', () => {
    expect(check(236, 0, 512, 1, 24).keys).toEqual({ from: 12, to: 224 })
    expect(pinLayout({ height: 236, covered: 0, usable: 512, sizes: textSizes(1, null), title: 24 }).arrangement).toBe('split')
    expect(pinLayout({ height: 236, covered: 0, usable: 511, sizes: textSizes(1, null), title: 24 }).arrangement).toBe('folded')
    expect(check(328, 0, 320, 1, 24).keys.to).toBe(328)
  })
})

const flat = (style: unknown): Record<string, unknown> => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

let tree: ReactTestRenderer.ReactTestRenderer

function turn(w: Case, text = 1): void {
  Object.assign(initialWindowMetrics!.insets, { top: w.top, bottom: w.bottom, left: w.left, right: w.right })
  setWindow(w.width, w.height, text)
}

async function mount(w: Case, node: React.JSX.Element = LOCK, text = 1): Promise<void> {
  turn(w, text)
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(node)
  })
  await settle()
}

afterEach(() => {
  Object.assign(initialWindowMetrics!.insets, { top: 0, bottom: 0, left: 0, right: 0 })
  restoreWindow()
})

const LOCK = <PinScreen mode="enter" onDone={() => undefined} onForgot={() => undefined} />
const SET = <PinScreen mode="set" onDone={() => undefined} />

// The layout of the view that fills the screen, `over` being what stands over it in the window.
function measured(w: Case, over: number, height: number): void {
  const frame = tree.root.findAll(n => n.type === View && typeof n.props.onLayout === 'function')[0]!
  frame.instance.measureInWindow = (done: (x: number, y: number) => void) => done(0, over)
  ReactTestRenderer.act(() => {
    frame.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: w.width, height } } })
  })
}
const titleText = () =>
  tree.root.findAllByType(Text).find(n => n.props.children === i18n.t('pin.enter') || n.props.children === i18n.t('pin.create'))!
function titleMeasured(height: number): void {
  ReactTestRenderer.act(() => titleText().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 200, height } } }))
}
const scroller = () => tree.root.findAllByType(ScrollView)[0]!
function contentMeasured(height: number): void {
  ReactTestRenderer.act(() => scroller().props.onContentSizeChange(300, height))
}

const container = () => tree.root.findAll(n => typeof n.type === 'string' && flat(n.props.style).padding === 24)[0]!
const hosts = (node: ReactTestInstance): ReactTestInstance[] =>
  node.children.flatMap(child =>
    typeof child === 'string' ? [] : typeof child.type === 'string' ? [child] : hosts(child),
  )

const errorLine = () => tree.root.findAllByType(ScrollView).find(n => n.props.testID === 'pin-error')!
// The style of the block that holds the error.
function slotOf(): Record<string, unknown> {
  let holder = errorLine().parent
  while (holder !== null && typeof holder.type !== 'string') {
    holder = holder.parent
  }
  return flat(holder!.props.style)
}

// Reads the drawn tree the way the engine lays it out: each block by its height, floor and margins, down
// a column centred in what its holder has left.
function blockHeight(node: ReactTestInstance, title: number): number {
  const style = flat(node.props.style)
  if (node.type === ('Text' as never)) {
    return title
  }
  if (style.flexWrap === 'wrap') {
    const key = hosts(node)[0]!
    return 4 * Number(flat(key.props.style).height) + 3 * Number(style.gap)
  }
  const inside = hosts(node).map(n => Number(flat(n.props.style).height)).filter(height => height > 0)
  return Number(style.height ?? Math.max(Number(style.minHeight ?? 0), ...inside))
}
function column(nodes: ReactTestInstance[], title: number, room: number, centred: boolean, top: number) {
  const tall = nodes.map(node => {
    const { marginTop = 0, marginBottom = 0 } = flat(node.props.style)
    return { node, before: Number(marginTop), height: blockHeight(node, title), after: Number(marginBottom) }
  })
  const total = tall.reduce((all, { before, height, after }) => all + before + height + after, 0)
  let y = top + (centred ? Math.max(0, room - total) / 2 : 0)
  const blocks = tall.map(({ node, before, height, after }) => {
    const from = y + before
    y = from + height + after
    return { node, from, to: from + height }
  })
  return { blocks, end: y }
}
type Stand = { split: boolean; blocks: { from: number; to: number }[]; keys: Part; key: number; end: number }
function stand(height: number, title = 24): Stand {
  const box = container()
  const style = flat(box.props.style)
  const top = Number(style.paddingTop)
  const room = height - top - Number(style.paddingBottom)
  const isGrid = (node: ReactTestInstance) => flat(node.props.style).flexWrap === 'wrap'
  const parts = hosts(box)
  const split = style.flexDirection === 'row'
  const columns = split
    ? parts.map(node => column(hosts(node), title, Number(flat(node.props.style).minHeight), flat(node.props.style).justifyContent === 'center', top))
    : [column(parts, title, room, style.justifyContent === 'center', top)]
  const blocks = columns.flatMap(c => c.blocks)
  const grid = blocks.find(({ node }) => isGrid(node))!
  return {
    split,
    blocks: blocks.map(({ from, to }) => ({ from, to })),
    keys: { from: grid.from, to: grid.to },
    key: Number(flat(hosts(grid.node)[0]!.props.style).height),
    end: Math.max(...columns.map(c => c.end)),
  }
}

const key = (digit: string) =>
  tree.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === digit))!
async function type(digits: string): Promise<void> {
  for (const digit of digits) {
    await ReactTestRenderer.act(async () => key(digit).props.onPress())
    await settle()
  }
}
const filled = () =>
  tree.root
    .findAllByType(View)
    .map(n => flat(n.props.style))
    .filter(s => s.width === 16 && s.height === 16 && s.backgroundColor !== palettes.dark.surfaceVariant).length
const shown = () => tree.root.findAllByType(Text).map(n => n.props.children)

describe('the parts drawn', () => {
  test.each(WINDOWS)('$name stand where the layout says, whole and at rest', async w => {
    const height = w.height - w.top - w.bottom
    await mount(w)
    for (const known of [false, true]) {
      if (known) {
        measured(w, w.top, height)
      }
      const drawn = stand(height)
      const l = pinLayout({ height, covered: 0, usable: w.width - w.left - w.right, sizes: textSizes(1, null), title: 24 })
      const said = drawnBy(l, height, 24, 1)
      expect(drawn.split).toBe(l.arrangement === 'split')
      const order = drawn.split
        ? [said.title, said.dots, said.error, said.biometric, said.forgot, said.keys]
        : [said.title, said.dots, said.error, said.keys, said.biometric, said.forgot]
      expect(drawn.blocks).toEqual(order.map(({ from, to }) => ({ from: expect.closeTo(from), to: expect.closeTo(to) })))
      expect(drawn.blocks[0]!.from).toBeGreaterThanOrEqual(0)
      expect(drawn.keys.to).toBeLessThanOrEqual(height)
      expect(scroller().props.scrollEnabled).toBe(false)
    }
  })

  // The bar at the bottom covers a stack screen, which no stage of the boot runs under.
  test('a stack screen keeps the keys over the bar it runs under', async () => {
    const node = <PinScreen mode="enter" biometrics={false} onDone={() => undefined} />
    await mount(ANDROID_LYING, node)
    const height = 411 - 24 - 56
    measured(ANDROID_LYING, 80, height)
    const drawn = stand(height)
    expect(drawn.split).toBe(true)
    expect(drawn.keys.from).toBeGreaterThanOrEqual(0)
    expect(80 + drawn.keys.to).toBeLessThanOrEqual(411 - 48)
    expect(drawn.key).toBe((411 - 48 - 80 - 24 - 36) / 4)
  })

  test('the title counts by its own height, for the window, the text size and the words it was measured in', async () => {
    await mount(SMALL)
    expect(stand(568).key).toBe(57.5)
    titleMeasured(48)
    expect(stand(568, 48).key).toBe(51.5)

    // A turn away and back finds the same width, whose wrap is the same.
    turn(ANDROID_LYING)
    turn(SMALL)
    expect(stand(568, 48).key).toBe(51.5)

    turn(at('wider', 370, 640, { top: 24, bottom: 48 }))
    expect(stand(568).key).toBe(57.5)
  })

  test('the title beside the keys says nothing of the one over them', async () => {
    await mount(ANDROID_LYING)
    expect(titleText().props.onLayout).toBeUndefined()
  })
})

// A window that holds everything at its full size, by the figures of the drawing and part by part.
describe('an ordinary window', () => {
  test.each([PHONE_720, SE, PHONE, DUO, DUO_OPEN, DUO_OPEN_LYING, TABLET])('$name keeps every part where it was', async w => {
    const height = w.height - w.top - w.bottom
    await mount(w)
    measured(w, w.top, height)
    const top = (height - 602) / 2
    const at602 = [0, 48, 80, 148, 496, 558].map(y => top + y)
    const drawn = stand(height)
    expect(drawn.blocks.map(({ from }) => from)).toEqual(at602)
    expect(drawn.blocks.map(({ from, to }) => to - from)).toEqual([24, 16, 40, 324, 50, 44])

    const box = container()
    expect(flat(box.props.style)).toMatchObject({ alignItems: 'center', justifyContent: 'center', padding: 24 })
    const [title, dots, error, grid] = hosts(box)
    expect(flat(title!.props.style).marginBottom).toBe(24)
    expect(flat(dots!.props.style)).toMatchObject({ gap: 12, marginBottom: 16 })
    expect(flat(error!.props.style)).toMatchObject({ alignSelf: 'stretch', marginBottom: 12 })
    expect(flat(grid!.props.style)).toMatchObject({ width: 240, gap: 12, marginTop: 16, direction: 'ltr' })
    if (height >= 650) {
      expect(flat(box.props.style)).toMatchObject({ paddingTop: 24, paddingBottom: 24 })
    }
  })
})

describe('the measure of the screen', () => {
  test('takes both insets off the window until there is one', async () => {
    await mount(SMALL)
    // 360 by 640 less 24 and 48.
    expect(stand(568).key).toBe((568 - 24 - 278 - 36) / 4)
  })

  test('counts what stands over the screen once there is one', async () => {
    await mount(SMALL)
    measured(SMALL, 24 + 44, 568 - 44)
    expect(stand(568 - 44).key).toBe((568 - 44 - 24 - 278 - 36) / 4)
  })

  test('ends with the window it was taken in, whichever of the two is told first', async () => {
    await mount(PHONE)
    measured(PHONE, 24, 819)
    turn(ANDROID_LYING)
    expect(stand(339)).toMatchObject({ split: true, key: 69.75 })

    // The layout of the turned window, heard while the render still has the one before.
    measured(PHONE, 24, 819 - 44)
    turn(PHONE)
    expect(stand(819 - 44).key).toBe(72)

    // As tall as the window was, which a shorter one of the same width cannot be.
    turn(at('the same phone shared with another app', 411, 420, { top: 24 }))
    expect(stand(396).key).toBe(44)
  })
})

describe('beside the keys', () => {
  const under = () => hosts(hosts(container())[0]!).slice(3)

  test('a gate holds only the rows it can show', async () => {
    await mount(SMALL_LYING, <PinScreen mode="enter" biometrics={false} onDone={() => undefined} />)
    expect(under()).toHaveLength(0)
    await mount(SMALL_LYING, SET)
    expect(under()).toHaveLength(0)
    await mount(SMALL_LYING)
    expect(under()).toHaveLength(2)
  })

  // Android orders what a reader says by where each native view stands, and a view with a layout only is
  // flattened away.
  test('each column is a native view of its own', async () => {
    await mount(SMALL_LYING)
    expect(hosts(container()).map(part => part.props.collapsable)).toEqual([false, false])
  })
})

describe('no key moves', () => {
  const KINDS: [string, Case, number][] = [
    ['one column', SMALL, 1],
    ['two columns', SMALL_LYING, 1],
    ['under the fold', LEAST, 1],
    ['the fold with room under the keys', at('', 320, 460, { top: 24 }), 1],
    ['large text', SMALL, 2],
  ]

  test.each(KINDS)('in %s, for a digit, a wrong PIN, a long error or a wait', async (_name, w, text) => {
    jest.mocked(enterPin).mockClear()
    const height = w.height - w.top - w.bottom
    await mount(w, LOCK, text)
    measured(w, w.top, height)
    const title = 24 * text
    const { keys, key: size } = stand(height, title)
    const same = () => expect(stand(height, title)).toMatchObject({ keys, key: size })

    await type('1')
    same()
    await type('23456')
    expect(shown()).toContain(i18n.t('pin.wrong'))
    same()

    // Longer than the lines held for it: in one column it scrolls inside them.
    ReactTestRenderer.act(() => errorLine().props.onContentSizeChange(200, 200))
    same()
    expect(slotOf().minHeight ?? slotOf().height).toBe(40 * text)

    jest.mocked(enterPin).mockResolvedValueOnce({ ok: false, waitMs: 30_000 })
    await type('123456')
    expect(shown()).toContain(i18n.t('pin.wait', { time: '0:30' }))
    same()
  })

  test.each(KINDS)('in %s, when the biometric key arrives', async (_name, w, text) => {
    let arrive!: (kind: 'face') => void
    jest.mocked(getBiometryKind).mockReturnValueOnce(new Promise(resolve => (arrive = resolve)))
    const height = w.height - w.top - w.bottom
    await mount(w, LOCK, text)
    measured(w, w.top, height)
    const before = stand(height, 24 * text)
    const biometricKey = () => tree.root.findAll(n => n.props.accessibilityLabel === i18n.t('pin.biometricPrompt'))
    expect(biometricKey()).toHaveLength(0)

    await ReactTestRenderer.act(async () => arrive('face'))
    await settle()
    expect(biometricKey().length).toBeGreaterThan(0)
    expect(stand(height, 24 * text)).toMatchObject({ keys: before.keys, key: before.key })
  })

  // Beside the keys the asked part alone grows, and one column holds the error to its lines.
  test('an error is held to its lines over the keys and free beside them', async () => {
    await mount(SMALL)
    await type('123456')
    expect(slotOf().height).toBe(40)
    turn(SMALL_LYING)
    expect(slotOf()).toMatchObject({ minHeight: 40 })
    expect(slotOf().height).toBeUndefined()
    const [askedColumn, keysColumn] = hosts(container())
    expect(flat(container().props.style).alignItems).toBe('flex-start')
    expect(flat(askedColumn!.props.style).height).toBeUndefined()
    expect(flat(keysColumn!.props.style)).toMatchObject({ minHeight: 264, justifyContent: 'center' })
  })

  // The keypad starts over on it, and its reasons run past the two lines held for a wrong PIN.
  test('a refused save is shown whole, over the keys too', async () => {
    const refused = <PinScreen mode="set" refusal={() => 'Why it was refused.'} onDone={() => Promise.reject(new Error('no'))} />
    await mount(SMALL, refused)
    await type('123456')
    await type('123456')
    expect(shown()).toContain('Why it was refused.')
    expect(slotOf()).toMatchObject({ minHeight: 40 })
    expect(slotOf().height).toBeUndefined()
  })

  test('a save that failed changes no key and no arrangement', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const w of [SMALL, SMALL_LYING]) {
      const height = w.height - w.top - w.bottom
      await mount(w, <PinScreen mode="set" onDone={() => Promise.reject(new Error('full'))} />)
      const before = stand(height)
      await type('123456')
      await type('123456')
      expect(shown()).toContain(i18n.t('common.retry'))
      expect(stand(height)).toMatchObject({ split: before.split, key: before.key })
    }
    jest.restoreAllMocks()
  })

  test('nothing is held under the fold for a row that shows nothing', async () => {
    await mount(LEAST, SET)
    expect(hosts(container())).toHaveLength(4)
    expect(stand(336).end).toBe(328)
    await mount(LEAST)
    expect(hosts(container())).toHaveLength(6)
  })
})

describe('the scroll', () => {
  test('moves only when there is more than the screen shows', async () => {
    await mount(PHONE)
    measured(PHONE, 24, 819)
    contentMeasured(819)
    expect(scroller().props.scrollEnabled).toBe(false)
    contentMeasured(819.4)
    expect(scroller().props.scrollEnabled).toBe(false)

    contentMeasured(900)
    expect(scroller().props.scrollEnabled).toBe(true)
    contentMeasured(819)
    expect(scroller().props.scrollEnabled).toBe(false)
    expect(scroller().props).toMatchObject({ bounces: false, overScrollMode: 'never', keyboardShouldPersistTaps: 'always' })
  })

  test('has every part in it, and a floor of height only', async () => {
    await mount(LEAST)
    expect(hosts(scroller()).length).toBeGreaterThan(0)
    expect(flat(scroller().props.contentContainerStyle)).toEqual({ flexGrow: 1 })
    expect(flat(container().props.style).flexGrow).toBe(1)
    expect(scroller().findAllByType(Text).map(n => n.props.children)).toEqual(
      expect.arrayContaining([i18n.t('pin.enter'), '0', i18n.t('pin.forgot')]),
    )
  })
})

describe('the two columns', () => {
  const rtl = I18nManager.isRTL
  afterEach(() => {
    I18nManager.isRTL = rtl
  })

  test.each([false, true])('stand asked first and at most a step wide, with right to left %s', async isRTL => {
    I18nManager.isRTL = isRTL
    await mount(ANDROID_LYING_SIDE)
    const row = container()
    // The row turns with the language, and the keypad alone does not.
    expect(flat(row.props.style)).toMatchObject({ flexDirection: 'row', gap: 24, justifyContent: 'center' })
    expect(flat(row.props.style).direction).toBeUndefined()
    const [askedColumn, keysColumn] = hosts(row)
    expect(askedColumn!.findAllByType(Text).map(n => n.props.children)).toEqual([i18n.t('pin.enter'), i18n.t('pin.forgot')])
    expect(flat(askedColumn!.props.style).maxWidth).toBe(500 - 24 - 240)
    expect(flat(hosts(keysColumn!)[0]!.props.style)).toMatchObject({ flexWrap: 'wrap', direction: 'ltr', width: 240 })
    // The step's sides, as in one column, on the reading side each inset is on.
    const { paddingStart, paddingEnd } = flat(row.props.style)
    expect(Number(paddingStart) + Number(paddingEnd)).toBe(891 - 500)
    expect(Number(isRTL ? paddingStart : paddingEnd) - Number(isRTL ? paddingEnd : paddingStart)).toBe(48)
  })

  test('draw every key 72 wide and round, at the height of its row', async () => {
    await mount(SMALL_LYING)
    const faces = tree.root
      .findAllByType(View)
      .map(n => flat(n.props.style))
      .filter(s => s.width === 72 && s.overflow === 'hidden')
    expect(faces).toHaveLength(12)
    expect(faces.every(s => s.height === 57 && s.borderRadius === 9999)).toBe(true)
    const targets = tree.root.findAll(n => typeof n.type === 'string' && n.props.accessibilityRole === 'button' && flat(n.props.style).width === 72)
    expect(targets).toHaveLength(12)
    expect(targets.every(n => flat(n.props.style).height === 57)).toBe(true)
  })
})

// Turning and folding change the arrangement and nothing the person did or was asked.
describe('a turn', () => {
  const reads = () => [pinWaitLeft, lockBiometricsAllowed, getBiometryKind, unlockWithBiometrics].map(f => jest.mocked(f).mock.calls.length)
  const turnAll = async () => {
    for (const [w, height] of [
      [ANDROID_LYING, 339],
      [LEAST, 336],
      [PHONE, 819],
      [SMALL_LYING, 288],
    ] as const) {
      turn(w)
      measured(w, w.top, height)
      await settle()
    }
    expect(stand(288).split).toBe(true)
  }
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('keeps the digits typed, and the rest finish the PIN once', async () => {
    const onDone = jest.fn()
    jest.mocked(enterPin).mockResolvedValueOnce({ ok: true, opens: 'full' } as never)
    await mount(PHONE, <PinScreen mode="enter" onDone={onDone} />)
    expect(reads()).toEqual([1, 1, 1, 1])
    await type('123')

    await turnAll()
    expect(filled()).toBe(3)
    expect(enterPin).not.toHaveBeenCalled()

    await type('456')
    expect(enterPin).toHaveBeenCalledTimes(1)
    expect(enterPin).toHaveBeenCalledWith('123456', 'session')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(reads()).toEqual([1, 1, 1, 1])
  })

  test('with a check in flight checks nothing again and opens once', async () => {
    let answer!: (entry: never) => void
    jest.mocked(enterPin).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const onDone = jest.fn()
    await mount(PHONE, <PinScreen mode="enter" onDone={onDone} />)
    await type('123456')

    await turnAll()
    await type('7')
    expect(filled()).toBe(6)
    expect(enterPin).toHaveBeenCalledTimes(1)

    await ReactTestRenderer.act(async () => answer({ ok: true, opens: 'full' } as never))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith('123456', 'full')
    expect(reads()).toEqual([1, 1, 1, 1])
  })

  test('during a wait neither ends it nor asks for it again', async () => {
    let steady = 5_000
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => steady)
    try {
      jest.mocked(pinWaitLeft).mockResolvedValueOnce(30_000)
      await mount(PHONE)
      expect(shown()).toContain(i18n.t('pin.wait', { time: '0:30' }))

      steady += 10_000
      await turnAll()
      await type('123456')
      expect(filled()).toBe(0)
      expect(enterPin).not.toHaveBeenCalled()
      expect(shown()).toContain(i18n.t('pin.wait', { time: '0:20' }))
      expect(reads()).toEqual([1, 1, 1, 1])

      steady += 20_000
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(1_000)
      })
      await type('123456')
      expect(enterPin).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
      jest.useRealTimers()
    }
  })

  test('with the biometric prompt up, or its fill running, prompts once and opens once', async () => {
    jest.useFakeTimers()
    try {
      let say!: (yes: boolean) => void
      jest.mocked(unlockWithBiometrics).mockReturnValueOnce(new Promise(resolve => (say = resolve)))
      const onDone = jest.fn()
      await mount(PHONE, <PinScreen mode="enter" onDone={onDone} />)
      expect(unlockWithBiometrics).toHaveBeenCalledTimes(1)

      await turnAll()
      await ReactTestRenderer.act(async () => say(true))
      expect(filled()).toBe(1)
      await turnAll()
      expect(filled()).toBe(1)
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(1_000)
      })
      expect(onDone).toHaveBeenCalledTimes(1)
      expect(onDone).toHaveBeenCalledWith('')
      expect(reads()).toEqual([1, 1, 1, 1])
    } finally {
      jest.useRealTimers()
    }
  })
})
