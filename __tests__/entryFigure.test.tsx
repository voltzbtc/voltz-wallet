import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Text } from 'react-native'
import { EntryFigure } from '../src/components/EntryFigure'
import { font, palettes } from '../src/theme'

type Tree = ReactTestRenderer.ReactTestRenderer
type Style = { fontSize?: number; lineHeight?: number; minHeight?: number; color?: string }

let tree: Tree

async function draw(props: Partial<React.ComponentProps<typeof EntryFigure>>): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<EntryFigure figure="21,00" money={{ before: 'R$\u00a0', after: '' }} unit="sats" {...props} />)
  })
}

const paragraph = (): ReactTestRenderer.ReactTestInstance => tree.root.findAllByType(Text)[0]!
const styleOf = (node: ReactTestRenderer.ReactTestInstance): Style => StyleSheet.flatten(node.props.style) as Style
// The whole paragraph as it reads, its runs in order.
const read = (node: ReactTestRenderer.ReactTestInstance): string =>
  node.children.map(child => (typeof child === 'string' ? child : read(child))).join('')
const runs = (): ReactTestRenderer.ReactTestInstance[] => tree.root.findAllByType(Text).slice(1)

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree.unmount())
})

test('draws the currency before or after the digits, small and muted, in one paragraph on one line', async () => {
  await draw({})
  expect(read(paragraph())).toBe('R$\u00a021,00')
  expect(paragraph().props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true })
  expect(styleOf(paragraph())).toMatchObject({ fontSize: font.size.display, color: palettes.dark.text })
  expect(runs()).toHaveLength(1)
  expect(styleOf(runs()[0]!)).toMatchObject({ fontSize: font.size.lg, color: palettes.dark.textSecondary })
  await draw({ money: { before: '', after: '\u00a0€' } })
  expect(read(paragraph())).toBe('21,00\u00a0€')
})

test('a unit follows the digits, held to them by a space that never breaks', async () => {
  await draw({ figure: '7\u00a0852', money: null })
  expect(read(paragraph())).toBe('7\u00a0852\u00a0sats')
  expect(styleOf(runs()[0]!)).toMatchObject({ fontSize: font.size.lg, color: palettes.dark.textSecondary })
})

test('the digits are muted while nothing is typed', async () => {
  await draw({ figure: '0', empty: true })
  expect(styleOf(paragraph()).color).toBe(palettes.dark.textSecondary)
})

// The sheet names no line, and what it draws may not move. A screen that holds the figure's place does.
test('it names a line of its own only when asked', async () => {
  await draw({})
  expect(styleOf(paragraph()).lineHeight).toBeUndefined()
  await draw({ heldLine: true })
  expect(styleOf(paragraph())).toMatchObject({ lineHeight: font.leading.display - 0.5, minHeight: font.leading.display })
})
