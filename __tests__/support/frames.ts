import type ReactTestRenderer from 'react-test-renderer'
import { Platform, StyleSheet } from 'react-native'

type Json = ReactTestRenderer.ReactTestRendererJSON
type Style = Record<string, number | string | undefined>
type Edge = 'Top' | 'Bottom'

// Where one native view stands from the top of the box it was laid out in. `scroll` is the scroll it is in,
// whose content stands at the top of its box, and `end` is a view placed at the end of the panel.
export type Frame = { node: Json; from: number; to: number; scroll: Frame | null; end: boolean }

const isView = (child: Json | string): child is Json => typeof child !== 'string'
const styleOf = (node: Json): Style => (StyleSheet.flatten(node.props.style) ?? {}) as Style
const number = (value: unknown): number => (typeof value === 'number' ? value : 0)
const margin = (style: Style, edge: Edge) => number(style[`margin${edge}`] ?? style.marginVertical ?? style.margin)
const padding = (style: Style, edge: Edge) => number(style[`padding${edge}`] ?? style.paddingVertical ?? style.padding)
const isScroll = (node: Json) => node.type === 'RCTScrollView'
const isText = (node: Json) => node.type === 'Text' || node.type === 'TextInput'
const isPlaced = (node: Json) => styleOf(node).position === 'absolute'
const flowing = (node: Json) => (node.children ?? []).filter(isView).filter(child => !isPlaced(child))
const grow = (node: Json) => number(styleOf(node).flexGrow) || (isScroll(node) ? 1 : 0)

// A text on one line, by its own line height or San Francisco's natural one. A cap holds the type on both
// platforms and the line height on iOS alone.
function textHeight(node: Json, fontScale: number): number {
  const style = styleOf(node)
  const limit = node.props.maxFontSizeMultiplier as number | undefined
  const scale = limit ? Math.min(fontScale, limit) : fontScale
  const line = number(style.lineHeight)
  return line ? line * (Platform.OS === 'android' ? fontScale : scale) : number(style.fontSize) * 1.193 * scale
}

function natural(node: Json, fontScale: number): number {
  const style = styleOf(node)
  if (typeof style.height === 'number') {
    return style.height
  }
  const around = padding(style, 'Top') + padding(style, 'Bottom')
  const outer = (child: Json) =>
    natural(child, fontScale) + margin(styleOf(child), 'Top') + margin(styleOf(child), 'Bottom')
  const children = isText(node) ? [] : flowing(node)
  const inner = isText(node)
    ? textHeight(node, fontScale)
    : style.flexDirection === 'row'
    ? Math.max(0, ...children.map(outer))
    : children.reduce((sum, child) => sum + outer(child), number(style.gap) * Math.max(0, children.length - 1))
  return Math.max(number(style.minHeight), around + inner)
}

// The heights of the amount sheet's native views, added up as Yoga does for the few rules it uses: a column
// whose spare height is shared by what grows and whose lack falls on its scroll, a row, and a view placed at
// the panel's end. Jest runs no Yoga. Every text is taken on one line and no width is worked out.
export function framesOf(tree: ReactTestRenderer.ReactTestRenderer, fontScale: number): Frame[] {
  const frames: Frame[] = []

  const place = (node: Json, from: number, height: number, scroll: Frame | null, end: boolean): void => {
    const frame = { node, from, to: from + height, scroll, end }
    frames.push(frame)
    if (isText(node)) {
      return
    }
    const style = styleOf(node)
    if (isScroll(node)) {
      const content = flowing(node)[0]
      if (content) {
        // The mocked scroll draws its content without the style it is given for it.
        const inside = (StyleSheet.flatten(node.props.contentContainerStyle) ?? {}) as Style
        content.props.style = [content.props.style, inside]
        const fills = number(inside.flexGrow) > 0
        const own = natural(content, fontScale)
        place(content, from, fills ? Math.max(own, height) : own, frame, end)
      }
      return
    }
    const top = from + padding(style, 'Top')
    const room = height - padding(style, 'Top') - padding(style, 'Bottom')
    const children = flowing(node)
    if (style.flexDirection === 'row') {
      children.forEach(child => {
        const own = natural(child, fontScale)
        const centred = style.alignItems === 'center'
        const stretched = style.alignItems === undefined
        place(child, top + (centred ? (room - own) / 2 : 0), stretched ? room : own, scroll, end)
      })
    } else {
      const heights = children.map(child => natural(child, fontScale))
      const used = children.reduce(
        (sum, child, i) => sum + heights[i]! + margin(styleOf(child), 'Top') + margin(styleOf(child), 'Bottom'),
        number(style.gap) * Math.max(0, children.length - 1),
      )
      const spare = room - used
      const growing = children.reduce((sum, child) => sum + grow(child), 0)
      const between = style.justifyContent === 'space-between' && growing === 0 && spare > 0
      let at = top + (style.justifyContent === 'center' ? spare / 2 : 0)
      children.forEach((child, i) => {
        const more = spare > 0 && growing > 0 ? (spare * grow(child)) / growing : 0
        const less = spare < 0 && isScroll(child) ? spare : 0
        // The keypad's rows share the height it is given.
        const evenly = spare < 0 && !children.some(isScroll) && number(styleOf(child).flexShrink) > 0
        const own = heights[i]! + more + less + (evenly ? spare / children.length : 0)
        at += margin(styleOf(child), 'Top')
        place(child, at, own, scroll, end)
        at += own + margin(styleOf(child), 'Bottom') + number(style.gap)
        at += between && children.length > 1 ? spare / (children.length - 1) : 0
      })
    }
    ;(node.children ?? []).filter(isView).filter(isPlaced).forEach(child => {
      const own = styleOf(child)
      const pinned = typeof own.top === 'number' && typeof own.bottom === 'number'
      if (pinned) {
        place(child, from + number(own.top), height - number(own.top) - number(own.bottom), scroll, end)
      } else if (typeof own.end === 'number') {
        const tall = natural(child, fontScale)
        place(child, typeof own.top === 'number' ? from + own.top : from + height - number(own.bottom) - tall, tall, scroll, true)
      }
    })
  }

  const panel = find(tree.toJSON() as Json, node => styleOf(node).maxHeight !== undefined && isView(node) && node.type === 'View')!
  const cap = styleOf(panel).maxHeight
  const height = natural(panel, fontScale)
  place(panel, 0, typeof cap === 'number' ? Math.min(height, cap) : height, null, false)
  return frames
}

function find(node: Json, is: (node: Json) => boolean): Json | null {
  if (is(node)) {
    return node
  }
  for (const child of (node.children ?? []).filter(isView)) {
    const found = find(child, is)
    if (found) {
      return found
    }
  }
  return null
}

export const wordsOf = (node: Json): string =>
  (node.children ?? []).map(child => (isView(child) ? wordsOf(child) : child)).join('')
