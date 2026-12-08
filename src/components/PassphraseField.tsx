import React, { useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Field } from './Field'
import { TabIcon } from './TabIcon'
import { Touch } from './Touch'
import { space } from '../theme'
import { useColors } from '../hooks/useTheme'

type Props = {
  value: string
  onChangeText: (text: string) => void
}

// A passphrase cannot be validated later, and a typo silently opens a different, empty wallet, so
// the eye toggle reveals the exact characters. Blind double-entry would pass the same typo twice.
export function PassphraseField({ value, onChangeText }: Props): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const [reveal, setReveal] = useState(false)
  return (
    <Field
      value={value}
      onChangeText={onChangeText}
      placeholder={t('passphrase.field')}
      secureTextEntry={!reveal}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      autoComplete="off"
      // iOS offers a secure field typed "none" to Passwords once it leaves the screen, which would
      // carry the passphrase to iCloud Keychain; iOS 26.5 does not offer a one-time code field.
      textContentType="oneTimeCode"
      importantForAutofill="no"
      // Revealed, the field stops being a password field, and on Android it would reach the IME as a
      // text field it may learn from (inputType 0x80001). React Native's visible-password clears the
      // text class with it, so the revealed field reaches the IME with no text class (0x80000,
      // measured on API 36), the class the word cells have (0x80090), which IMEs do not learn from.
      keyboardType={revealedKeyboard(reveal)}
      trailing={
        <Touch
          onPress={() => setReveal(r => !r)}
          feedback="link"
          // Declares the drawn size rather than taking the floor: 28 plus 8 of slop on each side
          // is exactly 44 of reachable area, and the eye keeps its drawn width instead of
          // pushing the input 16pt narrower.
          size={28}
          hitSlop={space.sm}
          label={reveal ? t('passphrase.hide') : t('passphrase.reveal')}
          style={styles.eyeButton}>
          <TabIcon name={reveal ? 'eye-off' : 'eye'} color={colors.textSecondary} size={20} />
        </Touch>
      }
    />
  )
}

// The keyboard a passphrase field takes, shown or hidden. A hidden field is a password field already.
export function revealedKeyboard(reveal: boolean): 'visible-password' | 'default' {
  return Platform.OS === 'android' && reveal ? 'visible-password' : 'default'
}

const styles = StyleSheet.create({
  eyeButton: {
    paddingLeft: space.sm,
  },
})
