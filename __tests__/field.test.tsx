import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Dimensions, Platform, Text, TextInput, View } from 'react-native'
import { Field, placeholderIn } from '../src/components/Field'
import { FontScaleProvider } from '../src/components/Text'
import { alpha, font, palettes, space, touch } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// Answers both ways, so the accent case cannot pass against a field that never asked.
let mockAccent = '#ff7a00'
jest.mock('../src/wallet/dollarMode', () => ({ useAccent: () => ({ accent: mockAccent }) }))

function render(node: React.JSX.Element): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(node)
  })
  return tree
}

const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity).filter(s => s && typeof s === 'object'))

// The box around the input is the second View, since the first is the group holding label and hint.
const box = (tree: ReactTestRenderer.ReactTestRenderer) =>
  flat(
    tree.root
      .findAllByType(View)
      .map(n => flat(n.props.style))
      .find(s => s.borderRadius != null),
  )

const input = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findByType(TextInput)

const words = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map(n => String(n.props.children))

beforeEach(() => {
  mockAccent = colors.primary
})

const field = (props: Partial<React.ComponentProps<typeof Field>> = {}) =>
  render(<Field value="" onChangeText={() => undefined} {...props} />)

it('is a text input', () => {
  expect(field().root.findAllByType(TextInput)).toHaveLength(1)
})

it('reports what was typed', () => {
  const typed: string[] = []
  const tree = field({ onChangeText: t => typed.push(t) })
  ReactTestRenderer.act(() => input(tree).props.onChangeText('abc'))
  expect(typed).toEqual(['abc'])
})

it('draws its value once, in the input and in its own colour, at rest and in use', () => {
  const tree = field({ value: 'Padaria e Confeitaria Vinte e Um' })
  const once = () => {
    expect(tree.root.findAllByType(Text)).toHaveLength(0)
    expect(flat(input(tree).props.style).color).toBe(colors.text)
  }
  once()
  ReactTestRenderer.act(() => input(tree).props.onFocus({}))
  once()
  ReactTestRenderer.act(() => input(tree).props.onBlur({}))
  once()
})

it('is as tall and as padded as a picker row, by declaring it rather than by adding padding', () => {
  // A hand-written `paddingVertical: 14` reaches a height only through the line height it pads, and
  // stops holding the moment the device scales type, so the height is declared instead.
  const style = box(field())
  expect(style.minHeight).toBe(touch.selector)
  expect(style.paddingHorizontal).toBe(space.lg)
  expect(style.paddingVertical).toBeUndefined()
})

it('is a fill with no outline, in every state', () => {
  const style = box(field())
  expect(style.backgroundColor).toBe(colors.surfaceVariant)
  expect(style.borderCurve).toBe('continuous')
  const focused = field()
  ReactTestRenderer.act(() => input(focused).props.onFocus({}))
  for (const state of [style, box(focused), box(field({ error: 'Too long' })), box(field({ invalid: true }))]) {
    expect(state.borderWidth).toBeUndefined()
    expect(state.borderColor).toBeUndefined()
  }
})

describe('focus', () => {
  it('steps the fill while focused', () => {
    // A field that looks identical with and without the keyboard is a field somebody taps twice.
    const tree = field()
    expect(box(tree).backgroundColor).toBe(colors.surfaceVariant)
    ReactTestRenderer.act(() => input(tree).props.onFocus({}))
    expect(box(tree).backgroundColor).toBe(colors.surfaceRaised)
  })

  it('steps it back on blur', () => {
    const tree = field()
    ReactTestRenderer.act(() => input(tree).props.onFocus({}))
    ReactTestRenderer.act(() => input(tree).props.onBlur({}))
    expect(box(tree).backgroundColor).toBe(colors.surfaceVariant)
  })

  it('keeps the danger fill while an error is focused', () => {
    const tree = field({ error: 'Too long' })
    ReactTestRenderer.act(() => input(tree).props.onFocus({}))
    expect(box(tree).backgroundColor).toBe(colors.dangerSoft)
  })

  it('still calls a handler the caller passed, rather than swallowing it', () => {
    // The component's own handlers are attached after the spread, so a caller adding one cannot
    // silently take the focus step with it, and cannot be silently dropped either.
    const seen: string[] = []
    const tree = field({ onFocus: () => seen.push('focus'), onBlur: () => seen.push('blur') })
    ReactTestRenderer.act(() => input(tree).props.onFocus({}))
    ReactTestRenderer.act(() => input(tree).props.onBlur({}))
    expect(seen).toEqual(['focus', 'blur'])
    expect(box(tree).backgroundColor).toBe(colors.surfaceVariant)
  })
})

describe('what it says around the input', () => {
  it('says nothing when given nothing', () => {
    expect(words(field())).toEqual([])
  })

  it('shows a label above and a hint below', () => {
    expect(words(field({ label: 'Name', hint: 'Up to 40 characters' }))).toEqual([
      'Name',
      'Up to 40 characters',
    ])
  })

  it('replaces the hint with the error rather than stacking them', () => {
    // Two lines under one field, one saying what to do and one saying what went wrong, is where a
    // person stops reading either.
    expect(words(field({ hint: 'Up to 40', error: 'Too long' }))).toEqual(['Too long'])
  })

  it('reads an error out as it appears and as it changes, never a hint or an empty one', () => {
    const heard = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined)
    heard.mockClear()
    const tree = field({ hint: 'Up to 40' })
    const show = (error: string) =>
      ReactTestRenderer.act(() => {
        tree.update(<Field value="" onChangeText={() => undefined} hint="Up to 40" error={error} />)
      })
    show('')
    expect(heard).not.toHaveBeenCalled()

    show('Too long')
    show('Too long')
    show('Not a name')
    expect(heard.mock.calls).toEqual([['Too long'], ['Not a name']])
    heard.mockRestore()
  })

  it('fills the box as wrong when there is an error, so the message has something to point at', () => {
    expect(box(field({ error: 'Too long' })).backgroundColor).toBe(colors.dangerSoft)
  })

  it('takes the same fill with no line under it for a cell whose message sits elsewhere', () => {
    const tree = field({ invalid: true, hint: 'Word' })
    expect(box(tree).backgroundColor).toBe(colors.dangerSoft)
    expect(words(tree)).toEqual(['Word'])
  })

  it('puts leading content inside the box, ahead of the input', () => {
    expect(words(field({ leading: <Text>7</Text> }))).toEqual(['7'])
  })

  it('puts trailing content inside the box, not beside it', () => {
    // A domain suffix or a unit sits inside the box, laid out in a row with the input.
    const tree = field({ trailing: <Text>@voltz.app</Text> })
    expect(words(tree)).toContain('@voltz.app')
    expect(box(tree).flexDirection).toBe('row')
  })
})

it('passes the rest of the TextInput props through', () => {
  const tree = field({ maxLength: 40, autoCapitalize: 'none', placeholder: 'Name' })
  expect(input(tree).props.maxLength).toBe(40)
  expect(input(tree).props.autoCapitalize).toBe('none')
  expect(input(tree).props.placeholder).toBe('Name')
})

it('spaces the group with the app scale rather than a number', () => {
  const group = flat(
    render(<Field value="" onChangeText={() => undefined} label="x" />).root.findAllByType(View)[0]!
      .props.style,
  )
  expect(group.gap).toBe(space.sm)
})

describe('the input itself', () => {
  // The style of the element a person types into, which no assertion on the box, the words around
  // it or the handlers reaches.
  const typed = (tree: ReactTestRenderer.ReactTestRenderer) => flat(input(tree).props.style)

  it('draws the typed text in the app colour and size', () => {
    // Without these the text falls back to React Native's default, which is dark and smaller, on a
    // dark surface. A field where nobody can read what they typed.
    expect(typed(field()).color).toBe(colors.text)
    expect(typed(field()).fontSize).toBe(font.size.base)
  })

  it('takes the room left over, so trailing content does not crowd it', () => {
    // Without this the input shrinks to its content and whatever sits beside it moves against it.
    expect(typed(field()).flex).toBe(1)
  })

  it('carries no vertical padding of its own, so the two platforms agree on height', () => {
    // Android's TextInput is a native EditText and reserves vertical space by itself, which makes the
    // same field visibly taller there than on iOS unless this is zeroed.
    expect(typed(field()).paddingVertical).toBe(0)
  })

  it('draws the placeholder in the muted colour', () => {
    expect(input(field()).props.placeholderTextColor).toBe(colors.textSecondary)
  })
})

describe('order and ownership', () => {
  it('puts trailing content after the input, not before it', () => {
    // Rendered first, a domain suffix or a unit appears on the wrong side of what is being typed.
    const tree = field({ trailing: <Text>@voltz.app</Text> })
    const children = tree.root
      .findAllByType(View)
      .find(n => flat(n.props.style).borderRadius != null)!
      .props.children.filter(Boolean)
    expect(children).toHaveLength(2)
    expect(children[1].props.children).toBe('@voltz.app')
  })

  it('dresses the whole group, not just the box', () => {
    // Callers pass margins and widths through this prop. Applied to the box instead, the label and
    // the hint fall outside whatever the caller is arranging.
    const tree = field({ label: 'x', style: { marginTop: 9 } })
    expect(flat(tree.root.findAllByType(View)[0]!.props.style).marginTop).toBe(9)
    expect(box(tree).marginTop).toBeUndefined()
  })
})

describe('the accent and the empty error', () => {
  it('draws the caret in the wallet accent, whatever a caller passes', () => {
    // Fixed orange would make it the single thing flashing while the whole of the rest turns green
    // for the dollar wallet, and the system default is a colour the app never chose.
    mockAccent = colors.dollar
    const props = input(field({ selectionColor: 'teal', cursorColor: 'teal' })).props
    expect(props.selectionColor).toBe(colors.dollar)
    expect(props.cursorColor).toBe(colors.dollar)
  })

  // A recycled input that turns multiline gets a new native view under an unchanged prop, so its tint
  // is lost unless the prop changes after the mount: the Send field drew the system's blue caret.
  it('sets the tint of a multiline field when focus brings the caret', () => {
    mockAccent = colors.dollar
    const tree = field({ multiline: true })
    expect(input(tree).props.selectionColor).toBeUndefined()

    ReactTestRenderer.act(() => input(tree).props.onFocus({}))
    expect(input(tree).props.selectionColor).toBe(colors.dollar)
    expect(input(tree).props.cursorColor).toBe(colors.dollar)
  })

  it('opens a dark keyboard, whatever a caller passes and however the system is set', () => {
    expect(input(field({ keyboardAppearance: 'light' })).props.keyboardAppearance).toBe('dark')
    expect(input(field({ multiline: true })).props.keyboardAppearance).toBe('dark')
  })

  it('treats an empty error as no error', () => {
    // Testing `error != null` would let `setError('')` keep the box red for good, draw a blank line
    // under it, and displace the hint while doing so.
    const tree = field({ hint: 'up to 40', error: '' })
    expect(box(tree).backgroundColor).toBe(colors.surfaceVariant)
    expect(words(tree)).toEqual(['up to 40'])
  })
})

// At the largest text sizes a trailing domain is as wide as the box, and an input that takes only
// what is left draws the typed name with no width. The input keeps room for a few characters at the
// size it draws, and the trailing piece wraps under it instead.
describe('the room the input keeps beside a trailing piece', () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number) => {
    const window = { ...Dimensions.get('window'), fontScale }
    ReactTestRenderer.act(() => {
      Dimensions.set({ window, screen: window })
    })
  }
  afterEach(() => setScale(start.fontScale))

  it.each([1, 2, 3.12])('keeps an input floor that grows with the type, at %s', scale => {
    setScale(scale)
    const tree = render(
      <FontScaleProvider>
        <Field value="alice" onChangeText={() => undefined} trailing={<Text>@usevoltz.app</Text>} />
      </FontScaleProvider>,
    )
    expect(box(tree).flexWrap).toBe('wrap')
    // Without it the wrapping lines sit at the top of the 44pt box rather than in its middle.
    expect(box(tree).alignContent).toBe('center')
    const floor = flat(input(tree).props.style).minWidth as number
    expect(floor).toBeCloseTo(font.size.base * scale * 4)
    expect(floor).toBeGreaterThan(font.size.base * scale * 3)
  })

  // A floor wider than the type would take the room from what stands beside the input.
  it.each([
    [1, 1],
    [2, 2],
    [3.571, 2],
  ])('measures the floor at the size a capped input draws, at %s', (scale, drawn) => {
    setScale(scale)
    const tree = render(
      <FontScaleProvider>
        <Field value="alice" onChangeText={() => undefined} maxFontSizeMultiplier={2} />
      </FontScaleProvider>,
    )
    expect(input(tree).props.maxFontSizeMultiplier).toBe(2)
    expect(flat(input(tree).props.style).minWidth).toBeCloseTo(font.size.base * drawn * 4)
  })
})

// A pasted address needs three lines, and iOS caches the native contentSize of a multiline input, so
// the height is fixed where every other box only has a floor.
describe('multiline', () => {
  it('is a top-aligned box of a fixed height', () => {
    const style = flat(input(field({ multiline: true })).props.style)
    expect(style.height).toBe(touch.multiline)
    expect(style.textAlignVertical).toBe('top')
    expect(flat(input(field()).props.style).height).toBeUndefined()
  })

  it('keeps a trailing piece at the top, and the box in one row', () => {
    const tree = field({ multiline: true, trailing: <Text>x</Text> })
    expect(box(tree).flexWrap).toBe('nowrap')
    expect(words(tree)).toEqual(['x'])
  })
})

// Three lines at the size it draws, where touch.multiline holds three only at the default size.
describe('multiline at the largest text size', () => {
  const start = Dimensions.get('window')
  const draw = (width: number, fontScale: number) => {
    const window = { ...start, width, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    const tree = render(
      <FontScaleProvider>
        <Field value="" onChangeText={() => undefined} multiline />
      </FontScaleProvider>,
    )
    return flat(input(tree).props.style).height
  }
  afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

  it('grows to three lines where the text no longer sits side by side', () => {
    expect(draw(402, 3.571)).toBeCloseTo(2 * space.md + 3 * font.leading.base * 3.571)
  })

  it('keeps the fixed height where it does, at the default size and at the second largest', () => {
    expect(draw(402, 1)).toBe(touch.multiline)
    expect(draw(402, 1.235)).toBe(touch.multiline)
  })
})

it('hands the caller the input, for a sheet that focuses it on show', () => {
  const ref = React.createRef<never>()
  render(<Field ref={ref} value="" onChangeText={() => undefined} />)
  expect(ref.current).not.toBeNull()
})

describe('a placeholder wider than its field', () => {
  const NOTE = 'Recado para quem recebe (opcional)'
  const TWO = [{ text: 'Recado para quem recebe ', width: 176 }, { text: '(opcional)', width: 70 }]
  const os = Platform.OS
  let reader = false
  let readerChanged: (on: boolean) => void = () => undefined
  beforeEach(() => {
    Platform.OS = 'android'
    reader = false
    jest
      .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
      .mockClear()
      .mockImplementation(() => Promise.resolve(reader))
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, run: typeof readerChanged) => {
      if (event === 'screenReaderChanged') readerChanged = run
      return { remove: () => undefined }
    }) as never)
  })
  afterEach(() => {
    Platform.OS = os
    jest.restoreAllMocks()
  })
  type Tree = ReactTestRenderer.ReactTestRenderer
  const measure = (tree: Tree) => tree.root.findAll(n => n.type === View && n.props.testID === 'placeholder-measure')
  const measured = (tree: Tree) => measure(tree)[0]!.findByType(Text)
  const layout = (tree: Tree, width: number) =>
    ReactTestRenderer.act(() => input(tree).props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } }))
  const answer = (tree: Tree, lines: { text: string; width: number }[]) =>
    ReactTestRenderer.act(() => measured(tree).props.onTextLayout({ nativeEvent: { lines } }))
  const shown = (tree: Tree) => input(tree).props.placeholder
  // The reader's first answer, taken inside act rather than after the test has ended.
  const settle = () => ReactTestRenderer.act(async () => undefined)
  const opened = async (props: Partial<React.ComponentProps<typeof Field>>) => {
    const tree = field(props)
    await settle()
    return tree
  }

  it('ends with an ellipsis on Android, which would break it, and is whole again where it fits', async () => {
    const tree = await opened({ placeholder: NOTE })
    // Nothing until it is measured, since a broken one leaves the input scrolled for the next.
    expect(shown(tree)).toBeUndefined()
    expect(measure(tree)).toHaveLength(0)
    layout(tree, 208)
    // What is measured is what the input leaves for its text.
    expect(flat(measure(tree)[0]!.props.style).width).toBe(200)
    expect(flat(input(tree).props.style).paddingHorizontal).toBe(4)
    answer(tree, TWO)
    expect(shown(tree)).toBe('Recado para quem recebe…')
    layout(tree, 308)
    answer(tree, [{ text: NOTE, width: 250 }])
    expect(shown(tree)).toBe(NOTE)
  })

  it('measures afresh at a new width, since a text that breaks alike is not answered again', async () => {
    const tree = await opened({ placeholder: NOTE })
    layout(tree, 308)
    answer(tree, [{ text: NOTE, width: 250 }])
    const before = measured(tree)
    layout(tree, 190)
    // What fitted would be broken here.
    expect(shown(tree)).toBeUndefined()
    expect(measured(tree) === before).toBe(false)
    answer(tree, TWO)
    expect(shown(tree)).toBe('Recado para quem…')
  })

  it('never shows the words of the placeholder before it, not even from a late answer', async () => {
    const tree = await opened({ placeholder: NOTE })
    layout(tree, 208)
    answer(tree, TWO)
    const late = measured(tree).props.onTextLayout
    ReactTestRenderer.act(() => tree.update(<Field value="" onChangeText={() => undefined} placeholder="Nome" />))
    expect(shown(tree)).toBeUndefined()
    ReactTestRenderer.act(() => late({ nativeEvent: { lines: TWO } }))
    expect(shown(tree)).toBeUndefined()
    answer(tree, [{ text: 'Nome', width: 44 }])
    expect(shown(tree)).toBe('Nome')
  })

  it('stays whole for a screen reader, which reads it, from the moment one is on', async () => {
    const tree = field({ placeholder: NOTE })
    layout(tree, 208)
    answer(tree, TWO)
    ReactTestRenderer.act(() => readerChanged(true))
    expect(shown(tree)).toBe(NOTE)
    expect(measure(tree)).toHaveLength(0)
    ReactTestRenderer.act(() => readerChanged(false))
    expect(shown(tree)).toBe('Recado para quem recebe…')
    reader = true
    const under = await opened({ placeholder: NOTE })
    layout(under, 208)
    expect(measure(under)).toHaveLength(0)
  })

  it('is measured where no touch and no screen reader meets it, at the size the input draws', async () => {
    const tree = await opened({ placeholder: NOTE, maxFontSizeMultiplier: 1.3 })
    layout(tree, 208)
    const { importantForAccessibility, pointerEvents, style } = measure(tree)[0]!.props
    expect({ importantForAccessibility, pointerEvents }).toEqual({
      importantForAccessibility: 'no-hide-descendants',
      pointerEvents: 'none',
    })
    expect(flat(style)).toMatchObject({ position: 'absolute', opacity: alpha.concealed })
    expect(measured(tree).props.maxFontSizeMultiplier).toBe(1.3)
    expect(flat(measured(tree).props.style).fontSize).toBe(font.size.base)
  })

  it('leaves room for the ellipsis at the size the text is drawn', async () => {
    const { width, height, scale } = Dimensions.get('window')
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height, scale, fontScale: 2 })
    let tree!: Tree
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <Field value="" onChangeText={() => undefined} placeholder={NOTE} />
        </FontScaleProvider>,
      )
    })
    await settle()
    layout(tree, 208)
    // 24 are left after the first line, enough for an ellipsis at 100% and short of one at 200%.
    answer(tree, TWO)
    expect(shown(tree)).toBe('Recado para quem…')
  })

  it('keeps the input it had', async () => {
    const ref = jest.fn()
    const tree = await opened({ placeholder: NOTE, ref })
    layout(tree, 208)
    answer(tree, TWO)
    ReactTestRenderer.act(() => readerChanged(true))
    expect(ref).toHaveBeenCalledTimes(1)
  })

  it('measures afresh at a new text size, since the words that fitted are of the old one', async () => {
    const start = Dimensions.get('window')
    const setScale = (fontScale: number) => {
      const window = { ...start, fontScale }
      ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    }
    setScale(1)
    const tree = render(
      <FontScaleProvider>
        <Field value="" onChangeText={() => undefined} placeholder={NOTE} />
      </FontScaleProvider>,
    )
    await settle()
    layout(tree, 208)
    answer(tree, TWO)
    const before = measured(tree)
    setScale(2)
    expect(shown(tree)).toBeUndefined()
    expect(measured(tree) === before).toBe(false)
    answer(tree, TWO)
    expect(shown(tree)).toBe('Recado para quem…')
    setScale(start.fontScale)
  })

  it.each<[string, string | undefined]>([
    ['no placeholder', undefined],
    ['an empty one', ''],
  ])('asks and measures nothing with %s', (_name, placeholder) => {
    const onLayout = jest.fn()
    const tree = field({ placeholder, onLayout })
    expect(input(tree).props.onLayout).toBe(onLayout)
    layout(tree, 208)
    expect(measure(tree)).toHaveLength(0)
    expect(flat(input(tree).props.style).paddingHorizontal).toBeUndefined()
    expect(AccessibilityInfo.isScreenReaderEnabled).not.toHaveBeenCalled()
  })

  it('is left to iOS, and to a field of three lines', () => {
    const three = field({ placeholder: NOTE, multiline: true })
    Platform.OS = 'ios'
    for (const tree of [three, field({ placeholder: NOTE })]) {
      expect(input(tree).props.onLayout).toBeUndefined()
      expect(flat(input(tree).props.style).paddingHorizontal).toBeUndefined()
      expect(measure(tree)).toHaveLength(0)
    }
    expect(AccessibilityInfo.isScreenReaderEnabled).not.toHaveBeenCalled()
  })

  it('still tells the caller its layout', async () => {
    const onLayout = jest.fn()
    layout(await opened({ placeholder: NOTE, onLayout }), 208)
    expect(onLayout).toHaveBeenCalledTimes(1)
  })

  it.each<[string, string, { text: string; width: number }[], string]>([
    ['no answer', NOTE, [], NOTE],
    ['one line', NOTE, [{ text: NOTE, width: 200 }], NOTE],
    ['room for the ellipsis', 'Recado para quem', [{ text: 'Recado para ', width: 184 }, { text: 'quem', width: 40 }], 'Recado para…'],
    ['none left, so a word goes', 'Recado para quem', [{ text: 'Recado para ', width: 185 }, { text: 'quem', width: 40 }], 'Recado…'],
    [
      'no spaces, so a character goes',
      '受取人へのメモ（任意）',
      [{ text: '受取人へのメモ', width: 198 }, { text: '（任意）', width: 60 }],
      '受取人へのメ…',
    ],
  ])('%s', (_name, whole, lines, said) => {
    expect(placeholderIn(whole, lines, 200, 16)).toBe(said)
  })

  // Against a line broken at 200, with an ellipsis whose room is the last number.
  const cut = (line: string, width: number, em: number) =>
    placeholderIn(`${line} and the rest`, [{ text: line, width }, { text: 'and the rest', width: 90 }], 200, em)

  it.each<[string, string, number, number, string]>([
    ['a short last word frees less than the ellipsis takes', 'Recado para a', 199, 48, 'Recado…'],
    ['one character is less than the ellipsis takes', '受取人へのメモ', 200, 40, '受取人への…'],
    ['the cut falls where a word ends', 'Recado para quem', 200, 62, 'Recado para…'],
    ['a pair of code units is one character', '𠮷𠮷𠮷𠮷𠮷', 200, 100, '𠮷𠮷…'],
    ['a Thai letter keeps its vowel and its tone', 'ที่อยู่ผู้รับ', 198, 100, 'ที่อยู่…'],
    ['a Thai vowel goes with the consonant it is written before', 'เมนู', 198, 140, '…'],
    ['a Hindi letter keeps its vowel', 'प्राप्तकर्ता', 198, 140, 'प्रा…'],
    ['one character fits', 'Recado', 200, 165, 'R…'],
    ['only a bracket fits', '(opcional)', 200, 180, '(…'],
    ['not even one does', 'Recado', 200, 190, '…'],
    ['the ellipsis is wider than the field', 'Recado', 200, 260, '…'],
    ['the line ends in dots', 'Paste the spark1...', 150, 16, 'Paste the spark1…'],
    ['it ends in an ellipsis and a space', 'Search… ', 150, 16, 'Search…'],
    ['it ends in an opening bracket', 'Name (', 150, 16, 'Name…'],
    ['it ends in a comma and a quote', 'Say, "', 150, 16, 'Say…'],
    ['it ends in an opening curly quote', 'Say “', 150, 16, 'Say…'],
    ['it ends in wide punctuation', 'メモ：（', 150, 16, 'メモ…'],
    ['a quote after a word closes one', 'Type "pix"', 150, 16, 'Type "pix"…'],
    ['the cut leaves a comma', 'Recado, para quem', 200, 100, 'Recado…'],
  ])('%s', (_name, line, width, em, said) => {
    expect(cut(line, width, em)).toBe(said)
  })

  it('leaves a placeholder that fits as it is, its own dots included', () => {
    const whole = 'Paste the spark1...'
    expect(placeholderIn(whole, [{ text: whole, width: 150 }], 200, 16)).toBe(whole)
  })
})
