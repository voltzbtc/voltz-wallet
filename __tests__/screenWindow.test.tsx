import React, { useState } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, ScrollView, StyleSheet, Text, TextInput } from 'react-native'
import { Screen } from '../src/components/Screen'
import { HeaderTitle } from '../src/components/HeaderTitle'
import { layout, palettes, rhythm, space } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

// What a screen draws at in each window. A phone's window with no side inset keeps every style it had
// before the caps, key by key, and every other one is held to a width and clears its own insets.

const mockInsets = { top: 47, bottom: 34, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

const background = palettes.dark.background
const pay = <Text>pay</Text>
const body = <Text>body</Text>

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

function render(node: React.JSX.Element): ReactTestRenderer.ReactTestRenderer {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(node)
  })
  return tree!
}

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  setRTL(false)
  Object.assign(mockInsets, { left: 0, right: 0 })
  restoreWindow()
})

type Styled = Record<string, unknown>
const flat = (style: unknown): Styled => StyleSheet.flatten(style as never) as Styled
const scroller = () => tree!.root.findByType(ScrollView)
const content = () => flat(scroller().props.contentContainerStyle)
const holding = (text: string): Styled =>
  flat(tree!.root.findAll(node => node.props.children === text)[0]!.parent!.props.style)

describe('a phone with no side inset', () => {
  it.each([[320, 568], [390, 844], [599, 1000]])('keeps every style at %i by %i', (width, height) => {
    setWindow(width, height)
    render(<Screen scroll layout="padded" footer={pay}>{body}</Screen>)
    expect(content()).toEqual({ paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: 0 })
    expect(flat(scroller().props.style)).toEqual({ flex: 1, backgroundColor: background })
    expect(holding('pay')).toEqual({ paddingBottom: 34 })
  })

  it('keeps the three layouts, and asking for the step changes none of them', () => {
    setWindow(390, 844)
    render(<Screen layout="padded" measure="step">{body}</Screen>)
    expect(holding('body')).toEqual({
      flex: 1,
      backgroundColor: background,
      paddingHorizontal: space.xl,
      paddingTop: space.xl,
      paddingBottom: space.xl + 34,
    })
    render(<Screen layout="center" measure="step">{body}</Screen>)
    expect(content()).toEqual({
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: space.xl,
      paddingBottom: space.xl + 34,
    })
  })
})

describe('a window with width to spare', () => {
  const width = 1024
  const inside = (style: Styled): number => width - (style.paddingStart as number) - (style.paddingEnd as number)

  beforeEach(() => setWindow(width, 800))

  it.each(['padded', 'center'] as const)('holds %s to the column with its gutters inside', which => {
    render(<Screen scroll layout={which}>{body}</Screen>)
    expect(inside(content())).toBe(layout.column - 2 * space.xl)
    render(<Screen scroll layout={which} measure="step">{body}</Screen>)
    expect(inside(content())).toBe(layout.step)
  })

  it('fills the window with the background and the scroll area', () => {
    render(<Screen scroll layout="padded" footer={pay}>{body}</Screen>)
    expect(flat(scroller().props.style)).toEqual({ flex: 1, backgroundColor: background })
  })

  it('holds what does not scroll, with the background still at the edges', () => {
    render(<Screen layout="padded">{body}</Screen>)
    const root = holding('body')
    expect(inside(root)).toBe(layout.column - 2 * space.xl)
    expect(root.backgroundColor).toBe(background)
    expect(root.maxWidth).toBeUndefined()
  })

  it('adds to the padding a plain screen that scrolls gives itself', () => {
    render(<Screen scroll contentStyle={{ padding: space.xl }}>{body}</Screen>)
    expect(inside(content())).toBe(layout.column - 2 * space.xl)
  })

  it('leaves a plain screen that does not scroll to its own list, and holds its footer', () => {
    render(<Screen footer={pay}>{body}</Screen>)
    expect(holding('body').paddingStart).toBeUndefined()
    expect(inside(holding('pay'))).toBe(layout.column)
  })

  it('holds the footer to the box of its measure, since a footer pads its own action', () => {
    render(<Screen scroll layout="padded" measure="step" footer={pay}>{body}</Screen>)
    expect(inside(holding('pay'))).toBe(layout.step + 2 * space.xl)
  })
})

describe('a side inset', () => {
  // The closed Duo's strip, on the right.
  beforeEach(() => {
    setWindow(466, 678)
    Object.assign(mockInsets, { right: 62 })
  })

  it('is cleared by the content and the footer on its own side alone', () => {
    render(<Screen scroll layout="padded" footer={pay}>{body}</Screen>)
    expect(content()).toMatchObject({ paddingStart: space.xl, paddingEnd: 62 + space.xl })
    expect(holding('pay')).toMatchObject({ paddingStart: 0, paddingEnd: 62 })
  })

  it('is cleared on the same physical side right to left', () => {
    setRTL(true)
    render(<Screen scroll layout="padded" footer={pay}>{body}</Screen>)
    expect(content()).toMatchObject({ paddingStart: 62 + space.xl, paddingEnd: space.xl })
    expect(holding('pay')).toMatchObject({ paddingStart: 62, paddingEnd: 0 })
  })

  it('narrows the room a header title has', () => {
    render(<HeaderTitle>Contacts</HeaderTitle>)
    expect(flat(tree!.root.findAllByType(Text)[0]!.props.style).maxWidth).toBe(466 - 62 - 2 * 60)
    ReactTestRenderer.act(() => tree!.unmount())
    Object.assign(mockInsets, { right: 0 })
    render(<HeaderTitle>Contacts</HeaderTitle>)
    expect(flat(tree!.root.findAllByType(Text)[0]!.props.style).maxWidth).toBe(466 - 2 * 60)
  })
})

describe('the footer in a tall wide window', () => {
  beforeEach(() => setWindow(768, 1024))

  it('stands under the content, by the rhythm, and gives the body back once it passes the window', () => {
    render(<Screen scroll layout="padded" footer={pay}>{body}</Screen>)
    const list = flat(scroller().props.style)
    expect(list).toEqual({ flexGrow: 0, flexShrink: 1, backgroundColor: background })
    // The footer pads space.xl of its own above the action.
    expect((holding('pay').marginTop as number) + space.xl).toBe(rhythm.groupToAction)
  })

  it('keeps a centred message in the middle, with its footer', () => {
    render(<Screen layout="center" footer={pay}>{body}</Screen>)
    expect(flat(scroller().parent!.parent!.props.style)).toMatchObject({ flex: 1, justifyContent: 'center' })
  })

  it('stays at the bottom under a body that cannot scroll, which could not give way', () => {
    render(<Screen layout="padded" footer={pay}>{body}</Screen>)
    expect(holding('body').flex).toBe(1)
    expect(holding('pay').marginTop).toBeUndefined()
  })

  it('leaves a screen with no footer the whole window', () => {
    render(<Screen scroll layout="padded">{body}</Screen>)
    expect(flat(scroller().props.style).flex).toBe(1)
  })
})

// A fold, a rotation or a dragged window in the middle of a form.
describe('a window that changes size', () => {
  let mounts = 0
  function Form(): React.JSX.Element {
    const [typed, setTyped] = useState('')
    React.useEffect(() => {
      mounts += 1
    }, [])
    return <TextInput value={typed} onChangeText={setTyped} />
  }

  it.each([
    ['scrolling', <Screen scroll keyboard layout="padded" footer={pay}><Form /></Screen>],
    ['still', <Screen layout="padded" footer={pay}><Form /></Screen>],
    ['centred', <Screen layout="center" measure="step"><Form /></Screen>],
  ])('keeps what was typed on a %s screen', (_name, node) => {
    mounts = 0
    setWindow(390, 844)
    render(node)
    ReactTestRenderer.act(() => tree!.root.findByType(TextInput).props.onChangeText('alice'))
    const field = tree!.root.findByType(TextInput).instance
    for (const [width, height] of [[768, 1024], [1366, 1024], [844, 390], [390, 844]] as const) {
      setWindow(width, height)
      expect(tree!.root.findByType(TextInput).props.value).toBe('alice')
      expect(tree!.root.findByType(TextInput).instance).toBe(field)
    }
    expect(mounts).toBe(1)
  })
})
