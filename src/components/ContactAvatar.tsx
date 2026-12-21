import React from 'react'
import { WalletAvatar } from './WalletAvatar'
import { useColors } from '../hooks/useTheme'
import type { ContactPhoto } from '../wallet/contactRecords'

export type ContactAvatarSize = 40 | 56 | 96

type Props = {
  name: string
  // Read through contactPhotoIn, which offers none for a contact moved to another address.
  photo?: ContactPhoto | null
  size?: ContactAvatarSize
}

// The first character as it reads, so an emoji or a letter with its accent is never cut in half.
export function monogramOf(name: string): string {
  return (Array.from(name.trim())[0] ?? '').toUpperCase()
}

// A contact's mark is its photo kept on this device, or its monogram on the raised fill, in the three
// sizes the list, the hold sheet and the edit screen draw.
export function ContactAvatar({ name, photo, size = 40 }: Props): React.JSX.Element {
  const colors = useColors()
  return (
    <WalletAvatar
      color={colors.surfaceRaised}
      ink={colors.text}
      monogram={monogramOf(name)}
      imagePath={photo?.path}
      crop={photo?.crop}
      size={size}
    />
  )
}
