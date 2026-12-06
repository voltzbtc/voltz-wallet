import React, { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { MenuRow } from '../components/MenuRow'
import { Toggle } from '../components/Toggle'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { ErrorBox } from '../components/ErrorBox'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import {
  biometricsWasOn,
  disableBiometricUnlock,
  getBiometryKind,
  isBiometricUnlockEnabled,
  markBiometricOffered,
  type BiometryKind,
} from '../wallet/biometrics'
import { readStreet } from '../wallet/streetGuard'
import { STREET_WAIT_MS, securityWaitMs } from '../wallet/securityWait'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { font, radius, rhythm, space } from '../theme'
import { Screen } from '../components/Screen'

// The size of a MenuRow's mark, and about what its label takes.
const ROW_ICON = 22
const ROW_LABEL = 150

export function PinSettingsScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const [biometryKind, setBiometryKind] = useState<BiometryKind>(null)
  const [bioEnabled, setBioEnabled] = useState(false)
  // Biometric unlock has been on in this install, so turning it off or changing the PIN costs a security
  // wait to turn it on again. A read that fails counts as yes, which only adds a warning.
  const [wasOn, setWasOn] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)
  const [offFailed, setOffFailed] = useState(false)
  // Street protection's state for its row's value. One that cannot be read counts as on.
  const [streetOn, setStreetOn] = useState<boolean | null>(null)
  // Whether the security wait runs street protection's 24 hours. A read that fails counts as the longer
  // wait, as an unreadable setting does, so the hint never promises less than the wait takes.
  const [day, setDay] = useState(false)

  useFocusEffect(
    useCallback(() => {
      let active = true
      ;(async () => {
        const [kind, enabled, was, street, waitMs] = await Promise.all([
          getBiometryKind(),
          isBiometricUnlockEnabled(),
          biometricsWasOn().catch(() => true),
          readStreet().catch(() => ({ state: 'unreadable' }) as const),
          securityWaitMs().catch(() => STREET_WAIT_MS),
        ])
        if (active) {
          setStreetOn(street.state !== 'off')
          setDay(waitMs === STREET_WAIT_MS)
          setBiometryKind(kind)
          setBioEnabled(enabled)
          setWasOn(was || enabled)
          setLoaded(true)
        }
      })()
      return () => {
        active = false
      }
    }, []),
  )

  // Enabling captures the PIN behind the biometric gate, and disabling drops that copy. Once biometric
  // unlock has been on, turning it off asks first, since turning it on again takes the security wait.
  //
  // Either direction is an answer to the offer, so the offer is marked as made and the next keypad
  // unlock does not ask again what was just decided here. The mark is not waited on, and a mark that
  // fails costs at most one offer later, so it never holds the switch.
  function toggleBiometric(value: boolean) {
    markBiometricOffered().catch(() => undefined)
    setOffFailed(false)
    if (value) {
      navigation.navigate('EnableBiometrics')
    } else if (wasOn) {
      setAsking({
        title: t('settings.biometricOffTitle'),
        body: t(day ? 'settings.biometricOffBodyDay' : 'settings.biometricOffBody'),
        confirm: t('settings.biometricOffConfirm'),
        cancel: t('common.cancel'),
        onConfirm: turnOff,
      })
    } else {
      turnOff()
    }
  }

  // A removal that fails says so under the row, and the switch shows what the Keychain holds.
  function turnOff() {
    disableBiometricUnlock().then(
      () => setBioEnabled(false),
      (err: unknown) => {
        console.warn(`biometric unlock not turned off: ${(err as Error)?.message ?? String(err)}`)
        setOffFailed(true)
        isBiometricUnlockEnabled().then(setBioEnabled, () => undefined)
      },
    )
  }

  // Changing the PIN turns biometric unlock off (wallet/biometrics.ts, replacePin), which is said first.
  function changePin() {
    setOffFailed(false)
    if (!bioEnabled || !wasOn) {
      navigation.navigate('ChangePin')
      return
    }
    setAsking({
      title: t('settings.changePinConfirmTitle'),
      body: t(day ? 'settings.changePinBiometricBodyDay' : 'settings.changePinBiometricBody'),
      confirm: t('settings.changePin'),
      cancel: t('common.cancel'),
      onConfirm: () => navigation.navigate('ChangePin'),
    })
  }

  return (
    <Screen layout="padded" contentStyle={styles.container}>
      <MenuRow
        bleed
        divider={!loaded || biometryKind != null}
        icon="lock"
        label={t('settings.changePin')}
        onPress={changePin}
      />
      {!loaded ? (
        // Reserved while the keychain read resolves, so the row does not pop in a frame later.
        <View style={styles.skelRow}>
          <Skeleton width={ROW_ICON} height={ROW_ICON} borderRadius={radius.full} />
          <Skeleton width={ROW_LABEL} height={font.leading.base} />
        </View>
      ) : biometryKind ? (
        <>
          <MenuRow
            bleed
            divider={false}
            icon={biometryKind === 'face' ? 'faceid' : 'fingerprint'}
            label={t('settings.biometric')}
            right={
              <Toggle
                value={bioEnabled}
                onValueChange={toggleBiometric}
                accessibilityLabel={t('settings.biometric')}
              />
            }
          />
          {wasOn && (
            <Txt role="caption" tone="muted">
              {t(day ? 'settings.biometricWaitHintDay' : 'settings.biometricWaitHint')}
            </Txt>
          )}
          {offFailed && <ErrorBox message={t('settings.biometricOffFailed')} style={styles.error} />}
        </>
      ) : null}
      {loaded && (
        <MenuRow
          bleed
          divider={false}
          icon="shield"
          label={t('street.title')}
          value={streetOn === null ? undefined : t(streetOn ? 'street.on' : 'street.off')}
          onPress={() => {
            setOffFailed(false)
            navigation.navigate('StreetProtection')
          }}
        />
      )}
      <ConfirmSheet request={asking} onClose={() => setAsking(null)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  // A row's own 16 of padding makes up the 24 under the header.
  container: {
    paddingTop: rhythm.headerToContent - space.lg,
  },
  error: {
    marginTop: space.md,
  },
  // Matches a MenuRow's height (leading icon + label, paddingVertical space.lg) so nothing jumps.
  skelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingVertical: space.lg,
  },
})
