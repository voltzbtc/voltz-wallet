import React from 'react'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Sheet } from '../src/components/Sheet'
import { useSideBySide } from '../src/hooks/useSideBySide'
import { HeldWidth } from '../src/hooks/useWindowLayout'
import { layout, palettes, radius, space } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

const mockInsets = { top: 47, bottom: 34, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

const colors = palettes.dark

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null
const onClose = jest.fn()

function render(children: React.ReactNode = <Text>body</Text>): void {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <Sheet visible onClose={onClose} closeLabel="close">
        {children}
      </Sheet>,
    )
  })
}

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  onClose.mockClear()
  setRTL(false)
  Object.assign(mockInsets, { left: 0, right: 0 })
  restoreWindow()
})

type Styled = Record<string, number | string | undefined>
const flat = (style: unknown): Styled => StyleSheet.flatten(style as never) as Styled
const panel = (): Styled =>
  tree!.root
    .findAllByType(View)
    .map(node => flat(node.props.style))
    .find(style => style?.backgroundColor === colors.sheet)!
const above = () => tree!.root.findAll(node => node.props.accessibilityLabel === 'close')[0]!
const scrim = () =>
  tree!.root.findAll(node => flat(node.props.style)?.backgroundColor === colors.scrim && node.props.onPress)[0]!
// Over the whole window, corners and side strips included, and closing it. The strip above the panel is
// the one a screen reader or a keyboard finds, since iOS touches the middle of what it activates.
function expectWholeWindowDimmed(): void {
  expect(flat(scrim().props.style)).toEqual({
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim,
  })
  expect(scrim().props).toMatchObject({
    accessible: false,
    focusable: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  })
  expect(flat(above().props.style)).toEqual({ flex: 1 })
  ReactTestRenderer.act(() => scrim().props.onPress())
  expect(onClose).toHaveBeenCalledTimes(1)
}
const handle = (): Styled =>
  flat(tree!.root.findAll(node => node.type === View && node.props.onMoveShouldSetResponder)[0]!.props.style)
const body = () => tree!.root.findByType(ScrollView).props

it('keeps every style of a phone with no side inset', () => {
  setWindow(599, 1000)
  render()
  expect(panel()).toEqual({
    backgroundColor: colors.sheet,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderCurve: 'continuous',
    paddingHorizontal: space.xl,
    gap: space.lg,
    paddingBottom: space.xl + 34,
    maxHeight: '90%',
    transform: [{ translateY: expect.anything() }],
  })
  expectWholeWindowDimmed()
  expect(handle().marginHorizontal).toBe(-space.xl)
  expect(flat(body().style)).toEqual({ marginHorizontal: -space.xl })
  expect(flat(body().contentContainerStyle)).toEqual({ paddingHorizontal: space.xl, gap: space.lg })
})

describe('in a window with width to spare', () => {
  const width = 1024
  beforeEach(() => {
    setWindow(width, 768)
    Object.assign(mockInsets, { left: 24, right: 80 })
  })

  it('stops at 600 with 500 inside, centred in the usable width and flush with the bottom', () => {
    render()
    const style = panel()
    const [start, end] = [style.marginStart as number, style.marginEnd as number]
    expect(width - start - end).toBe(layout.column)
    expect(start - 24).toBe(end - 80)
    expect(layout.column - (style.paddingStart as number) - (style.paddingEnd as number)).toBe(layout.step)
    expect(flat(above().props.style)).toEqual({ flex: 1 })
    expect(style.maxHeight).toBe('90%')
    expect(style.paddingBottom).toBe(space.xl + 34)
  })

  it('dims the whole window behind it, the strips at its sides included', () => {
    render()
    expectWholeWindowDimmed()
  })

  it('runs the grabber strip and the scroll from edge to edge of the panel', () => {
    render()
    const pad = panel().paddingStart as number
    expect(handle().marginHorizontal).toBe(-pad)
    expect(flat(body().style)).toMatchObject({ marginStart: -pad, marginEnd: -pad })
    expect(flat(body().contentContainerStyle)).toMatchObject({ paddingStart: pad, paddingEnd: pad })
  })
})

describe('in a narrow window with a side inset', () => {
  beforeEach(() => {
    setWindow(466, 678)
    Object.assign(mockInsets, { right: 62 })
  })

  it.each([
    [false, space.xl, 62 + space.xl],
    [true, 62 + space.xl, space.xl],
  ])('fills the window and clears the inset with what it holds (right to left: %s)', (rtl, start, end) => {
    setRTL(rtl)
    render()
    expect(panel()).toMatchObject({ paddingStart: start, paddingEnd: end })
    expect(panel().marginStart).toBeUndefined()
    expectWholeWindowDimmed()
    expect(flat(body().style)).toMatchObject({ marginStart: -start, marginEnd: -end })
    expect(flat(body().contentContainerStyle)).toMatchObject({ paddingStart: start, paddingEnd: end })
    // The strip a finger drags stops at the inset, which also centres the grabber over the content.
    expect(handle().marginHorizontal).toBe(-space.xl)
  })
})

// The menu is a third of a tablet's window, and a sheet opened from it is not.
it('regroups what it holds by itself, whatever opened it', () => {
  const beside: boolean[] = []
  function Probe(): null {
    beside.push(useSideBySide())
    return null
  }
  setWindow(1024, 1366, 1.353)
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <HeldWidth.Provider value={376}>
        <Probe />
        <Sheet visible onClose={() => undefined} closeLabel="close">
          <Probe />
        </Sheet>
      </HeldWidth.Provider>,
    )
  })
  expect(beside).toEqual([false, true])
})

it('keeps what was typed when the window changes size', () => {
  function Form(): React.JSX.Element {
    const [typed, setTyped] = React.useState('')
    return <TextInput value={typed} onChangeText={setTyped} />
  }
  setWindow(390, 844)
  render(<Form />)
  ReactTestRenderer.act(() => tree!.root.findByType(TextInput).props.onChangeText('21'))
  const field = tree!.root.findByType(TextInput).instance
  for (const [width, height] of [[1024, 1366], [844, 390], [390, 844]] as const) {
    setWindow(width, height)
    expect(tree!.root.findByType(TextInput).props.value).toBe('21')
    expect(tree!.root.findByType(TextInput).instance).toBe(field)
  }
})

// iOS holds a Modal to portrait on an iPhone unless told otherwise, and turns the window under it.
describe('every Modal', () => {
  it('may turn with the window', () => {
    render()
    expect(tree!.root.findByType(Modal).props.supportedOrientations).toEqual(
      expect.arrayContaining(['portrait', 'landscape-left', 'landscape-right']),
    )
  })

  it('says so in the source, wherever one is written', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap(name => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : []
      })
    const count = (source: string, of: RegExp): number => source.match(of)?.length ?? 0
    const written = files(join(__dirname, '..', 'src')).flatMap(path => {
      const source = readFileSync(path, 'utf8')
      const modals = count(source, /<Modal\b/g)
      return modals === 0 ? [] : [{ modals, turning: count(source, /supportedOrientations=\{MODAL_ORIENTATIONS\}/g) }]
    })
    expect(written.length).toBeGreaterThan(0)
    for (const { modals, turning } of written) {
      expect(turning).toBe(modals)
    }
  })
})
