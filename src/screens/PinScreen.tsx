import React, { useEffect, useRef, useState } from 'react'
import { Animated, ScrollView, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { clearPinFailures, enterPin, pinWaitLeft, type PinAccept, type PinEntry } from '../wallet/pin'
import type { Session } from '../wallet/session'
import { formatClock } from '../wallet/clock'
import {
  getBiometryKind,
  isBiometricUnlockEnabled,
  lockBiometricsAllowed,
  unlockWithBiometrics,
  type BiometryKind,
} from '../wallet/biometrics'
import { TabIcon } from '../components/TabIcon'
import { PadKey, padStyles } from '../components/PadKey'
import { SecretScreen } from '../components/SecretScreen'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { Touch } from '../components/Touch'
import { Txt } from '../components/Txt'
import { useAccent } from '../wallet/dollarMode'
import { motion, radius, space, touch } from '../theme'
import { useAnnounced } from '../hooks/useAnnounced'
import { ASKED_MOST, BIOMETRIC_ICON, BIOMETRIC_ROW, PIN_DOT, usePinLayout, type PinRoomReader } from '../hooks/usePinLayout'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { sidePadding, useWindowLayout, type SidePadding } from '../hooks/useWindowLayout'
import { makeStyles, useColors } from '../hooks/useTheme'

const PIN_LENGTH = 6
// One dot's turn after a biometric success, so the six and the step after them take motion.fast.
const FILL_STEP_MS = motion.fast / PIN_LENGTH
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del']

// wallet/pin.ts's PinWaitRunning, read by name, which survives any transpilation of the class.
const isPinWait = (err: unknown): err is { waitMs: number } => (err as Error | null)?.name === 'PinWaitRunning'

type Props =
  // `setup` picks the first-step title, where 'change' reads "new PIN" after the current one verifies.
  // A rejected onDone is the write failing: the screen says so and Try again repeats the same PIN, unless
  // `refusal` names the rejection a rule that no retry passes, which starts the keypad over and says why,
  // or the rejection is PinWaitRunning (the decoy session's Change PIN, a counted attempt), which starts
  // the keypad over under the wait as the enter mode draws it. `title` replaces the first step's title.
  | {
      mode: 'set'
      setup?: 'create' | 'change'
      title?: string
      refusal?: (err: unknown) => string | null
      onDone: (pin: string) => void | Promise<void>
    }
  // `enter` hands back the PIN typed on the keypad, or '' after a biometric unlock, and for a typed PIN
  // the session it opens. `accept` says which PINs open (wallet/pin.ts, enterPin): 'session' by default,
  // so a gate inside an open session takes only that session's PIN without its caller asking, and the
  // lock alone passes 'either'. `onForgot` draws the way out, for the boot lock and the exit from charge
  // mode, whose PIN nothing else can stand in for. `title` replaces "Enter PIN".
  | {
      mode: 'enter'
      title?: string
      biometrics?: boolean
      accept?: PinAccept
      onDone: (pin: string, opens?: Session) => void | Promise<void>
      onForgot?: () => void
    }

// Format and storage logic lives in wallet/pin.ts.
export function PinScreen(props: Props): React.JSX.Element {
  const styles = useStyles()
  // Here rather than around it, since the PIN is drawn by the stages and by screens of the navigator alike.
  const sides = sidePadding(useWindowLayout(), 'step', styles.container)
  const colors = useColors()
  const { t, i18n } = useTranslation()
  // Orange outside DollarModeProvider, which is where the boot lock and onboarding draw this screen.
  const { accent } = useAccent()
  const [entered, setEntered] = useState('')
  const [firstPin, setFirstPin] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useAnnounced(error)
  // The PIN whose write failed, held only until Try again.
  const [unsaved, setUnsaved] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const shake = useRef(new Animated.Value(0)).current
  // With reduced motion a wrong PIN does not shake; the dots clear and the error text says it.
  const reduced = useReduceMotion()
  // Read after the system's prompt, which outlives the render that opened it.
  const reducedNow = useRef(reduced)
  reducedNow.current = reduced
  // How many dots a biometric success has filled, and the fill's next step, which also stops the keypad.
  const [unlocked, setUnlocked] = useState(0)
  const fillTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const filling = useRef(false)
  useEffect(
    () => () => {
      if (fillTimer.current !== null) {
        clearTimeout(fillTimer.current)
      }
    },
    [],
  )

  // While too many wrong PINs wait out their time: when the keypad takes a PIN again, on the steady
  // clock pinWaitLeft uses, and the moment last drawn, which moves once a second.
  const [waitUntil, setWaitUntil] = useState<number | null>(null)
  // The same moment for the keys, set with the answer that starts the wait rather than at the render
  // after it, so no press between the two gets past it.
  const waitEnds = useRef<number | null>(null)
  // While a typed PIN is being checked.
  const checking = useRef(false)
  const [, setTick] = useState(0)

  function startWait(ms: number) {
    setEntered('')
    waitEnds.current = performance.now() + ms
    setWaitUntil(waitEnds.current)
    // Said once, with the whole wait; the clock drawn below counts it down without speaking.
    setError(t('pin.wait', { time: formatClock(ms, i18n.language) }))
  }

  useEffect(() => {
    if (props.mode !== 'enter') {
      return
    }
    let active = true
    pinWaitLeft()
      .then(left => {
        if (active && left > 0) {
          startWait(left)
        }
      })
      .catch((err: unknown) => console.warn(`pin wait not read: ${(err as Error)?.message ?? String(err)}`))
    return () => {
      active = false
    }
    // The mode never changes on a mounted keypad.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (waitUntil === null) {
      return
    }
    const timer = setInterval(() => {
      if (performance.now() >= waitUntil) {
        waitEnds.current = null
        setWaitUntil(null)
        setError(null)
      } else {
        setTick(n => n + 1)
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [waitUntil])

  // The enable-biometrics flow passes biometrics={false} so the keypad can capture the typed PIN.
  const biometricsAllowed = props.mode === 'enter' && props.biometrics !== false
  const [biometryKind, setBiometryKind] = useState<BiometryKind>(null)

  const confirming = props.mode === 'set' && firstPin !== null
  const setTitle =
    props.mode !== 'set' ? t('pin.create') : props.title ?? (props.setup === 'change' ? t('pin.new') : t('pin.create'))
  const title = props.mode === 'enter' ? props.title ?? t('pin.enter') : confirming ? t('pin.confirm') : setTitle

  function reject(message: string) {
    setEntered('')
    setError(message)
    shake.setValue(0)
    if (reduced) {
      return
    }
    Animated.sequence(
      [12, -12, 8, -8, 0].map(toValue =>
        Animated.timing(shake, {
          toValue, // One beat of a five-step shake. The value is part of a shape, not a transition of its own.
          duration: 55,
          useNativeDriver: true,
        }),
      ),
    ).start()
  }

  async function save(pin: string) {
    if (props.mode !== 'set') {
      return
    }
    setUnsaved(null)
    setSaving(true)
    try {
      await props.onDone(pin)
    } catch (err) {
      // Refused unread, so neither a wrong PIN nor a failed write: no shake and no Try again.
      if (isPinWait(err)) {
        setFirstPin(null)
        startWait(err.waitMs)
        return
      }
      const refused = props.refusal?.(err) ?? null
      if (refused !== null) {
        setFirstPin(null)
        reject(refused)
        return
      }
      console.warn(`pin not saved: ${(err as Error)?.message ?? String(err)}`)
      setUnsaved(pin)
    } finally {
      setSaving(false)
    }
  }

  async function complete(pin: string) {
    if (props.mode === 'set') {
      if (firstPin === null) {
        setFirstPin(pin)
        setEntered('')
        return
      }
      if (pin === firstPin) {
        await save(pin)
      } else {
        setFirstPin(null)
        reject(t('pin.mismatch'))
      }
      return
    }

    checking.current = true
    const entry: PinEntry | null = await enterPin(pin, props.accept ?? 'session').catch((err: unknown) => {
      console.warn(`pin not checked: ${(err as Error)?.message ?? String(err)}`)
      return null
    })
    if (entry === null) {
      // Not a wrong PIN, so no shake: the dots clear and the keypad takes the next try.
      setEntered('')
      setError(t('pin.checkFailed'))
    } else if (!entry.ok) {
      // A PIN refused because a wait runs was never compared, so it is not called wrong.
      if (!entry.waiting) {
        reject(t('pin.wrong'))
      }
      if (entry.waitMs > 0) {
        startWait(entry.waitMs)
      }
    }
    // Dropped once the wait the answer started is set, so no digit lands between the two.
    checking.current = false
    if (entry?.ok) {
      props.onDone(pin, entry.opens)
    }
  }

  async function tryBiometric() {
    if (props.mode !== 'enter') {
      return
    }
    if (filling.current) {
      return
    }
    if (!(await unlockWithBiometrics(t('pin.biometricPrompt'), t('common.cancel')))) {
      // An entry the platform invalidated was removed on the way, and its key would prompt for nothing.
      if (!(await isBiometricUnlockEnabled().catch(() => true))) {
        setBiometryKind(null)
      }
      return
    }
    // The owner's biometric ends any run of wrong PINs.
    clearPinFailures().catch((err: unknown) =>
      console.warn(`pin failures not cleared: ${(err as Error)?.message ?? String(err)}`),
    )
    const done = props.onDone
    // A rejected onDone leaves the screen up with the app closed, so the keypad and this key answer again.
    const open = async (): Promise<void> => {
      try {
        await done('')
      } catch (err) {
        console.warn(`biometric unlock not finished: ${(err as Error)?.message ?? String(err)}`)
        filling.current = false
        setUnlocked(0)
      }
    }
    filling.current = true
    if (reducedNow.current) {
      open()
      return
    }
    // The dots stand for the PIN the biometric stood in for, so the app opens on all six.
    const fill = (count: number): void => {
      setUnlocked(count)
      fillTimer.current = setTimeout(() => (count < PIN_LENGTH ? fill(count + 1) : open()), FILL_STEP_MS)
    }
    fill(entered.length + 1)
  }

  // Prompts once so unlocking needs no tap, falling back to the keypad if it is cancelled. Neither the
  // key nor the prompt while a decoy PIN exists, or when that cannot be read (lockBiometricsAllowed).
  useEffect(() => {
    if (!biometricsAllowed) {
      return
    }
    let active = true
    ;(async () => {
      if (!(await lockBiometricsAllowed())) {
        return
      }
      const kind = await getBiometryKind()
      if (!active || !kind) {
        return
      }
      setBiometryKind(kind)
      tryBiometric()
    })()
    return () => {
      active = false
    }
    // Runs once on mount; tryBiometric/t are stable enough for a one-shot prompt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function press(key: string) {
    // A wait takes no digit, so nothing typed during it is checked when it ends, and neither does a
    // check still running, whose answer may start one.
    if (filling.current || waitEnds.current !== null || checking.current) {
      return
    }
    if (key === 'del') {
      setEntered(value => value.slice(0, -1))
      return
    }
    if (key === '' || entered.length >= PIN_LENGTH) {
      return
    }
    setError(null)
    const next = entered + key
    setEntered(next)
    if (next.length === PIN_LENGTH) {
      complete(next)
    }
  }

  const filled = Math.max(entered.length, unlocked)

  const pin = usePinLayout(title)
  const split = pin.arrangement === 'split'
  const folded = pin.arrangement === 'folded'
  const tight = folded || pin.arrangement === 'tight'
  const forgot = props.mode === 'enter' ? props.onForgot : undefined
  // Under the keys both rows are held whether they show or not, so no gate draws its keypad somewhere
  // else. Beside them a row this gate never shows would only add height to scroll, and under the fold so
  // would one that is not showing yet.
  const holdsBiometric = folded ? biometryKind !== null : !split || biometricsAllowed
  const holdsForgot = forgot !== undefined || !(folded || split)
  // A refused save says why at length and starts the keypad over, so it is shown whole.
  const errorGrows = split || props.mode === 'set'

  return (
    <SecretScreen>
      <PinStage
        pin={pin}
        sides={sides}
        asked={
          <>
            <Txt
              key={pin.titleKey}
              role="heading"
              onLayout={split ? undefined : pin.onTitle}
              style={[styles.title, tight && styles.titleTight]}>
              {title}
            </Txt>

            <Animated.View
              accessible
              accessibilityLabel={title}
              accessibilityValue={{ text: t('pin.dotsValue', { count: entered.length, total: PIN_LENGTH }) }}
              style={[styles.dots, tight && styles.dotsTight, { transform: [{ translateX: shake }] }]}>
              {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                <View key={i} style={[styles.dot, i < filled && { backgroundColor: accent }]} />
              ))}
            </Animated.View>

            {/* Beside the keys it may grow too, since nothing under it is a key. */}
            <View
              style={[
                styles.errorSlot,
                errorGrows ? { minHeight: pin.error } : { height: pin.error },
                tight && styles.errorTight,
                split && styles.errorSplit,
              ]}>
              {error && (
                <ErrorLine slot={pin.error}>
                  {waitUntil !== null
                    ? t('pin.wait', { time: formatClock(Math.max(0, waitUntil - performance.now()), i18n.language) })
                    : error}
                </ErrorLine>
              )}
            </View>

            {unsaved !== null && (
              <View style={styles.unsaved}>
                <ErrorBox message={t('pin.saveFailed')} />
                <GradientButton label={t('common.retry')} onPress={() => save(unsaved)} loading={saving} />
              </View>
            )}
          </>
        }
        keypad={
          <View style={[padStyles.grid, pin.arrangement === 'column' && styles.keypad]}>
            {KEYS.map((key, i) => {
              // The hidden backspace keeps its grid slot so the keypad never shifts.
              const hiddenDel = key === 'del' && entered.length === 0
              const inert = key === '' || hiddenDel
              return (
                <PadKey
                  key={i}
                  label={inert || key === 'del' ? '' : key}
                  icon={key === 'del' && !inert ? <TabIcon name="backspace" color={colors.text} /> : undefined}
                  accessibilityLabel={key === 'del' && !inert ? t('common.backspace') : undefined}
                  inert={inert}
                  height={pin.keyHeight}
                  onPress={() => press(key)}
                />
              )
            })}
          </View>
        }
        under={
          <>
            {holdsBiometric && (
              <View style={styles.biometric}>
                {biometryKind && (
                  <Touch
                    onPress={tryBiometric}
                    feedback="surface"
                    hitSlop={space.sm}
                    label={t('pin.biometricPrompt')}>
                    <TabIcon name={biometryKind === 'face' ? 'faceid' : 'fingerprint'} color={accent} size={BIOMETRIC_ICON} />
                  </Touch>
                )}
              </View>
            )}

            {holdsForgot && (
              <View style={styles.forgot}>
                {forgot && (
                  <Touch onPress={forgot} feedback="link">
                    <Txt role="label" tone="muted">
                      {t('pin.forgot')}
                    </Txt>
                  </Touch>
                )}
              </View>
            )}
          </>
        }
      />
    </SecretScreen>
  )
}

// Where the parts stand: down one column, or the keys beside the rest on a short window. Everything the
// screen knows is above this, so a turn that mounts the parts again loses nothing.
function PinStage({
  pin,
  sides,
  asked,
  keypad,
  under,
}: {
  pin: PinRoomReader
  sides: SidePadding | undefined
  asked: React.ReactNode
  keypad: React.ReactNode
  under: React.ReactNode
}): React.JSX.Element {
  const styles = useStyles()
  const container = [styles.container, sides, { paddingTop: pin.top, paddingBottom: pin.bottom }]
  return (
    <View ref={pin.frame} style={styles.screen} onLayout={pin.onFrame}>
      {/* Still while everything fits, since Android takes the press from a key once a scroll starts and a
          thumb slides a little. A tap is the key's own with a keyboard still up from the screen before. */}
      <ScrollView
        contentContainerStyle={styles.content}
        scrollEnabled={pin.scrolls}
        bounces={false}
        overScrollMode="never"
        keyboardShouldPersistTaps="always"
        onContentSizeChange={pin.onContent}>
        {pin.arrangement === 'split' ? (
          <View key="split" style={[container, styles.split]}>
            {/* Both columns are kept as native views, or Android reads their parts by height, across the two. */}
            <View collapsable={false} style={[styles.asked, { minHeight: pin.room }]}>
              {asked}
              {under}
            </View>
            {/* As tall as the room and no taller, so a longer asked column leaves the keys in place. */}
            <View collapsable={false} style={[styles.keys, { minHeight: pin.room }]}>
              {keypad}
            </View>
          </View>
        ) : (
          <View key="column" style={[container, pin.arrangement === 'folded' && styles.folded]}>
            {asked}
            {keypad}
            {under}
          </View>
        )}
      </ScrollView>
    </View>
  )
}

// The error in the lines held for it. Longer than they are, which a large text size or a refused save
// makes it, it scrolls inside them rather than push the keys.
function ErrorLine({ slot, children }: { slot: number; children: string }): React.JSX.Element {
  const styles = useStyles()
  const list = useRef<ScrollView>(null)
  return (
    <ScrollView
      ref={list}
      testID="pin-error"
      nestedScrollEnabled
      persistentScrollbar
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="always"
      onContentSizeChange={(_width, height) => {
        // iOS shows the bar only while scrolling, so a cut text would look whole.
        if (height > slot + 1) {
          list.current?.flashScrollIndicators()
        }
      }}>
      <Txt role="caption" tone="danger" accessibilityRole="alert" style={styles.error}>
        {children}
      </Txt>
    </ScrollView>
  )
}

const useStyles = makeStyles(colors => ({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
  },
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  // From the top, so a row arriving under the keys has nothing to centre again.
  folded: {
    justifyContent: 'flex-start',
  },
  split: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xl,
  },
  asked: {
    flex: 1,
    maxWidth: ASKED_MOST,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keys: {
    justifyContent: 'center',
  },
  // Centred like the dots and keys under it, for a title long enough to wrap.
  title: {
    marginBottom: space.xl,
    textAlign: 'center',
  },
  titleTight: {
    marginBottom: space.md,
  },
  dots: {
    flexDirection: 'row',
    gap: space.md,
    marginBottom: space.lg,
  },
  dotsTight: {
    marginBottom: space.sm,
  },
  // Empty and filled are told apart by the fill alone.
  dot: {
    width: PIN_DOT,
    height: PIN_DOT,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceVariant,
  },
  errorSlot: {
    alignSelf: 'stretch',
    marginBottom: space.md,
  },
  errorTight: {
    marginBottom: space.sm,
  },
  errorSplit: {
    marginBottom: 0,
  },
  error: {
    textAlign: 'center',
  },
  unsaved: {
    alignSelf: 'stretch',
    gap: space.md,
  },
  keypad: {
    marginTop: space.lg,
  },
  biometric: {
    marginTop: space.xl,
    height: BIOMETRIC_ROW,
    alignItems: 'center',
    justifyContent: 'center',
  },
  forgot: {
    marginTop: space.md,
    minHeight: touch.min,
  },
}))
