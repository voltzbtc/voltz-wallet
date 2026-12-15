import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Text, View } from 'react-native'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { Text as AppText } from '../src/components/Text'
import { palettes, textScale, touch } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

function render(): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <SegmentedControl
        options={[
          { label: 'Spark', value: 'spark' },
          { label: 'Lightning', value: 'ln' },
        ]}
        value="spark"
        onChange={() => undefined}
      />,
    )
  })
  return tree
}

function segment(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  return tree.root
    .findAll(n => typeof n.props.onPress === 'function' && typeof n.props.style === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === label))!
}

const fill = (node: ReturnType<typeof segment>, pressed: boolean) =>
  StyleSheet.flatten(node.props.style({ pressed })).backgroundColor

// A segment that changes nothing under the finger reads as dead until the choice lands.
test('a segment not chosen lights up while pressed, from the theme', () => {
  const tree = render()
  const other = segment(tree, 'Lightning')
  expect(fill(other, false)).toBeUndefined()
  expect(fill(other, true)).toBe(colors.pressedOverlay)
})

test('the chosen segment keeps its own fill while pressed', () => {
  const tree = render()
  const chosen = segment(tree, 'Spark')
  expect(fill(chosen, true)).toBe(colors.segmentActive)
})

function labels(options: string[]) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <SegmentedControl
        options={options.map(label => ({ label, value: label }))}
        value={options[0]!}
        onChange={() => undefined}
      />,
    )
  })
  return tree.root.findAllByType(AppText).map(node => node.props)
}

test('a label wraps between words and is never cut', () => {
  for (const label of labels(['Você autorizou', 'Autorizaram você'])) {
    expect(label.numberOfLines).toBeUndefined()
    expect(label.ellipsizeMode).toBeUndefined()
    expect(label.wholeWords).toBe(true)
    expect(label.leastScale).toBe(textScale.wordLeast)
    // A wrapped label fills its segment, so only the alignment centres its lines.
    expect(StyleSheet.flatten(label.style).textAlign).toBe('center')
    // A label beside an icon would otherwise take its full width and leave the segment.
    expect(StyleSheet.flatten(label.style).flexShrink).toBe(1)
  }
})

test('the track grows with its labels', () => {
  const track = StyleSheet.flatten(render().root.findAllByType(View)[0]!.props.style)
  expect(track.minHeight).toBe(touch.selector)
  expect(track.height).toBeUndefined()
})

test('up to three labels follow the text size without limit, and more stop at twice the default', () => {
  expect(labels(['a', 'b', 'c']).map(label => label.maxFontSizeMultiplier)).toEqual([undefined, undefined, undefined])
  expect(labels(['a', 'b', 'c', 'd']).map(label => label.maxFontSizeMultiplier)).toEqual(Array(4).fill(textScale.crowdedMax))
})
