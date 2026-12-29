import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Animated, StyleSheet } from 'react-native'
import { SuccessMark } from '../src/components/SuccessMark'
import { TabIcon } from '../src/components/TabIcon'
import { atRest } from './support/atRest'

let tree: ReactTestRenderer.ReactTestRenderer | null = null

beforeEach(() => jest.useFakeTimers())

afterEach(() => {
  ReactTestRenderer.act(() => tree?.unmount())
  tree = null
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const transform = () =>
  StyleSheet.flatten(
    tree!.root.find(node => typeof node.type === 'string' && node.props.testID === 'success-mark').props.style,
  ).transform

async function render(reduced: boolean): Promise<void> {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced)
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<SuccessMark />)
  })
}

test('is the received badge’s 96, and 40 beside its word', async () => {
  await render(false)
  const sizes = () => {
    const { padding } = StyleSheet.flatten(
      tree!.root.find(node => typeof node.type === 'string' && node.props.testID === 'success-mark').props.style,
    )
    return [padding, tree!.root.findByType(TabIcon).props.size]
  }
  expect(sizes()).toEqual([24, 48])
  await ReactTestRenderer.act(async () => tree!.update(<SuccessMark size={40} />))
  expect(sizes()).toEqual([8, 24])
})

test('grows in with full motion', async () => {
  const timing = jest.spyOn(Animated, 'timing')
  await render(false)
  expect(timing).toHaveBeenCalledTimes(2)
  expect(transform()).toHaveLength(1)
  expect(atRest(transform())).toBe(false)
})

// The setting answers once the mark has begun to grow, so the size is written and not left where it was.
test('stands at its full size as soon as the phone says it reduces motion', async () => {
  await render(true)
  // The value reaches the drawing on the frame after it is set.
  await ReactTestRenderer.act(async () => {
    tree!.update(<SuccessMark />)
  })
  expect(atRest(transform())).toBe(true)
})
