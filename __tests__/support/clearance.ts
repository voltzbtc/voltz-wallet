import { StyleSheet } from 'react-native'
import { initialWindowMetrics } from 'react-native-safe-area-context'
import type { ReactTestInstance } from 'react-test-renderer'
import { layout, space } from '../../src/theme'

type Styled = Record<string, unknown>
const flat = (style: unknown): Styled => (StyleSheet.flatten(style as never) ?? {}) as Styled

// The shared mock hands every caller this one object, so a suite sets a side inset before it renders.
export function setSideInsets(left: number, right: number): void {
  Object.assign(initialWindowMetrics!.insets, { left, right })
}

const first = (...values: unknown[]): number => {
  const winner = values.find(value => value !== undefined && value !== null)
  return typeof winner === 'number' ? winner : 0
}

const padding = (style: Styled, side: 'Start' | 'End'): number =>
  first(style[`padding${side}`], style.paddingHorizontal, style.padding)

const margin = (style: Styled, side: 'Start' | 'End'): number =>
  first(style[`margin${side}`], style.marginHorizontal, style.margin)

// The least distance from each side of the window to a drawn node, read off the padding, the margin and
// the offset of everything that holds it. What is centred, or second in a row, stands further in.
export function clearance(node: ReactTestInstance): { start: number; end: number } {
  const sides = { start: 0, end: 0 }
  let at: ReactTestInstance | null = node
  while (at !== null) {
    const style = flat(at.props.style)
    let holder: ReactTestInstance | null = at.parent
    while (holder !== null && typeof holder.type !== 'string') {
      holder = holder.parent
    }
    // A scroll view lays its children out in a container the renderer draws with no style on it.
    const around = holder === null ? {} : { ...flat(holder.props.style), ...flat(holder.props.contentContainerStyle) }
    for (const side of ['start', 'end'] as const) {
      const edge = side === 'start' ? 'Start' : 'End'
      const offset = style.position === 'absolute' ? style[side] ?? style[side === 'start' ? 'left' : 'right'] : undefined
      sides[side] += margin(style, edge) + (typeof offset === 'number' ? offset : padding(around, edge))
    }
    at = holder
  }
  return sides
}

// Every line of text and every field a tree draws, which is what a side inset may not cover and what a
// column holds.
export function drawnTexts(root: ReactTestInstance): ReactTestInstance[] {
  return root.findAll(node => node.type === ('Text' as never) || node.type === ('TextInput' as never), { deep: false })
}

// `left` and `right` are the window's side insets, which are physical and need not match.
export type Window = { name: string; width: number; height: number; left: number; right: number }

export const PHONES: Window[] = [
  { name: 'iPhone SE', width: 375, height: 667, left: 0, right: 0 },
  { name: 'iPhone', width: 402, height: 874, left: 0, right: 0 },
  { name: 'Android phone', width: 411, height: 914, left: 0, right: 0 },
]

export const WIDE: Window[] = [
  { name: 'closed Duo', width: 466, height: 678, left: 0, right: 84 },
  { name: 'Duo on its side', width: 678, height: 466, left: 84, right: 0 },
  { name: 'iPad', width: 834, height: 1210, left: 0, right: 0 },
  { name: 'tablet on its side', width: 1280, height: 800, left: 0, right: 0 },
]

// Where a block of `content` points, with `gutter` kept outside it, starts from each edge of the window.
export function edgesOf(window: Window, content: number, gutter: number = space.xl): { start: number; end: number } {
  const spare = Math.max(gutter, (window.width - window.left - window.right - content) / 2)
  return { start: window.left + spare, end: window.right + spare }
}

export const COLUMN_CONTENT = layout.column - 2 * space.xl
export const STEP_CONTENT = layout.step

// Holds every text a tree draws to a block of `content` points centred in what the insets leave.
export function expectHeld(root: ReactTestInstance, window: Window, content: number): void {
  const edges = edgesOf(window, content)
  const texts = drawnTexts(root)
  expect(texts.length).toBeGreaterThan(0)
  const past = texts.filter(text => {
    const sides = clearance(text)
    return sides.start < edges.start || sides.end < edges.end
  })
  // By its strings alone, since an element among them would print the whole tree behind it. A field may
  // hold a secret, so it is named by its kind.
  const said = (text: ReactTestInstance): string =>
    text.type === ('TextInput' as never) ? 'a field' : [text.props.children].flat().filter(part => typeof part === 'string').join('')
  expect(past.map(text => [said(text), clearance(text)])).toEqual([])
}
