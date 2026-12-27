import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, StyleSheet } from 'react-native'
import { LETTER_STRIP, LetterBar } from '../src/components/LetterBar'
import { PickerSkeleton } from '../src/components/PickerSkeleton'
import { SearchField } from '../src/components/SearchField'
import { Skeleton } from '../src/components/Skeleton'
import { SortControl } from '../src/components/SortControl'
import { layout, rhythm, space } from '../src/theme'
import { clearance, COLUMN_CONTENT, drawnTexts, edgesOf, PHONES, setSideInsets, WIDE } from './support/clearance'
import { restoreWindow, setWindow } from './support/window'

// What stands over and beside a list that scrolls by itself. The list pads its own content, so each of
// these has to land on the same column by itself.

let tree: ReactTestRenderer.ReactTestRenderer | null = null

function render(node: React.JSX.Element): ReactTestRenderer.ReactTestRenderer {
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(node)
  })
  return tree!
}

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  setRTL(false)
  setSideInsets(0, 0)
  restoreWindow()
})

const nothing = (): void => undefined
const search = <SearchField value="" onChangeText={nothing} label="Search" />
const sort = <SortControl value="name" onChange={nothing} />
const bar = <LetterBar letters={['A', 'B']} onLetter={nothing} />
const root = (): Record<string, unknown> => {
  const drawn = tree!.toJSON() as ReactTestRenderer.ReactTestRendererJSON
  return StyleSheet.flatten(drawn.props.style)
}

describe.each(PHONES)('on a phone, $name', ({ width, height }) => {
  beforeEach(() => setWindow(width, height))

  it('keeps the style each had', () => {
    render(search)
    // The gap is the field's own, between its box and its label.
    expect(root()).toEqual({ gap: space.sm, paddingHorizontal: space.xl, marginBottom: rhythm.searchToList })
    render(sort)
    expect(root()).toEqual({
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      paddingHorizontal: space.xl,
      marginBottom: space.sm,
    })
    render(<PickerSkeleton />)
    expect(root()).toEqual({ paddingHorizontal: space.xl })
    render(bar)
    expect(root()).toEqual({ position: 'absolute', end: 0, justifyContent: 'center' })
  })
})

describe.each(WIDE)('in a $width by $height window, $name', window => {
  beforeEach(() => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
  })

  it.each([
    ['the search', search],
    ['the sort', sort],
  ])('%s starts and ends with the column', (_name, node) => {
    render(node)
    const edges = edgesOf(window, COLUMN_CONTENT)
    const drawn = drawnTexts(tree!.root).map(clearance)
    expect(Math.min(...drawn.map(sides => sides.start))).toBeGreaterThanOrEqual(edges.start)
    expect(Math.min(...drawn.map(sides => sides.end))).toBeGreaterThanOrEqual(edges.end)
    expect(root()).toMatchObject({ paddingStart: edges.start, paddingEnd: edges.end })
  })

  it('the waiting rows stand where the rows will', () => {
    render(<PickerSkeleton />)
    expect(root()).toMatchObject({
      paddingStart: edgesOf(window, COLUMN_CONTENT).start,
      paddingEnd: edgesOf(window, COLUMN_CONTENT).end,
    })
    expect(tree!.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
  })

  it('the letters stand in the end gutter of the column, and the strip over the rows by as much as on a phone', () => {
    render(bar)
    const gutter = edgesOf(window, COLUMN_CONTENT).end - space.xl
    expect(root().end).toBe(gutter)
    expect(gutter).toBeGreaterThanOrEqual(window.right)
    // The strip is wider than the gutter it stands in, by what it takes from the rows.
    expect(LETTER_STRIP - space.xl).toBe(20)
  })
})

it('a search in a sheet takes nothing from the window, since the sheet has a width of its own', () => {
  setWindow(1280, 800)
  render(<SearchField inSheet value="" onChangeText={nothing} label="Search" />)
  expect(root()?.paddingStart).toBeUndefined()
})

it('right to left the letters follow the end of the line, to the left inset', () => {
  setWindow(466, 678)
  setSideInsets(84, 0)
  setRTL(true)
  render(bar)
  expect(root().end).toBe(84)
  render(search)
  expect(root()).toMatchObject({ paddingStart: space.xl, paddingEnd: 84 + space.xl })
})

it('the column is one number, so a list and what stands over it cannot part', () => {
  expect(COLUMN_CONTENT).toBe(layout.column - 2 * space.xl)
})
