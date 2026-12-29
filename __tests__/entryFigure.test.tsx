import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, PixelRatio, Platform, StyleSheet, Text } from 'react-native'
import { EntryFigure } from '../src/components/EntryFigure'
import { FontScaleProvider } from '../src/components/Text'
import { figureBox, figureCap } from '../src/hooks/useAmountLayout'
import { textSizes } from '../src/textSize'
import { font, palettes } from '../src/theme'
import { TABLE_SCALES, tableAt } from './support/textSizeTables'
import { restoreWindow, setWindow } from './support/window'

let mockDrawn: (() => number[]) | null = null
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockDrawn && { drawnSizes: mockDrawn }
  },
}))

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

// React Native rounds the line up to a whole pixel, and one that then passes its box takes the figure to 4pt.
describe('the line held in a box', () => {
  const start = Dimensions.get('window')
  const os = Platform.OS
  afterEach(() => {
    mockDrawn = null
    Platform.OS = os
    ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
  })

  const heldAt = async (fontScale: number, density: number, box: number, cap: number): Promise<Style> => {
    Platform.OS = 'android'
    const window = { ...start, fontScale, scale: density }
    await ReactTestRenderer.act(async () => {
      Dimensions.set({ window, screen: window })
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <EntryFigure figure="21,00" money={null} unit="sats" heldLine maxFontSizeMultiplier={cap} style={{ height: box }} />
        </FontScaleProvider>,
      )
    })
    return styleOf(paragraph())
  }

  test.each(TABLE_SCALES)('never passes it at %s from Android 14, whole or capped', async scale => {
    mockDrawn = () => tableAt(scale)
    const sizes = textSizes(scale, tableAt(scale))
    const whole = figureBox(sizes)
    for (const density of [1.5, 2, 2.625, 2.8125, 3, 3.5]) {
      for (const box of [whole, (whole + 48) / 2, 48]) {
        const cap = figureCap(box, sizes)
        const { lineHeight, minHeight } = await heldAt(scale, density, box, cap)
        expect(minHeight).toBeCloseTo(box)
        // No cap holds a line on Android.
        const pixels = Math.ceil(Math.fround(sizes.drawn(lineHeight!) * density))
        expect(pixels).toBeLessThanOrEqual(box * density)
        // No more than the pixel and what it grows by is given up.
        expect(pixels).toBeGreaterThan(box * density - 2.2)
        await ReactTestRenderer.act(async () => tree.unmount())
      }
    }
    await draw({})
  })
})

// Android rounds a line up to a whole pixel, in single precision, and Yoga lays the figure's box out on whole ones, a
// fraction up. A line a pixel over its box shrinks the figure to 4pt. Text at 120% on a display of 450 or 500 dpi is
// where the two rounded apart. The densities are those of the display sizes the system and the makers offer.
const single = Math.fround
const linePixels = (lineHeight: number, scale: number, density: number) =>
  Math.ceil(single(single(lineHeight) * single(single(density) * single(scale))))
const boxPixels = (points: number, density: number) => {
  const pixels = points * density
  return Math.abs(pixels - Math.round(pixels)) < 1e-4 ? Math.round(pixels) : Math.ceil(pixels)
}

test('a line as tall as its box lands over it at 120% on 450 dpi', () => {
  const at = (scale: number, density: number) => [
    linePixels(font.leading.display, scale, density),
    boxPixels(font.leading.display * scale, density),
  ]
  expect(at(1.2, 450 / 160)).toEqual([163, 162])
  expect(at(1.2, 500 / 160)).toEqual([181, 180])
  expect(at(1.15, 2)).toEqual([111, 111])
})

describe.each([160, 240, 260, 320, 374, 420, 440, 450, 480, 500, 560, 640])('on Android at %s dpi', dpi => {
  const os = Platform.OS
  const density = dpi / 160
  beforeEach(() => {
    Platform.OS = 'android'
    jest.spyOn(PixelRatio, 'get').mockReturnValue(density)
  })
  afterEach(() => {
    Platform.OS = os
    jest.restoreAllMocks()
    restoreWindow()
  })

  test.each([1, 1.1, 1.15, 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 2])('the held line never passes its box at a text size of %s', async scale => {
    setWindow(360, 640, scale)
    for (const cap of [undefined, 1.4, 1.93]) {
      let drawn: Tree
      await ReactTestRenderer.act(async () => {
        drawn = ReactTestRenderer.create(
          <FontScaleProvider>
            <EntryFigure figure="21" money={null} unit="sats" heldLine maxFontSizeMultiplier={cap} />
          </FontScaleProvider>,
        )
      })
      const { lineHeight, minHeight } = styleOf(drawn!.root.findAllByType(Text)[0]!)
      const place = font.leading.display * Math.min(scale, cap ?? scale)
      expect(minHeight).toBeCloseTo(place)
      const line = linePixels(lineHeight!, scale, density)
      expect(line).toBeLessThanOrEqual(boxPixels(place, density))
      expect(line).toBeGreaterThan(place * density - 4)
      await ReactTestRenderer.act(async () => drawn.unmount())
    }
  })
})
