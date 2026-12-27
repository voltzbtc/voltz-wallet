import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, Linking, StyleSheet, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { CenterStack, FooterAction, FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { MenuRow } from '../components/MenuRow'
import { Toggle } from '../components/Toggle'
import { Field } from '../components/Field'
import { Notice } from '../components/Notice'
import { ReviewNote } from '../components/ReviewNote'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { Skeleton } from '../components/Skeleton'
import { TabIcon } from '../components/TabIcon'
import { Txt } from '../components/Txt'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { streetWord, type StreetWord } from '../hooks/useStreetBiometry'
import { getBiometryKind, isBiometricUnlockEnabled, type BiometryKind } from '../wallet/biometrics'
import {
  StreetBiometricNeeded,
  StreetNotConfirmed,
  StreetRefused,
  applyPending,
  cancelPending,
  pendingPhase,
  readStreet,
  requestOff,
  turnOn,
  type Pending,
} from '../wallet/streetGuard'
import { limitInputText, parseLimitInput, suggestedLimit, type Limit, type WaitPhase } from '../wallet/streetLimit'
import { sparkGetFiatRates, sparkStreetSent } from '../wallet/spark'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { resolveDefaultFiat, deviceDateTimePrefs } from '../wallet/deviceLocale'
import { decimalMark, fiatAffixes, fiatFractionSize, formatFiat, type FiatCurrency } from '../wallet/fiat'
import { formatTime } from '../wallet/history'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { font, radius, rhythm, space } from '../theme'
import { useColors } from '../hooks/useTheme'

// The longest the screen goes between two reads while a change waits.
const REREAD_MS = 60_000
// About what a row's label and its switch take, reserved while the setting is read.
const SKEL_LABEL = 150
const SKEL_SWITCH = 44

// Literal keys, so the locale test sees each one the screen asks for.
type Words = Record<StreetWord, string>
const OFF_TITLE: Words = {
  face: 'street.offTitleFace',
  fingerprint: 'street.offTitleFingerprint',
  biometric: 'street.offTitleBiometric',
}
const OFF_BODY: Words = {
  face: 'street.offBodyFace',
  fingerprint: 'street.offBodyFingerprint',
  biometric: 'street.offBodyBiometric',
}
const RAISE_READY: Words = {
  face: 'street.raiseReadyFace',
  fingerprint: 'street.raiseReadyFingerprint',
  biometric: 'street.raiseReadyBiometric',
}
const NEED_BIO_TITLE: Words = {
  face: 'street.needBioTitleFace',
  fingerprint: 'street.needBioTitleFingerprint',
  biometric: 'street.needBioTitleBiometric',
}
const NEED_BIO_BODY: Words = {
  face: 'street.needBioBodyFace',
  fingerprint: 'street.needBioBodyFingerprint',
  biometric: 'street.needBioBodyBiometric',
}
const TURN_ON_BIO: Words = {
  face: 'street.turnOnBioFace',
  fingerprint: 'street.turnOnBioFingerprint',
  biometric: 'street.turnOnBioBiometric',
}
const OFF_ASK_BODY: Words = {
  face: 'street.offAskBodyFace',
  fingerprint: 'street.offAskBodyFingerprint',
  biometric: 'street.offAskBodyBiometric',
}
const OFF_WAITING: Words = {
  face: 'street.offWaitingFace',
  fingerprint: 'street.offWaitingFingerprint',
  biometric: 'street.offWaitingBiometric',
}
const OFF_READY: Words = {
  face: 'street.offReadyFace',
  fingerprint: 'street.offReadyFingerprint',
  biometric: 'street.offReadyBiometric',
}
const BIO_OFF: Words = {
  face: 'street.bioOffFace',
  fingerprint: 'street.bioOffFingerprint',
  biometric: 'street.bioOffBiometric',
}
export const STREET_NOT_CONFIRMED: Words = {
  face: 'street.notConfirmedFace',
  fingerprint: 'street.notConfirmedFingerprint',
  biometric: 'street.notConfirmedBiometric',
}
const UNREADABLE: Words = {
  face: 'street.unreadableFace',
  fingerprint: 'street.unreadableFingerprint',
  biometric: 'street.unreadableBiometric',
}

// Biometric unlock as read: the kind the phone has (null with none enrolled) and whether the app's entry
// exists, null when that read failed, which counts as off.
type Bio = { kind: BiometryKind; enabled: boolean | null }

type Shown =
  | { step: 'reading' }
  | { step: 'unreadable'; bio: Bio }
  | { step: 'off'; bio: Bio }
  | { step: 'on'; limit: Limit; pending?: Pending; phase?: WaitPhase; bio: Bio }

// A setting that cannot be read, or a pending change the boot clock cannot date, is never shown as off:
// both count as on with every send asking.
async function readShown(): Promise<Shown> {
  const [street, kind, enabled] = await Promise.all([
    readStreet(),
    getBiometryKind().catch(() => null),
    isBiometricUnlockEnabled().catch(() => null),
  ])
  const bio = { kind, enabled }
  if (street.state === 'unreadable') {
    return { step: 'unreadable', bio }
  }
  if (street.state === 'off') {
    return { step: 'off', bio }
  }
  if (street.pending === undefined) {
    return { step: 'on', limit: street.limit, bio }
  }
  try {
    return { step: 'on', limit: street.limit, pending: street.pending, phase: pendingPhase(street.pending), bio }
  } catch {
    return { step: 'unreadable', bio }
  }
}

// Street protection's settings: turning it on with a limit, the limit and what the window took while
// on, and a raise or turning off while it waits. The screen moves only on a read of the setting, on
// focus, on a return to the front, and on a timer while a change waits; the times it shows are the
// wall clock's, for reading only, while the wait itself runs on the boot clock (streetGuard.ts).
export function StreetProtectionScreen(): React.JSX.Element {
  const colors = useColors()
  const { t, i18n } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  const [shown, setShown] = useState<Shown>({ step: 'reading' })
  // The window's sum, kept with the currency it was read in; absent while unknown, never zero.
  const [sent, setSent] = useState<{ currency: string; amount: number } | null>(null)
  const [currency, setCurrency] = useState<FiatCurrency | null>(null)
  const [suggested, setSuggested] = useState<number | null>(null)
  // What the person typed; null until they type, while the field shows the suggestion.
  const [typed, setTyped] = useState<string | null>(null)
  const [opensAt, setOpensAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)
  // Only the latest read lands.
  const reads = useRef(0)

  const reread = useCallback(async (): Promise<void> => {
    const read = ++reads.current
    // A send since the last read moves the sum, so the earlier one is not shown while the next is asked.
    setSent(null)
    let next: Shown
    try {
      next = await readShown()
    } catch (err) {
      console.warn(`street protection not read: ${(err as Error)?.message ?? String(err)}`)
      next = { step: 'unreadable', bio: { kind: null, enabled: null } }
    }
    if (read !== reads.current) {
      return
    }
    if (next.step === 'on' && next.phase?.phase === 'running') {
      setOpensAt(Date.now() + next.phase.leftMs)
    }
    setShown(next)
    if (next.step !== 'on') {
      return
    }
    sparkStreetSent().then(
      amount => read === reads.current && setSent(amount === null ? null : { currency: next.limit.currency, amount }),
      () => read === reads.current && setSent(null),
    )
  }, [])

  useFocusEffect(
    useCallback(() => {
      reread()
    }, [reread]),
  )

  useEffect(() => {
    const state = AppState.addEventListener('change', next => next === 'active' && reread())
    return () => state.remove()
  }, [reread])

  const waitLeft = shown.step === 'on' && shown.phase?.phase === 'running' ? shown.phase.leftMs : null
  useEffect(() => {
    if (waitLeft === null) {
      return
    }
    const timer = setTimeout(reread, Math.min(REREAD_MS, Math.max(waitLeft, 1_000)))
    return () => clearTimeout(timer)
  }, [waitLeft, shown, reread])

  // The display currency and the rates that cross the suggested limit into it, for turning on.
  useEffect(() => {
    let alive = true
    ;(async () => {
      const display = await resolveDisplayCurrency(i18n.language).catch(() => resolveDefaultFiat(i18n.language))
      if (!alive) {
        return
      }
      setCurrency(display)
      const rates = await sparkGetFiatRates(display === 'USD' ? ['USD'] : [display, 'USD']).catch(
        () => ({}) as Record<string, number>,
      )
      if (alive) {
        setSuggested(suggestedLimit(display, rates))
      }
    })()
    return () => {
      alive = false
    }
  }, [i18n.language])

  const bio: Bio = shown.step === 'reading' ? { kind: null, enabled: null } : shown.bio
  const word = streetWord(bio.kind)
  const icon = bio.kind === 'face' ? 'faceid' : 'fingerprint'
  const prompt = (key: string) => ({ title: t(key), cancel: t('common.cancel') })

  // A change the guard refused leaves the setting as it was read, and says so; a biometric that did not
  // confirm changed nothing, which is what it says.
  async function act(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    setFailure(null)
    try {
      await work()
      await reread()
    } catch (err) {
      if (err instanceof StreetNotConfirmed) {
        setFailure(t(STREET_NOT_CONFIRMED[word]))
      } else if (err instanceof StreetBiometricNeeded) {
        await reread()
      } else {
        console.warn(`street protection not changed: ${(err as Error)?.message ?? String(err)}`)
        setFailure(t('street.writeFailed'))
        if (err instanceof StreetRefused) {
          await reread()
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const bioButton = (label: string, onPress: () => void, disabled = false) => (
    <GradientButton
      label={label}
      icon={<TabIcon name={icon} color={colors.onPrimary} size={18} />}
      loading={busy}
      disabled={disabled}
      onPress={onPress}
    />
  )

  const failed = failure !== null && (
    <FooterAnswer>
      <ErrorBox message={failure} style={styles.error} />
    </FooterAnswer>
  )

  if (shown.step === 'reading') {
    return (
      <Screen scroll layout="padded" contentStyle={styles.rows}>
        <View style={styles.skelRow} testID="street-skeleton">
          <Skeleton width={SKEL_LABEL} height={font.leading.base} />
          <Skeleton width={SKEL_SWITCH} height={font.leading.base} borderRadius={radius.full} />
        </View>
      </Screen>
    )
  }

  if (shown.step === 'unreadable') {
    return (
      <Screen key="unreadable" scroll layout="padded">
        <ErrorBox message={t(UNREADABLE[word])} />
        <View style={styles.retry}>
          <GradientButton label={t('common.retry')} onPress={reread} />
        </View>
      </Screen>
    )
  }

  if (shown.step === 'off') {
    // The protection stands on the app's biometric entry, so it is never offered without one.
    if (bio.enabled !== true) {
      const none = bio.kind === null
      return (
        <Screen key="needsBiometrics" layout="center">
          <ScreenTitle
            centered
            title={t(NEED_BIO_TITLE[word])}
            subtitle={t(none ? 'street.noBioBody' : NEED_BIO_BODY[word])}
          />
          <CenterStack>
            {none
              ? bioButton(t('street.openSettings'), () => {
                  Linking.openSettings().catch(() => undefined)
                })
              : bioButton(t(TURN_ON_BIO[word]), () => navigation.navigate('EnableBiometrics'))}
          </CenterStack>
        </Screen>
      )
    }
    const fraction = currency === null ? 2 : fiatFractionSize(currency)
    const text = typed ?? (suggested === null ? '' : limitInputText(suggested, decimalMark(), fraction))
    const amount = parseLimitInput(text, decimalMark(), fraction)
    const affixes = currency === null ? null : fiatAffixes(currency)
    const ready = currency !== null && amount !== null
    return (
      <Screen
        scroll
        keyboard
        layout="padded"
        measure="step"
        footer={
          <View style={styles.footer}>
            {failed}
            <FooterAction concealed={!ready}>
              {bioButton(
                t('street.turnOn'),
                () => {
                  if (currency !== null && amount !== null) {
                    act(() => turnOn({ currency, amount }, prompt('street.promptOn')))
                  }
                },
                !ready,
              )}
            </FooterAction>
          </View>
        }>
        <ScreenTitle title={t(OFF_TITLE[word])} subtitle={t(OFF_BODY[word])} />
        <Field
          label={t('street.limitLabel')}
          hint={t('street.limitHint')}
          value={text}
          onChangeText={setTyped}
          keyboardType="decimal-pad"
          leading={affixes?.before ? <Txt role="body" tone="muted">{affixes.before.trim()}</Txt> : undefined}
          trailing={affixes?.after ? <Txt role="body" tone="muted">{affixes.after.trim()}</Txt> : undefined}
        />
      </Screen>
    )
  }

  const { limit, pending, phase } = shown
  const limitText = formatFiat(limit.amount, limit.currency)
  const rules = t('street.rules')
  const caption =
    sent !== null && sent.currency === limit.currency
      ? t('common.twoSentences', {
          first: t('street.sent', { sent: formatFiat(sent.amount, limit.currency), limit: limitText }),
          second: rules,
        })
      : rules
  const ready = phase?.phase === 'ready'
  const restarted = phase?.phase === 'running' && phase.restarted
  const opens = new Date(opensAt)
  const today = new Date()
  const time = formatTime(opensAt / 1000, prefs)
  const when = t(opens.toDateString() === today.toDateString() ? 'street.todayAt' : 'street.tomorrowAt', { time })
  // Biometric unlock off or unreadable while on: sends above the limit cannot be approved at all.
  const bioLost = bio.enabled !== true

  function askOff() {
    setFailure(null)
    if (pending?.kind === 'off') {
      return
    }
    setAsking({
      title: t('street.offAskTitle'),
      body: t(OFF_ASK_BODY[word], { limit: limitText }),
      confirm: t('street.offAskConfirm'),
      cancel: t('common.cancel'),
      onConfirm: () => act(() => requestOff(prompt('street.promptOff'))),
    })
  }

  let note: React.ReactNode = null
  let action: React.ReactNode = null
  if (bioLost) {
    note = (
      <Notice tone="danger">
        <Txt role="body">{t(BIO_OFF[word], { limit: limitText })}</Txt>
      </Notice>
    )
    // A phone with nothing enrolled cannot enroll anything from the app, so its settings are the way.
    action =
      bio.kind === null
        ? bioButton(t('street.openSettings'), () => {
            Linking.openSettings().catch(() => undefined)
          })
        : bioButton(t(TURN_ON_BIO[word]), () => navigation.navigate('EnableBiometrics'))
  } else if (pending !== undefined && ready) {
    note = (
      <ReviewNote>
        {pending.kind === 'raise'
          ? t(RAISE_READY[word], { limit: formatFiat(pending.limit.amount, pending.limit.currency) })
          : t(OFF_READY[word])}
      </ReviewNote>
    )
    action = bioButton(t(pending.kind === 'raise' ? 'street.applyLimit' : 'street.turnOff'), () =>
      act(() => applyPending(prompt('street.promptApply'))),
    )
  } else if (pending !== undefined) {
    note = (
      <Notice>
        <Txt role="body">
          {pending.kind === 'raise'
            ? t('street.raiseWaiting', {
                limit: formatFiat(pending.limit.amount, pending.limit.currency),
                when,
                limitNow: limitText,
              })
            : t(OFF_WAITING[word], { when, limit: limitText })}
        </Txt>
        {restarted && <Txt role="body">{t('street.restarted')}</Txt>}
      </Notice>
    )
    action = (
      <GradientButton
        label={t('street.cancelChange')}
        variant="secondary"
        loading={busy}
        onPress={() => act(cancelPending)}
      />
    )
  }

  return (
    <Screen
      scroll
      layout="padded"
      contentStyle={styles.rows}
      footer={
        action === null && failure === null ? undefined : (
          <View style={styles.footer}>
            {failed}
            {action}
          </View>
        )
      }>
      <MenuRow
        bleed
        label={t('street.title')}
        right={<Toggle value onValueChange={on => !on && askOff()} accessibilityLabel={t('street.title')} />}
      />
      <MenuRow
        bleed
        divider={false}
        label={t('street.limitLabel')}
        value={limitText}
        onPress={() => {
          setFailure(null)
          navigation.navigate('StreetLimit')
        }}
      />
      <Txt role="caption" tone="muted">
        {caption}
      </Txt>
      {note !== null && <View style={styles.note}>{note}</View>}
      <ConfirmSheet request={asking} onClose={() => setAsking(null)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  // A row's own 16 of padding makes up the 24 under the header, as on the PIN settings.
  rows: {
    paddingTop: rhythm.headerToContent - space.lg,
  },
  note: {
    marginTop: space.md,
  },
  footer: {
    padding: space.xl,
  },
  error: {
    marginBottom: space.md,
  },
  retry: {
    marginTop: space.lg,
  },
  // A MenuRow's height (label and switch, paddingVertical space.lg), so nothing jumps when it lands.
  skelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.lg,
  },
})
