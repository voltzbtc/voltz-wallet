import React from 'react'
import { StyleSheet } from 'react-native'
import { Txt } from './Txt'
import { useWindowLayout } from '../hooks/useWindowLayout'
import { space, touch } from '../theme'

// A pushed screen's title, and charge mode's over a header of its own, drawn by the app's own text so it
// follows the system text size: the native title kept the box it was laid out in, and at Android's 1.3 its
// glyphs grew inside it and were cut.
// One line that shrinks to the room between the back control and an action on the other side,
// rather than wrapping under the header or cutting a word. The bar holds its controls inside the side
// insets, so the room is what the insets leave.
export function HeaderTitle({
  children,
  maxFontSizeMultiplier,
}: {
  children: string
  // Where it stops growing with the system text size, for a header drawn over a keypad.
  maxFontSizeMultiplier?: number
}): React.JSX.Element {
  const { usable } = useWindowLayout()
  return (
    <Txt
      role="subheading"
      lines={1}
      adjustsFontSizeToFit
      wholeWords
      accessibilityRole="header"
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[styles.title, { maxWidth: usable - 2 * (touch.min + space.lg) }]}>
      {children}
    </Txt>
  )
}

// The header centres the title on iOS and leads with it on Android, so it carries no alignment.
const styles = StyleSheet.create({
  title: { flexShrink: 1 },
})
