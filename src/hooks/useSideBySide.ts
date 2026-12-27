import { useContext } from 'react'
import { useWindowDimensions } from 'react-native'
import { layout, textScale } from '../theme'
import { HeldWidth, useWindowLayout } from './useWindowLayout'

// Whether a label and its figure, or a pair of half-width buttons such as Home's two actions, still
// fit side by side at the width that holds them and the system text size. That width is the smaller of
// the window and the column, or the menu's share of a window in the menu. Read on every render, so a
// size chosen in the settings while the app is open regroups the screen at once.
//
// A step and a sheet are read as the column. Their content is 500 wide, which leaves each unit of text
// what the narrowest window that keeps a pair side by side leaves it.
export function useSideBySide(): boolean {
  const { fontScale } = useWindowDimensions()
  const { usable } = useWindowLayout()
  const held = useContext(HeldWidth)
  return Math.min(usable, layout.column, held) / fontScale >= textScale.sideBySideFrom
}
