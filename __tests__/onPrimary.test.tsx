import React from 'react'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'
import { StyleSheet } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import { GradientButton } from '../src/components/GradientButton'
import { Ring } from '../src/components/Ring'
import { gradients, palettes } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return { useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }) }
})

// WCAG 2.2 relative luminance and contrast ratio, as softPairs.test.ts computes them.
type Rgb = [number, number, number]
const hex = (value: string): Rgb => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)) as Rgb
const channel = (c: number): number => {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

// A label is text, so it needs 4.5:1 (WCAG 1.4.3), which also covers the 3:1 an icon needs (1.4.11).
// Every stop is checked, because a gradient is as readable as its weakest point. Dollar mode paints
// the same buttons, boxes and badges green, so its stops are held to the same line.
describe.each([
  ['the orange gradient, start', gradients.primary[0]],
  ['the orange gradient, end', gradients.primary[1]],
  ['the primary orange', colors.primary],
  ['the dollar gradient, start', gradients.dollar[0]],
  ['the dollar gradient, end', gradients.dollar[1]],
  ['the dollar accent', colors.dollar],
])('content on %s', (_name, fill) => {
  it('stands at least 4.5:1 from it', () => {
    expect(contrast(colors.onPrimary, fill)).toBeGreaterThanOrEqual(4.5)
  })
})

// White, which the buttons drew before, fails the same line, so the check above is one that can fail.
it('would refuse the white the orange used to carry', () => {
  expect(contrast('#ffffff', gradients.primary[1])).toBeLessThan(4.5)
})

// Every place in src that draws onPrimary, and the fill under it. onPrimary means content on the
// primary orange, or on the accent that stands in for it, so a new user fails here until it is
// listed with its fill. Content on any other fill takes a token named for its place (toggleThumb,
// onDanger, spinnerTrack), which keeps the switch's thumb and the red badges white.
//
// `button` is an icon handed to a primary GradientButton, which the scan below checks it is.
// `fill` is a mark on a view filled with the accent's fill (useAccent), the nearest fill written
// before it. The accent's ink is for text and marks on the page, and darkens in the light theme.
// `orange` is a mark on the brand orange itself, which a chosen option keeps in dollar mode.
// `self` is GradientButton, which gates its own uses to the primary variant, held by the render
// tests at the end.
const SITES: Record<string, { uses: number; on: 'button' | 'fill' | 'orange' | 'self' }> = {
  'src/components/GradientButton.tsx': { uses: 3, on: 'self' },
  'src/components/AddressShareSheet.tsx': { uses: 1, on: 'button' },
  'src/components/ReceiptShare.tsx': { uses: 1, on: 'button' },
  'src/components/HistoryExportSheet.tsx': { uses: 1, on: 'button' },
  'src/screens/HomeScreen.tsx': { uses: 2, on: 'button' },
  'src/screens/AssetDetailScreen.tsx': { uses: 2, on: 'button' },
  'src/screens/HistoryScreen.tsx': { uses: 1, on: 'button' },
  'src/screens/SendSpark.tsx': { uses: 1, on: 'button' },
  'src/screens/BatchScreen.tsx': { uses: 1, on: 'button' },
  'src/screens/RefundDepositScreen.tsx': { uses: 1, on: 'button' },
  'src/screens/AllowanceReviewScreen.tsx': { uses: 1, on: 'button' },
  'src/screens/EmergencyExitScreen.tsx': { uses: 2, on: 'button' },
  'src/screens/StreetProtectionScreen.tsx': { uses: 1, on: 'button' },
  'src/screens/MerchantScreen.tsx': { uses: 1, on: 'button' },
  'src/components/CheckBox.tsx': { uses: 1, on: 'fill' },
  'src/components/SuccessMark.tsx': { uses: 1, on: 'fill' },
  'src/components/ReceivedOverlay.tsx': { uses: 1, on: 'fill' },
  'src/components/DirectionBadge.tsx': { uses: 1, on: 'orange' },
}

const ROOT = join(__dirname, '..')
const USE = /\bcolors\.onPrimary(?:Track)?\b/g

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sources(path)
    }
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

const found = Object.fromEntries(
  sources(join(ROOT, 'src'))
    .map(path => [relative(ROOT, path), readFileSync(path, 'utf8').match(USE)?.length ?? 0] as const)
    .filter(([path, uses]) => uses > 0 && path !== 'src/theme.ts'),
)

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
const offsets = (text: string): number[] => [...text.matchAll(USE)].map(m => m.index!)

it('is drawn only where the list says, as often as it says', () => {
  expect(found).toEqual(Object.fromEntries(Object.entries(SITES).map(([file, site]) => [file, site.uses])))
})

// The element runs from its opening tag to the first `/>` that starts a line, which is where the
// formatter closes a GradientButton with props on several lines.
it.each(Object.keys(SITES).filter(file => SITES[file]!.on === 'button'))(
  'draws each onPrimary icon in %s inside a primary GradientButton',
  file => {
    const text = read(file)
    for (const at of offsets(text)) {
      const open = text.lastIndexOf('<GradientButton', at)
      expect(open).toBeGreaterThanOrEqual(0)
      const close = text.slice(at).search(/\n\s*\/>/)
      expect(close).toBeGreaterThan(0)
      const element = text.slice(open, at + close)
      expect(element.match(/\n\s*\/>/g)).toBeNull()
      expect(element).not.toMatch(/\bvariant=/)
    }
  },
)

it.each(
  Object.entries(SITES).flatMap(([file, { on }]) =>
    on === 'fill' ? [[file, 'the accent', 'fill']] : on === 'orange' ? [[file, 'the orange', 'colors.primary']] : [],
  ),
)(
  'draws each onPrimary mark in %s on a view filled with %s',
  (file, _name, filled) => {
    const text = read(file)
    for (const at of offsets(text)) {
      const before = text.slice(0, at)
      const fills = [...before.matchAll(/backgroundColor: ([\w.]+)/g)]
      expect(fills.at(-1)?.[1]).toBe(filled)
    }
  },
)

function render(variant: 'primary' | 'secondary' | 'danger', loading: boolean) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <GradientButton label="Pay" variant={variant} loading={loading} onPress={() => undefined} />,
    )
  })
  return tree
}

// The outermost element that carries the label and a style, which is the style the button hands it.
const labelColor = (tree: ReactTestRenderer.ReactTestRenderer): unknown =>
  StyleSheet.flatten(tree.root.findAll(n => n.props.children === 'Pay' && n.props.style !== undefined)[0]!.props.style)
    .color

it('draws the primary button in onPrimary, its spinner track included', () => {
  expect(labelColor(render('primary', false))).toBe(colors.onPrimary)
  const rings = render('primary', true).root.findAllByType(Ring)
  expect(rings.map(ring => ring.props.color)).toEqual([colors.onPrimaryTrack, colors.onPrimary])
})

// A secondary or danger button is a dark fill, where the black meant for the orange would vanish.
it.each(['secondary', 'danger'] as const)('keeps onPrimary off the %s button', variant => {
  expect(labelColor(render(variant, false))).not.toBe(colors.onPrimary)
  const rings = render(variant, true).root.findAllByType(Ring)
  expect(rings[0]!.props.color).toBe(colors.spinnerTrack)
  expect(rings.map(ring => ring.props.color)).not.toContain(colors.onPrimary)
  expect(rings.map(ring => ring.props.color)).not.toContain(colors.onPrimaryTrack)
})
