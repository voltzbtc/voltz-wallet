import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Text, View } from 'react-native'
import { ErrorBox } from '../src/components/ErrorBox'
import { Notice } from '../src/components/Notice'
import { TabIcon } from '../src/components/TabIcon'
import { FontScaleProvider } from '../src/components/Text'
import { Txt, roles } from '../src/components/Txt'
import { UpdateBanner } from '../src/components/UpdateBanner'
import { palettes } from '../src/theme'
import { tableAt } from './support/textSizeTables'
import { restoreWindow, setWindow } from './support/window'
import '../src/i18n'

let mockDrawn: (() => number[]) | null = null
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockDrawn && { drawnSizes: mockDrawn }
  },
}))

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

function render(node: React.JSX.Element): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(node)
  })
  return tree
}

const painted = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root
    .findAllByType(View)
    .map(n => StyleSheet.flatten(n.props.style) as Record<string, unknown>)
    .find(s => s?.backgroundColor != null)!

// With no outline a state rests on its fill, and a person who cannot tell the fill from a plain card
// rests on the icon, so each state is held to both.
describe.each([
  ['a warning', <Notice><Text>x</Text></Notice>, colors.primarySoft, colors.primary],
  ['an alarm', <Notice tone="danger"><Text>x</Text></Notice>, colors.dangerSoft, colors.danger],
  ['an error', <ErrorBox message="x" />, colors.dangerSoft, colors.danger],
])('%s', (_name, node, fill, mark) => {
  it('is its fill, with no outline', () => {
    const style = painted(render(node))
    expect(style.backgroundColor).toBe(fill)
    expect(style.borderWidth).toBeUndefined()
    expect(style.borderColor).toBeUndefined()
  })

  it('carries the alert icon, so colour is not the only sign', () => {
    const icon = render(node).root.findByType(TabIcon)
    expect(icon.props.name).toBe('alert')
    expect(icon.props.color).toBe(mark)
  })
})

describe('the icon beside the text', () => {
  afterEach(() => {
    mockDrawn = null
    restoreWindow()
  })

  const at = (scale: number, node: React.JSX.Element) => {
    setWindow(402, 874, scale)
    return render(<FontScaleProvider>{node}</FontScaleProvider>)
  }
  const body = <Notice><Txt role="body">x</Txt></Notice>
  const caption = <Notice><Txt role="caption">x</Txt></Notice>
  // Where the icon stands under the top of the row, and its size.
  const icon = (tree: ReactTestRenderer.ReactTestRenderer) => {
    const mark = tree.root.findByType(TabIcon)
    const held = StyleSheet.flatten(mark.parent!.props.style) as { paddingTop?: number; flexDirection?: string }
    return { size: mark.props.size as number, top: held.paddingTop ?? 0, inRow: held.flexDirection === 'row' }
  }

  // The first line of a body text is 24 tall and the icon 20, so at the default size it stands two points over
  // the middle, and in the middle of a caption's 20.
  it.each([['body', body], ['caption', caption]])('opens the row at the default size, 20 tall, before a %s', (_, node) => {
    expect(icon(at(1, node))).toEqual({ size: 20, top: 0, inRow: true })
  })

  it.each([['body', body], ['caption', caption]])('is as it is at the default size under a smaller text, before a %s', (_, node) => {
    expect(icon(at(0.823, node))).toEqual({ size: 20, top: 0, inRow: true })
  })

  // Counted by hand. The line is the leading times the scale and the icon 20 times it, up to 30.
  it.each([
    ['body', 1.353, body, 27.06, 2.706],
    ['caption', 1.353, caption, 27.06, 0],
    ['body', 1.5, body, 30, 3],
    ['body', 2, body, 30, 9],
    ['caption', 2, caption, 30, 5],
    ['body', 3.143, body, 30, 22.716],
    ['caption', 3.143, caption, 30, 16.43],
  ])('grows up to one and a half times and stands in the middle of the first line, %s at %s', (_, scale, node, size, top) => {
    const drawn = icon(at(scale, node))
    expect(drawn.size).toBeCloseTo(size, 3)
    expect(drawn.top).toBeCloseTo(top, 3)
  })

  // At 200% Android draws 14 at 26 and 16 at 28, and a leading keeps its ratio to its type.
  it.each([
    ['body', body, 30, (24 * 28) / 16],
    ['caption', caption, 30, (20 * 26) / 14],
  ])('counts by what Android 14 draws, before a %s', (_, node, size, line) => {
    mockDrawn = () => tableAt(2)
    const drawn = icon(at(2, node))
    expect(drawn.size).toBeCloseTo(size, 3)
    expect(drawn.top + size / 2).toBeCloseTo(line / 2, 3)
  })

  it('goes by the first text drawn, over one left out and inside a fragment', () => {
    const second = (
      <Notice>
        {false}
        <>
          <Txt role="caption">x</Txt>
          <Txt role="body">y</Txt>
        </>
      </Notice>
    )
    expect(icon(at(2, second)).top).toBeCloseTo(5, 3)
    const banner = <UpdateBanner notice={{ level: 'critical', version: '9.9.9' } as never} onDismiss={jest.fn()} />
    expect(icon(at(2, banner)).top).toBeCloseTo(9, 3)
  })

  // The icon takes the leading of the text it stands beside, which it reads off the first child.
  it('every notice in the app opens with a text whose leading is known', () => {
    const files = ['screens', 'components'].flatMap(dir => {
      const root = join(__dirname, '..', 'src', dir)
      return readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter(name => name.endsWith('.tsx'))
        .map(name => [name, readFileSync(join(root, name), 'utf8')] as const)
    })
    const opened = files.flatMap(([name, source]) =>
      [...source.matchAll(/<Notice\b[^>]*>\s*([\s\S]{0,120})/g)].map(([, child]) => ({
        name,
        role: /^(?:\{[^<{}]*&& )?<Txt role="(\w+)"/.exec(child!)?.[1],
      })),
    )
    expect(opened.length).toBeGreaterThanOrEqual(41)
    expect(opened.filter(one => one.role === undefined).map(one => one.name)).toEqual(['UpdateBanner.tsx'])
    for (const { role } of opened.filter(one => one.role !== undefined)) {
      expect(roles[role as keyof typeof roles]).toHaveProperty('lineHeight')
    }
  })
})
