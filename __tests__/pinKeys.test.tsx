import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, View } from 'react-native'
import { LiquidGlassView } from '@callstack/liquid-glass'
import '../src/i18n'
import { PinScreen } from '../src/screens/PinScreen'
import { DollarModeProvider } from '../src/wallet/dollarMode'
import { PadKey } from '../src/components/PadKey'
import { palettes, radius } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// As on iOS 26, where the native glass is available and draws a light rim the theme cannot reach.
jest.mock('@callstack/liquid-glass', () => ({
  ...jest.requireActual('../__mocks__/@callstack/liquid-glass'),
  isLiquidGlassSupported: true,
}))

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <DollarModeProvider>
        <PinScreen mode="enter" onDone={async () => undefined} />
      </DollarModeProvider>,
    )
  })
  return tree
}

test('the keys are the same solid fill where the native glass exists, with no outline', async () => {
  const tree = await render()
  const faces = tree.root
    .findAllByType(View)
    .map(node => StyleSheet.flatten(node.props.style) ?? {})
    .filter(style => style.width === 72 && style.overflow === 'hidden')

  expect(tree.root.findAllByType(LiquidGlassView)).toHaveLength(0)
  // Ten digits, and the slot of the key that is not there.
  expect(faces.filter(style => style.backgroundColor === colors.surface)).toHaveLength(10)
  expect(faces.every(style => style.borderWidth === undefined)).toBe(true)
})

// The amount keypad draws the same key in rows that give up height. Here every key keeps its 72 by 72
// and the grid keeps wrapping them.
test('every key and the grid keep their size and place', async () => {
  const tree = await render()
  const styled = tree.root.findAllByType(View).map(node => StyleSheet.flatten(node.props.style) ?? {})
  const grid = styled.filter(style => style.flexWrap === 'wrap' && style.direction === 'ltr')
  expect(grid).toHaveLength(1)
  expect(grid[0]).toMatchObject({ flexDirection: 'row', width: 72 * 3 + 12 * 2, gap: 12, justifyContent: 'center' })
  const faces = styled.filter(style => style.width === 72 && style.overflow === 'hidden')
  expect(faces).toHaveLength(12)
  for (const face of faces) {
    expect(face).toMatchObject({ height: 72, borderRadius: radius.full })
    expect(face.flex).toBeUndefined()
  }
  for (const key of tree.root.findAllByType(PadKey)) {
    const boxes = key.findAllByType(View).map(node => StyleSheet.flatten(node.props.style) ?? {})
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    expect(boxes.slice(0, 3).every(box => box.width === 72 && box.height === 72 && box.flex === undefined)).toBe(true)
  }
})
