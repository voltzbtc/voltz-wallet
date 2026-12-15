import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, ScrollView, StyleSheet, Text, View } from 'react-native'
import { FooterAnswer, Screen } from '../src/components/Screen'

// An answer above a footer's action follows its content up to a third of the window and scrolls
// inside itself past that, so the action under it stays on screen at any text size (I1). Below the
// cap it carries nothing that would cut it (I2).

const start = Dimensions.get('window')

function setWindow(fontScale: number): void {
  const window = { ...start, width: 402, height: 874, fontScale }
  ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
}

afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

function render(): ReactTestRenderer.ReactTestRenderer {
  let root!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    root = ReactTestRenderer.create(
      <Screen
        footer={
          <View>
            <FooterAnswer>
              <Text>The network refused the authorization. Nothing was authorized.</Text>
            </FooterAnswer>
            <Text accessibilityRole="button">Authorize</Text>
          </View>
        }>
        <Text>body</Text>
      </Screen>,
    )
  })
  return root
}

const answerOf = (root: ReactTestRenderer.ReactTestRenderer) =>
  root.root.find(node => node.type === ScrollView && node.props.testID === 'footer-answer')

test('at the largest text size the answer is capped at a third of the window and the action follows it', () => {
  setWindow(3.1)
  const root = render()
  const style = StyleSheet.flatten(answerOf(root).props.style)
  expect(style.maxHeight).toBeCloseTo(874 / 3)
  expect(style.flexGrow).toBe(0)

  // The action is a sibling after the answer, outside the scrolling part, so it is read after it.
  const footer = root.root.findByType(FooterAnswer).parent!
  const texts = root.root.findAllByType(Text).map(node => node.props.children)
  expect(texts.indexOf('Authorize')).toBeGreaterThan(texts.indexOf('The network refused the authorization. Nothing was authorized.'))
  expect(footer.findAll(node => node.type === Text && node.props.children === 'Authorize')).toHaveLength(1)
  expect(answerOf(root).findAll(node => node.type === Text && node.props.children === 'Authorize')).toHaveLength(0)
})

test('at the default text size the answer carries no height of its own, only the same cap', () => {
  setWindow(1)
  const root = render()
  const style = StyleSheet.flatten(answerOf(root).props.style)
  expect(style.maxHeight).toBeCloseTo(874 / 3)
  expect(style.height).toBeUndefined()
  expect(style.flex).toBeUndefined()
  expect(style.overflow).toBeUndefined()
  expect(answerOf(root).props.alwaysBounceVertical).toBe(false)
})

// An answer that replaces another can run past the cap too, and nothing else says that it scrolls.
test('an answer past the cap shows its bar once for each height it takes', () => {
  setWindow(3.1)
  const root = render()
  const flashes: jest.Mock = answerOf(root).instance.flashScrollIndicators.mockClear()
  const grow = (height: number) => {
    ReactTestRenderer.act(() => answerOf(root).props.onContentSizeChange(300, height))
  }
  const seen = [400, 400, 500, 200, 400].map(height => {
    grow(height)
    return flashes.mock.calls.length
  })
  expect(seen).toEqual([1, 1, 2, 2, 3])
})
