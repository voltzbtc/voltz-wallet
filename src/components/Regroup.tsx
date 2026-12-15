import React from 'react'
import { View } from 'react-native'
import { useSideBySide } from '../hooks/useSideBySide'

// A View whose layout turns on useSideBySide, mounted afresh on each side of the turn. Yoga works out
// a child's flex basis once when its style names one, and React Native keeps that figure when the
// style changes, so a child that takes `flex: 1` only in the row starts the row as wide as it was tall
// in the column, and with no shrink by default it pushes what follows off the screen. A view mounted
// for the side it draws has no figure to keep, and neither have the children inside it.
//
// The caller still picks each side's styles from the same hook. Within a side the key does not move,
// so a render or a size that does not regroup keeps every view.
export function Regroup(props: React.ComponentPropsWithRef<typeof View>): React.JSX.Element {
  const sideBySide = useSideBySide()
  return <View key={sideBySide ? 'beside' : 'stacked'} {...props} />
}
