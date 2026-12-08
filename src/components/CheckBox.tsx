import React from 'react'
import { View } from 'react-native'
import { useAccent } from '../wallet/dollarMode'
import { radius, space } from '../theme'
import { TabIcon } from './TabIcon'
import { makeStyles, useColors } from '../hooks/useTheme'

// The mark of a checkbox, which sits inside a Touch that carries the role and the state. Off is a
// fill, on is the accent fill with a check, so the state is never only a colour.
export function CheckBox({ on }: { on: boolean }): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { fill } = useAccent()
  return (
    <View style={[styles.box, on && { backgroundColor: fill }]}>
      {on && <TabIcon name="check" color={colors.onPrimary} size={14} />}
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  box: {
    width: space.xl,
    height: space.xl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.sm,
    borderCurve: 'continuous',
  },
}))
