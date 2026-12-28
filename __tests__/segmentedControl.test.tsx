import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, StyleSheet, Text, View } from 'react-native'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { FontScaleProvider, Text as AppText } from '../src/components/Text'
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

// For a choice that is being acted on: it says what was chosen and takes no other.
test('disabled, it takes no press and says so to a screen reader', () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <SegmentedControl
        disabled
        options={[
          { label: 'sats', value: 'sats' },
          { label: 'BTC', value: 'btc' },
        ]}
        value="sats"
        onChange={() => undefined}
      />,
    )
  })
  for (const label of ['sats', 'BTC']) {
    const pressable = tree.root.findAll(
      node => node.props.disabled === true && node.findAllByType(Text).some(text => text.props.children === label),
    )
    expect(pressable.length).toBeGreaterThan(0)
    const host = tree.root
      .findAll(node => typeof node.type === 'string' && node.props.accessibilityState !== undefined)
      .find(node => node.findAllByType(Text).some(text => text.props.children === label))!
    expect(host.props.accessibilityState).toMatchObject({ disabled: true, selected: label === 'sats' })
  }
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

describe('one size for every label', () => {
  const start = Dimensions.get('window')

  function setScale(fontScale: number): void {
    const window = { ...start, fontScale }
    ReactTestRenderer.act(() => {
      Dimensions.set({ window, screen: window })
    })
  }

  let tree!: ReactTestRenderer.ReactTestRenderer

  function show(options: string[], value = options[0]!): void {
    const control = (
      <FontScaleProvider>
        <SegmentedControl
          options={options.map((label, at) => ({ label, value: String(at) }))}
          value={String(options.indexOf(value))}
          onChange={() => undefined}
        />
      </FontScaleProvider>
    )
    ReactTestRenderer.act(() => {
      tree.update(control)
    })
  }

  const texts = () => tree.root.findAllByType(Text)
  const sizes = () => texts().map(node => StyleSheet.flatten(node.props.style).fontSize as number)

  function laidOut(label: string, lines: string[]): void {
    const node = texts().find(text => text.props.children === label)!
    ReactTestRenderer.act(() => {
      node.props.onTextLayout({ nativeEvent: { lines: lines.map(text => ({ text })) } })
    })
  }

  beforeEach(() => {
    setScale(3)
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(<FontScaleProvider>{null}</FontScaleProvider>)
    })
  })

  afterEach(() => {
    setScale(start.fontScale)
  })

  test('a label that comes down brings the others to its size', () => {
    show(['Spark', 'Lightning', 'On-chain'])
    const full = sizes()[0]!
    expect(sizes()).toEqual([full, full, full])
    laidOut('Lightning', ['Lightn', 'ing'])
    const shared = sizes()[0]!
    expect(shared).toBeCloseTo(full * (6 / 9) * 0.95)
    expect(sizes()).toEqual([shared, shared, shared])
  })

  test('the smallest wins, whichever label names it and in whichever order', () => {
    show(['Spark', 'Lightning', 'Bitcoin'])
    const full = sizes()[0]!
    // Both laid out at the full size before either shrinks, as one frame brings them.
    const [, lightning, bitcoin] = texts()
    ReactTestRenderer.act(() => {
      lightning!.props.onTextLayout({ nativeEvent: { lines: [{ text: 'Lightn' }, { text: 'ing' }] } })
      bitcoin!.props.onTextLayout({ nativeEvent: { lines: [{ text: 'Bitcoi' }, { text: 'n' }] } })
    })
    const shared = full * (6 / 9) * 0.95
    for (const size of sizes()) {
      expect(size).toBeCloseTo(shared)
    }
    laidOut('Bitcoin', ['Bitco', 'in'])
    for (const size of sizes()) {
      expect(size).toBeCloseTo(shared * (5 / 7) * 0.95)
    }
  })

  test('choosing another segment keeps the size', () => {
    show(['Spark', 'Lightning'])
    laidOut('Lightning', ['Lightn', 'ing'])
    const shared = sizes()
    show(['Spark', 'Lightning'], 'Lightning')
    expect(sizes()).toEqual(shared)
  })

  test('other words start over from the full size, the labels that stay included', () => {
    show(['Spark', 'Lightning'])
    const full = sizes()[0]!
    laidOut('Lightning', ['Lightn', 'ing'])
    show(['Spark', 'Rede'])
    expect(sizes()).toEqual([full, full])
    show(['Spark', 'Lightning'])
    expect(sizes()).toEqual([full, full])
    laidOut('Lightning', ['Lightn', 'ing'])
    show(['Lightning', 'Rede'])
    expect(sizes()).toEqual([full, full])
    laidOut('Lightning', ['Lightn', 'ing'])
    const shared = sizes()[0]!
    expect(shared).toBeLessThan(full)
    expect(sizes()).toEqual([shared, shared])
  })

  test('a label that stays while another changes asks for its size again', () => {
    show(['Spark', 'Lightning'])
    const full = sizes()[0]!
    laidOut('Lightning', ['Lightn', 'ing'])
    show(['Rede', 'Lightning'])
    expect(sizes()).toEqual([full, full])
    laidOut('Lightning', ['Lightn', 'ing'])
    const shared = sizes()[0]!
    expect(shared).toBeLessThan(full)
    expect(sizes()).toEqual([shared, shared])
  })

  test('another window width starts over, and once more when it has settled', () => {
    jest.useFakeTimers()
    try {
      show(['Spark', 'Lightning'])
      const full = sizes()[0]!
      laidOut('Lightning', ['Lightn', 'ing'])
      const window = { ...Dimensions.get('window'), width: 320 }
      ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
      expect(sizes()).toEqual([full, full])
      laidOut('Lightning', ['Lightn', 'ing'])
      expect(sizes()[0]).toBeLessThan(full)
      ReactTestRenderer.act(() => jest.advanceTimersByTime(500))
      expect(sizes()).toEqual([full, full])
    } finally {
      ReactTestRenderer.act(() => tree.unmount())
      jest.useRealTimers()
    }
  })

  test('another window width leaves labels that fit as they are', () => {
    show(['Spark', 'Lightning'])
    const before = tree.root.findAllByType(Text)
    const window = { ...Dimensions.get('window'), width: 320 }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    expect(tree.root.findAllByType(Text).every((label, i) => label === before[i])).toBe(true)
  })

  test('another text size starts over', () => {
    show(['Spark', 'Lightning'])
    const full = sizes()[0]!
    laidOut('Lightning', ['Lightn', 'ing'])
    setScale(2)
    expect(sizes()).toEqual([full, full])
  })
})
