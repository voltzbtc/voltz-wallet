import React from 'react'
import { WalletAvatar } from './WalletAvatar'
import { useColors } from '../hooks/useTheme'

export type ContactAvatarSize = 40 | 56 | 96

type Props = {
  name: string
  size?: ContactAvatarSize
}

// The first character as it reads, so an emoji or a letter with its accent is never cut in half.
export function monogramOf(name: string): string {
  return (Array.from(name.trim())[0] ?? '').toUpperCase()
}

// A contact's mark: its monogram on the raised fill, in the three sizes the list, the hold sheet and the
// edit screen draw.
export function ContactAvatar({ name, size = 40 }: Props): React.JSX.Element {
  const colors = useColors()
  return <WalletAvatar color={colors.surfaceRaised} ink={colors.text} monogram={monogramOf(name)} size={size} />
}
