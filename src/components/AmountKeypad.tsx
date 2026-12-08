import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { PadKey, padStyles } from './PadKey'
import { TabIcon } from './TabIcon'
import { useColors } from '../hooks/useTheme'
import { decimalMark } from '../wallet/fiat'
import type { KeypadKey } from '../wallet/merchant'

const KEYS: readonly KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'decimal', '0', 'del']

type Props = {
  onKey: (key: KeypadKey) => void
  // A unit with no decimals keeps the mark's slot empty, so the grid never shifts.
  decimals: boolean
  disabled?: boolean
}

// The keypad of an amount, the PIN keypad's keys in the same grid: digits, the language's decimal mark
// and backspace. What a key does to the amount is merchant.ts's pressKey.
export function AmountKeypad({ onKey, decimals, disabled = false }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const colors = useColors()
  return (
    <View
      style={padStyles.grid}
      pointerEvents={disabled ? 'none' : 'auto'}
      accessibilityState={{ disabled }}>
      {KEYS.map(key => {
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
            onPress={() => onKey(key)}
          />
        )
      })}
    </View>
  )
}
