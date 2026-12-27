import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { PinScreen } from './PinScreen'
import { VerifyBackupScreen } from './VerifyBackupScreen'
import { PRIMARY_ID } from '../wallet/seed'
import {
  WordsGuarded,
  addBiometric,
  passFromTypedPin,
  readGuard,
  readWordsFor,
  type Guard,
  type WordsPass,
} from '../wallet/wordsGuard'
import { isBiometricUnlockEnabled } from '../wallet/biometrics'
import { STREET_WAIT_MS, securityWaitMs, startWait, type WaitPhase } from '../wallet/securityWait'
import { GuardSkeleton, GuardUnreadable, SecurityWait } from './SecurityWait'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { walletIdentityOf } from '../wallet/wallet'
import { formatFingerprint, resolveWalletDisplay, type WalletDisplay } from '../wallet/walletIdentity'
import { loadWalletMeta } from '../wallet/walletMeta'
import { clearUnconfirmed, isUnconfirmed } from '../wallet/backupMark'
import { font, space } from '../theme'
import { CenterStack, Screen } from '../components/Screen'
import { SecretScreen } from '../components/SecretScreen'
import { ScreenTitle } from '../components/ScreenTitle'
import { SuccessMark } from '../components/SuccessMark'
import { Card } from '../components/Card'
import { Notice } from '../components/Notice'
import { Row } from '../components/Row'
import { Txt } from '../components/Txt'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { WalletAvatar } from '../components/WalletAvatar'
import { SeedWordGrid } from '../components/SeedWordGrid'
import { CaptureNotice } from '../components/CaptureNotice'
import { useAnnounced } from '../hooks/useAnnounced'
import { useScreenCapture } from '../hooks/useScreenCapture'

type Revealed = {
  // The wallet the words are, so a confirmation clears that wallet's mark whichever is active by then.
  id: string
  // Whether the words still wait for a confirmation.
  unconfirmed: boolean
  words: string[]
  passphrase: string | undefined
  // The wallet the words were read for, named as the drawer names it.
  wallet: { display: WalletDisplay; fingerprint: string }
}

// Whether the security wait runs street protection's 24 hours. A read that fails counts as the longer
// wait, as an unreadable setting does, so the screen never promises less than the wait takes.
const waitIsDay = (): Promise<boolean> => securityWaitMs().then(ms => ms === STREET_WAIT_MS, () => true)

// What stands before the words, read when the screen opens and again after any refusal. `day` is the
// wait's length as read with the step that names it.
type Gate =
  | { step: 'checking' }
  | { step: 'unreadable' }
  | { step: 'pin'; guard: Guard }
  | { step: 'notConfirmed'; pass: WordsPass; writeFailed: boolean; day: boolean }
  | { step: 'wait'; wait: WaitPhase }

// The Keychain read happens only after the gate resolves, so revealing the phrase always costs a typed
// PIN. Once biometric unlock has been on in this install it also costs the biometric, or a security
// wait that has run when the biometric is off or cannot be read (wallet/wordsGuard.ts), and the read
// itself decides again.
//
// The words are the active wallet's, read by its id. The drawer opens this screen under the active
// wallet's name, and a backup of another wallet's words reads as done while the funds stay
// unrecoverable, so the screen also names the wallet it read. A passphrase is part of what restores
// the wallet: it shows with the words, and when it cannot be read the words do not show alone.
//
// A wallet with its words unconfirmed offers the confirmation from here, over the words already in
// memory, so the gate is the same gate and nothing about the words travels through navigation.
export function RecoveryPhraseScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation()
  const [state, setState] = useState<Gate | 'failed' | Revealed>({ step: 'checking' })
  const [verifying, setVerifying] = useState(false)
  const [notKept, setNotKept] = useState(false)
  // Set once the confirmation is kept, which the screen says before it is left.
  const [confirmed, setConfirmed] = useState(false)
  const revealed = typeof state === 'object' && !('step' in state)
  const capture = useScreenCapture(revealed && !verifying && !confirmed)
  const drawn = capture.phase === 'shown'

  // The check asks its own question on screen, so the header keeps the short name in every step and
  // never shrinks a long one to fit.
  useLayoutEffect(() => {
    navigation.setOptions({ title: t('settings.recoveryPhrase') })
  }, [navigation, t])

  // Back from the check returns to the words, where a person who did not note one can look again.
  // usePreventRemove is the native-stack-safe API, where beforeRemove + preventDefault desyncs.
  usePreventRemove(verifying, () => setVerifying(false))
  // The tap that brings it lands on an option the screen no longer has, so the outcome is said.
  useAnnounced(confirmed ? t('backup.confirmedTitle') : null)

  // Only the latest read of the guard lands. `refused` is the wait read that refused the words, whose
  // note that the window closed the guard read after it no longer has.
  const checks = useRef(0)
  const readGate = useCallback((refused?: WaitPhase) => {
    const read = ++checks.current
    setState({ step: 'checking' })
    readGuard().then(
      guard => {
        if (read !== checks.current) {
          return
        }
        setState(
          guard.kind === 'wait' && guard.wait.phase !== 'open'
            ? { step: 'wait', wait: keepClosedNote(guard.wait, refused) }
            : { step: 'pin', guard },
        )
      },
      (err: unknown) => {
        console.warn(`words guard not read: ${(err as Error)?.message ?? String(err)}`)
        if (read === checks.current) {
          setState({ step: 'unreadable' })
        }
      },
    )
  }, [])
  const check = useCallback(() => readGate(), [readGate])

  useEffect(check, [check])

  async function typed(pin: string, guard: Guard) {
    const pass = await passFromTypedPin(pin).catch(() => null)
    if (!pass) {
      setState({ step: 'unreadable' })
      return
    }
    // With the window open the typed PIN is enough, and no prompt shows.
    if (guard.kind === 'biometric' && guard.wait.phase !== 'open') {
      await confirm(pass)
      return
    }
    await reveal(pass)
  }

  // The prompt over the keypad. A biometric that fails never falls back to the PIN alone: while the
  // entry is there the person may try again or take the wait, and once it is gone the guard is the wait.
  async function confirm(pass: WordsPass) {
    if (await addBiometric(pass, t('wordsGuard.biometricPrompt'), t('common.cancel'))) {
      await reveal(pass)
      return
    }
    const [enabled, day] = await Promise.all([isBiometricUnlockEnabled().catch(() => true), waitIsDay()])
    if (enabled) {
      setState({ step: 'notConfirmed', pass, writeFailed: false, day })
      return
    }
    check()
  }

  async function takeWait(pass: WordsPass) {
    try {
      const wait = await startWait()
      if (wait.phase === 'open') {
        await reveal(pass)
        return
      }
      setState({ step: 'wait', wait })
    } catch (err) {
      console.warn(`security wait not saved: ${(err as Error)?.message ?? String(err)}`)
      setState({ step: 'notConfirmed', pass, writeFailed: true, day: await waitIsDay() })
    }
  }

  async function reveal(pass: WordsPass) {
    try {
      const id = (await getActiveWalletId()) ?? PRIMARY_ID
      const { words: mnemonic, passphrase: secret } = await readWordsFor(id, pass)
      // The active wallet always has words, so none read is a read that failed, and a passphrase
      // never shows without the words it belongs to.
      if (!mnemonic) {
        setState('failed')
        return
      }
      // Of the words and the passphrase read here, the fingerprint the drawer and the wallets list
      // show, so the screen names the wallet these words restore under the name it has everywhere.
      const { fingerprint } = await walletIdentityOf(mnemonic, secret)
      const meta = await loadWalletMeta(fingerprint).catch(() => null)
      setState({
        id,
        unconfirmed: await isUnconfirmed(id),
        words: mnemonic.split(' '),
        passphrase: secret || undefined,
        wallet: { display: resolveWalletDisplay(fingerprint, meta, t('drawer.walletName')), fingerprint },
      })
    } catch (err) {
      // A window that closed between the PIN and the read: the guard is read again, and says so.
      if (err instanceof WordsGuarded) {
        readGate(err.wait)
        return
      }
      setState('failed')
    }
  }

  if (state === 'failed') {
    return (
      <Screen key="failed" scroll layout="padded">
        <ErrorBox message={t('recovery.readFailed')} style={styles.error} />
        <View style={styles.retry}>
          <GradientButton label={t('common.retry')} onPress={check} />
        </View>
      </Screen>
    )
  }

  if ('step' in state) {
    switch (state.step) {
      case 'checking':
        return <GuardSkeleton />
      case 'unreadable':
        return <GuardUnreadable message={t('securityWait.wordsReadFailed')} onRetry={check} />
      case 'wait':
        return <SecurityWait purpose="words" wait={state.wait} onOpen={check} onUnreadable={check} />
      case 'pin': {
        // The typed PIN, never a biometric in its place: the keypad's own prompt stays off.
        const { guard } = state
        return <PinScreen mode="enter" biometrics={false} onDone={pin => typed(pin, guard)} />
      }
      case 'notConfirmed': {
        const { pass, writeFailed, day } = state
        return (
          <Screen key="notConfirmed" layout="center">
            <ScreenTitle
              centered
              title={t('wordsGuard.notConfirmedTitle')}
              subtitle={t(day ? 'wordsGuard.notConfirmedBodyDay' : 'wordsGuard.notConfirmedBody')}
            />
            <CenterStack>
              {writeFailed && <ErrorBox message={t('securityWait.writeFailed')} />}
              <View style={styles.choices}>
                <GradientButton label={t('common.retry')} onPress={() => confirm(pass)} />
                <GradientButton
                  label={t(day ? 'wordsGuard.useWaitDay' : 'wordsGuard.useWait')}
                  variant="secondary"
                  onPress={() => takeWait(pass)}
                />
              </View>
            </CenterStack>
          </Screen>
        )
      }
    }
  }

  const { id, unconfirmed, words, passphrase, wallet } = state
  const spaces = edgeSpaceWarning(passphrase)

  async function keepConfirmation() {
    setNotKept(false)
    try {
      await clearUnconfirmed(id)
    } catch (err) {
      console.warn(`confirmation not kept: ${(err as Error)?.message ?? String(err)}`)
      setVerifying(false)
      setNotKept(true)
      return
    }
    setVerifying(false)
    setConfirmed(true)
  }

  // Said only once the mark is off the disk, so it never claims a confirmation that was not kept.
  if (confirmed) {
    return (
      <Screen key="confirmed" layout="center">
        <View style={styles.mark}>
          <SuccessMark />
        </View>
        <ScreenTitle
          centered
          title={t('backup.confirmedTitle')}
          subtitle={t('backup.confirmedBody')}
        />
        <CenterStack>
          <GradientButton label={t('backup.confirmedDone')} onPress={() => navigation.goBack()} />
        </CenterStack>
      </Screen>
    )
  }

  if (verifying) {
    return (
      <VerifyBackupScreen
        headerTitled
        mnemonic={words.join(' ')}
        onVerified={keepConfirmation}
        onShowWords={() => setVerifying(false)}
      />
    )
  }

  return (
    <SecretScreen>
      <Screen scroll layout="padded">
        <Row gap="md" style={styles.wallet}>
          <WalletAvatar
            color={wallet.display.color}
            imagePath={wallet.display.imagePath}
            crop={wallet.display.imageCrop}
            monogram={wallet.display.monogram}
          />
          <View style={styles.walletText}>
            <Txt role="bodyBold">{wallet.display.name}</Txt>
            <Txt role="caption" tone="muted">
              {formatFingerprint(wallet.fingerprint)}
            </Txt>
          </View>
        </Row>

        <Notice style={styles.warningBox}>
          <Txt role="caption">{t('recovery.warning')}</Txt>
        </Notice>

        {capture.phase !== 'captured' && <SeedWordGrid words={drawn ? words : null} length={words.length} />}
        <CaptureNotice capture={capture} style={styles.captureNotice} />

        {/* Part of what restores the wallet, so it goes with the words. */}
        {passphrase !== undefined && drawn && (
          <>
            <Card gap="sm" style={styles.passphraseBox}>
              <Txt role="caption" tone="muted">
                {t('passphrase.field')}
              </Txt>
              <Txt role="bodyBold" style={styles.passphrase}>
                {passphrase}
              </Txt>
            </Card>
            {spaces && (
              <Notice style={styles.passphraseBox}>
                <Txt role="caption" testID="recovery-passphrase-spaces">
                  {spaces.end === 0
                    ? t('recovery.passphraseSpacesStart', { count: spaces.start })
                    : spaces.start === 0
                      ? t('recovery.passphraseSpacesEnd', { count: spaces.end })
                      : t('recovery.passphraseSpacesBoth', { start: spaces.start, end: spaces.end })}
                </Txt>
              </Notice>
            )}
          </>
        )}

        {unconfirmed && (
          <View style={styles.confirm}>
            {notKept && <ErrorBox message={t('backup.confirmFailed')} />}
            <GradientButton
              label={notKept ? t('common.retry') : t('backup.confirmWords')}
              onPress={notKept ? keepConfirmation : () => setVerifying(true)}
            />
          </View>
        )}
      </Screen>
    </SecretScreen>
  )
}

// The read that refused the words removed the record it found past its window, so the guard read after
// it finds none; the note that the window closed comes from the refusal, as SecurityWait keeps it.
function keepClosedNote(wait: WaitPhase, refused: WaitPhase | undefined): WaitPhase {
  return wait.phase === 'none' && !wait.expired && refused?.phase === 'none' && refused.expired ? refused : wait
}

// An edge space is invisible on screen and part of the secret all the same, so the warning says at
// which end and how many: what trimStart and trimEnd remove. A passphrase of spaces alone counts once,
// at the start, so the two ends never count the same space twice.
function edgeSpaceWarning(passphrase: string | undefined): { start: number; end: number } | null {
  if (passphrase === undefined || passphrase === passphrase.trim()) {
    return null
  }
  const start = passphrase.length - passphrase.trimStart().length
  if (start === passphrase.length) {
    return { start, end: 0 }
  }
  return { start, end: passphrase.length - passphrase.trimEnd().length }
}

const styles = StyleSheet.create({
  captureNotice: {
    marginBottom: space.lg,
  },
  wallet: {
    marginBottom: space.lg,
  },
  walletText: {
    flex: 1,
    gap: space.xs,
  },
  warningBox: {
    marginBottom: space.xl,
  },
  passphraseBox: {
    marginTop: space.lg,
  },
  // Read character by character, like an address.
  passphrase: {
    fontFamily: font.mono,
  },
  confirm: {
    marginTop: space.xl,
    gap: space.md,
  },
  retry: {
    marginTop: space.lg,
  },
  error: {
    marginBottom: space.md,
  },
  choices: {
    gap: space.md,
  },
  mark: {
    marginBottom: space.xl,
  },
})
