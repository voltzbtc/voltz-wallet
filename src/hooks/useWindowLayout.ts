import { createContext } from 'react'
import { I18nManager, StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTextSizes } from '../components/Text'
import type { TextSizes } from '../textSize'
import { font, layout, space, textScale } from '../theme'

// The one place that turns a window and its side insets into the widths the app draws at. A screen
// asks for a measure and spreads what comes back on its style; it never reads an inset or a cap itself.
//
// The caps act where there is width to spare, from `layout.column` of usable width, and in any window
// with a side inset, where what is drawn has to clear a side of its own. Everywhere else the answer is
// undefined rather than zeros, so a phone's window keeps the style it has with no key added to it.

// What a block is held to. `column` is a screen's, `step` a screen's that asks for one thing, and
// `usable` stops at the insets alone, for what keeps to the window's edges, such as a header's controls.
export type Measure = 'column' | 'step' | 'usable'

// In reading order, as the styles below take them.
export type Sides = { start: number; end: number }

export type WindowLayout = {
  width: number
  height: number
  // The window less its left inset and less its right one. Every width is centred in this.
  usable: number
  capped: boolean
  inset: Sides
  // The middle of the usable width from the window's left edge in both directions, for what is placed
  // against a measured position.
  centre: number
}

export type SidePadding = { paddingStart: number; paddingEnd: number }

// The box each measure holds, gutters included. The step's gutters stand outside its 500, the
// column's inside its 600.
const BOX: Record<Measure, number> = {
  column: layout.column,
  step: layout.step + 2 * space.xl,
  usable: Infinity,
}

// The share of the usable width the menu takes until its cap.
const DRAWER_SHARE = 0.85

// The least window whose footer follows its content instead of standing at the bottom.
const FOLLOW = { wide: 600, tall: 900 }

// An inset is a physical side, and a style is not: right to left, React Native writes `paddingLeft` over
// `paddingStart` and `left` over `start`, on the right of the page. So an inset is turned into a reading
// side here and nowhere else, and is only ever written as a start or an end.
export function readingSides(insets: { left: number; right: number }, rtl: boolean): Sides {
  return rtl ? { start: insets.right, end: insets.left } : { start: insets.left, end: insets.right }
}

export function windowLayout(
  window: { width: number; height: number },
  insets: { left: number; right: number },
  rtl: boolean,
): WindowLayout {
  const usable = Math.max(0, window.width - insets.left - insets.right)
  return {
    width: window.width,
    height: window.height,
    usable,
    capped: usable >= layout.column || insets.left > 0 || insets.right > 0,
    inset: readingSides(insets, rtl),
    centre: insets.left + usable / 2,
  }
}

// From each edge of the window to a block of `box` centred in the usable width.
function around(page: WindowLayout, box: number): Sides {
  const spare = Math.max(0, page.usable - box) / 2
  return { start: page.inset.start + spare, end: page.inset.end + spare }
}

// The spelling that wins on a side, in points. A share of the width has no figure to add to.
function own(...spellings: unknown[]): number {
  const winner = spellings.find(value => value !== undefined && value !== null)
  return typeof winner === 'number' ? winner : 0
}

// The width a block of this measure has, gutters included, for what is worked out from a width, such as
// how many swatches fit a row. Where no cap acts the block is as wide as the window, a step's too.
export function boxWidth(page: WindowLayout, measure: Measure): number {
  return page.capped ? Math.min(page.usable, BOX[measure]) : page.usable
}

// Added to the side padding the style already asks for, since the two keys written here would otherwise
// replace it. The answer goes last in the style, and no style it is given may ask in `paddingLeft` or
// `paddingRight`, which right to left would take the place of the answer.
export function sidePadding(
  page: WindowLayout,
  measure: Measure,
  style?: StyleProp<ViewStyle>,
): SidePadding | undefined {
  if (!page.capped) {
    return undefined
  }
  const asked = StyleSheet.flatten(style) ?? {}
  const sides = around(page, BOX[measure])
  return {
    paddingStart: sides.start + own(asked.paddingStart, asked.paddingHorizontal, asked.padding),
    paddingEnd: sides.end + own(asked.paddingEnd, asked.paddingHorizontal, asked.padding),
  }
}

// How far a row that scrolls sideways reaches past its screen's content on each side, so the tile cut
// there reads as more to scroll to. To the insets and no further, since a tile under one could be pressed.
export function sideReach(page: WindowLayout, measure: Measure): number | undefined {
  return page.capped ? space.xl + (page.usable - boxWidth(page, measure)) / 2 : undefined
}

export type SheetSides = {
  // From the window's edges to the panel, and undefined while the panel's fill reaches them.
  margin: Sides | undefined
  // From the panel's edges to what it holds.
  padding: Sides
  // The part of that padding that is not an inset, the same on both sides.
  gutter: number
}

// A sheet stops at the column's width and gives what it holds the step's. In a window narrower than
// the sheet its fill runs under the insets and only the content clears them.
export function sheetSides(page: WindowLayout): SheetSides | undefined {
  if (!page.capped) {
    return undefined
  }
  const panel = Math.min(page.usable, layout.column)
  const gutter = Math.max(space.xl, (panel - layout.step) / 2)
  if (page.usable >= layout.column) {
    return { margin: around(page, layout.column), padding: { start: gutter, end: gutter }, gutter }
  }
  return {
    margin: undefined,
    padding: { start: page.inset.start + gutter, end: page.inset.end + gutter },
    gutter,
  }
}

// The menu opens from the side a line starts on, so the inset its fill covers is the starting one.
export function drawerWidth(page: WindowLayout): ViewStyle['width'] {
  return page.capped
    ? Math.min(page.usable * DRAWER_SHARE, layout.drawer) + page.inset.start
    : `${DRAWER_SHARE * 100}%`
}

// The window a menu of this width would belong to, for a row that decides by the window it is in.
export function drawerWindow(page: WindowLayout): number {
  return page.capped ? Math.min(page.usable, layout.drawer / DRAWER_SHARE) : page.usable
}

// Whether a footer stands under its content. A phone's window keeps it at the bottom, under the thumb,
// and a window this tall would leave it a hand's width away from what it acts on.
export function footerFollows(page: WindowLayout): boolean {
  return page.width >= FOLLOW.wide && page.height >= FOLLOW.tall
}

// `width` is the pane's, from the window's edge to the middle of the gap, so a scroll as wide as its pane
// keeps its indicator off the text. `content` is what the pane's content adds inside, the gutter included.
export type Pane = { width: number; content: SidePadding }
export type Panes = { list: Pane; detail: Pane }

// A list and the detail of what is chosen in it side by side, or null where a screen shows one of them at
// a time. The one answer to that question: what draws the panes, what a row marks and what ends a choice
// all ask it here.
//
// The form comes from the window's own size and the text size. An inset can arrive after the size it
// belongs to, so it moves the widths and never the form, or a screen would turn with nothing moved. The
// text stops where a row of the list would put its figure under its label, which one wider column still
// keeps beside it. A row is written in body text, so its growth is what counts.
export function panes(page: WindowLayout, sizes: TextSizes): Panes | null {
  const held = layout.list + 2 * space.xl
  if (
    page.width < layout.panes.wide ||
    page.height < layout.panes.tall ||
    held / sizes.growth(font.size.base) < textScale.sideBySideFrom
  ) {
    return null
  }
  const gap = space.xl
  const room = page.usable - held - gap
  const detail = Math.min(room, layout.step)
  const spare = (room - detail) / 2
  const start = page.inset.start + spare + space.xl
  const end = page.inset.end + spare + space.xl
  return {
    list: { width: start + layout.list + gap / 2, content: { paddingStart: start, paddingEnd: gap / 2 } },
    detail: { width: gap / 2 + detail + end, content: { paddingStart: gap / 2, paddingEnd: end } },
  }
}

// The window's width as a container narrower than the column stands for it, the menu for one. Read by
// useSideBySide, whose rule is written for a window.
export const HeldWidth = createContext(Infinity)

// What a pane's content is as wide as.
export function paneContent(pane: Pane): number {
  return pane.width - pane.content.paddingStart - pane.content.paddingEnd
}

// The window a pane's content would fill, with a phone's gutters, for the rows in it.
export function paneWindow(pane: Pane): number {
  return paneContent(pane) + 2 * space.xl
}

// Read on every render, so a fold, a rotation or a dragged window redraws at once with nothing mounted
// afresh.
export function useWindowLayout(): WindowLayout {
  const { width, height } = useWindowDimensions()
  return windowLayout({ width, height }, useSafeAreaInsets(), I18nManager.isRTL)
}

export function usePanes(): Panes | null {
  return panes(useWindowLayout(), useTextSizes())
}

// What a block that reaches the window's edges adds inside itself to line up with a screen's column: a
// list's content, the search over it, the price band. On the content of a list and never on the list,
// which would then scroll in a strip with its indicator beside the text.
export function useColumnSides(style?: StyleProp<ViewStyle>): SidePadding | undefined {
  return sidePadding(useWindowLayout(), 'column', style)
}
