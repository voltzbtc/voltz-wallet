import { useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { getBiometryKind, type BiometryKind } from '../wallet/biometrics'

// The word street protection's copy names the biometric with. Face ID is Apple's name, so a face on
// Android takes the plain word, as does a kind that is not read yet or could not be read.
export type StreetWord = 'face' | 'fingerprint' | 'biometric'

export function streetWord(kind: BiometryKind, os: string = Platform.OS): StreetWord {
  if (kind === 'fingerprint') {
    return 'fingerprint'
  }
  return kind === 'face' && os === 'ios' ? 'face' : 'biometric'
}

// Literal keys, so the locale test sees each one the code asks for.
export const STREET_CAPTION: Record<StreetWord, string> = {
  face: 'street.captionFace',
  fingerprint: 'street.captionFingerprint',
  biometric: 'street.captionBiometric',
}

// Said only where the gate refused before the SDK was called, which is what makes "nothing" true.
export const STREET_NOT_SENT: Record<StreetWord, string> = {
  face: 'street.notSentFace',
  fingerprint: 'street.notSentFingerprint',
  biometric: 'street.notSentBiometric',
}

export const STREET_NOT_AUTHORIZED: Record<StreetWord, string> = {
  face: 'street.notAuthorizedFace',
  fingerprint: 'street.notAuthorizedFingerprint',
  biometric: 'street.notAuthorizedBiometric',
}

export const STREET_NOT_MOVED: Record<StreetWord, string> = {
  face: 'street.notMovedFace',
  fingerprint: 'street.notMovedFingerprint',
  biometric: 'street.notMovedBiometric',
}

// The biometric's word and the icon a street protection action carries: the face where the phone
// unlocks with one, the fingerprint otherwise, as PinSettingsScreen picks it. The screen draws the icon
// inside its primary button, where onPrimary is the colour content takes.
export function useStreetBiometry(): { word: StreetWord; icon: 'faceid' | 'fingerprint' } {
  const [kind, setKind] = useState<BiometryKind>(null)
  useEffect(() => {
    let live = true
    getBiometryKind().then(
      read => {
        if (live) {
          setKind(read)
        }
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])
  return {
    word: streetWord(kind),
    icon: kind === 'face' ? 'faceid' : 'fingerprint',
  }
}
