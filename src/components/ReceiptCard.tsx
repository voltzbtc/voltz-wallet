import React, { forwardRef } from 'react'
import { I18nManager } from 'react-native'
import Svg, { G, Path, Rect, Text as SvgText } from 'react-native-svg'
import { colors, font, space } from '../theme'
import { fitRowValue, RECEIPT_HEIGHT, RECEIPT_WIDTH, textWidth } from '../wallet/receipt'
import { BOLT_D, GROUP_TRANSLATE, LETTERS_D, VB_H, VB_W } from './wordmark'

export type ReceiptCardRow = { label: string; value: string }

type Props = {
  // "Payment sent" or "Payment received", already in the language in front.
  title: string
  amount: string
  rows: readonly ReceiptCardRow[]
  // The width it is drawn at on screen. The PNG is drawn from the same viewBox at RECEIPT_WIDTH.
  width: number
  label: string
}

// One Svg, so react-native-svg's toDataURL turns exactly what is on screen into the PNG. Laid out as a
// 360 by 450 point screen drawn at 3x, so its measures come from the app's tokens, and centred on its
// height, since a receive has fewer lines than a send.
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
const ROW_PAD = space.md * UNIT
const ROW_H = ROW_PAD * 2 + 24 * UNIT
const LABEL_GAP = space.md * UNIT
// A hairline at 3x, as the app's own dividers are one physical pixel.
const DIVIDER = 1.5

// Where the blocks of a card with `rows` lines start, so the whole sits in the middle of its height.
export function receiptCardTop(rows: number): number {
  const height = MARK_H + BLOCK_GAP + TITLE_LINE + HEAD_GAP + AMOUNT_LINE + BLOCK_GAP + rows * ROW_H
  return Math.max(PAD, (RECEIPT_HEIGHT - height) / 2)
}

// The baseline of a line of `size` centred in a box of `line` starting at `top`. Latin capitals and
// most scripts sit about 0.35 of the size above the middle.
function baseline(top: number, line: number, size: number): number {
  return top + line / 2 + size * 0.35
}

export const ReceiptCard = forwardRef<Svg, Props>(function DrawnReceipt({ title, amount, rows, width, label }, ref) {
  const rtl = I18nManager.isRTL
  // The label stands at the start of the line and the value at its end, mirrored for a right to left
  // language. Anchoring each at its own edge keeps that whatever script the text is in.
  const startX = rtl ? RECEIPT_WIDTH - PAD : PAD
  const endX = rtl ? PAD : RECEIPT_WIDTH - PAD
  const startAnchor = rtl ? 'end' : 'start'
  const endAnchor = rtl ? 'start' : 'end'

  const markTop = receiptCardTop(rows.length)
  const titleTop = markTop + MARK_H + BLOCK_GAP
  const amountTop = titleTop + TITLE_LINE + HEAD_GAP
  const rowsTop = amountTop + AMOUNT_LINE + BLOCK_GAP
  const amountFit = fitRowValue(amount, INNER, AMOUNT_MAX, AMOUNT_MIN)
  const height = (width * RECEIPT_HEIGHT) / RECEIPT_WIDTH

  return (
    <Svg
      ref={ref}
      width={width}
      height={height}
      viewBox={`0 0 ${RECEIPT_WIDTH} ${RECEIPT_HEIGHT}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}>
      <Rect x={0} y={0} width={RECEIPT_WIDTH} height={RECEIPT_HEIGHT} fill={colors.background} />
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
        {title}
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
      {rows.map((row, index) => {
        const top = rowsTop + index * ROW_H
        const labelWidth = textWidth(row.label, ROW_SIZE)
        const fit = fitRowValue(row.value, INNER - labelWidth - LABEL_GAP, ROW_SIZE, ROW_MIN)
        return (
          <G key={`${index}-${row.label}`}>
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
            {index < rows.length - 1 ? (
              <Rect x={PAD} y={top + ROW_H - DIVIDER} width={INNER} height={DIVIDER} fill={colors.divider} />
            ) : null}
          </G>
        )
      })}
    </Svg>
  )
})
