import React from 'react'
import { StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { PAD_KEY, PAD_WIDTH, PadKey } from './PadKey'
import { TabIcon } from './TabIcon'
import { useColors } from '../hooks/useTheme'
import { space, touch } from '../theme'
import { decimalMark } from '../wallet/fiat'
import type { KeypadKey } from '../wallet/amountEntry'

const ROWS: readonly (readonly KeypadKey[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['decimal', '0', 'del'],
]

const GAPS = (ROWS.length - 1) * space.md
// The keypad's height with the keys at their full size, and with every key at the touch floor.
export const AMOUNT_KEYPAD = {
  full: ROWS.length * PAD_KEY + GAPS,
  floor: ROWS.length * touch.min + GAPS,
} as const

type Props = {
  onKey: (key: KeypadKey) => void
  // A unit with no decimals keeps the mark's slot empty, so the grid never shifts.
  decimals: boolean
  disabled?: boolean
}

// The keypad of an amount, the PIN keypad's keys in the same arrangement: digits, the language's decimal
// mark and backspace. What a key does to the amount is merchant.ts's pressKey.
//
// On a window too short for it the rows give up height together, down to the touch floor, and the keys
// keep their width. The box holds the same floor, since without it the box shrinks past its rows and the
// last one runs under what follows.
export function AmountKeypad({ onKey, decimals, disabled = false }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View
      style={styles.pad}
      pointerEvents={disabled ? 'none' : 'auto'}
      accessibilityState={{ disabled }}>
      {ROWS.map(row => (
        <View key={row[0]} style={styles.row}>
          {row.map(key => {
            const inert = key === 'decimal' && !decimals
            return (
              <PadKey
                key={key}
                label={key === 'decimal' ? (inert ? '' : decimalMark()) : key === 'del' ? '' : key}
                icon={key === 'del' ? <TabIcon name="backspace" color={colors.text} /> : undefined}
                accessibilityLabel={
                  key === 'del' ? t('common.backspace') : key === 'decimal' ? t('merchant.decimal') : undefined
                }
                inert={inert}
                fillsRow
                onPress={() => onKey(key)}
              />
            )
          })}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  // A phone keypad reads 1 2 3 from the left in every language, so it never mirrors in RTL.
  pad: {
    direction: 'ltr',
    width: PAD_WIDTH,
    alignSelf: 'center',
    gap: space.md,
    flexShrink: 1,
    minHeight: AMOUNT_KEYPAD.floor,
  },
  row: {
    flexDirection: 'row',
    gap: space.md,
    flexBasis: PAD_KEY,
    flexShrink: 1,
    minHeight: touch.min,
  },
})
