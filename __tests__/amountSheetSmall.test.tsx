import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput } from 'react-native'
import i18n from '../src/i18n'
import { LANGUAGES } from '../src/i18n/languages'
import { AmountSheet } from '../src/components/AmountSheet'
import { EntryFigure } from '../src/components/EntryFigure'
import { GradientButton } from '../src/components/GradientButton'
import { FontScaleProvider } from '../src/components/Text'
import { AMOUNT_CALLERS, type AmountCaller } from './support/amountCallers'
import { framesOf, wordsOf, type Frame } from './support/frames'
import { drawnWhole } from './support/refusalLines'
import { restoreWindow, setWindow } from './support/window'
import { TABLE_SCALES, tableAt } from './support/textSizeTables'
import { confirm as confirmHeight } from '../src/hooks/useAmountLayout'
import { textSizes } from '../src/textSize'
import { font, palettes, space } from '../src/theme'

// The amount sheet in the windows its own form does not fit, drawn and added up. Which form a window gets
// is amountLayout.test.ts.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

type Window = Record<'width' | 'height', number> & Partial<Record<keyof typeof mockInsets | 'text', number>>
const CLOSE: Window = { width: 360, height: 720, top: 24, bottom: 48 }
const LEAST: Window = { width: 360, height: 640, top: 24, bottom: 48 }
const SHORTEST: Window = { width: 320, height: 480, top: 24, bottom: 48 }
const HALVES: Window = { width: 891, height: 411, top: 24, bottom: 48 }
const NARROW: Window = { width: 360, height: 385, top: 24 }
const NARROWEST: Window = { width: 344, height: 280 }
const LAST: Window = { width: 320, height: 315, top: 24 }
const LEAST_WINDOW: Window = { width: 220, height: 220, top: 24 }
const PHONE: Window = { width: 390, height: 844, top: 47, bottom: 34 }
const FORMS: [string, Window][] = [
  ['close', CLOSE],
  ['close, text at 130%', { width: 390, height: 844, top: 47, bottom: 34, text: 1.3 }],
  ['close, a tablet lying down', { width: 1280, height: 800, top: 24, bottom: 56 }],
  ['two halves', HALVES],
  ['two halves, its bar at the side', { width: 640, height: 360, top: 24, right: 48 }],
  ['two halves, text at 200%', { width: 891, height: 411, top: 24, bottom: 48, text: 2 }],
  ['two halves, a closed Duo lying down, text at 200%', { width: 678, height: 466, bottom: 34, left: 84, text: 2 }],
  ['least', LEAST],
  ['least, its title in the scroll', SHORTEST],
  ['least, text at 200%', { ...SHORTEST, text: 2 }],
  ['narrow halves, half a phone', NARROW],
  ['narrow halves, their keys at the least', NARROWEST],
  ['narrow halves, text at 200%', { ...NARROW, text: 2 }],
  ['narrow halves, a small phone lying down', { width: 640, height: 360, top: 24, bottom: 48 }],
  ['last, half a small phone', LAST],
  ['last, half a small phone, text at 200%', { ...LAST, text: 2 }],
  ['last, the least window', LEAST_WINDOW],
  ['last, the least window over a bar, text at 200%', { width: 220, height: 220, bottom: 48, text: 2 }],
]

type SheetProps = React.ComponentProps<typeof AmountSheet>
type Tree = ReactTestRenderer.ReactTestRenderer

const turn = ({ width, height, top = 0, bottom = 0, left = 0, right = 0, text = 1 }: Window) => {
  Object.assign(mockInsets, { top, bottom, left, right })
  setWindow(width, height, text)
}
const element = (props: object, caller: AmountCaller) => (
  <FontScaleProvider>
    <AmountSheet {...({ ...AMOUNT_CALLERS[caller], ...props } as SheetProps)} />
  </FontScaleProvider>
)
function mount(window: Window, props: object = {}, caller: AmountCaller = 'Send'): Tree {
  turn(window)
  let tree!: Tree
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element(props, caller))
  })
  return tree
}
const update = (tree: Tree, props: object, caller: AmountCaller = 'Send') =>
  ReactTestRenderer.act(() => tree.update(element(props, caller)))

const platform = Platform.OS
const keyboard: Record<string, () => void> = {}
beforeEach(() => {
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, run: () => void) => {
    keyboard[event] = run
    return { remove: () => undefined }
  }) as never)
})
afterEach(() => {
  Platform.OS = platform
  jest.restoreAllMocks()
  restoreWindow()
})

const target = (tree: Tree, label: string) =>
  tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .find(
      node =>
        node.props.accessibilityLabel === label || node.findAllByType(Text).some(text => text.props.children === label),
    )!
const press = (tree: Tree, label: string) => ReactTestRenderer.act(async () => target(tree, label).props.onPress())
async function type(tree: Tree, keys: string) {
  for (const key of keys) {
    await press(tree, key)
  }
}
const confirm = (tree: Tree) => tree.root.findByType(GradientButton)
const pressConfirm = (tree: Tree) =>
  ReactTestRenderer.act(async () => {
    if (!confirm(tree).props.disabled) {
      confirm(tree).props.onPress()
    }
  })
const refusal = (tree: Tree): string | null => {
  const said = tree.root.findAll(node => node.type === Text && node.props.accessibilityRole === 'alert')
  return said.length ? String(said[0]!.props.children) : null
}

const at = (tree: Tree, window: Window) => framesOf(tree, window.text ?? 1)
const inside = (outer: Frame, inner: Frame) => inner.from >= outer.from - 0.01 && inner.to <= outer.to + 0.01
const only = (frames: Frame[]): Frame => {
  // Counted, since a frame that fails a matcher is printed with the whole tree under it.
  expect(frames.length).toBe(1)
  return frames[0]!
}
const byId = (frames: Frame[], id: string) => only(frames.filter(frame => frame.node.props.testID === id))
const panel = (frames: Frame[]) => frames[0]!
const scrollOf = (frames: Frame[]) =>
  only(frames.filter(frame => frame.node.type === 'RCTScrollView' && frame.node.props.testID !== 'amount-error'))
const contentOf = (frames: Frame[]) => frames.find(frame => frame.scroll === scrollOf(frames))!
const texts = (frames: Frame[]) => frames.filter(frame => frame.node.type === 'Text')
const buttons = (frames: Frame[]) => frames.filter(frame => frame.node.props.accessibilityRole === 'button')
const confirmFrame = (frames: Frame[]) => only(buttons(frames).filter(frame => wordsOf(frame.node) === 'Confirm'))
const under = (frames: Frame[], top: Frame): Frame[] =>
  frames
    .filter(frame => (top.node.children ?? []).includes(frame.node))
    .flatMap(frame => [frame, ...under(frames, frame)])
const keys = (frames: Frame[]) => buttons(under(frames, byId(frames, 'amount-keys')))
const span = ({ from, to }: Frame) => [Number(from.toFixed(3)), Number(to.toFixed(3))]
const still = (tree: Tree, window: Window) => {
  const frames = at(tree, window)
  return { keys: keys(frames).map(span), confirm: span(confirmFrame(frames)), panel: span(panel(frames)) }
}

// One case mounts the sheet over a hundred times, which a slow CI machine does not finish in the default limit.
jest.setTimeout(60_000)
describe.each(FORMS)('%s', (name, window) => {
  const room = window.height - (window.top ?? 0)
  // Its keys and Confirm scroll, and a refusal is said over them.
  const last = name.startsWith('last')

  test('the figure and its unit stand over what scrolls, whole, and so does nothing past the panel', async () => {
    const tree = mount(window)
    await type(tree, '1234')
    const frames = at(tree, window)
    const figure = only(texts(frames).filter(frame => wordsOf(frame.node) === '1\u00A0234\u00A0sats'))
    expect(figure.scroll === null).toBe(true)
    expect(inside(byId(frames, 'amount-pinned'), figure)).toBe(true)
    expect(figure.to).toBeLessThanOrEqual(scrollOf(frames).from + 0.01)
    expect(panel(frames).to).toBeLessThanOrEqual(room + 0.01)
    frames.filter(frame => frame.scroll === null).forEach(frame => expect(inside(panel(frames), frame)).toBe(true))
    expect(scrollOf(frames).to - scrollOf(frames).from).toBeGreaterThanOrEqual(44 - 0.01)
  })

  test('a key is 44 or more, and nothing typed, landed or refused moves one or Confirm', async () => {
    const mayCome = { available: true, useAll: true, limits: true }
    const late = { available: undefined, onUseAll: undefined, fiatRate: undefined, min: undefined, max: undefined, mayCome }
    const tree = mount(window, late)
    const empty = still(tree, window)
    expect(empty.keys).toHaveLength(11)
    empty.keys.forEach(([from, to]) => expect(to! - from!).toBeGreaterThanOrEqual(44 - 1e-6))
    expect(empty.confirm[1]! - empty.confirm[0]!).toBeGreaterThanOrEqual(52)
    const same = () => expect(still(tree, window)).toEqual(empty)
    await type(tree, '1')
    same()
    // The dollar's rate first, then the route's limits, then the balance.
    update(tree, { ...late, fiatRate: 500_000 })
    same()
    update(tree, { ...late, fiatRate: 500_000, min: 1, max: 1_000_000 })
    same()
    update(tree, {})
    same()
    await type(tree, '00000')
    same()
    // Over the balance, which refuses on its own.
    await type(tree, '0')
    expect(refusal(tree)).not.toBeNull()
    same()
    update(tree, { available: undefined, onUseAll: undefined, mayCome })
    await pressConfirm(tree)
    await type(tree, '0')
    await pressConfirm(tree)
    expect(refusal(tree)).not.toBeNull()
    same()
  })

  test('a line that goes while the sheet is open moves none of them either, and the next opening counts anew', () => {
    const tree = mount(window)
    const whole = still(tree, window)
    const gone = { available: undefined, onUseAll: undefined, min: undefined, max: undefined }
    update(tree, gone)
    expect(still(tree, window)).toEqual(whole)
    update(tree, { ...gone, visible: false })
    update(tree, gone)
    // A window can fit these lines in the sheet's own form, whose keys the frames above do not name.
    expect(at(tree, window).map(span)).toEqual(at(mount(window, gone), window).map(span))
  })

  test("the reason Confirm is off is whole in Confirm's place, or scrolls in it, or is over the keys", async () => {
    const tree = mount(window)
    const before = confirmFrame(at(tree, window))
    await type(tree, '999999')
    const frames = at(tree, window)
    if (last) {
      expect(span(confirmFrame(frames))).toEqual(span(before))
      expect(confirm(tree).props.disabled).toBe(true)
      const line = byId(frames, 'amount-line')
      expect(line.scroll === null).toBe(true)
      expect(line.from).toBeGreaterThanOrEqual(byId(frames, 'amount-pinned').to)
      expect(line.to).toBeLessThanOrEqual(scrollOf(frames).from + 0.01)
      expect(wordsOf(line.node)).toBe('Not enough balance to complete.')
      expect(tree.root.findAll(node => node.props.testID === 'amount-error')).toHaveLength(0)
      return
    }
    const place = byId(frames, 'confirm-place')
    const error = byId(frames, 'amount-error')
    expect(span(confirmFrame(frames))).toEqual(span(before))
    expect(error.scroll === null).toBe(true)
    expect(inside(panel(frames), error)).toBe(true)
    expect(error.from).toBeLessThanOrEqual(place.from)
    expect(error.to).toBeGreaterThanOrEqual(place.to)
    const said = only(texts(frames).filter(frame => frame.node.props.accessibilityRole === 'alert'))
    expect(said.scroll === error).toBe(true)
    expect(wordsOf(said.node)).toBe('Not enough balance to complete.')
    expect(confirm(tree).props.disabled).toBe(true)
    // It covers no key.
    keys(frames).forEach(key => expect(key.to).toBeLessThanOrEqual(error.from + 0.01))
    // Typing the note, the figure it is about comes back over the scroll with it.
    ReactTestRenderer.act(() => keyboard.keyboardWillShow!())
    const typing = at(tree, window)
    expect(byId(typing, 'amount-error').scroll === null).toBe(true)
    expect(byId(typing, 'amount-pinned').scroll === null).toBe(true)
  })

  test('is read in the order of the sheet, and no two targets share a point', async () => {
    const tree = mount(window)
    await type(tree, '1234')
    const frames = at(tree, window)
    const read: string[] = []
    const walk = (frame: Frame) => {
      const { node } = frame
      if (node.props.accessibilityElementsHidden || node.props.importantForAccessibility === 'no-hide-descendants') {
        return
      }
      if (node.props.accessibilityLabel && node.props.accessible) {
        read.push(node.props.accessibilityLabel)
        return
      }
      if (node.type === 'TextInput') {
        read.push(node.props.accessibilityLabel ?? node.props.placeholder)
        return
      }
      if (node.type === 'Text') {
        read.push(wordsOf(node))
        return
      }
      frames.filter(other => (node.children ?? []).includes(other.node)).forEach(walk)
    }
    walk(panel(frames))
    // A view placed at the end is added up after the rest, as it is mounted.
    const order = read.join(' | ')
    const acts = ['1 | 2 | 3', 'Confirm']
    const rest = ['BTC', 'Between', 'Available', 'Use all', 'Note for the recipient']
    const said = ['Pay Alice Moreau', '1\u00A0234\u00A0sats', ...(last ? [...acts, ...rest] : [...rest, ...acts])]
    const places = said.map(text => order.indexOf(text))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    // Said once, wherever the title is drawn.
    expect(order.split('Pay Alice Moreau')).toHaveLength(2)

    const field = frames.find(frame => (frame.node.children ?? []).some(child => typeof child !== 'string' && child.type === 'TextInput'))!
    const targets = [
      ...frames.filter(frame => ['button', 'tab', 'radio'].includes(frame.node.props.accessibilityRole)),
      field,
    ]
    const reach = ({ node, from, to }: Frame) => {
      const slop = node.props.hitSlop
      const over = typeof slop === 'number' ? slop : slop?.top ?? 0
      const below = typeof slop === 'number' ? slop : slop?.bottom ?? 0
      return { from: from - over, to: to + below }
    }
    expect(targets.length).toBeGreaterThanOrEqual(16)
    for (const one of targets) {
      for (const other of targets) {
        // Beside each other in one row, on another side of the panel, or one in the scroll and one out of it.
        if (one.to > other.from + 0.01 || one.end !== other.end || one.scroll !== other.scroll) {
          continue
        }
        expect(reach(one).to).toBeLessThanOrEqual(reach(other).from + 0.01)
      }
    }
    const spend = only(frames.filter(frame => frame.node.type === 'View' && wordsOf(frame.node) === 'Use all'))
    expect(spend.to - spend.from).toBeGreaterThanOrEqual(44)
    expect(spend.node.props.hitSlop).toBeUndefined()
  })

  test('is the same drawing on both platforms', async () => {
    const drawn = []
    for (const os of ['ios', 'android'] as const) {
      Platform.OS = os
      const tree = mount(window)
      await type(tree, '999999')
      drawn.push(at(tree, window).map(frame => [frame.node.type.replace(/Android$/, ''), ...span(frame)]))
      ReactTestRenderer.act(() => tree.unmount())
    }
    expect(drawn[0]).toEqual(drawn[1])
  })

  test('hands on, refuses and offers what the sheet does on a phone', async () => {
    const answers = async (where: Window) => {
      const said: unknown[] = []
      for (const [caller, entries] of [
        ['Send', ['', '0', '1', '99999', '100000', '100001', '1000001', '0100']],
        ['Receive', ['', '0', '21', '999999999']],
        ['Convert', ['', '0', '.', '0.000001', '21', '21.000001', '0.0000001']],
        ['Redeem', ['', '999', '1000', '100000', '100001']],
      ] as [AmountCaller, string[]][]) {
        for (const entry of entries) {
          for (const unit of caller === 'Convert' ? [null] : [null, 'BTC', 'R$']) {
            const onConfirm = jest.fn()
            const onUseAll = jest.fn()
            const tree = mount(where, { onConfirm, ...(caller === 'Send' && { onUseAll }) }, caller)
            await type(tree, entry)
            if (unit) {
              await press(tree, unit)
            }
            const before = { off: Boolean(confirm(tree).props.disabled), refusal: refusal(tree) }
            await pressConfirm(tree)
            const after = refusal(tree)
            if (caller === 'Send') {
              await press(tree, 'Use all')
            }
            said.push([caller, entry, unit, before, onConfirm.mock.calls.map(call => call.map(String)), after, onUseAll.mock.calls])
            ReactTestRenderer.act(() => tree.unmount())
          }
        }
      }
      return said
    }
    expect(await answers(window)).toEqual(await answers(PHONE))
  })

  test('Confirm stays off under a refusal until the amount changes', async () => {
    const onConfirm = jest.fn()
    const mayCome = { available: true, useAll: true }
    const tree = mount(window, { onConfirm, available: undefined, onUseAll: undefined, mayCome })
    await type(tree, '1000001')
    expect(confirm(tree).props.disabled).toBe(false)
    await pressConfirm(tree)
    expect(refusal(tree)).not.toBeNull()
    expect(confirm(tree).props.disabled).toBe(true)
    await type(tree, '1')
    expect(refusal(tree)).toBeNull()
    expect(confirm(tree).props.disabled).toBe(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

test('at 360 by 720 the sheet shows all it says at once, and at 360 by 640 too', () => {
  for (const [window, content] of [
    [CLOSE, 192],
    [LEAST, 188],
  ] as const) {
    const tree = mount(window)
    const frames = at(tree, window)
    const scroll = scrollOf(frames)
    expect(contentOf(frames).to - contentOf(frames).from).toBeCloseTo(content, 3)
    expect(inside(scroll, contentOf(frames))).toBe(true)
    ReactTestRenderer.act(() => tree.unmount())
  }
})

// At one text size, since the app mounts every field again when that changes (TextInput in Text.tsx).
test.each([1, 1.3, 2])("the note's field is one element in every form, with its text and its keyboard, text at %s", text => {
  const windows = [PHONE, NARROW, PHONE, LAST, CLOSE, HALVES, LAST, NARROW, LEAST, SHORTEST, HALVES, PHONE, ...FORMS.map(([, window]) => window), PHONE]
  const walk = windows.map(window => ({ ...window, text }))
  const tree = mount(walk[0]!)
  const field = tree.root.findByType(TextInput).instance
  ReactTestRenderer.act(() => tree.root.findByType(TextInput).props.onChangeText('for the coffee'))
  const kept = () => {
    expect(tree.root.findByType(TextInput).instance === field).toBe(true)
    expect(tree.root.findByType(TextInput).props.value).toBe('for the coffee')
  }
  const turnAll = () =>
    walk.forEach(window => {
      turn(window)
      kept()
    })
  turnAll()
  ReactTestRenderer.act(() => keyboard.keyboardWillShow!())
  turnAll()
  ReactTestRenderer.act(() => keyboard.keyboardWillHide!())
  turnAll()
})

test('each part of the two halves is a native view, so a screen reader ends one before the other', () => {
  const frames = at(mount(HALVES), HALVES)
  for (const id of ['amount-pinned', 'amount-keys', 'confirm-place']) {
    expect(byId(frames, id).node.props.collapsable).toBe(false)
  }
  // The half that asks stops short of the one with the keys by the gap between them.
  const width = 238
  const beside = (frame: Frame) => Object.assign({}, ...[frame.node.props.style].flat(9)).marginEnd
  expect(beside(byId(frames, 'amount-pinned'))).toBe(width + 24)
  expect(beside(scrollOf(frames))).toBe(width + 24)
})

test('a window that changes keeps the amount, the unit and a refusal, and asks for nothing again', async () => {
  const onConfirm = jest.fn()
  const tree = mount(PHONE, { onConfirm })
  await press(tree, 'BTC')
  await type(tree, '9')
  expect(refusal(tree)).not.toBeNull()
  for (const window of [LAST, NARROW, LEAST_WINDOW, HALVES, LEAST, NARROWEST, LAST, CLOSE, PHONE]) {
    turn(window)
    const frames = at(tree, window)
    expect(texts(frames).map(frame => wordsOf(frame.node))).toContain('9\u00A0BTC')
    expect(refusal(tree)).toBe('Not enough balance to complete.')
    expect(confirm(tree).props.disabled).toBe(true)
  }
  expect(onConfirm).not.toHaveBeenCalled()
})

describe('the last form', () => {
  // The app's Text keeps the ratio of a leading, so the line is its size at any text.
  test.each([
    ['at the default text', LAST, 20],
    ['at 200%', { ...LAST, text: 2 } as Window, 40],
    ['with insets at both ends', { width: 220, height: 220, top: 40, bottom: 34, text: 2 } as Window, 26],
  ])('says one thing on one line that shrinks, on a height it holds, %s', async (_name, window, height) => {
    const tree = mount(window, { available: undefined, onUseAll: undefined, mayCome: { available: true } })
    const said = () => {
      const frames = at(tree, window)
      const line = byId(frames, 'amount-line')
      expect(line.to - line.from).toBeCloseTo(height, 6)
      expect(line.from - byId(frames, 'amount-pinned').to).toBeCloseTo(4, 6)
      const words = under(frames, line).filter(frame => frame.node.type === 'Text')
      if (words.length === 0) {
        return null
      }
      const { props } = only(words).node
      expect(props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true })
      expect(props.maxFontSizeMultiplier).toBeCloseTo(height / 20, 6)
      // Free of the box's height, which a line rounded up would pass, and as wide as the sheet.
      expect(StyleSheet.flatten(props.style)).toMatchObject({ position: 'absolute', start: 0, end: 0 })
      expect(StyleSheet.flatten(props.style)).not.toHaveProperty('bottom')
      return [wordsOf(only(words).node), StyleSheet.flatten(props.style).color, props.accessibilityRole ?? null]
    }
    expect(said()).toBeNull()
    await type(tree, '1000')
    expect(said()).toEqual(['≈ R$5.00', palettes.dark.textSecondary, null])
    await type(tree, '000')
    expect(said()).toEqual(['≈ R$5,000.00', palettes.dark.textSecondary, null])
    await type(tree, '1')
    await pressConfirm(tree)
    // One sentence at a time, the refusal in the place of what the amount is worth.
    expect(said()).toEqual([
      expect.stringMatching(/^Amount out of range/),
      palettes.dark.danger,
      'alert',
    ])
    await press(tree, 'Delete')
    expect(said()![0]).toBe('≈ R$5,000.00')
    // Said once, and not again down among what scrolls.
    expect(texts(at(tree, window)).filter(frame => wordsOf(frame.node) === '≈ R$5,000.00')).toHaveLength(1)
  })

  test('Confirm scrolls under the figure, and the close mark ends what scrolls with its touch whole', () => {
    for (const window of [LAST, LEAST_WINDOW]) {
      const tree = mount(window)
      const frames = at(tree, window)
      const scroll = scrollOf(frames)
      const content = contentOf(frames)
      expect(confirmFrame(frames).scroll === scroll).toBe(true)
      keys(frames).forEach(key => expect(key.scroll === scroll).toBe(true))
      expect(scroll.to).toBeCloseTo(panel(frames).to, 6)
      const close = only(buttons(frames).filter(frame => frame.node.props.accessibilityLabel === 'Close' && frame.scroll !== null))
      expect(close.to - close.from + 2 * (close.node.props.hitSlop as number)).toBeGreaterThanOrEqual(44)
      expect(close.to + (close.node.props.hitSlop as number)).toBeLessThanOrEqual(content.to + 0.01)
      ReactTestRenderer.act(() => tree.unmount())
    }
  })

  test('what scrolls starts at its top in it and out of it, and rests on the note while that is typed', () => {
    const tree = mount(LEAST)
    const list = tree.root.findAll(node => node.type === ScrollView && node.props.testID !== 'amount-error')[0]!
    const scrolls: jest.Mock = list.instance.scrollTo.mockClear()
    const ends: jest.Mock = list.instance.scrollToEnd.mockClear()
    const top = { y: 0, animated: false }
    turn(LAST)
    expect(scrolls.mock.calls).toEqual([[top]])
    turn(LEAST_WINDOW)
    expect(scrolls).toHaveBeenCalledTimes(1)
    ReactTestRenderer.act(() => keyboard.keyboardWillShow!())
    expect(scrolls).toHaveBeenCalledTimes(1)
    ReactTestRenderer.act(() => list.props.onContentSizeChange(172, 400))
    expect(ends).toHaveBeenCalled()
    ReactTestRenderer.act(() => keyboard.keyboardWillHide!())
    expect(scrolls).toHaveBeenCalledTimes(2)
    turn(NARROW)
    expect(scrolls).toHaveBeenCalledTimes(3)
    // Between the forms that keep their order it stays where it was.
    turn(HALVES)
    turn(LEAST)
    turn(PHONE)
    expect(scrolls).toHaveBeenCalledTimes(3)
  })

  test('with the keyboard up for the note it stands as every other form does', () => {
    const tree = mount(LAST)
    ReactTestRenderer.act(() => keyboard.keyboardWillShow!())
    const drawn = (window: Window) =>
      at(tree, window)
        .filter(frame => ['Text', 'TextInput'].includes(frame.node.type))
        .map(frame => [wordsOf(frame.node), frame.scroll === null])
    const last = drawn(LAST)
    turn(LEAST)
    expect(last).toEqual(drawn(LEAST))
    expect(tree.root.findAll(node => node.props.testID === 'amount-keys')).toHaveLength(0)
  })

  test("what scrolls is as wide as what is held, its bar in the sheet's margin", () => {
    for (const [window, reach] of [
      [LAST, 0],
      // Three keys of 44 across, beside a bar at the side of the least window.
      [{ width: 220, height: 220, right: 48 }, 12],
    ] as [Window, number][]) {
      const tree = mount(window)
      const frames = at(tree, window)
      const passes = (frame: Frame) => {
        const style = StyleSheet.flatten(frame.node.props.style)
        return [-(style.marginStart ?? style.marginHorizontal), -(style.marginEnd ?? style.marginHorizontal)]
      }
      expect(passes(byId(frames, 'amount-pinned'))).toEqual([reach, reach])
      expect(passes(byId(frames, 'amount-line'))).toEqual([reach, reach])
      const [start, end] = passes(scrollOf(frames))
      const { paddingEnd } = StyleSheet.flatten(scrollOf(frames).node.props.contentContainerStyle)
      expect([start, end! - paddingEnd]).toEqual([reach, reach])
      // To the panel's edge and no further, since a bar of the phone's own can be past it.
      expect(end).toBe(24)
      ReactTestRenderer.act(() => tree.unmount())
    }
  })
})

test('the narrow halves stand 16 from each side with 16 between, and the keys stand on Confirm', () => {
  for (const [window, width] of [
    [NARROW, 156],
    [NARROWEST, 148],
    // A bar at the side is cleared by both.
    [{ ...NARROW, width: 408, right: 48 }, 156],
  ] as const) {
    const tree = mount(window)
    const frames = at(tree, window)
    const style = (id: string) => StyleSheet.flatten(byId(frames, id).node.props.style)
    const bar = 'right' in window ? 48 : 0
    for (const { node } of [byId(frames, 'amount-pinned'), scrollOf(frames)]) {
      // Past the sheet's own 24 by 8.
      expect(StyleSheet.flatten(node.props.style)).toMatchObject({ marginStart: -8, marginEnd: width + 8 })
    }
    expect(style('amount-keys')).toMatchObject({ end: bar + 16, width })
    expect(style('confirm-place')).toMatchObject({ end: bar + 16, width })
    expect(confirmFrame(frames).from - byId(frames, 'amount-keys').to).toBeCloseTo(8, 6)
    expect(panel(frames).to).toBeCloseTo(window.height - (window.top ?? 0), 6)
    expect(confirmFrame(frames).to).toBeCloseTo(panel(frames).to - 8, 6)
    ReactTestRenderer.act(() => tree.unmount())
  }
})

const refused = (tree: Tree) => tree.root.findAll(node => node.type === Text && node.props.accessibilityRole === 'alert')[0]!
// The points it is drawn at, its line, and the multiplier it stops at.
const drawnAt = (tree: Tree, text = 1) => {
  const { style, maxFontSizeMultiplier } = refused(tree).props
  const { fontSize, lineHeight } = StyleSheet.flatten(style)
  return [fontSize * text, lineHeight * text, maxFontSizeMultiplier]
}
const saidIn = (points: number) => [expect.closeTo(points, 6), expect.closeTo((points * 20) / 14, 6), undefined]
const errorBox = (tree: Tree) =>
  tree.root.findAll(node => node.type === ScrollView && node.props.testID === 'amount-error')[0]!
const lay = (tree: Tree, box: number, content: number) =>
  ReactTestRenderer.act(() => {
    errorBox(tree).props.onLayout({ nativeEvent: { layout: { height: box } } })
    errorBox(tree).props.onContentSizeChange(156, content)
  })

test('the figure of a narrow half stands under its title, however much the lines under it take', () => {
  for (const window of [NARROW, NARROWEST]) {
    const stands = (Object.keys(AMOUNT_CALLERS) as AmountCaller[]).map(caller => {
      const tree = mount(window, {}, caller)
      const frames = at(tree, window)
      const pinned = byId(frames, 'amount-pinned')
      const answer = [span(pinned), span(only(texts(under(frames, pinned)).filter(frame => /\u00A0/.test(wordsOf(frame.node)))))]
      expect(scrollOf(frames).from).toBeCloseTo(pinned.to, 6)
      ReactTestRenderer.act(() => tree.unmount())
      return answer
    })
    stands.forEach(answer => expect(answer).toEqual(stands[0]))
  }
})

test('a refusal that passes its place in a narrow half is drawn smaller, and only there', async () => {
  for (const [window, passes, points] of [
    [NARROW, 80, 14 * Math.sqrt(68 / 80) * 0.95],
    [NARROW, 200, 11],
    [{ ...NARROW, text: 2 }, 120, 28 * Math.sqrt(68 / 120) * 0.95],
    [HALVES, 200, 14],
    [LEAST, 200, 14],
  ] as [Window, number, number][]) {
    const tree = mount(window)
    await type(tree, '999999')
    lay(tree, 68, 68)
    expect(drawnAt(tree, window.text)).toEqual(saidIn(14 * (window.text ?? 1)))
    lay(tree, 68, passes)
    // Asked for by size: the text measure cache answers for the larger text when only a multiplier changes.
    expect(drawnAt(tree, window.text)).toEqual(saidIn(points))
    // The height of the text it replaced is not taken for its own.
    ReactTestRenderer.act(() => errorBox(tree).props.onLayout({ nativeEvent: { layout: { height: 60 } } }))
    expect(drawnAt(tree, window.text)).toEqual(saidIn(points))
    // Shrunk to a number of lines, a text can fall to the platform's floor.
    expect(refused(tree).props.adjustsFontSizeToFit).toBeUndefined()
    ReactTestRenderer.act(() => tree.unmount())
  }
})

test('a refusal that passes its place in a narrow half by half a point or less keeps its size', async () => {
  const tree = mount(NARROW)
  await type(tree, '999999')
  for (const [box, points] of [
    [67.81, 14],
    [67.5, 14],
    [67.49, 14 * Math.sqrt(67.49 / 68) * 0.95],
  ] as const) {
    lay(tree, box, 68)
    expect(drawnAt(tree)).toEqual(saidIn(points))
  }
  ReactTestRenderer.act(() => tree.unmount())
})

test('a refusal drawn smaller in a narrow half has its size back in every other window', async () => {
  const tree = mount(NARROW)
  await type(tree, '999999')
  // Each straight from the narrow half, since the sheet's own form draws the refusal elsewhere and drops the size.
  // The keys' half is wider in the last.
  for (const window of [HALVES, LEAST, CLOSE, PHONE, { ...NARROW, width: 400 }]) {
    turn(NARROW)
    update(tree, {})
    lay(tree, 68, 120)
    expect(drawnAt(tree)).toEqual(saidIn(11))
    turn(window)
    update(tree, {})
    expect(drawnAt(tree)).toEqual(saidIn(14))
  }
  ReactTestRenderer.act(() => tree.unmount())
})

test('a refusal that replaces another in a narrow half starts over, whatever the other came down to', async () => {
  const free = { onUseAll: undefined, min: 1000, max: undefined }
  const tree = mount(NARROW, { ...free, available: undefined })
  await type(tree, '6')
  await pressConfirm(tree)
  const below = refusal(tree)
  lay(tree, 68, 200)
  expect(drawnAt(tree)).toEqual(saidIn(11))
  // A balance lands, and the next digit passes it.
  update(tree, { ...free, available: 5 })
  expect(refusal(tree)).toBe(below)
  await type(tree, '0')
  expect(refusal(tree)).toBe('Not enough balance to complete.')
  expect(drawnAt(tree)).toEqual(saidIn(14))
  // No height of the one that is gone is taken for its own.
  ReactTestRenderer.act(() => errorBox(tree).props.onLayout({ nativeEvent: { layout: { height: 68 } } }))
  expect(drawnAt(tree)).toEqual(saidIn(14))
  lay(tree, 68, 80)
  expect(drawnAt(tree)).toEqual(saidIn(14 * Math.sqrt(68 / 80) * 0.95))
  ReactTestRenderer.act(() => tree.unmount())
})

test('a refusal drawn smaller in a narrow half starts over when its place grows with the text size', async () => {
  const tree = mount(NARROW)
  await type(tree, '999999')
  lay(tree, 68, 200)
  expect(drawnAt(tree)).toEqual(saidIn(11))
  turn({ ...NARROW, text: 2 })
  update(tree, {})
  lay(tree, 90, 80)
  expect(drawnAt(tree, 2)).toEqual(saidIn(28))
  ReactTestRenderer.act(() => tree.unmount())
})

// One test for each language, since a slow runner draws all of them past the time of one.
describe('every refusal of the sheet is read whole in the narrowest half, at every text size', () => {
  const limits = { min: 1, max: 1_000_000 }
  const free = { available: undefined, onUseAll: undefined }
  const cases: [object, AmountCaller, string][] = [
    [{}, 'Send', '100001'],
    [{ ...free, ...limits }, 'Send', '0'],
    [{ ...free, ...limits }, 'Send', '1000001'],
    [{ ...free, ...limits, initialDenom: 'btc' }, 'Send', '1'],
    [{ ...free, ...limits, initialDenom: 'fiat' }, 'Send', '1000000'],
    [{ ...free, min: 1000, max: undefined }, 'Send', '1'],
    [{ ...free, min: undefined }, 'Send', '1000001'],
    [{ tokenBounds: { decimals: 6, min: 1_000_000n, max: 1_000_000_000_000n } }, 'Convert', '1000001'],
    [{ tokenBounds: { decimals: 6, min: 1_000_000n } }, 'Convert', '0'],
    [{ tokenBounds: { decimals: 6, min: 12_345_678n } }, 'Convert', '1'],
  ]
  // Confirm, and the gap on each side of it.
  const over = (scale: number, table: number[] | null) => ({ width: 148, height: confirmHeight(textSizes(scale, table)) + 2 * space.sm })
  const spoken = i18n.language
  const speak = (code: string) =>
    ReactTestRenderer.act(async () => {
      await i18n.changeLanguage(code)
    })
  afterAll(() => speak(spoken))

  test.each(LANGUAGES.map(({ code }) => code))('in %s', async code => {
    await speak(code)
    for (const [props, caller, entry] of cases) {
      const tree = mount(NARROWEST, props, caller)
      await type(tree, entry)
      const button = confirm(tree)
      await ReactTestRenderer.act(async () => (button.props.disabled ? undefined : button.props.onPress()))
      const text = refusal(tree)!
      expect(typeof text).toBe('string')
      for (const scale of [1, 1.15, 1.3, 1.5, 2, 3.1]) {
        expect(drawnWhole(text, [scale, null], over(scale, null))).toBeGreaterThanOrEqual(font.size.xs)
      }
      for (const scale of TABLE_SCALES) {
        expect(drawnWhole(text, [scale, tableAt(scale)], over(scale, tableAt(scale)))).toBeGreaterThanOrEqual(font.size.xs)
      }
      ReactTestRenderer.act(() => tree.unmount())
    }
  })
})

test('the figure takes the line held for it in every form but the own one', () => {
  expect(mount(PHONE).root.findByType(EntryFigure).props.heldLine).toBe(false)
  expect(mount(CLOSE).root.findByType(EntryFigure).props.heldLine).toBe(true)
})
