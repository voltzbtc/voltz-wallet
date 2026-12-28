import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, StyleSheet, View } from 'react-native'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import { Regroup } from '../src/components/Regroup'
import { useSideBySide } from '../src/hooks/useSideBySide'

// A view kept while its group turns from a column to a row keeps the flex basis worked out in the
// column, so a group is mounted for the side it draws (I1), and at one side nothing is mounted again
// (I2).

const start = Dimensions.get('window')

function setWindow(width: number, fontScale: number): void {
  const window = { ...start, width, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}

afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

function Group({ tint = 'black' }: { tint?: string }): React.JSX.Element {
  const sideBySide = useSideBySide()
  return (
    <Regroup testID="group" style={{ flexDirection: sideBySide ? 'row' : 'column', backgroundColor: tint }}>
      <View testID="text" style={sideBySide && { flex: 1 }} />
    </Regroup>
  )
}

function render(): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<Group />)
  })
  return tree
}

const host = (tree: ReactTestRenderer.ReactTestRenderer, testID: string) =>
  tree.root.find(node => typeof node.type === 'string' && node.props.testID === testID)
const styleOf = (node: ReactTestRenderer.ReactTestInstance) => StyleSheet.flatten(node.props.style)

// The sizes of an iPhone whose text goes from the largest back to the default, and of a window that
// changes width at one text size, as a split screen does.
test.each<[string, [number, number], [number, number]]>([
  ['the text size', [402, 3.1], [402, 1]],
  ['the window width', [320, 1.2], [402, 1.2]],
])('%s turning a column into a row mounts the group and its children again', (_, from, to) => {
  setWindow(...from)
  const tree = render()
  const group = host(tree, 'group')
  const text = host(tree, 'text')
  expect(styleOf(group).flexDirection).toBe('column')

  setWindow(...to)
  expect(styleOf(host(tree, 'group')).flexDirection).toBe('row')
  expect(styleOf(host(tree, 'text')).flex).toBe(1)
  expect(host(tree, 'group') === group).toBe(false)
  expect(host(tree, 'text') === text).toBe(false)
})

test('a render or a size on the same side keeps the group and its children', () => {
  setWindow(402, 1)
  const tree = render()
  const group = host(tree, 'group')
  const text = host(tree, 'text')

  ReactTestRenderer.act(() => tree.update(<Group tint="white" />))
  expect(styleOf(host(tree, 'group')).backgroundColor).toBe('white')
  setWindow(402, 1.235)
  expect(host(tree, 'group') === group).toBe(true)
  expect(host(tree, 'text') === text).toBe(true)
})

// What reads the hook and turns no View of its own. A new reader that lays a group out by it draws
// the group with Regroup, and one that does not is named here with what it does instead.
const TURNS_NO_VIEW = [
  // What is pinned over the scroll and the keypad's share. Both sides are columns, and what takes
  // another share is keyed by the side it is on.
  'src/components/AmountSheet.tsx',
  // The height of a row and the lines of its name; the row's two sides are a FigureRow.
  'src/components/AssetList.tsx',
  // Whether a short address wraps or is cut in the middle, one text either way.
  'src/components/ChunkedAddress.tsx',
  // The height of a multiline input, which stays mounted for the text and the focus it holds.
  'src/components/Field.tsx',
  // The name and the value are children of a Fragment beside and of a View stacked, two component
  // types, which React never keeps across the turn. The row itself stays a row.
  'src/components/MenuRow.tsx',
  // The lines of the label inside a FigureRow, and the height its skeleton takes.
  'src/components/PriceCard.tsx',
  // The height of the band and what it draws inside a FigureRow.
  'src/components/PriceStrip.tsx',
  // The lines of a value inside a FigureRow.
  'src/components/TransactionDetail.tsx',
  // Whether a card draws its avatar while the list is edited. The card stays a row.
  'src/components/WalletList.tsx',
  // The heights charge mode's column is worked out from. A form it chooses draws a header keyed by its rows.
  'src/hooks/useChargeLayout.ts',
  // Whether the pinned button's label keeps to one line.
  'src/screens/AllowancesScreen.tsx',
  // Which of the footer's answer and summary comes first. Both stay in one column and neither takes a
  // flex, and a new mount would read the answer out again.
  'src/screens/BatchScreen.tsx',
  // The limits line is a Row or a View, two component types, which React never keeps across the turn.
  'src/screens/ConvertSpark.tsx',
  // The width of a word's cell, by its minimum. Both sides name one basis, and the fields stay mounted
  // for the word and the focus they hold.
  'src/screens/ImportScreen.tsx',
]

test('every reader of useSideBySide turns its group with Regroup, or is named as turning none', () => {
  const root = join(__dirname, '..')
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : []
    })
  const readers = sources(join(root, 'src'))
    .map(path => ({ name: relative(root, path), text: readFileSync(path, 'utf8') }))
    .filter(file => /import \{ useSideBySide \}/.test(file.text) && file.name !== 'src/components/Regroup.tsx')
  expect(readers.map(file => file.name)).toContain('src/components/ReceivedAllowanceRow.tsx')
  expect(readers.filter(file => !file.text.includes('<Regroup')).map(file => file.name).sort()).toEqual(TURNS_NO_VIEW)
})
