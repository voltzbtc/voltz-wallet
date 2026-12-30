import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Linking, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { holdName } from '../i18n/direction'
import { MenuRow } from '../components/MenuRow'
import { Screen } from '../components/Screen'
import { Txt } from '../components/Txt'
import { TabIcon } from '../components/TabIcon'
import { Toggle } from '../components/Toggle'
import { Skeleton } from '../components/Skeleton'
import { SectionLabel } from '../components/SectionLabel'
import { ErrorBox } from '../components/ErrorBox'
import { SparkNoticeSheet } from '../components/SparkNoticeSheet'
import { connectActiveSpark } from '../wallet/spark'
import { walletSigner, type WalletSigner } from '../wallet/identitySigner'
import { loadRegistry } from '../wallet/walletRegistry'
import { hasDecoyPin } from '../wallet/pin'
import { inDecoy } from '../wallet/session'
import { loadWalletMeta } from '../wallet/walletMeta'
import { resolveWalletDisplay } from '../wallet/walletIdentity'
import { walletsStillToOpen } from '../wallet/pushPending'
import { ensurePushRegistered, pushPromptDue, requestNotificationPermission } from '../wallet/pushToken'
import {
  noteSparkNoticeCardShown,
  readSparkNotice,
  sparkNoticeAvailable,
  turnSparkNoticeOff,
  turnSparkNoticeOn,
  type SparkNoticeState,
} from '../wallet/sparkWatch'
import { font, radius, space } from '../theme'
import { useColors } from '../hooks/useTheme'

// About what the skeletons stand in for: two lines of the row and the switch.
const SWITCH_WIDTH = 51
const SWITCH_HEIGHT = 31
const LINE_WIDTH = 190
const SHORT_LINE_WIDTH = 150

// The connected wallet as this session lists it (trap 30), with what its row needs. Null when it is not
// listed, which shows no row.
type RowWallet = { signer: WalletSigner; name: string }

async function connectedRowWallet(defaultName: string): Promise<RowWallet | null> {
  await connectActiveSpark().catch(() => undefined)
  const signer = await walletSigner()
  const entry = (await loadRegistry()).wallets.find(wallet => wallet.id === signer.walletId)
  if (!entry) {
    return null
  }
  const display = resolveWalletDisplay(entry.fingerprint, await loadWalletMeta(entry.fingerprint), defaultName)
  return { signer, name: display.name }
}

// What the row says under its label for each state, and whether the switch reads as on.
const STATE_TEXT: Record<Exclude<SparkNoticeState, 'absent'>, string> = {
  off: 'notifications.sparkOff',
  on: 'notifications.sparkOn',
  turningOff: 'notifications.sparkTurningOff',
  turningOffExit: 'notifications.sparkTurningOffExit',
  other: 'notifications.sparkOther',
  unread: 'notifications.sparkUnread',
  exitHeld: 'notifications.sparkExitHeld',
}

// The line naming the wallets still to open, or null for none. Hermes has no Intl.ListFormat, so each
// locale gives the separator and the last joint of the list itself.
function stillToOpenLine(t: TFunction, names: string[]): string | null {
  if (names.length === 0) {
    return null
  }
  if (names.length === 1) {
    return t('notifications.toOpenOne', { wallet: names[0] })
  }
  // Each held by itself, since the list is a value of the line.
  const rest = names.slice(0, -1).map(holdName).join(t('notifications.toOpenSeparator'))
  const wallets = t('notifications.toOpenLast', { rest, last: names[names.length - 1] })
  return t('notifications.toOpenMany', { wallets })
}

// Whether the system shows this app's notifications, asking with its own dialog only while it still would
// (pushPromptDue): iOS and Android show it once, and after that only the system settings change the answer.
async function systemAllows(): Promise<boolean> {
  if (await requestNotificationPermission(false).catch(() => false)) {
    return true
  }
  if (!(await pushPromptDue().catch(() => false))) {
    return false
  }
  return requestNotificationPermission(true).catch(() => false)
}

// The OS owns notification permission, so the first control is a shortcut to its settings. Below it, in
// builds that carry it, the connected wallet's notice for Spark payments (docs/spark-notice.md), whose
// truth is what the operators answer, never a flag kept here.
export function NotificationSettingsScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const colors = useColors()
  const available = sparkNoticeAvailable()
  const [wallet, setWallet] = useState<RowWallet | null>(null)
  // Null while a read or a change is in flight, which draws the skeleton.
  const [state, setState] = useState<Exclude<SparkNoticeState, 'absent'> | null>(null)
  // A turn-on found the system's notifications off, with no dialog left to ask them through.
  const [systemOff, setSystemOff] = useState(false)
  const [asking, setAsking] = useState(false)
  const [notChanged, setNotChanged] = useState(false)
  // Beside a decoy PIN the phone notifies only the open wallet, which the line under the intro and the
  // sheet say in the full session alone. Without one the line names the wallets the phone does not
  // notify yet (pushPending.ts), read only once the decoy read said none, so the two lines never show
  // together. A decoy read that fails shows neither, since every registration then counts a decoy
  // (pushToken.ts), which makes the second line false, and the first could name a decoy PIN that does
  // not exist.
  const [decoyFact, setDecoyFact] = useState(false)
  const [toOpen, setToOpen] = useState<string[]>([])
  useEffect(() => {
    if (inDecoy()) {
      return
    }
    let live = true
    hasDecoyPin()
      .catch(() => null)
      .then(async found => {
        if (!live) {
          return
        }
        setDecoyFact(found === true)
        if (found !== false) {
          return
        }
        // A list that cannot be read shows no line, since a guessed one could name the wrong wallets.
        const names = await walletsStillToOpen().catch((): string[] => [])
        if (live) {
          setToOpen(names)
        }
      })
    return () => {
      live = false
    }
  }, [t])
  const line = decoyFact ? t('notifications.decoyOpenWallet') : stillToOpenLine(t, toOpen)
  // The number of the last read or change started, the only one whose answer lands.
  const latest = useRef(0)

  const settle = useCallback((mine: number, next: SparkNoticeState) => {
    if (mine === latest.current) {
      setState(next === 'absent' ? 'off' : next)
    }
  }, [])

  useEffect(() => {
    if (!available) {
      return
    }
    const mine = ++latest.current
    connectedRowWallet(t('drawer.walletName'))
      .then(async found => {
        if (mine !== latest.current) {
          return
        }
        setWallet(found)
        if (!found) {
          return
        }
        settle(mine, await readSparkNotice(found.signer))
      })
      .catch(() => settle(mine, 'unread'))
    return () => {
      latest.current += 1
    }
  }, [available, settle, t])

  // The system settings are another app, so the way back from them is a return to the foreground, where a
  // read that finds notifications allowed takes the system-off wording away.
  useEffect(() => {
    if (!systemOff) {
      return
    }
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active') {
        requestNotificationPermission(false)
          .then(now => now && setSystemOff(false))
          .catch(() => undefined)
      }
    })
    return () => sub.remove()
  }, [systemOff])

  const turnOn = useCallback(async () => {
    setAsking(false)
    if (!wallet) {
      return
    }
    const mine = ++latest.current
    setState(null)
    setNotChanged(false)
    // A reader named while the phone shows no notification would watch the wallet for nothing. A refusal in
    // the system's dialog leaves it as the dialog's absence does: only the system settings can change it.
    if (!(await systemAllows())) {
      if (mine === latest.current) {
        setSystemOff(true)
      }
      settle(mine, 'off')
      return
    }
    setSystemOff(false)
    const next = await turnSparkNoticeOn(wallet.signer).catch((): SparkNoticeState => 'unread')
    if (next === 'on') {
      // Receive's card would only explain what this person just turned on.
      noteSparkNoticeCardShown(wallet.signer.walletId).catch(() => undefined)
      // The phone registers its watch with the gateway once the operators name the reader.
      ensurePushRegistered(false).catch(() => undefined)
    }
    if (mine === latest.current) {
      setNotChanged(next === 'off')
    }
    settle(mine, next)
  }, [settle, wallet])

  const turnOff = useCallback(async () => {
    if (!wallet) {
      return
    }
    const mine = ++latest.current
    setState(null)
    setNotChanged(false)
    // Whatever the operators answer, this person knows the notice, so Receive's card has nothing to add.
    noteSparkNoticeCardShown(wallet.signer.walletId).catch(() => undefined)
    const next = await turnSparkNoticeOff(wallet.signer).catch((): SparkNoticeState => 'unread')
    if (mine === latest.current) {
      setNotChanged(next === 'on')
    }
    settle(mine, next)
  }, [settle, wallet])

  function toggle(next: boolean) {
    if (next) {
      setAsking(true)
    } else {
      turnOff()
    }
  }

  // From off the switch always opens the sheet, whose button asks the system when it still can. Turning off
  // never waits on notifications. A turn-off under way, another reader, an unread setting, a turn-on an exit
  // refused and notifications the system settings keep off leave nothing to switch.
  const offBySystem = state === 'off' && systemOff
  const canToggle = state === 'on' || (state === 'off' && !systemOff)

  return (
    <Screen scroll layout="padded">
      <Txt role="caption" tone="muted" style={styles.intro}>
        {t('notifications.settingsIntro')}
      </Txt>
      {line && (
        <Txt role="caption" tone="muted" style={styles.intro}>
          {line}
        </Txt>
      )}
      <MenuRow
        bleed
        divider={false}
        icon="bell"
        label={t('notifications.openSystem')}
        // Settings that will not open leave the row for another try, and nothing else here could help.
        onPress={() => Linking.openSettings().catch(() => undefined)}
      />
      {available && wallet && (
        <View style={styles.section}>
          <SectionLabel>{wallet.name}</SectionLabel>
          <View style={styles.row}>
            <TabIcon name="bell" color={colors.textSecondary} size={22} />
            {state === null ? (
              <View style={styles.words}>
                <Skeleton width={LINE_WIDTH} height={font.leading.sm} />
                <Skeleton width={SHORT_LINE_WIDTH} height={font.leading.sm} />
              </View>
            ) : (
              <View style={styles.words}>
                <Txt role="body" wholeWords>
                  {t('notifications.sparkRow')}
                </Txt>
                <Txt role="caption" tone="muted">
                  {t(offBySystem ? 'notifications.sparkSystemOff' : STATE_TEXT[state])}
                </Txt>
              </View>
            )}
            {state === null ? (
              <Skeleton width={SWITCH_WIDTH} height={SWITCH_HEIGHT} borderRadius={radius.full} />
            ) : (
              <Toggle
                value={state === 'on'}
                onValueChange={toggle}
                disabled={!canToggle}
                accessibilityLabel={t('notifications.sparkRow')}
              />
            )}
          </View>
          <ErrorBox message={notChanged ? t('notifications.sparkNotChanged') : null} />
        </View>
      )}
      <SparkNoticeSheet visible={asking} decoyFact={decoyFact} onTurnOn={turnOn} onClose={() => setAsking(false)} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  intro: {
    marginBottom: space.md,
  },
  section: {
    marginTop: space.lg,
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingVertical: space.lg,
  },
  words: {
    flex: 1,
    gap: space.xs,
  },
})
