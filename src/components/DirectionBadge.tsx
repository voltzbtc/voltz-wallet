import React from 'react'
import { View } from 'react-native'
import { TabIcon } from './TabIcon'
import type { HistoryDirection } from '../wallet/payment'
import { radius } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'

type Props = {
  direction: HistoryDirection
  /** Badge diameter. The arrow scales with it. */
  size?: number
  // Money that reached the wallet's address but not its balance keeps the arrow and drops the green.
  muted?: boolean
}

// Only received is green, since it is the one thing worth spotting while scrolling. A conversion
// stays muted and carries the swap arrows so it never passes for money arriving.
export function DirectionBadge({ direction, size = 40, muted = false }: Props): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const received = direction === 'received'
  const converted = direction === 'converted'
  return (
    <View style={[styles.badge, { width: size, height: size }]}>
      <TabIcon
        name={converted ? 'convert' : received ? 'receive' : 'send'}
        color={received && !muted ? colors.success : colors.textSecondary}
        size={Math.round(size * 0.5)}
        strokeWidth={3}
      />
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  badge: {
    borderRadius: radius.full,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
}))
