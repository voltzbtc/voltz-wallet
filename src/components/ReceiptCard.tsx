import React, { forwardRef } from 'react'
import { I18nManager } from 'react-native'
import Svg, { G, Path, Rect } from 'react-native-svg'
import { font, palettes, radius, rhythm, space } from '../theme'
import { cardQrPath, qrModuleCount } from '../wallet/addressCard'
import {
  fitRowValue,
  RECEIPT_WIDTH,
  receiptCompareNote,
  receiptFootnote,
  receiptIdLabel,
  receiptQrLevel,
  receiptQrNote,
  receiptRowLabel,
  receiptTitle,
  textWidth,
  type Receipt,
} from '../wallet/receipt'
import { DrawnText } from './DrawnText'
import { BOLT_D, GROUP_TRANSLATE, LETTERS_D, VB_H, VB_W } from './wordmark'

export type ReceiptCardLine = { label: string; value: string }

// What the card draws, already in the language in front.
export type ReceiptCardView = {
  // "Payment sent" or "Payment received".
  title: string
  amount: string
  rows: readonly ReceiptCardLine[]
  // Identifiers printed in full in the monospace face.
  ids: readonly ReceiptCardLine[]
  // The QR and the line under it that says what it holds. `level` L leaves room for a long invoice.
  qr: { payload: string; level: 'L' | 'M'; note: string } | null
  // On the receipt of a charge alone, drawn on paper (PaperReceipt): the shop's name and its line over the
  // title, what the customer compares in the wallet that paid, and the line that closes it.
  shop?: string | null
  shopLine?: string | null
  compare?: string | null
  footnote?: string | null
}

// A receipt in the language of `t`. Its image, its PDF and its paper are all drawn from this one view, so
// they state the same.
export function receiptCardView(receipt: Receipt, t: (key: string) => string): ReceiptCardView {
  return {
    shop: receipt.counter?.shop,
    shopLine: receipt.counter?.shopLine,
    title: receiptTitle(receipt, t),
    amount: receipt.amount,
    rows: receipt.rows.map(row => ({ label: receiptRowLabel(row.key, t), value: row.value })),
    ids: receipt.ids.map(id => ({ label: receiptIdLabel(id.key, t), value: id.value })),
    qr: receipt.qr
      ? { payload: receipt.qr.payload, level: receiptQrLevel(receipt.qr.kind), note: receiptQrNote(receipt.qr.kind, t) }
      : null,
    compare: receiptCompareNote(receipt, t),
    footnote: receiptFootnote(receipt, t),
  }
}

// Laid out as a 360 point wide screen drawn at 3x, so its measures come from the app's tokens, and
// every space between two parts is a step of `space` or `rhythm` (docs/design-system.md, Vertical
// rhythm), which receiptCardLayout lists and __tests__/receiptShare.test.tsx holds.
const UNIT = RECEIPT_WIDTH / 360
// The content margin on every side.
const PAD = space.xl * UNIT
const INNER = RECEIPT_WIDTH - PAD * 2
const MARK_W = 72 * UNIT
const MARK_H = (MARK_W * VB_H) / VB_W
// The mark sits centred in a box a whole 24 points high, so every edge after it lands on the grid.
const MARK_BOX = 24 * UNIT
const TITLE_SIZE = font.size.base * UNIT
const TITLE_LINE = 24 * UNIT
const AMOUNT_MAX = font.size.display * UNIT
const AMOUNT_MIN = font.size.base * UNIT
const AMOUNT_LINE = 48 * UNIT
const ROW_SIZE = font.size.base * UNIT
const ROW_MIN = font.size.sm * UNIT
const ROW_LINE = 24 * UNIT
const LABEL_GAP = space.md * UNIT
const ID_LABEL_SIZE = font.size.sm * UNIT
const ID_LABEL_LINE = 20 * UNIT
const MONO_SIZE = 10 * UNIT
const MONO_LINE = 14 * UNIT
// Characters of the monospace face on one line, whose glyphs are 0.6 of the size on both platforms.
const MONO_CHARS = Math.floor(INNER / (MONO_SIZE * 0.6))
// The QR is at least 160 points and gives each module two points, up to the width the card has, so a
// long invoice still scans from a phone's screen. Its white frame has the app's qrFrame padding.
const QR_MIN = 160 * UNIT
const QR_PER_MODULE = 2 * UNIT
const QR_PAD = space.md * UNIT
const QR_MAX = INNER - QR_PAD * 2
const NOTE_SIZE = font.size.xs * UNIT
const NOTE_LINE = 16 * UNIT
// A hairline at 3x, as the app's own dividers are one physical pixel.
const DIVIDER = 1.5

// The spaces between the parts, in points, each from the design system: the mark is the card's header,
// the direction and the amount its title group, the list its first block, the QR a section of its own.
export const RECEIPT_GAPS = {
  edge: space.xl,
  markToTitle: rhythm.headerToContent,
  titleToAmount: rhythm.titleToSubtitle,
  amountToList: rhythm.titleToContent,
  rowPadding: space.md,
  labelToValue: space.sm,
  listToQr: rhythm.section,
  qrFrame: space.md,
  qrToNote: space.sm,
} as const

// A full identifier split into lines of equal length, so a 64 character hash reads as two halves.
export function monoLines(value: string): string[] {
  const count = Math.max(1, Math.ceil(value.length / MONO_CHARS))
  const per = Math.ceil(value.length / count)
  const lines: string[] = []
  for (let at = 0; at < value.length; at += per) {
    lines.push(value.slice(at, at + per))
  }
  return lines.length ? lines : ['']
}

// A sentence broken at spaces into lines that fit `width`, for the line under the QR.
export function wrapWords(text: string, width: number, size: number): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of text.split(' ')) {
    const next = current ? `${current} ${word}` : word
    if (current && textWidth(next, size) > width) {
      lines.push(current)
      current = word
    } else {
      current = next
    }
  }
  return current ? [...lines, current] : lines
}

function qrSide(view: ReceiptCardView): number {
  if (!view.qr) {
    return 0
  }
  const modules = qrModuleCount(view.qr.payload, view.qr.level)
  return Math.min(QR_MAX, Math.max(QR_MIN, modules * QR_PER_MODULE))
}

type ListEntry =
  | { kind: 'row'; label: string; value: string; size: number; top: number; height: number }
  | { kind: 'id'; label: string; lines: string[]; top: number; height: number }

// The size a row's value takes beside its label, shrunk at most to the caption size, or null when it
// does not fit there whole. A receipt never cuts what it states, so such a value goes under its label.
function sizeBeside(row: { label: string; value: string }): number | null {
  const fit = fitRowValue(row.value, INNER - textWidth(row.label, ROW_SIZE) - LABEL_GAP, ROW_SIZE, ROW_MIN)
  return fit.text === row.value ? fit.size : null
}

// Where every part of the card starts and how tall the card is, from the view alone, so the sheet
// knows the size of the PNG before it draws it. Each space between two parts is one of RECEIPT_GAPS.
export function receiptCardLayout(view: ReceiptCardView) {
  const g = RECEIPT_GAPS
  const markTop = g.edge * UNIT
  const titleTop = markTop + MARK_BOX + g.markToTitle * UNIT
  const amountTop = titleTop + TITLE_LINE + g.titleToAmount * UNIT
  const listTop = amountTop + AMOUNT_LINE + g.amountToList * UNIT
  const pad = g.rowPadding * UNIT
  const entries: ListEntry[] = []
  let cursor = listTop
  const under = ({ label, value }: { label: string; value: string }) => {
    const lines = monoLines(value)
    const height = pad * 2 + ID_LABEL_LINE + g.labelToValue * UNIT + lines.length * MONO_LINE
    entries.push({ kind: 'id', label, lines, top: cursor, height })
    cursor += height
  }
  for (const row of view.rows) {
    const size = sizeBeside(row)
    if (size === null) {
      under(row)
      continue
    }
    const height = pad * 2 + ROW_LINE
    entries.push({ kind: 'row', ...row, size, top: cursor, height })
    cursor += height
  }
  view.ids.forEach(under)
  const side = qrSide(view)
  const noteLines = view.qr ? wrapWords(view.qr.note, INNER, NOTE_SIZE) : []
  const qrTop = cursor + g.listToQr * UNIT
  const qrFrame = side + g.qrFrame * UNIT * 2
  const noteTop = qrTop + qrFrame + g.qrToNote * UNIT
  const end = view.qr ? noteTop + noteLines.length * NOTE_LINE : cursor
  return {
    height: end + g.edge * UNIT,
    markTop,
    titleTop,
    amountTop,
    entries,
    qrTop,
    qrSide: side,
    qrFrame,
    noteTop,
    noteLines,
  }
}

// The baseline of a line of `size` centred in a box of `line` starting at `top`. Latin capitals and
// most scripts sit about 0.35 of the size above the middle.
function baseline(top: number, line: number, size: number): number {
  return top + line / 2 + size * 0.35
}

type Props = {
  view: ReceiptCardView
  // The width it is drawn at on screen. The PNG is drawn from the same viewBox at RECEIPT_WIDTH.
  width: number
  label: string
}

// One Svg, so react-native-svg's toDataURL turns exactly what is on screen into the PNG.
export const ReceiptCard = forwardRef<Svg, Props>(function DrawnReceipt({ view, width, label }, ref) {
  // An image that leaves the app, drawn the same whatever the theme of the phone that made it.
  const colors = palettes.dark
  const rtl = I18nManager.isRTL
  // The label stands at the start of the line and the value at its end, mirrored for a right to left
  // language. Holding each at its own edge keeps that whatever script the text is in.
  const start: Edge = rtl ? RIGHT : LEFT
  const end: Edge = rtl ? LEFT : RIGHT

  const layout = receiptCardLayout(view)
  const amountFit = fitRowValue(view.amount, INNER, AMOUNT_MAX, AMOUNT_MIN)
  const last = layout.entries.length - 1

  return (
    <Svg
      ref={ref}
      width={width}
      height={(width * layout.height) / RECEIPT_WIDTH}
      viewBox={`0 0 ${RECEIPT_WIDTH} ${layout.height}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}>
      <Rect x={0} y={0} width={RECEIPT_WIDTH} height={layout.height} fill={colors.background} />
      {/* The brand orange whatever the wallet's accent, since the receipt says which app made it. */}
      <G transform={`translate(${(RECEIPT_WIDTH - MARK_W) / 2} ${layout.markTop + (MARK_BOX - MARK_H) / 2}) scale(${MARK_W / VB_W})`}>
        <G transform={GROUP_TRANSLATE}>
          <Path d={LETTERS_D} fill={colors.primary} />
          <Path d={BOLT_D} fill={colors.primary} />
        </G>
      </G>
      <DrawnText
        x={RECEIPT_WIDTH / 2}
        y={baseline(layout.titleTop, TITLE_LINE, TITLE_SIZE)}
        size={TITLE_SIZE}
        weight={font.weight.regular}
        fill={colors.textSecondary}
        anchor="middle"
        rtl={rtl}>
        {view.title}
      </DrawnText>
      <DrawnText
        x={RECEIPT_WIDTH / 2}
        y={baseline(layout.amountTop, AMOUNT_LINE, amountFit.size)}
        size={amountFit.size}
        weight={font.weight.bold}
        fill={colors.text}
        anchor="middle"
        testID="receipt-card-amount">
        {amountFit.text}
      </DrawnText>
      {layout.entries.map((entry, index) => (
        <G key={`entry-${index}`}>
          {entry.kind === 'row' ? (
            <RowText entry={entry} start={start} end={end} />
          ) : (
            <IdText entry={entry} start={start} />
          )}
          {index < last ? (
            <Rect x={PAD} y={entry.top + entry.height - DIVIDER} width={INNER} height={DIVIDER} fill={colors.divider} />
          ) : null}
        </G>
      ))}
      {view.qr ? (
        <G>
          {/* Dark modules on a white frame, which is the quiet zone a scanner needs. */}
          <Rect
            x={(RECEIPT_WIDTH - layout.qrFrame) / 2}
            y={layout.qrTop}
            width={layout.qrFrame}
            height={layout.qrFrame}
            rx={radius.md * UNIT}
            fill={colors.qrSurface}
          />
          <G transform={`translate(${(RECEIPT_WIDTH - layout.qrSide) / 2} ${layout.qrTop + QR_PAD})`}>
            <Path
              d={cardQrPath(view.qr.payload, layout.qrSide, view.qr.level)}
              fill={colors.background}
              testID="receipt-card-qr"
            />
          </G>
          {layout.noteLines.map((text, at) => (
            <DrawnText
              key={`note-${at}`}
              x={RECEIPT_WIDTH / 2}
              y={baseline(layout.noteTop + at * NOTE_LINE, NOTE_LINE, NOTE_SIZE)}
              size={NOTE_SIZE}
              weight={font.weight.regular}
              fill={colors.textSecondary}
              anchor="middle"
              rtl={rtl}>
              {text}
            </DrawnText>
          ))}
        </G>
      ) : null}
    </Svg>
  )
})

type Edge = { x: number; anchor: 'left' | 'right' }
const LEFT: Edge = { x: PAD, anchor: 'left' }
const RIGHT: Edge = { x: RECEIPT_WIDTH - PAD, anchor: 'right' }

// A label and its whole value on one line, the value at the size receiptCardLayout found for it.
function RowText({
  entry,
  start,
  end,
}: {
  entry: Extract<ListEntry, { kind: 'row' }>
  start: Edge
  end: Edge
}): React.JSX.Element {
  const colors = palettes.dark
  const rtl = I18nManager.isRTL
  const top = entry.top + RECEIPT_GAPS.rowPadding * UNIT
  return (
    <>
      <DrawnText
        {...start}
        y={baseline(top, ROW_LINE, ROW_SIZE)}
        size={ROW_SIZE}
        weight={font.weight.regular}
        fill={colors.textSecondary}
        rtl={rtl}>
        {entry.label}
      </DrawnText>
      <DrawnText
        {...end}
        y={baseline(top, ROW_LINE, entry.size)}
        size={entry.size}
        weight={font.weight.medium}
        fill={colors.text}
        testID="receipt-card-value">
        {entry.value}
      </DrawnText>
    </>
  )
}

// A label over a full identifier, or a row value too long to sit beside its label, in the monospace face.
function IdText({
  entry,
  start,
}: {
  entry: Extract<ListEntry, { kind: 'id' }>
  start: Edge
}): React.JSX.Element {
  const colors = palettes.dark
  const rtl = I18nManager.isRTL
  const top = entry.top + RECEIPT_GAPS.rowPadding * UNIT
  const valueTop = top + ID_LABEL_LINE + RECEIPT_GAPS.labelToValue * UNIT
  return (
    <>
      <DrawnText
        {...start}
        y={baseline(top, ID_LABEL_LINE, ID_LABEL_SIZE)}
        size={ID_LABEL_SIZE}
        weight={font.weight.regular}
        fill={colors.textSecondary}
        rtl={rtl}>
        {entry.label}
      </DrawnText>
      {entry.lines.map((text, at) => (
        <DrawnText
          key={`line-${at}`}
          {...start}
          y={baseline(valueTop + at * MONO_LINE, MONO_LINE, MONO_SIZE)}
          size={MONO_SIZE}
          mono
          fill={colors.text}
          testID="receipt-card-id">
          {text}
        </DrawnText>
      ))}
    </>
  )
}
