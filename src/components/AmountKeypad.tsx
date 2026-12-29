import React from 'react'
import { Pressable, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { TabIcon } from './TabIcon'
import { Text } from './Text'
import { leadingText } from '../i18n/direction'
import { makeStyles, useColors } from '../hooks/useTheme'
import { alpha, font, press, radius, space, textScale, touch } from '../theme'
import type { KeypadKey } from '../wallet/amountEntry'
import { decimalMark } from '../wallet/fiat'

const ROWS: readonly (readonly KeypadKey[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['decimal', '0', 'del'],
]

// A row's height when there is room, shrinking towards the touch floor when there is not.
const ROW_HEIGHT = 56
const GAPS = (ROWS.length - 1) * space.sm
// The keypad's height with the rows at their full size, and with every row at the touch floor.
export const AMOUNT_KEYPAD = {
  full: ROWS.length * ROW_HEIGHT + GAPS,
  floor: ROWS.length * touch.min + GAPS,
} as const

// The least a key is drawn at, in a window that leaves the rows less than the touch floor. What is pressed keeps
// the floor and takes the rest out of the space between the rows, which stay a space apart to the eye.
const LOW_ROW = 40
const spaceBetween = (row: number): number => space.sm - Math.max(0, touch.min - row)

// The keypad's height at a height of its rows, and the height of a row in the room a keypad gets.
export const keypadHeight = (row: number): number =>
  ROWS.length * Math.max(touch.min, row) + (ROWS.length - 1) * spaceBetween(row)
export const keypadRowIn = (room: number): number =>
  Math.min(ROW_HEIGHT, Math.max(touch.min, (room - GAPS) / ROWS.length))
// The same for the lowest windows, whose rows go under the touch floor to the eye alone.
export const LOW_KEYPAD = keypadHeight(LOW_ROW)
export const lowKeypadRowIn = (room: number): number =>
  room >= AMOUNT_KEYPAD.floor
    ? keypadRowIn(room)
    : Math.max(LOW_ROW, touch.min - (AMOUNT_KEYPAD.floor - room) / (ROWS.length - 1))

type Props = {
  onKey: (key: KeypadKey) => void
  // A unit with no decimals keeps the mark's slot empty, so the grid never shifts.
  decimals: boolean
  // Takes no touch, and says so to the eye and to a screen reader.
  disabled?: boolean
  // Stays at its floor, for a screen whose text is too large to share its height with full rows.
  atFloor?: boolean
  // The height every row is drawn at, for a screen that works its own heights out. The rows keep it whatever gives
  // way.
  rowHeight?: number
  // The one space asked of it, since a view around it would have to give way on a short window as it does.
  marginBottom?: number
}

// The keypad of an amount, three keys to a row across the width it is given: digits, the language's
// decimal mark and backspace. What a key does to the amount is amountEntry.ts's pressAmountKey. It takes
// no style, so an amount is typed on the same keys everywhere. The PIN has its own, PadKey.
export function AmountKeypad({
  onKey,
  decimals,
  disabled = false,
  atFloor = false,
  rowHeight,
  marginBottom,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const colors = useColors()
  const styles = useStyles()
  const inset = rowHeight === undefined ? 0 : Math.max(0, touch.min - rowHeight) / 2
  return (
    // Keyed by its side, since only one of them names a flex basis (see Regroup).
    <View
      key={atFloor ? 'floor' : 'full'}
      style={[
        styles.pad,
        atFloor && styles.padAtFloor,
        rowHeight !== undefined && styles.padHeld,
        rowHeight !== undefined && { height: keypadHeight(rowHeight) },
        inset > 0 && { minHeight: LOW_KEYPAD, gap: space.sm - 2 * inset },
        disabled && styles.padInert,
        { marginBottom },
      ]}
      pointerEvents={disabled ? 'none' : 'auto'}>
      {ROWS.map(row => (
        <View key={row[0]} style={styles.row}>
          {row.map(key =>
            key === 'decimal' && !decimals ? (
              <View
                key={key}
                style={styles.slot}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            ) : (
              <Pressable
                key={key}
                onPress={() => onKey(key)}
                // A screen reader's tap goes past `pointerEvents`.
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={
                  key === 'del' ? t('common.backspace') : key === 'decimal' ? t('merchant.decimal') : undefined
                }
                style={({ pressed }) => [styles.key, inset > 0 && styles.keyLow, pressed && styles.keyPressed]}>
                {inset > 0 && <View style={[styles.face, { top: inset, bottom: inset }]} />}
                {key === 'del' ? (
                  <TabIcon name="backspace" color={colors.text} size={24} />
                ) : (
                  <Text maxFontSizeMultiplier={textScale.keypadMax} style={[leadingText(), styles.keyLabel]}>
                    {key === 'decimal' ? decimalMark() : key}
                  </Text>
                )}
              </Pressable>
            ),
          )}
        </View>
      ))}
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  // A phone keypad reads 1 2 3 from the left in every language, so it never mirrors in RTL.
  //
  // On a window too short for it the rows give up height together, down to the touch floor. The box holds
  // the same floor, since without it the box shrinks past its rows and the last one runs under what follows.
  pad: {
    direction: 'ltr',
    flexShrink: 1,
    minHeight: AMOUNT_KEYPAD.floor,
    gap: space.sm,
  },
  padHeld: {
    flexShrink: 0,
  },
  // At its floor from the start, so what is above it can change height and no key does.
  padAtFloor: {
    flexBasis: AMOUNT_KEYPAD.floor,
    flexShrink: 0,
  },
  padInert: {
    opacity: alpha.inert,
  },
  row: {
    flexDirection: 'row',
    gap: space.sm,
    flexBasis: ROW_HEIGHT,
    flexShrink: 1,
    minHeight: touch.min,
  },
  // A key is a button, so it takes the button radius rather than a card's.
  key: {
    flex: 1,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceVariant,
  },
  // A key whose target is taller than it is drawn leaves its fill to a face inside it.
  keyLow: {
    backgroundColor: 'transparent',
  },
  face: {
    position: 'absolute',
    start: 0,
    end: 0,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceVariant,
  },
  slot: {
    flex: 1,
  },
  keyPressed: {
    opacity: press.dim,
  },
  keyLabel: {
    color: colors.text,
    fontSize: font.size.xxl,
    ...font.family.medium,
  },
}))
