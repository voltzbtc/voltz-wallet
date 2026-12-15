import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, StyleSheet, Text as NativeText } from 'react-native'
import { MenuFit, MenuRow } from '../src/components/MenuRow'
import { TabIcon } from '../src/components/TabIcon'
import { Text } from '../src/components/Text'
import { space } from '../src/theme'

// A row's value is a setting in words, which wraps between words. An address or a link has no words to
// wrap at, so a row that shows one keeps it on one line and cuts it in the middle, where neither the
// host nor the name is lost.

async function valueOf(row: React.JSX.Element, value: string) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(row)
  })
  const own = tree.root.findAllByType(Text).find(node => node.props.children === value)!
  const native = tree.root.findAllByType(NativeText).find(node => node.props.children === value)!
  return { own, native }
}

test('a value in words wraps between words, on as many lines as it needs', async () => {
  const { own, native } = await valueOf(<MenuRow label="Language" value="Português (Brasil)" />, 'Português (Brasil)')
  expect(own.props.wholeWords).toBe(true)
  expect(native.props.numberOfLines).toBeUndefined()
  expect(native.props.ellipsizeMode).toBeUndefined()
})

test('an address value stays on one line, cut in the middle, never as whole words', async () => {
  const link = 'www.usevoltz.app/@yourname'
  const { own, native } = await valueOf(
    <MenuRow label="Payment link" value={link} valueIsAddress onPress={() => undefined} right={null} />,
    link,
  )
  expect(own.props.wholeWords).toBeFalsy()
  expect(native.props.numberOfLines).toBe(1)
  expect(native.props.ellipsizeMode).toBe('middle')
})

// Below the stacking width half a row holds neither text, so the value goes under the label. At 402
// points the width falls between a font scale of 1.34 and the largest standard size, 1.353.
describe('a row across the stacking width', () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number): void => {
    const window = { ...start, width: 402, height: 874, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
  }
  afterEach(() => {
    ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
  })

  const draw = (row: React.JSX.Element): ReactTestRenderer.ReactTestRenderer => {
    let tree!: ReactTestRenderer.ReactTestRenderer
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(row)
    })
    return tree
  }
  type Node = { type: string; props: { style?: unknown }; children: (Node | string)[] | null }
  const rowOf = (tree: ReactTestRenderer.ReactTestRenderer) => tree.toJSON() as unknown as Node
  const words = (node: Node | string): string =>
    typeof node === 'string' ? node : (node.children ?? []).map(words).filter(Boolean).join('|')
  const styleOf = (node: Node | string) =>
    StyleSheet.flatten((node as Node).props.style as never) as Record<string, unknown>

  const cases: [string, React.JSX.Element][] = [
    ['a pressable row', <MenuRow icon="globe" label="Idioma" value="Português" onPress={() => undefined} />],
    ['a row that is not a target', <MenuRow icon="globe" label="Idioma" value="Português" right={<TabIcon name="check" color="white" />} />],
    ['an address', <MenuRow icon="globe" label="Idioma" value="Português" valueIsAddress onPress={() => undefined} />],
  ]

  it.each(cases)('%s puts the value under the label below it, between the two marks', (_name, row) => {
    setScale(1.353)
    const tree = draw(row)
    const drawn = rowOf(tree).children!
    expect(drawn.map(words)).toEqual(['', 'Idioma|Português', ''])
    const column = styleOf(drawn[1]!)
    expect(column).toEqual({ flex: 1, gap: space.xs })
    for (const text of (drawn[1] as Node).children!) {
      const style = styleOf(text)
      // A share of the column's height, or a cap of its width, would cut the text it is on.
      expect(style.flex).toBeUndefined()
      expect(style.maxWidth).toBeUndefined()
      // The start edge. Fabric's paragraph swaps it under a right-to-left layout.
      expect(style.textAlign).toBe('left')
    }
    expect(styleOf(rowOf(tree)).alignItems).toBe('center')
  })

  it.each(cases)('%s keeps the two beside each other above it, with no box around them', (_name, row) => {
    for (const fontScale of [1, 1.235]) {
      setScale(fontScale)
      const tree = draw(row)
      const drawn = rowOf(tree).children!
      expect(drawn.map(words)).toEqual(['', 'Idioma', 'Português', ''])
      expect(styleOf(drawn[1]!).flex).toBe(1)
      expect(styleOf(drawn[2]!).maxWidth).toBe('50%')
    }
  })

  it('a row with no value is drawn the same on both sides', () => {
    const at = (fontScale: number) => {
      setScale(fontScale)
      // As text, since the handlers are new functions in each tree.
      return JSON.stringify(draw(<MenuRow icon="globe" label="Suporte" onPress={() => undefined} />).toJSON())
    }
    const beside = at(1)
    expect(beside).toContain('Suporte')
    expect(at(1.353)).toBe(beside)
    expect(at(3.571)).toBe(beside)
  })

  it.each([1, 1.353, 3.571])('an address is cut the same way at %s', async fontScale => {
    setScale(fontScale)
    const link = 'www.usevoltz.app/@yourname'
    const { own, native } = await valueOf(<MenuRow label="Payment link" value={link} valueIsAddress />, link)
    expect(own.props.wholeWords).toBeFalsy()
    expect(native.props.numberOfLines).toBe(1)
    expect(native.props.ellipsizeMode).toBe('middle')
  })
})

// A label that shrinks for a long word would leave the row beside it at a larger size, which reads as
// the lesser choice, so the rows of a list inside MenuFit share the smallest size any came down to.
describe('rows that share one size', () => {
  const draw = async (shared: boolean) => {
    const rows = (
      <>
        <MenuRow label="Recovery phrase" />
        <MenuRow label="Support" />
      </>
    )
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(shared ? <MenuFit>{rows}</MenuFit> : rows)
    })
    const label = (text: string) => tree.root.findAllByType(Text).find(node => node.props.children === text)!
    return { tree, label }
  }

  test('a size one label came down to is the most every other label in the list is drawn at', async () => {
    const { label } = await draw(true)
    expect(label('Support').props.fitAt).toBeUndefined()
    await ReactTestRenderer.act(async () => label('Recovery phrase').props.onFit(1.6))
    expect(label('Support').props.fitAt).toBe(1.6)
    // Only down, so a label that came down less leaves the size where it is.
    await ReactTestRenderer.act(async () => label('Support').props.onFit(2.4))
    expect(label('Support').props.fitAt).toBe(1.6)
    await ReactTestRenderer.act(async () => label('Support').props.onFit(1.2))
    expect(label('Recovery phrase').props.fitAt).toBe(1.2)
  })

  test('a row outside one keeps its own size', async () => {
    const { label } = await draw(false)
    expect(label('Support').props.onFit).toBeUndefined()
    expect(label('Support').props.fitAt).toBeUndefined()
  })
})
