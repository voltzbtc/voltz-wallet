import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Dimensions, Keyboard, Modal, Platform, ScrollView, Text, TextInput, View } from 'react-native'
import i18n from '../src/i18n'
import { AmountSheet } from '../src/components/AmountSheet'
import { Figure } from '../src/components/Amount'
import { GradientButton } from '../src/components/GradientButton'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { FontScaleProvider } from '../src/components/Text'
import { Txt } from '../src/components/Txt'
import { parseAmountSat } from '../src/wallet/amount'
import { font, palettes, space, textScale, touch } from '../src/theme'

// The sheet where useSideBySide answers false, which iOS reaches at its largest standard size and
// Android at 200% on a phone.

type SheetProps = Extract<React.ComponentProps<typeof AmountSheet>, { tokenBounds?: undefined }>
type Tree = ReactTestRenderer.ReactTestRenderer
type Node = ReactTestRenderer.ReactTestInstance

const mockInsets = { top: 47, bottom: 34, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}))

const LARGEST = 3.571
const OVER = 'Not enough balance to complete.'

const start = Dimensions.get('window')
const setWindow = (width: number, height: number, fontScale: number, bottom: number) => {
  mockInsets.bottom = bottom
  const window = { ...start, width, height, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}
afterEach(() => {
  jest.restoreAllMocks()
  setWindow(start.width, start.height, start.fontScale, 34)
})

const flat = (style: unknown): Record<string, number & string> =>
  Object.assign({}, ...[style].flat(Infinity).filter(x => x && typeof x === 'object'))
const styleOf = (node: Node) => flat(node.props.style)

const element = (props: Partial<SheetProps> = {}) => (
  <FontScaleProvider>
    <AmountSheet
      visible
      unit="sats"
      allowDecimal={false}
      satsBtcToggle
      chargeReceiveToggle
      fiatRate={500000}
      fiatCurrency="BRL"
      min={1000}
      max={100000}
      initial=""
      parse={parseAmountSat}
      onConfirm={jest.fn()}
      onClose={jest.fn()}
      {...props}
    />
  </FontScaleProvider>
)

function mount(props: Partial<SheetProps> = {}): Tree {
  let tree!: Tree
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element(props))
  })
  return tree
}

const pressable = (tree: Tree, label: string) =>
  tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.props.accessibilityLabel === label || n.findAllByType(Text).some(t => t.props.children === label))!
const press = (tree: Tree, label: string) =>
  ReactTestRenderer.act(async () => {
    pressable(tree, label).props.onPress()
  })
const type = async (tree: Tree, digits: string) => {
  for (const digit of digits) {
    await press(tree, digit)
  }
}

// Jest's ScrollView hands every instance the same mock, so a count starts where it is cleared.
const flashesOf = (node: Node): jest.Mock => node.instance.flashScrollIndicators.mockClear()

const byId = (tree: Tree, testID: string) => tree.root.findAll(n => n.type === View && n.props.testID === testID)
const pinned = (tree: Tree) => byId(tree, 'amount-pinned')[0]
const place = (tree: Tree) => byId(tree, 'confirm-place')[0]!
const error = (tree: Tree) => tree.root.findAll(n => n.type === ScrollView && n.props.testID === 'amount-error')[0]
const area = (tree: Tree) =>
  tree.root.findAll(n => n.type === ScrollView && n.props.testID !== 'amount-error')[0]!
const title = (within: Node) => within.findAll(n => n.type === Txt && n.props.role === 'subheading')
const entry = (within: Node) => within.findAll(n => n.type === Figure && n.props.role === 'display')
const controls = (within: Node) => within.findAllByType(SegmentedControl)
const confirm = (tree: Tree) => tree.root.findByType(GradientButton)

// The views from the key labelled `digit` up to the sheet's panel.
function above(tree: Tree, digit: string): Node[] {
  const label = tree.root.findAll(n => n.type === Text && n.props.children === digit)[0]!
  const chain: Node[] = []
  for (let node = label.parent; node; node = node.parent) {
    if (node.type === View) {
      chain.push(node)
    }
  }
  return chain
}
const row = (tree: Tree) => above(tree, '1').find(n => styleOf(n).flexDirection === 'row')!
const keypad = (tree: Tree) => above(tree, '1').find(n => styleOf(n).direction === 'ltr')!
const panel = (tree: Tree) =>
  tree.root.findAll(n => n.type === View && styleOf(n).backgroundColor === palettes.dark.sheet)[0]!

// San Francisco's line per point of size, which a text with no line height takes.
const LINE = 1.193

// Where each part stands, added up from the styles drawn, with every text on the lines it keeps. Jest
// runs no Yoga, so this holds only because one child gives way and the others are one height each.
function places(tree: Tree) {
  const { height, fontScale } = Dimensions.get('window')
  const sheet = styleOf(panel(tree))
  expect(sheet.maxHeight).toBe('90%')
  const cap = height * 0.9
  const strip = space.xl + 4 + space.lg
  const pin = pinned(tree)!
  const titles = title(pin)
  const titleHeight = titles.length
    ? font.size.lg * LINE * Math.min(fontScale, titles[0]!.props.maxFontSizeMultiplier) + space.lg
    : 0
  const box = styleOf(entry(pin)[0]!.parent!)
  const pad = styleOf(keypad(tree))
  expect(pad.flexShrink).toBe(0)
  const over = styleOf(place(tree).findAllByType(View).find(n => n !== place(tree))!).height
  const confirmHeight = 2 * 14 + font.size.base * LINE * fontScale
  const fixed =
    strip + titleHeight + box.height + space.lg + pad.flexBasis + pad.marginBottom + space.lg + over + confirmHeight
  const scroll = cap - sheet.paddingBottom - fixed
  const top = height - cap
  const figureTop = top + strip + titleHeight
  const keypadTop = figureTop + box.height + scroll + space.lg
  return {
    top,
    figureTop,
    figure: box.height,
    scroll,
    keypadTop,
    keypad: pad.flexBasis,
    placeTop: keypadTop + pad.flexBasis + pad.marginBottom + space.lg,
    place: over + confirmHeight,
    over,
    confirm: confirmHeight,
  }
}

// Hands a scroll the heights the native side reports for its box and for what it holds.
const measure = (node: Node, box: number, content: number) =>
  ReactTestRenderer.act(async () => {
    node.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: box } } })
    node.props.onContentSizeChange(300, content)
  })

describe('the amount sheet at the largest text size', () => {
  test('pins the title and the figure and scrolls everything else under them', async () => {
    setWindow(402, 874, LARGEST, 34)
    const tree = mount({ available: 5000 })
    const pin = pinned(tree)!
    expect(title(pin)).toHaveLength(1)
    expect(entry(pin)).toHaveLength(1)
    expect(controls(pin)).toHaveLength(0)

    const scrolled = area(tree)
    expect(title(scrolled)).toHaveLength(0)
    expect(entry(scrolled)).toHaveLength(0)
    expect(controls(scrolled)).toHaveLength(2)
    // The scroll starts right under the figure, in the place of the sheet's gap.
    expect(styleOf(pin).marginBottom).toBe(-styleOf(panel(tree)).gap)
    expect(styleOf(controls(scrolled)[1]!.parent!).marginTop).toBe(space.sm)

    await type(tree, '5001')
    expect(error(tree)).toBeDefined()
    expect(entry(pinned(tree)!)).toHaveLength(1)
  })

  test('keeps the title and Confirm on one line and stops the title and the figure growing', () => {
    setWindow(402, 874, LARGEST, 34)
    const tree = mount()
    // Confirm's place holds one line of label, so a longer word shrinks rather than wraps.
    expect(confirm(tree).props.singleLine).toBe(true)
    const pin = pinned(tree)!
    expect(title(pin)[0]!.props).toMatchObject({ lines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: 2.5 })
    expect(entry(pin)[0]!.props.maxFontSizeMultiplier).toBe(textScale.aboveKeypadMax)
  })

  test('keeps the figure box one height for any entry', async () => {
    setWindow(402, 874, LARGEST, 34)
    const tree = mount()
    const height = () => styleOf(entry(pinned(tree)!)[0]!.parent!).height
    expect(height()).toBe(font.leading.display * textScale.aboveKeypadMax)
    await type(tree, '1234567890123')
    expect(height()).toBe(font.leading.display * textScale.aboveKeypadMax)
  })

  // The figures the drawing gives for this window.
  test('puts every part where the drawing does on 402 by 874', () => {
    setWindow(402, 874, LARGEST, 34)
    const at = places(mount())
    expect(at.top).toBeCloseTo(87.4, 1)
    expect(Math.abs(at.figureTop - 200.2)).toBeLessThan(1.5)
    expect(Math.abs(at.scroll - 96.8)).toBeLessThan(1.5)
    expect(Math.abs(at.keypadTop - 408.4)).toBeLessThan(0.5)
    expect(Math.abs(at.placeTop - 632.4)).toBeLessThan(0.5)
    expect(Math.abs(at.place - 183.6)).toBeLessThan(0.5)
  })

  test.each([
    ['402 by 874', 402, 874, LARGEST, 34, 88],
    ['390 by 844', 390, 844, LARGEST, 34, 60],
    ['375 by 812', 375, 812, LARGEST, 34, touch.min],
    ['375 by 667', 375, 667, LARGEST, 0, space.xl],
    ['360 by 640 with navigation buttons', 360, 640, 2, 48, space.xl],
  ])('keeps the keys, the figure and Confirm whole, with something left to scroll, on %s', (_name, w, h, scale, inset, left) => {
    setWindow(w, h, scale, inset)
    const tree = mount({ available: 5000 })
    const at = places(tree)
    expect(at.keypad).toBe(4 * touch.min + 3 * space.sm)
    expect(styleOf(row(tree)).minHeight).toBe(touch.min)
    expect(at.over).toBeGreaterThanOrEqual(0)
    expect(at.scroll).toBeGreaterThanOrEqual(left)
    // Only what scrolls gives way, so nothing else is cut and Confirm stays on the window.
    expect(styleOf(area(tree)).flexShrink).toBeGreaterThan(0)
    expect(styleOf(place(tree)).flexShrink).toBeUndefined()
    expect(styleOf(pinned(tree)!).flexShrink).toBeUndefined()
    expect(at.placeTop + at.place).toBeLessThanOrEqual(h - inset - space.xl + 0.01)
  })

  test('shrinks the place over Confirm to nothing where the window is short', () => {
    setWindow(402, 874, LARGEST, 34)
    expect(places(mount()).over).toBeCloseTo(font.leading.sm * LARGEST + space.lg, 5)
    setWindow(375, 667, LARGEST, 0)
    expect(places(mount()).over).toBe(0)
  })

  test('lets the title scroll where the window has no room for it over the figure', () => {
    setWindow(360, 640, 2, 48)
    const tree = mount()
    expect(title(pinned(tree)!)).toHaveLength(0)
    expect(title(area(tree))).toHaveLength(1)
    expect(entry(pinned(tree)!)).toHaveLength(1)
    // With no title over it the figure starts where the title did.
    expect(styleOf(entry(pinned(tree)!)[0]!.parent!).marginTop).toBe(0)
  })

  describe('an error', () => {
    const balance = { min: undefined, max: undefined }

    // Every height that places a key, read before, under and after the error.
    const heights = (tree: Tree) => ({ ...places(tree), row: styleOf(row(tree)), pad: styleOf(keypad(tree)) })

    test('takes the place of Confirm between two digits, moves nothing, and the next key brings it back', async () => {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount({ ...balance, available: 5000 })
      await type(tree, '500')
      const before = heights(tree)
      expect(confirm(tree).props.disabled).toBe(false)

      await type(tree, '1')
      expect(error(tree)!.findAll(n => n.type === Txt && n.props.children === OVER)).toHaveLength(1)
      expect(confirm(tree).props.disabled).toBe(true)
      expect(heights(tree)).toEqual(before)

      await press(tree, i18n.t('common.backspace'))
      expect(error(tree)).toBeUndefined()
      expect(confirm(tree).props.disabled).toBe(false)
      expect(heights(tree)).toEqual(before)
    })

    test('stands over the place without taking room in it, and says it is an alert', async () => {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount()
      await type(tree, '5')
      await press(tree, 'Confirm')
      const box = error(tree)!
      expect(styleOf(box)).toMatchObject({ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 })
      expect(place(tree).findAll(n => n === box)).toHaveLength(1)
      const line = box.findAll(n => n.type === Txt)[0]!
      expect(line.props.accessibilityRole).toBe('alert')
      expect(confirm(tree).props.disabled).toBe(true)
      await type(tree, '0')
      expect(error(tree)).toBeUndefined()
      expect(confirm(tree).props.disabled).toBe(false)
    })

    test('keeps its text off the scroll bar, which is drawn over the end of the content', async () => {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount({ ...balance, available: 5 })
      await type(tree, '6')
      expect(flat(error(tree)!.props.contentContainerStyle).paddingEnd).toBe(space.md)
    })

    test('moves nothing when the balance lands under a typed amount, and is said once', async () => {
      setWindow(375, 667, LARGEST, 0)
      const heard = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
      heard.mockClear()
      const tree = mount(balance)
      await type(tree, '7000')
      const before = heights(tree)
      await ReactTestRenderer.act(async () => tree.update(element({ ...balance, available: 5000 })))
      expect(error(tree)).toBeDefined()
      expect(heights(tree)).toEqual(before)
      expect(heard.mock.calls).toEqual([[OVER]])
    })

    test('flashes its indicator when it runs past the place, and not when it fits', async () => {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount({ ...balance, available: 5 })
      await ReactTestRenderer.act(async () => tree.root.findByType(Modal).props.onShow())
      await type(tree, '6')
      const flashes = flashesOf(error(tree)!)
      await measure(error(tree)!, 183.6, 142)
      expect(flashes).not.toHaveBeenCalled()
      await measure(error(tree)!, 183.6, 214)
      expect(flashes).toHaveBeenCalledTimes(1)
      expect(error(tree)!.props.persistentScrollbar).toBe(true)
    })

    test('a refusal that replaces another flashes it again', async () => {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount({ available: 5000 })
      await ReactTestRenderer.act(async () => tree.root.findByType(Modal).props.onShow())
      await type(tree, '6')
      await ReactTestRenderer.act(async () => confirm(tree).props.onPress())
      const below = error(tree)!
      expect(below.findAllByType(Text).map(n => n.props.children)).not.toContain(OVER)
      const first = flashesOf(below)
      await measure(below, 183.6, 214)
      expect(first).toHaveBeenCalledTimes(1)

      await ReactTestRenderer.act(async () => tree.update(element({ available: 5 })))
      await type(tree, '0')
      const over = error(tree)!
      expect(over.findAllByType(Text).map(n => n.props.children)).toContain(OVER)
      const second = flashesOf(over)
      await measure(over, 183.6, 214)
      expect(second).toHaveBeenCalledTimes(1)
    })
  })

  test.each([
    ['ios', 1],
    ['android', 0],
  ] as const)('the area flashes its indicator once the sheet is up, on %s', async (os, times) => {
    const original = Platform.OS
    Platform.OS = os
    try {
      setWindow(402, 874, LARGEST, 34)
      const tree = mount()
      const flashes = flashesOf(area(tree))
      await measure(area(tree), 96.8, 400)
      expect(flashes).not.toHaveBeenCalled()
      await ReactTestRenderer.act(async () => tree.root.findByType(Modal).props.onShow())
      expect(flashes).toHaveBeenCalledTimes(times)
      expect(area(tree).props.persistentScrollbar).toBe(true)
    } finally {
      Platform.OS = original
    }
  })

  test('the area does not flash with nothing below, and flashes again on the next opening', async () => {
    setWindow(402, 874, LARGEST, 34)
    const tree = mount()
    const show = () => ReactTestRenderer.act(async () => tree.root.findByType(Modal).props.onShow())
    const flashes = flashesOf(area(tree))
    await measure(area(tree), 400, 400)
    await show()
    expect(flashes).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => tree.update(element({ visible: false })))
    await ReactTestRenderer.act(async () => tree.update(element()))
    await measure(area(tree), 96.8, 400)
    expect(flashes).not.toHaveBeenCalled()
    await show()
    expect(flashes).toHaveBeenCalledTimes(1)
  })

  test('gives the note the room of the title and the figure while the keyboard is up, and keeps the field', async () => {
    const listeners: Record<string, (() => void)[]> = {}
    const add = Keyboard.addListener.bind(Keyboard)
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: () => void) => {
      ;(listeners[event] ??= []).push(listener)
      return add(event as never, listener as never)
    }) as never)
    const fire = (event: string) => ReactTestRenderer.act(async () => (listeners[event] ?? []).forEach(l => l()))
    setWindow(375, 667, LARGEST, 0)
    const tree = mount({ commentMax: 120 })
    const field = area(tree).findByType(TextInput).instance

    await fire('keyboardWillShow')
    expect(pinned(tree)).toBeUndefined()
    expect(title(area(tree))).toHaveLength(1)
    expect(entry(area(tree))).toHaveLength(1)
    expect(area(tree).findByType(TextInput).instance).toBe(field)

    // Confirm stays in reach over the keyboard, and a refusal there brings its figure back into view.
    await fire('keyboardWillHide')
    await type(tree, '5')
    await fire('keyboardWillShow')
    await press(tree, 'Confirm')
    expect(error(tree)).toBeDefined()
    expect(entry(pinned(tree)!)).toHaveLength(1)
    expect(area(tree).findByType(TextInput).instance).toBe(field)
  })
})

// 1.3 stacks in the 382 a folded window leaves beside its inset and not in the unfolded one, so the fold
// moves the sheet from one layout to the other under the note.
test('a fold that changes the layout keeps the note, its field and what scrolls', async () => {
  const folded = () => {
    mockInsets.right = 84
    setWindow(466, 678, 1.3, 34)
  }
  const open = () => {
    mockInsets.right = 0
    setWindow(669, 951, 1.3, 34)
  }
  try {
    folded()
    const tree = mount({ commentMax: 120 })
    const field = area(tree).findByType(TextInput).instance
    const scrolled = area(tree).instance
    ReactTestRenderer.act(() => area(tree).findByType(TextInput).props.onChangeText('Lunch'))
    expect(pinned(tree)).toBeDefined()
    // Only the large layout gives the keypad a basis, which Yoga would keep, so each side mounts its own.
    let pad = keypad(tree)

    for (const [turn, stacks] of [[open, false], [folded, true]] as const) {
      turn()
      expect(pinned(tree) !== undefined).toBe(stacks)
      // Compared here, since printing two mounted views in a failure runs Jest out of memory.
      expect(area(tree).instance === scrolled).toBe(true)
      expect(area(tree).findByType(TextInput).instance === field).toBe(true)
      expect(area(tree).findByType(TextInput).props.value).toBe('Lunch')
      expect(styleOf(keypad(tree)).flexShrink).toBe(stacks ? 0 : 1)
      expect(keypad(tree) === pad).toBe(false)
      pad = keypad(tree)
    }
  } finally {
    mockInsets.right = 0
  }
})

test('a size that leaves a label and its figure side by side keeps the sheet as it is', async () => {
  setWindow(402, 874, 1.235, 34)
  const tree = mount({ available: 5000 })
  expect(pinned(tree)).toBeUndefined()
  expect(byId(tree, 'confirm-place')).toHaveLength(0)
  const scrolled = area(tree)
  expect(title(scrolled)[0]!.props.lines).toBeUndefined()
  expect(title(scrolled)[0]!.props.maxFontSizeMultiplier).toBeUndefined()
  expect(entry(scrolled)[0]!.props.maxFontSizeMultiplier).toBeUndefined()
  expect(styleOf(entry(scrolled)[0]!.parent!).height).toBeUndefined()
  expect(styleOf(controls(scrolled)[1]!.parent!).marginTop).toBe(space.lg)
  expect(styleOf(keypad(tree)).flexShrink).toBe(1)
  expect(confirm(tree).props.singleLine).toBe(false)
  await type(tree, '9')
  await press(tree, 'Confirm')
  expect(error(tree)).toBeUndefined()
  expect(tree.root.findAll(n => n.type === Txt && n.props.tone === 'danger')).toHaveLength(1)
  expect(confirm(tree).props.disabled).toBe(false)
})
