import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Text, View } from 'react-native'
import i18n from '../src/i18n'
import {
  AMOUNT_KEYPAD,
  AmountKeypad,
  keypadHeight,
  keypadRowIn,
  LOW_KEYPAD,
  lowKeypadRowIn,
} from '../src/components/AmountKeypad'
import { alpha, palettes, press, radius, space, touch } from '../src/theme'

type Node = ReactTestRenderer.ReactTestInstance
type Props = React.ComponentProps<typeof AmountKeypad>

const t = i18n.t.bind(i18n)
const flat = (node: Node): Record<string, unknown> => StyleSheet.flatten(node.props.style) ?? {}

function draw(props: Partial<Props> = {}) {
  const onKey = jest.fn()
  const element = (more: Partial<Props>) => <AmountKeypad onKey={onKey} decimals {...props} {...more} />
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(element({}))
  })
  return {
    onKey,
    pad: () => tree.root.findAllByType(View).find(n => flat(n).direction === 'ltr')!,
    keys: () => tree.root.findAll(n => typeof n.props.onPress === 'function'),
    slots: () =>
      tree.root.findAllByType(View).filter(n => n.props.importantForAccessibility === 'no-hide-descendants'),
    redraw: (more: Partial<Props>) => ReactTestRenderer.act(() => tree.update(element(more))),
  }
}

afterEach(() => i18n.changeLanguage('en-US'))

test('hands each key over by its name, one to nine from the left, then the mark, zero and delete', () => {
  const { onKey, keys } = draw()
  ReactTestRenderer.act(() => keys().forEach(key => key.props.onPress()))
  expect(onKey.mock.calls.map(([key]) => key)).toEqual([
    '1', '2', '3', '4', '5', '6', '7', '8', '9', 'decimal', '0', 'del',
  ])
})

test('names the two keys whose glyph says nothing to a screen reader, and draws the mark of the language', async () => {
  await i18n.changeLanguage('pt-BR')
  const { keys } = draw()
  const named = keys().filter(key => key.props.accessibilityLabel !== undefined)
  expect(named.map(key => key.props.accessibilityLabel)).toEqual([t('merchant.decimal'), t('common.backspace')])
  expect(named[0]!.findByType(Text).props.children).toBe(',')
  expect(keys().every(key => key.props.accessibilityRole === 'button')).toBe(true)
})

test('a unit with no decimals keeps the place of the mark empty and out of a screen reader', () => {
  const { keys, slots } = draw({ decimals: false })
  expect(keys()).toHaveLength(11)
  expect(slots()).toHaveLength(1)
  expect(slots()[0]!.props.accessibilityElementsHidden).toBe(true)
  // The two keys beside it stay a third of the row each.
  expect(flat(slots()[0]!)).toEqual({ flex: 1 })
})

test('every key is a third of the width it is given, on the button radius and the control fill', () => {
  const { pad, keys } = draw()
  expect(flat(pad()).width).toBeUndefined()
  expect(keys()).toHaveLength(12)
  for (const key of keys()) {
    const style = StyleSheet.flatten(key.props.style({ pressed: false }))
    expect(style).toMatchObject({
      flex: 1,
      borderRadius: radius.md,
      backgroundColor: palettes.dark.surfaceVariant,
    })
    expect(style.width).toBeUndefined()
    expect(StyleSheet.flatten(key.props.style({ pressed: true })).opacity).toBe(press.dim)
  }
})

test('disabled takes no touch, tells a screen reader on each key and steps back', () => {
  const { pad, keys, redraw } = draw({ disabled: true })
  expect(pad().props.pointerEvents).toBe('none')
  expect(flat(pad()).opacity).toBe(alpha.inert)
  expect(keys().map(key => key.props.disabled)).toEqual(Array(12).fill(true))
  redraw({ disabled: false })
  expect(pad().props.pointerEvents).toBe('auto')
  expect(flat(pad()).opacity).toBeUndefined()
  expect(keys().map(key => key.props.disabled)).toEqual(Array(12).fill(false))
})

test('at the floor it holds one height, and a change of side draws it anew', () => {
  expect(AMOUNT_KEYPAD).toEqual({ full: 4 * 56 + 3 * space.sm, floor: 4 * touch.min + 3 * space.sm })
  const { pad, redraw } = draw()
  expect(flat(pad())).toMatchObject({ flexShrink: 1, minHeight: AMOUNT_KEYPAD.floor })
  expect(flat(pad()).flexBasis).toBeUndefined()
  // Yoga keeps a flex basis once a style names one, so the side that names none is a view of its own.
  const full = pad().instance
  redraw({ atFloor: true })
  expect(flat(pad())).toMatchObject({ flexBasis: AMOUNT_KEYPAD.floor, flexShrink: 0 })
  const floor = pad().instance
  expect(floor === full).toBe(false)
  redraw({ atFloor: false })
  expect(flat(pad()).flexBasis).toBeUndefined()
  expect(pad().instance === floor).toBe(false)
})

test('at a height of its rows it holds one height, and a change of it draws nothing anew', () => {
  const { pad, redraw } = draw({ rowHeight: 49 })
  const before = pad().instance
  expect(flat(pad())).toMatchObject({ height: 4 * 49 + 3 * space.sm, flexShrink: 0 })
  redraw({ rowHeight: touch.min })
  expect(flat(pad()).height).toBe(AMOUNT_KEYPAD.floor)
  expect(pad().instance).toBe(before)
  redraw({ rowHeight: undefined })
  expect(flat(pad())).toMatchObject({ flexShrink: 1, minHeight: AMOUNT_KEYPAD.floor })
})

test('a row takes its share of the room, from 44 to its full height', () => {
  expect([0, 200, 212, 248, 900].map(keypadRowIn)).toEqual([44, 44, 47, 56, 56])
  expect(keypadHeight(keypadRowIn(212))).toBe(212)
})

test('in the lowest windows a key is drawn down to 40 and its target keeps 44', () => {
  expect(LOW_KEYPAD).toBe(4 * touch.min + 3 * 4)
  expect([0, LOW_KEYPAD, 194, 199.9, 200, 212, 900].map(room => lowKeypadRowIn(room))).toEqual([
    40, 40, 42, expect.closeTo(44, 1), 44, 47, 56,
  ])
  for (const room of [LOW_KEYPAD, 191, 194, 197, 200, 206, 240]) {
    expect(keypadHeight(lowKeypadRowIn(room))).toBeCloseTo(room)
  }
  const { pad, keys, redraw } = draw({ rowHeight: 40 })
  const before = pad().instance
  // Four targets of 44 with 4 between them, and faces of 40 with 8 between.
  expect(flat(pad())).toMatchObject({ height: LOW_KEYPAD, minHeight: LOW_KEYPAD, gap: 4, flexShrink: 0 })
  const faces = () =>
    keys().map(key => {
      const style = StyleSheet.flatten(key.props.style({ pressed: false }))
      const face = key.findAllByType(View).find(n => flat(n).position === 'absolute')
      return { fill: style.backgroundColor, face: face && flat(face) }
    })
  for (const { fill, face } of faces()) {
    expect(fill).toBe('transparent')
    expect(face).toMatchObject({ top: 2, bottom: 2, backgroundColor: palettes.dark.surfaceVariant, borderRadius: radius.md })
  }
  redraw({ rowHeight: touch.min })
  expect(flat(pad())).toMatchObject({ height: AMOUNT_KEYPAD.floor, minHeight: AMOUNT_KEYPAD.floor, gap: space.sm })
  expect(faces().every(({ fill, face }) => fill === palettes.dark.surfaceVariant && face === undefined)).toBe(true)
  expect(pad().instance).toBe(before)
})

// Neither screen that draws it can give it a width or a look of its own.
test('takes no style', () => {
  // @ts-expect-error the keypad has no `style`
  const { pad } = draw({ style: { width: 240 } })
  expect(flat(pad()).width).toBeUndefined()
})
