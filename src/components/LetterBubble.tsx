import React from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { WalletAvatar } from './WalletAvatar'
import { useColors } from '../hooks/useTheme'

export const LETTER_BUBBLE = 56

type Props = { letter: string; style?: StyleProp<ViewStyle> }

// The letter under the finger, drawn large beside it, never under it, as a disc like a contact's mark.
// The screen reader hears the bar's value instead, so this is hidden from it.
export function LetterBubble({ letter, style }: Props): React.JSX.Element {
  const colors = useColors()
  return (
    <View style={style} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <WalletAvatar color={colors.surfaceRaised} ink={colors.text} monogram={letter} size={LETTER_BUBBLE} />
    </View>
  )
}
