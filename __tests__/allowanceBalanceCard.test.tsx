import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, StyleSheet } from 'react-native'
import '../src/i18n'
import { AllowanceBalanceCard } from '../src/components/AllowanceBalanceCard'
import { GradientButton } from '../src/components/GradientButton'
import { Touch } from '../src/components/Touch'
import { FontScaleProvider } from '../src/components/Text'
import { TabIcon } from '../src/components/TabIcon'

// The balance card's Atividade link sits beside its title, and its two actions side by side. Below
// the regroup width both stack, so no label breaks mid-word at the largest text size (I3).

const start = Dimensions.get('window')

function setScale(fontScale: number): void {
  const window = { ...start, width: 402, height: 874, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}

afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

function render(): ReactTestRenderer.ReactTestRenderer {
  let root!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    root = ReactTestRenderer.create(
      <AllowanceBalanceCard
        card={{ show: 'figure', usdb: 21_000_000n, sats: 0n, stale: false }}
        onActivity={jest.fn()}
        onRetry={jest.fn()}
        onAdd={jest.fn()}
        onMoveBack={jest.fn()}
      />,
    )
  })
  return root
}

// The nearest host View above a node.
function holderOf(node: ReactTestRenderer.ReactTestInstance): ReactTestRenderer.ReactTestInstance {
  let up = node.parent
  while (up && typeof up.type !== 'string') {
    up = up.parent
  }
  return up!
}

const direction = (node: ReactTestRenderer.ReactTestInstance) =>
  StyleSheet.flatten(holderOf(node).props.style).flexDirection

test('at the largest text size the link and the actions stack', () => {
  setScale(3.1)
  const root = render()
  const link = root.root.findAll(node => node.type === Touch && node.props.role === 'button')[0]
  expect(direction(link)).not.toBe('row')
  const buttons = root.root.findAllByType(GradientButton)
  expect(buttons).toHaveLength(2)
  expect(direction(buttons[0])).not.toBe('row')
})

test('at the default text size the link and the actions stay side by side', () => {
  setScale(1)
  const root = render()
  const link = root.root.findAll(node => node.type === Touch && node.props.role === 'button')[0]
  expect(direction(link)).toBe('row')
  expect(direction(root.root.findAllByType(GradientButton)[0])).toBe('row')
})

// Yoga keeps the basis a view got in the column when the same view takes `flex: 1` in the row, so
// both groups are mounted for the side they draw (see Regroup).
test('a size changed with the card open lays the link and the actions out on views mounted for it', () => {
  setScale(3.1)
  const root = render()
  const groups = () => [
    holderOf(root.root.findAll(node => node.type === Touch && node.props.role === 'button')[0]),
    holderOf(root.root.findAllByType(GradientButton)[0]),
  ]
  const stacked = groups()
  setScale(1)
  const beside = groups()
  expect(beside.map((group, i) => group === stacked[i])).toEqual([false, false])
  // A size change that keeps the same side mounts nothing again.
  setScale(1.1)
  expect(groups().map((group, i) => group === beside[i])).toEqual([true, true])
})

// A fixed 16 beside a label drawn at 50pt reads as a speck.
test('the Activity mark follows the label: 16 at the default size and the label\'s share of it at the largest', () => {
  const sizeAt = (fontScale: number): number => {
    setScale(fontScale)
    let root!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      root = ReactTestRenderer.create(
        <FontScaleProvider>
          <AllowanceBalanceCard card={{ show: 'loading' }} onActivity={jest.fn()} onRetry={jest.fn()} />
        </FontScaleProvider>,
      )
    })
    return root.root.findByType(TabIcon).props.size
  }
  expect(sizeAt(1)).toBe(16)
  expect(sizeAt(3.571)).toBeCloseTo(16 * 3.571)
})
