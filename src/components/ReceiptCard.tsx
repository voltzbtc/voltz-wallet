import React, { forwardRef } from 'react'
import { I18nManager } from 'react-native'
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg'
import { colors, font, radius, space } from '../theme'
import { cardQrPath, qrModuleCount } from '../wallet/addressCard'
import { fitRowValue, RECEIPT_MIN_HEIGHT, RECEIPT_WIDTH, textWidth } from '../wallet/receipt'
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
}

// Laid out as a 360 point wide screen drawn at 3x, so its measures come from the app's tokens.
const UNIT = RECEIPT_WIDTH / 360
const PAD = space.xl * UNIT
const INNER = RECEIPT_WIDTH - PAD * 2
const MARK_W = 72 * UNIT
const MARK_H = (MARK_W * VB_H) / VB_W
const BLOCK_GAP = space.xl * UNIT
const TITLE_SIZE = font.size.base * UNIT
const TITLE_LINE = 24 * UNIT
const HEAD_GAP = space.xs * UNIT
const AMOUNT_MAX = font.size.display * UNIT
const AMOUNT_MIN = font.size.base * UNIT
const AMOUNT_LINE = 48 * UNIT
const ROW_SIZE = font.size.base * UNIT
const ROW_MIN = font.size.sm * UNIT
const ROW_H = (space.md * 2 + 24) * UNIT
const LABEL_GAP = space.md * UNIT
const ID_LABEL_SIZE = font.size.sm * UNIT
const ID_LABEL_LINE = 20 * UNIT
const ID_GAP = space.xs * UNIT
const MONO_SIZE = 10 * UNIT
const MONO_LINE = 14 * UNIT
// Characters of the monospace face on one line, whose glyphs are 0.6 of the size on both platforms.
const MONO_CHARS = Math.floor(INNER / (MONO_SIZE * 0.6))
const ITEM_GAP = space.md * UNIT
// The QR is at least 160 points and gives each module two points, up to the width the card has, so a
// long invoice still scans from a phone's screen.
const QR_MIN = 160 * UNIT
const QR_PER_MODULE = 2 * UNIT
const QR_PAD = space.sm * UNIT
const QR_MAX = INNER - QR_PAD * 2
const NOTE_SIZE = font.size.xs * UNIT
const NOTE_LINE = 16 * UNIT
// A hairline at 3x, as the app's own dividers are one physical pixel.
const DIVIDER = 1.5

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

// The height the card takes and where each part starts, from the view alone, so the sheet knows the
// size of the PNG before it draws it. A short card keeps the 4:5 frame and sits in its middle.
export function receiptCardLayout(view: ReceiptCardView) {
  const side = qrSide(view)
  const noteLines = view.qr ? wrapWords(view.qr.note, INNER, NOTE_SIZE) : []
  const idsHeight = view.ids.reduce(
    (sum, id, index) => sum + (index ? ITEM_GAP : 0) + ID_LABEL_LINE + ID_GAP + monoLines(id.value).length * MONO_LINE,
    0,
  )
  const qrHeight = view.qr ? ITEM_GAP + side + QR_PAD * 2 + ITEM_GAP + noteLines.length * NOTE_LINE : 0
  const content =
    MARK_H +
    BLOCK_GAP +
    TITLE_LINE +
    HEAD_GAP +
    AMOUNT_LINE +
    BLOCK_GAP +
    view.rows.length * ROW_H +
    (view.ids.length ? BLOCK_GAP + idsHeight : 0) +
    qrHeight
  const height = Math.max(RECEIPT_MIN_HEIGHT, Math.ceil(content + PAD * 2))
  return { height, top: (height - content) / 2, qrSide: side, noteLines }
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
  const rtl = I18nManager.isRTL
  // The label stands at the start of the line and the value at its end, mirrored for a right to left
  // language. Anchoring each at its own edge keeps that whatever script the text is in.
  const startX = rtl ? RECEIPT_WIDTH - PAD : PAD
  const endX = rtl ? PAD : RECEIPT_WIDTH - PAD
  const startAnchor = rtl ? 'end' : 'start'
  const endAnchor = rtl ? 'start' : 'end'

  const layout = receiptCardLayout(view)
  const markTop = layout.top
  const titleTop = markTop + MARK_H + BLOCK_GAP
  const amountTop = titleTop + TITLE_LINE + HEAD_GAP
  const rowsTop = amountTop + AMOUNT_LINE + BLOCK_GAP
  const idsTop = rowsTop + view.rows.length * ROW_H + BLOCK_GAP
  const amountFit = fitRowValue(view.amount, INNER, AMOUNT_MAX, AMOUNT_MIN)

  let cursor = idsTop
  const ids = view.ids.map((id, index) => {
    const top = cursor + (index ? ITEM_GAP : 0)
    const lines = monoLines(id.value)
    cursor = top + ID_LABEL_LINE + ID_GAP + lines.length * MONO_LINE
    return { ...id, top, lines }
  })
  const qrFrameTop = (view.ids.length ? cursor : rowsTop + view.rows.length * ROW_H) + ITEM_GAP
  const qrFrame = layout.qrSide + QR_PAD * 2
  const noteTop = qrFrameTop + qrFrame + ITEM_GAP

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
      <G transform={`translate(${(RECEIPT_WIDTH - MARK_W) / 2} ${markTop}) scale(${MARK_W / VB_W})`}>
        <G transform={GROUP_TRANSLATE}>
          <Path d={LETTERS_D} fill={colors.primary} />
          <Path d={BOLT_D} fill={colors.primary} />
        </G>
      </G>
      <SvgText
        x={RECEIPT_WIDTH / 2}
        y={baseline(titleTop, TITLE_LINE, TITLE_SIZE)}
        fontSize={TITLE_SIZE}
        fontWeight={font.weight.regular}
        fill={colors.textSecondary}
        textAnchor="middle">
        {view.title}
      </SvgText>
      <SvgText
        x={RECEIPT_WIDTH / 2}
        y={baseline(amountTop, AMOUNT_LINE, amountFit.size)}
        fontSize={amountFit.size}
        fontWeight={font.weight.bold}
        fill={colors.text}
        textAnchor="middle"
        testID="receipt-card-amount">
        {amountFit.text}
      </SvgText>
      {view.rows.map((row, index) => {
        const top = rowsTop + index * ROW_H
        const labelWidth = textWidth(row.label, ROW_SIZE)
        const fit = fitRowValue(row.value, INNER - labelWidth - LABEL_GAP, ROW_SIZE, ROW_MIN)
        return (
          <G key={`row-${index}`}>
            <SvgText
              x={startX}
              y={baseline(top, ROW_H, ROW_SIZE)}
              fontSize={ROW_SIZE}
              fontWeight={font.weight.regular}
              fill={colors.textSecondary}
              textAnchor={startAnchor}>
              {row.label}
            </SvgText>
            <SvgText
              x={endX}
              y={baseline(top, ROW_H, fit.size)}
              fontSize={fit.size}
              fontWeight={font.weight.medium}
              fill={colors.text}
              textAnchor={endAnchor}
              testID="receipt-card-value">
              {fit.text}
            </SvgText>
            {index < view.rows.length - 1 ? (
              <Rect x={PAD} y={top + ROW_H - DIVIDER} width={INNER} height={DIVIDER} fill={colors.divider} />
            ) : null}
          </G>
        )
      })}
      {ids.map((id, index) => (
        <G key={`id-${index}`}>
          <SvgText
            x={startX}
            y={baseline(id.top, ID_LABEL_LINE, ID_LABEL_SIZE)}
            fontSize={ID_LABEL_SIZE}
            fontWeight={font.weight.regular}
            fill={colors.textSecondary}
            textAnchor={startAnchor}>
            {id.label}
          </SvgText>
          {id.lines.map((text, at) => (
            <SvgText
              key={`line-${at}`}
              x={startX}
              y={baseline(id.top + ID_LABEL_LINE + ID_GAP + at * MONO_LINE, MONO_LINE, MONO_SIZE)}
              fontSize={MONO_SIZE}
              fontFamily={font.mono}
              fill={colors.text}
              textAnchor={startAnchor}
              testID="receipt-card-id">
              {text}
            </SvgText>
          ))}
        </G>
      ))}
      {view.qr ? (
        <G>
          {/* Dark modules on a white frame, which is the quiet zone a scanner needs. */}
          <Rect
            x={(RECEIPT_WIDTH - qrFrame) / 2}
            y={qrFrameTop}
            width={qrFrame}
            height={qrFrame}
            rx={radius.md * UNIT}
            fill={colors.qrSurface}
          />
          <G transform={`translate(${(RECEIPT_WIDTH - layout.qrSide) / 2} ${qrFrameTop + QR_PAD})`}>
            <Path
              d={cardQrPath(view.qr.payload, layout.qrSide, view.qr.level)}
              fill={colors.background}
              testID="receipt-card-qr"
            />
          </G>
          {layout.noteLines.map((text, at) => (
            <SvgText
              key={`note-${at}`}
              x={RECEIPT_WIDTH / 2}
              y={baseline(noteTop + at * NOTE_LINE, NOTE_LINE, NOTE_SIZE)}
              fontSize={NOTE_SIZE}
              fontWeight={font.weight.regular}
              fill={colors.textSecondary}
              textAnchor="middle">
              {text}
            </SvgText>
          ))}
        </G>
      ) : null}
    </Svg>
  )
})
