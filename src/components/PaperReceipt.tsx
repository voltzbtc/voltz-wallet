import React, { forwardRef } from 'react'
import { I18nManager } from 'react-native'
import Svg, { G, Path, Rect } from 'react-native-svg'
import { holdNumbers, joinPhones, opensRTL } from '../i18n/direction'
import { lettersOf } from '../i18n/letters'
import { font, palettes, rhythm, space } from '../theme'
import { cardQrPath, exportSizeFor, qrModuleCount } from '../wallet/addressCard'
import { fitRowValue, textWidth } from '../wallet/receipt'
import { DrawnText } from './DrawnText'
import { wrapWords, type ReceiptCardView } from './ReceiptCard'
import { BOLT_D, GROUP_TRANSLATE, LETTERS_D, VB_H, VB_W } from './wordmark'

// The width of the drawing, one unit for each dot of a 58 mm head at 203 dpi, so the tokens below are
// dots and a text of 24 is 3 mm tall on the paper.
export const PAPER_WIDTH = 384

// The dots across each paper the drawing is made for. The layout is one, scaled to the width asked for.
export const PAPER_DOTS = { 58: PAPER_WIDTH, 80: 576 } as const

// The width in pixels of a receipt that leaves as an image, in a PDF or for the phone's print screen: twice
// the paper's dots, so it stays sharp when it is opened large.
export const PAPER_EXPORT_WIDTH = PAPER_WIDTH * 2

const INNER = PAPER_WIDTH - space.md * 2
const CENTRE = PAPER_WIDTH / 2
const MARK_W = 96
const MARK_H = (MARK_W * VB_H) / VB_W
// The mark sits centred in a box a whole 32 dots high, so what follows it lands on the grid.
const MARK_BOX = space.xxl
// The side of a QR's module at most, a millimetre on the paper.
const QR_MODULE_MAX = space.sm

// The spaces between the parts, each from the design system.
export const PAPER_GAPS = {
  edge: space.xl,
  headLine: space.sm,
  shopToLine: space.xs,
  headToRows: rhythm.titleToContent,
  rowToRow: space.md,
  labelToValue: space.xs,
  rowsToQr: rhythm.titleToContent,
  // A scanner needs four modules of white on every side of a code, 20 dots at five a module.
  qrToNote: space.xl,
  noteToNote: space.md,
  toFootnote: rhythm.titleToContent,
} as const

type Part = 'shop' | 'shopLine' | 'title' | 'amount' | 'label' | 'value' | 'id' | 'note' | 'footnote'

// `spoken` is what the app says, in its language's direction. What the owner typed, a figure or an identifier
// reads in the direction of its own first letter.
const PARTS: Record<
  Part,
  { size: number; line: number; weight: '400' | '700'; centred: boolean; mono?: true; spoken?: true }
> = {
  shop: { size: font.size.xxl, line: font.leading.xxl, weight: font.weight.bold, centred: true },
  shopLine: { size: font.size.xl, line: font.leading.xxl, weight: font.weight.regular, centred: true },
  title: { size: font.size.xxl, line: font.leading.xxl, weight: font.weight.regular, centred: true, spoken: true },
  amount: { size: font.size.display, line: font.leading.display, weight: font.weight.bold, centred: true },
  label: { size: font.size.xxl, line: font.leading.xxl, weight: font.weight.regular, centred: false, spoken: true },
  value: { size: font.size.xxl, line: font.leading.xxl, weight: font.weight.bold, centred: false },
  id: { size: font.size.xl, line: font.leading.xxl, weight: font.weight.regular, centred: false, mono: true },
  note: { size: font.size.xl, line: font.leading.xxl, weight: font.weight.regular, centred: true, spoken: true },
  footnote: { size: font.size.xl, line: font.leading.xxl, weight: font.weight.regular, centred: true, spoken: true },
}

// Characters of the monospace face on one line, whose glyphs are 0.6 of the size on both platforms.
const MONO_CHARS = Math.floor(INNER / (font.size.xl * 0.6))

const fits = (text: string, size: number): boolean => textWidth(text, size) <= INNER

// The text in lines that fit, broken at spaces, and inside a word only where one word is wider than the
// paper, as a name written without spaces is. That word breaks between the pieces `piecesOf` names, and
// between letters where a piece is wider than the paper too. Nothing is cut, since a receipt states its lines
// whole.
function wrap(text: string, size: number, piecesOf = (word: string): string[] => [word]): string[] {
  return wrapWords(text, INNER, size).flatMap(line => {
    if (fits(line, size)) {
      return [line]
    }
    const lines: string[] = []
    let current = ''
    for (const piece of piecesOf(line).flatMap(whole => (fits(whole, size) ? [whole] : lettersOf(whole)))) {
      if (current && !fits(current + piece, size)) {
        lines.push(current)
        current = ''
      }
      current += piece
    }
    return [...lines, current]
  })
}

// The pieces of an address, each with the mark that ends it. A line that ends after a mark reads as an address
// that goes on, and one that ends inside the last piece can read as another address.
const ADDRESS_PIECE = /[^@.]*[@.][@.\p{M}]*|[^@.]+/gu
const addressPieces = (word: string): string[] => word.match(ADDRESS_PIECE) ?? [word]

type Wrapped = { lines: string[]; size: number }

const fewestLines = (tries: Wrapped[]): Wrapped =>
  tries.reduce((best, next) => (next.lines.length < best.lines.length ? next : best))

// The least size of a figure or a sentence that shrinks to keep to its lines, two millimetres of paper.
const LINE_MIN = font.size.base

// A sentence at the largest size at which it takes no more than `most` lines. textWidth is wider than what is
// drawn, so one it finds a little too wide has room at a smaller size. One that takes more at every size stays
// whole, in the fewest lines and at the largest size that takes so few.
function wrapWithin(text: string, own: number, most: number): Wrapped {
  const tries: Wrapped[] = []
  for (let size = own; size >= LINE_MIN; size -= 1) {
    tries.push({ lines: wrap(text, size), size })
  }
  return tries.find(({ lines }) => lines.length <= most) ?? fewestLines(tries)
}

// A word cut after each slash, which can stand between two phones with no space, and a phone cut after each of its
// groups.
const slashPieces = (word: string): string[] => word.match(/[^/]*\/|[^/]+/g) ?? [word]
const groupPieces = (phone: string): string[] => phone.match(/[^\u00A0]*\u00A0|[^\u00A0]+/g) ?? [phone]

// The shop's line in no more than two lines, each phone whole on one of them. A size at which every phone fits
// comes before one that breaks a phone, and a phone too wide at every size breaks between its groups.
function wrapShopLine(text: string): Wrapped {
  const joined = joinPhones(text)
  const tries: Wrapped[] = []
  for (let size = PARTS.shopLine.size; size >= LINE_MIN; size -= 1) {
    const pieces = (word: string): string[] =>
      slashPieces(word).flatMap(piece => (fits(piece, size) ? [piece] : groupPieces(piece)))
    tries.push({ lines: wrap(joined, size, pieces), size })
  }
  const phones = joined.split(' ').flatMap(slashPieces).filter(piece => piece.includes('\u00A0'))
  const whole = tries.filter(({ size }) => phones.every(phone => fits(phone, size)))
  const from = whole.length > 0 ? whole : tries
  const { lines, size } = from.find(tried => tried.lines.length <= 2) ?? fewestLines(from)
  return { lines: lines.map(line => line.replaceAll('\u00A0', ' ').trim()), size }
}

// The least size of a row's value, that of the identifiers, so no value is smaller than the rest of the paper.
const VALUE_MIN = PARTS.id.size

// A row's value, and one of a single word in the fewest lines, at the largest size that takes so few. textWidth
// is wider than what is drawn, so an address it finds a little too wide has room at a smaller size. A size at
// which every piece of an address fits comes before one that breaks a piece.
function wrapValue(value: string): Wrapped {
  const own = PARTS.value.size
  const least = value.includes(' ') ? own : VALUE_MIN
  const tries: Wrapped[] = []
  for (let size = own; size >= least; size -= 1) {
    tries.push({ lines: wrap(value, size, addressPieces), size })
  }
  const whole = tries.filter(({ size }) => addressPieces(value).every(piece => fits(piece, size)))
  return fewestLines(whole.length > 0 ? whole : tries)
}

function monoLines(value: string): string[] {
  const lines: string[] = []
  for (let at = 0; at < value.length; at += MONO_CHARS) {
    lines.push(value.slice(at, at + MONO_CHARS))
  }
  return lines
}

type PaperLine = { part: Part; text: string; size: number; top: number; rtl: boolean }

// Where each line starts and how tall the paper is, from the view alone, so the size of the PNG is
// known before it is drawn.
export function paperReceiptLayout(view: ReceiptCardView) {
  const lines: PaperLine[] = []
  let cursor = PAPER_GAPS.edge + MARK_BOX
  const add = (part: Part, texts: readonly string[], size = PARTS[part].size): void => {
    const rtl = PARTS[part].spoken ? I18nManager.isRTL : opensRTL(texts.join(' '))
    for (const text of texts) {
      lines.push({ part, text, size, top: cursor, rtl })
      cursor += PARTS[part].line
    }
  }
  const head = (part: Part, texts: readonly string[], size?: number, gap: number = PAPER_GAPS.headLine): void => {
    cursor += gap
    add(part, texts, size)
  }
  if (view.shop) {
    head('shop', wrap(view.shop, PARTS.shop.size))
  }
  if (view.shopLine) {
    const { lines: texts, size } = wrapShopLine(view.shopLine)
    const held = opensRTL(view.shopLine) ? texts.map(holdNumbers) : texts
    head('shopLine', held, size, view.shop ? PAPER_GAPS.shopToLine : PAPER_GAPS.headLine)
  }
  head('title', wrap(view.title, PARTS.title.size))
  const amount = fitRowValue(view.amount, INNER, PARTS.amount.size, LINE_MIN)
  head('amount', [amount.text], amount.size)

  cursor += PAPER_GAPS.headToRows
  const row = (at: number, label: string, part: 'value' | 'id', texts: readonly string[], size?: number): void => {
    cursor += at > 0 ? PAPER_GAPS.rowToRow : 0
    add('label', wrap(label, PARTS.label.size))
    cursor += PAPER_GAPS.labelToValue
    add(part, texts, size)
  }
  view.rows.forEach((line, at) => {
    const { lines: texts, size } = wrapValue(line.value)
    row(at, line.label, 'value', texts, size)
  })
  view.ids.forEach((line, at) => row(view.rows.length + at, line.label, 'id', monoLines(line.value)))

  let qr: { left: number; top: number; side: number } | null = null
  if (view.qr) {
    // Whole dots for each module and for where the code starts, since a head prints no part of one. An odd side
    // stands half a dot off the middle.
    const modules = qrModuleCount(view.qr.payload, view.qr.level)
    const side = modules * Math.min(QR_MODULE_MAX, Math.max(1, Math.floor(INNER / modules)))
    qr = { left: Math.floor(CENTRE - side / 2), top: cursor + PAPER_GAPS.rowsToQr, side }
    cursor = qr.top + side + PAPER_GAPS.qrToNote
    const note = wrapWithin(view.qr.note, PARTS.note.size, 1)
    add('note', note.lines, note.size)
  }
  if (view.compare) {
    cursor += view.qr ? PAPER_GAPS.noteToNote : PAPER_GAPS.rowsToQr
    add('note', wrap(view.compare, PARTS.note.size))
  }
  if (view.footnote) {
    cursor += PAPER_GAPS.toFootnote
    add('footnote', wrap(view.footnote, PARTS.footnote.size))
  }
  return { height: cursor + PAPER_GAPS.edge, markTop: PAPER_GAPS.edge, lines, qr }
}

// What toDataURL is asked for to draw `view` at PAPER_EXPORT_WIDTH, whole.
export function paperExportSize(view: ReceiptCardView): { width: number; height: number } {
  return exportSizeFor(PAPER_EXPORT_WIDTH, (paperReceiptLayout(view).height * PAPER_EXPORT_WIDTH) / PAPER_WIDTH)
}

// The wordmark's colour. `brand` is the orange, for an image a person looks at. `ink` is the black of
// the text, only for printed paper, since a one bit head turns the orange into scattered dots.
export type PaperMark = 'brand' | 'ink'

type Props = {
  view: ReceiptCardView
  // The width it is drawn at. The PNG is drawn from the same viewBox at the width its output needs.
  width: number
  mark: PaperMark
  label: string
}

// A receipt as it goes on paper, in one narrow column, white with black ink and nothing between the
// two, since a thermal head has no grey. One Svg, so react-native-svg's toDataURL turns exactly what is
// on screen into the PNG, and one drawing for every output, since a printer's own text mode shapes
// neither Arabic nor most other scripts.
export const PaperReceipt = forwardRef<Svg, Props>(function DrawnPaper({ view, width, mark, label }, ref) {
  // Paper is white whatever the theme of the phone that draws it.
  const colors = palettes.light
  const rtl = I18nManager.isRTL
  const markFill = mark === 'brand' ? colors.primary : colors.text
  const layout = paperReceiptLayout(view)
  return (
    <Svg
      ref={ref}
      width={width}
      height={(width * layout.height) / PAPER_WIDTH}
      viewBox={`0 0 ${PAPER_WIDTH} ${layout.height}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}>
      <Rect x={0} y={0} width={PAPER_WIDTH} height={layout.height} fill={colors.qrSurface} />
      <G
        transform={`translate(${CENTRE - MARK_W / 2} ${layout.markTop + (MARK_BOX - MARK_H) / 2}) scale(${MARK_W / VB_W})`}>
        <G transform={GROUP_TRANSLATE}>
          <Path d={LETTERS_D} fill={markFill} />
          <Path d={BOLT_D} fill={markFill} />
        </G>
      </G>
      {layout.lines.map(({ part, text, size, top, rtl: lineRTL }, at) => {
        const { line, weight, centred, mono } = PARTS[part]
        return (
          <DrawnText
            key={`line-${at}`}
            x={centred ? CENTRE : rtl ? PAPER_WIDTH - space.md : space.md}
            // Latin capitals and most scripts sit about 0.35 of the size above the middle of their line.
            y={top + line / 2 + size * 0.35}
            anchor={centred ? 'middle' : rtl ? 'right' : 'left'}
            size={size}
            weight={weight}
            mono={mono}
            fill={colors.text}
            rtl={lineRTL}
            testID={`paper-receipt-${part}`}>
            {text}
          </DrawnText>
        )
      })}
      {view.qr && layout.qr ? (
        <G transform={`translate(${layout.qr.left} ${layout.qr.top})`}>
          <Path
            d={cardQrPath(view.qr.payload, layout.qr.side, view.qr.level)}
            fill={colors.text}
            testID="paper-receipt-qr"
          />
        </G>
      ) : null}
    </Svg>
  )
})
