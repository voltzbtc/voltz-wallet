import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Keyboard, Platform, Text, TextInput } from 'react-native'
import '../src/i18n'
import { AmountSheet } from '../src/components/AmountSheet'
import { EntryFigure } from '../src/components/EntryFigure'
import { GradientButton } from '../src/components/GradientButton'
import { FontScaleProvider } from '../src/components/Text'
import { AMOUNT_CALLERS, type AmountCaller } from './support/amountCallers'
import { framesOf, wordsOf, type Frame } from './support/frames'
import { restoreWindow, setWindow } from './support/window'

// The amount sheet in the windows its own form does not fit, drawn and added up. Which form a window gets
// is amountLayout.test.ts.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

type Window = Record<'width' | 'height', number> & Partial<Record<keyof typeof mockInsets | 'text', number>>
const CLOSE: Window = { width: 360, height: 720, top: 24, bottom: 48 }
const LEAST: Window = { width: 360, height: 640, top: 24, bottom: 48 }
const SHORTEST: Window = { width: 320, height: 480, top: 24, bottom: 48 }
const HALVES: Window = { width: 891, height: 411, top: 24, bottom: 48 }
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

describe.each(FORMS)('%s', (name, window) => {
  const room = window.height - (window.top ?? 0)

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
    empty.keys.forEach(([from, to]) => expect(to! - from!).toBeGreaterThanOrEqual(44))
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

  test("the reason Confirm is off is whole in Confirm's place, or scrolls in it", async () => {
    const tree = mount(window)
    const before = confirmFrame(at(tree, window))
    await type(tree, '999999')
    const frames = at(tree, window)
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
    const said = [
      'Pay Alice Moreau',
      '1\u00A0234\u00A0sats',
      'BTC',
      'Between',
      'Available',
      'Use all',
      'Note for the recipient',
      '1 | 2 | 3',
      'Confirm',
    ]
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
  const windows = [PHONE, CLOSE, HALVES, LEAST, SHORTEST, HALVES, PHONE, ...FORMS.map(([, window]) => window), PHONE]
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

test('the figure takes the line held for it in every form but the own one', () => {
  expect(mount(PHONE).root.findByType(EntryFigure).props.heldLine).toBe(false)
  expect(mount(CLOSE).root.findByType(EntryFigure).props.heldLine).toBe(true)
})
