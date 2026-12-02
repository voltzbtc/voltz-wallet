import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import { NavigationContext } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { CenterStack, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { ReviewNote } from '../components/ReviewNote'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { Skeleton } from '../components/Skeleton'
import { cancelWait, readWait, startWait, type WaitPhase } from '../wallet/securityWait'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { formatTime } from '../wallet/history'
import { font, space } from '../theme'

// The longest the screen goes between two reads of the wait while it runs.
const REREAD_MS = 60_000

type Props = {
  // What the wait opens, which names it.
  purpose: 'words' | 'biometric'
  // The phase the guard read, never open: an open wait goes straight to the PIN.
  wait: WaitPhase
  // A read found the wait open.
  onOpen: () => void
  // A read of the wait failed, which decides nothing.
  onUnreadable: () => void
}

// The security wait before the words or biometric unlock, when biometric unlock was on in this install
// and is off or cannot be read. The screen moves between phases only on a read of the record, never on
// its own count: on focus, on a return to the front, and on a timer that runs to the expected end. The
// time it shows is the wall clock's, for reading only.
export function SecurityWait({ purpose, wait, onOpen, onUnreadable }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useContext(NavigationContext)
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  const [phase, setPhase] = useState<WaitPhase>(wait)
  const [opensAt, setOpensAt] = useState(() => (wait.phase === 'running' ? Date.now() + wait.leftMs : 0))
  const [writeFailed, setWriteFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  // Only the latest read lands.
  const reads = useRef(0)

  const land = useCallback(
    (next: WaitPhase) => {
      if (next.phase === 'open') {
        onOpen()
        return
      }
      if (next.phase === 'running') {
        setOpensAt(Date.now() + next.leftMs)
      }
      // The read that finds a wait expired removes it, so the reads after it say only that none runs;
      // the note stays until something else happens.
      setPhase(prev =>
        next.phase === 'none' && !next.expired && prev.phase === 'none' && prev.expired ? prev : next,
      )
    },
    [onOpen],
  )

  const reread = useCallback(() => {
    const read = ++reads.current
    readWait().then(
      next => read === reads.current && land(next),
      () => read === reads.current && onUnreadable(),
    )
  }, [land, onUnreadable])

  useEffect(() => {
    const state = AppState.addEventListener('change', next => next === 'active' && reread())
    const focus = navigation?.addListener('focus', reread)
    return () => {
      state.remove()
      focus?.()
    }
  }, [navigation, reread])

  useEffect(() => {
    if (phase.phase !== 'running') {
      return
    }
    const timer = setTimeout(reread, Math.min(REREAD_MS, Math.max(phase.leftMs, 1_000)))
    return () => clearTimeout(timer)
  }, [phase, reread])

  async function act(write: () => Promise<WaitPhase>) {
    setBusy(true)
    setWriteFailed(false)
    ++reads.current
    try {
      land(await write())
    } catch (err) {
      console.warn(`security wait not saved: ${(err as Error)?.message ?? String(err)}`)
      setWriteFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const start = () => act(startWait)
  const cancel = () =>
    act(async () => {
      await cancelWait()
      return { phase: 'none', expired: false }
    })

  if (phase.phase === 'running') {
    const time = formatTime(opensAt / 1000, prefs)
    return (
      <Screen layout="center">
        <ScreenTitle
          centered
          title={t(purpose === 'words' ? 'securityWait.wordsRunningTitle' : 'securityWait.biometricRunningTitle', {
            time,
          })}
          subtitle={t('securityWait.runningBody')}
        />
        <CenterStack>
          {phase.restarted && <ReviewNote>{t('securityWait.restarted')}</ReviewNote>}
          {writeFailed && <ErrorBox message={t('securityWait.writeFailed')} />}
          <GradientButton
            label={writeFailed ? t('common.retry') : t('securityWait.cancel')}
            variant={writeFailed ? 'primary' : 'secondary'}
            loading={busy}
            onPress={cancel}
          />
        </CenterStack>
      </Screen>
    )
  }

  return (
    <Screen layout="center">
      <ScreenTitle
        centered
        title={t(purpose === 'words' ? 'securityWait.wordsTitle' : 'securityWait.biometricTitle')}
        subtitle={t(purpose === 'words' ? 'securityWait.wordsBody' : 'securityWait.biometricBody')}
      />
      <CenterStack>
        {phase.phase === 'none' && phase.expired && <ReviewNote>{t('securityWait.expired')}</ReviewNote>}
        {writeFailed && <ErrorBox message={t('securityWait.writeFailed')} />}
        <GradientButton
          label={writeFailed ? t('common.retry') : t('securityWait.start')}
          loading={busy}
          onPress={start}
        />
      </CenterStack>
    </Screen>
  )
}

// While the guard is read: two bars where the title and its line will be.
export function GuardSkeleton(): React.JSX.Element {
  return (
    <Screen layout="center">
      <View style={styles.skeleton} testID="guard-skeleton">
        <Skeleton width="60%" height={font.leading.lg} />
        <Skeleton width="85%" height={font.leading.base} />
      </View>
    </Screen>
  )
}

// The guard could not be read, so nothing was shown. Spaced as the recovery phrase's own read failure.
export function GuardUnreadable({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Screen layout="padded">
      <ErrorBox message={message} style={styles.error} />
      <View style={styles.retry}>
        <GradientButton label={t('common.retry')} onPress={onRetry} />
      </View>
    </Screen>
  )
}

// An error inside a CenterStack takes no margin, since the stack's gap is the whole space to the button.
const styles = StyleSheet.create({
  error: {
    marginBottom: space.md,
  },
  retry: {
    marginTop: space.lg,
  },
  skeleton: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: space.sm,
  },
})
