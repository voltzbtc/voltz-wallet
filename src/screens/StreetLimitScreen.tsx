import React, { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { FooterAction, FooterAnswer, Screen } from '../components/Screen'
import { Field } from '../components/Field'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { useStreetBiometry, type StreetWord } from '../hooks/useStreetBiometry'
import { StreetNotConfirmed, lowerLimit, readStreet, requestRaise } from '../wallet/streetGuard'
import { limitInputText, parseLimitInput, tightens, type Limit } from '../wallet/streetLimit'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { resolveDefaultFiat } from '../wallet/deviceLocale'
import { decimalMark, fiatAffixes, fiatFractionSize, type FiatCurrency } from '../wallet/fiat'
import { STREET_NOT_CONFIRMED } from './StreetProtectionScreen'
import { radius, space, touch } from '../theme'

// Literal keys, so the locale test sees each one the screen asks for.
const EDIT_HINT: Record<StreetWord, string> = {
  face: 'street.editHintFace',
  fingerprint: 'street.editHintFingerprint',
  biometric: 'street.editHintBiometric',
}

type Read = { step: 'reading' } | { step: 'read'; limit: Limit; currency: FiatCurrency } | { step: 'gone' }

// The limit of street protection, typed in the display currency. A lower amount in the limit's own
// currency applies at once and asks nothing; a higher one, or any amount in another currency, is a
// raise, which asks the biometric now and waits (streetGuard.ts). Either way the screen goes back to
// the settings, which read the setting again.
export function StreetLimitScreen(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const navigation = useNavigation()
  const { word } = useStreetBiometry()
  const [read, setRead] = useState<Read>({ step: 'reading' })
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [street, currency] = await Promise.all([
        readStreet(),
        resolveDisplayCurrency(i18n.language).catch(() => resolveDefaultFiat(i18n.language)),
      ])
      if (alive) {
        setRead(street.state === 'on' ? { step: 'read', limit: street.limit, currency } : { step: 'gone' })
      }
    })()
    return () => {
      alive = false
    }
  }, [i18n.language])

  // Nothing to edit while the protection is off or cannot be read: the settings say which.
  useEffect(() => {
    if (read.step === 'gone') {
      navigation.goBack()
    }
  }, [read.step, navigation])

  if (read.step !== 'read') {
    return (
      <Screen layout="padded">
        <View testID="street-limit-skeleton">
          <Skeleton height={touch.selector} borderRadius={radius.lg} />
        </View>
      </Screen>
    )
  }

  const { limit, currency } = read
  const fraction = fiatFractionSize(currency)
  const text =
    typed ?? (limit.currency === currency ? limitInputText(limit.amount, decimalMark(), fraction) : '')
  const amount = parseLimitInput(text, decimalMark(), fraction)
  const affixes = fiatAffixes(currency)

  async function save() {
    if (amount === null) {
      return
    }
    const next = { currency, amount }
    if (next.currency === limit.currency && next.amount === limit.amount) {
      navigation.goBack()
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      if (tightens(limit, next)) {
        await lowerLimit(next)
      } else {
        await requestRaise(next, { title: t('street.promptRaise'), cancel: t('common.cancel') })
      }
      navigation.goBack()
    } catch (err) {
      if (err instanceof StreetNotConfirmed) {
        setFailure(t(STREET_NOT_CONFIRMED[word]))
      } else {
        console.warn(`street protection limit not changed: ${(err as Error)?.message ?? String(err)}`)
        setFailure(t('street.writeFailed'))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen
      scroll
      keyboard
      layout="padded"
      footer={
        <View style={styles.footer}>
          {failure !== null && (
            <FooterAnswer>
              <ErrorBox message={failure} style={styles.error} />
            </FooterAnswer>
          )}
          <FooterAction concealed={amount === null}>
            <GradientButton label={t('street.save')} loading={busy} disabled={amount === null} onPress={save} />
          </FooterAction>
        </View>
      }>
      <Field
        accessibilityLabel={t('street.limitLabel')}
        hint={t(EDIT_HINT[word])}
        value={text}
        onChangeText={setTyped}
        keyboardType="decimal-pad"
        autoFocus
        leading={affixes.before ? <Txt role="body" tone="muted">{affixes.before.trim()}</Txt> : undefined}
        trailing={affixes.after ? <Txt role="body" tone="muted">{affixes.after.trim()}</Txt> : undefined}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  footer: {
    padding: space.xl,
  },
  error: {
    marginBottom: space.md,
  },
})
