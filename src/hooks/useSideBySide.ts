import { useContext } from 'react'
import { useTextSizes } from '../components/Text'
import { font, layout, textScale } from '../theme'
import { HeldWidth, useWindowLayout } from './useWindowLayout'

// Whether a label and its figure, or a pair of half-width buttons such as Home's two actions, still
// fit side by side at the width that holds them and the system text size. That width is the smaller of
// the window and the column, or the menu's share of a window in the menu. Read on every render, so a
// size chosen in the settings while the app is open regroups the screen at once.
//
// The width is divided by how much body text grows, since a row's label and its figure are written in it.
//
// A step and a sheet are read as the column. Their content is 500 wide, which leaves each unit of text
// what the narrowest window that keeps a pair side by side leaves it.
export function useSideBySide(): boolean {
  const sizes = useTextSizes()
  const { usable } = useWindowLayout()
  const held = useContext(HeldWidth)
  return Math.min(usable, layout.column, held) / sizes.growth(font.size.base) >= textScale.sideBySideFrom
}
