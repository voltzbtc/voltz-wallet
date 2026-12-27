import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { loadRegistry } from '../wallet/walletRegistry'
import { hasSeedFor } from '../wallet/seed'
import { loadWalletMeta } from '../wallet/walletMeta'
import { formatFingerprint, resolveWalletDisplay } from '../wallet/walletIdentity'
import { decoyWalletId } from '../wallet/pin'
import { changeDecoyPin, changeDecoyWallet, turnOffDecoy, turnOnDecoy } from '../wallet/decoy'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { fullSessionOnly } from '../navigation/fullSessionOnly'
import { PinScreen } from './PinScreen'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { WalletList, type WalletRow } from '../components/WalletList'
import { WalletRowsSkeleton } from '../components/WalletRowsSkeleton'
import { Notice } from '../components/Notice'
import { AddRow } from '../components/AddRow'
import { MenuRow } from '../components/MenuRow'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { font, radius, rhythm, space, stackedFooter } from '../theme'

// The decoy PIN's screens, all in the full session (fullSessionOnly): turning it on, the settings once it
// is on, and the steps each setting takes. Every change asks the real PIN on the keypad first, and
// wallet/decoy.ts checks it again before it writes.

type Nav = NativeStackNavigationProp<RootStackParamList>

const reason = (err: unknown): string => (err as Error)?.message ?? String(err)

// Read by name, which survives any transpilation of the class (wallet/pin.ts, PinsMustDiffer).
export const isPinsMustDiffer = (err: unknown): boolean => (err as Error | null)?.name === 'PinsMustDiffer'

// The decoy save's refusals (wallet/pushToken.ts, saveDecoyAfterRegistering), read by name: nothing was
// written because this phone's notifications could not be proven to name no hidden wallet.
type SaveRefusal = 'needsConnection' | 'needsNotificationService'

function saveRefusalOf(err: unknown): SaveRefusal | undefined {
  switch ((err as Error | null)?.name) {
    case 'DecoyNeedsConnection':
      return 'needsConnection'
    case 'DecoyNeedsNotificationService':
      return 'needsNotificationService'
    default:
      return undefined
  }
}

function saveRefusalText(t: TFunction, refusal: SaveRefusal | undefined): string | null {
  switch (refusal) {
    case 'needsConnection':
      return t('decoy.needsConnection')
    case 'needsNotificationService':
      return t('decoy.needsNotificationService')
    default:
      return null
  }
}

// The size of a MenuRow's mark, and about what its label takes, as on the PIN settings.
const ROW_ICON = 22
const ROW_LABEL = 150

// The keypad that sets a PIN. A PIN the rules refuse for being the other PIN starts the keypad over with
// `refusal` in its error line, rather than offer Try again on a PIN that can never be saved, and so does a
// rejection `refuses` words; any other rejection is a write that failed, which the keypad itself says.
export function SetPinPad({
  setup,
  title,
  refusal,
  refuses,
  onDone,
}: {
  setup: 'create' | 'change'
  title?: string
  refusal: string
  refuses?: (err: unknown) => string | null
  onDone: (pin: string) => Promise<void>
}): React.JSX.Element {
  return (
    <PinScreen
      mode="set"
      setup={setup}
      title={title}
      refusal={err => (isPinsMustDiffer(err) ? refusal : (refuses?.(err) ?? null))}
      onDone={onDone}
    />
  )
}

// The wallets to choose the decoy's from (D2), as cards like the Wallets screen's, or, with one wallet,
// the way to add a second (D3). `current` marks the decoy's wallet when it is being changed.
function WalletPick({ current, onPick }: { current: string | null; onPick: (row: WalletRow) => void }) {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  // `listed` counts every wallet, as the two-wallet rule does; `rows` are the ones that can hold the decoy.
  const [rows, setRows] = useState<{ listed: number; rows: WalletRow[] } | 'loading' | 'failed'>('loading')
  // Only the latest read lands, so a slow one from an earlier focus never draws over a newer list.
  const latest = useRef(0)

  const read = useCallback(() => {
    const mine = ++latest.current
    ;(async () => {
      const reg = await loadRegistry()
      // A listed wallet whose seed is not on this device cannot hold the decoy (decoy.ts refuses it at
      // the last step), so it is not offered. A seed read that fails is not an absent seed: it stays.
      const seeded = await Promise.all(reg.wallets.map(w => hasSeedFor(w.id).catch(() => true)))
      const offered = await Promise.all(
        reg.wallets.filter((_, i) => seeded[i]).map(async w => {
          const d = resolveWalletDisplay(w.fingerprint, await loadWalletMeta(w.fingerprint), t('drawer.walletName'))
          return {
            id: w.id,
            fingerprint: w.fingerprint,
            name: d.name,
            imagePath: d.imagePath,
            imageCrop: d.imageCrop,
            color: d.color,
            monogram: d.monogram,
            active: w.id === current,
          }
        }),
      )
      return { listed: reg.wallets.length, rows: offered }
    })().then(
      next => mine === latest.current && setRows(next),
      () => mine === latest.current && setRows('failed'),
    )
  }, [current, t])

  // Again on focus, since Add wallet returns here with a second wallet.
  useFocusEffect(read)

  if (rows === 'loading') {
    return <WalletRowsSkeleton />
  }

  const title = <ScreenTitle title={t('decoy.pickTitle')} subtitle={t('decoy.pickSubtitle')} />

  if (rows === 'failed') {
    return (
      <Screen scroll layout="padded">
        {title}
        <ErrorBox message={t('wallets.loadFailed')} style={styles.errorAbove} />
        <GradientButton
          label={t('common.retry')}
          variant="secondary"
          onPress={() => {
            setRows('loading')
            read()
          }}
        />
      </Screen>
    )
  }

  if (rows.listed < 2) {
    return (
      <Screen scroll layout="padded">
        {title}
        <Notice>
          <Txt role="body">{t('decoy.needsTwo')}</Txt>
        </Notice>
        <AddRow label={t('wallets.add')} onPress={() => navigation.navigate('AddWallet')} style={styles.addRow} />
      </Screen>
    )
  }

  return (
    <Screen scroll layout="padded">
      {title}
      <WalletList
        rows={rows.rows}
        editing={false}
        picking
        onEnterEdit={() => undefined}
        onPressRow={onPick}
        onReorder={() => undefined}
        onRemove={() => undefined}
      />
      <Txt role="caption" tone="muted" style={styles.pickHint}>
        {t('decoy.pickHint')}
      </Txt>
    </Screen>
  )
}

// The keypad that asks the real PIN before a change. Only the real PIN passes, counted as at the lock.
function RealPinPad({ onDone }: { onDone: (pin: string) => void }): React.JSX.Element {
  return <PinScreen key="real" mode="enter" biometrics={false} accept="session" onDone={pin => onDone(pin)} />
}

type Picked = { id: string; name: string }

type TurnOn =
  | { step: 'pick' }
  | { step: 'pin'; wallet: Picked }
  | { step: 'create'; wallet: Picked; realPin: string }
  // `fingerprint` is null when the list could not name the wallet, and the sentence then says the name alone.
  | { step: 'done'; wallet: Picked; fingerprint: string | null }

// Turning the decoy on (D2 to D7): the wallet, the real PIN, the decoy PIN twice, and what changes.
function DecoyTurnOn(): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const [state, setState] = useState<TurnOn>({ step: 'pick' })

  switch (state.step) {
    case 'pick':
      return (
        <WalletPick current={null} onPick={row => setState({ step: 'pin', wallet: { id: row.id, name: row.name } })} />
      )
    case 'pin':
      return <RealPinPad onDone={realPin => setState({ step: 'create', wallet: state.wallet, realPin })} />
    case 'create':
      return (
        <SetPinPad
          key="create"
          setup="create"
          title={t('decoy.create')}
          refusal={t('decoy.sameAsPin')}
          refuses={err => saveRefusalText(t, saveRefusalOf(err))}
          onDone={async pin => {
            await turnOnDecoy(state.wallet.id, state.realPin, pin)
            const fingerprint = await fingerprintOf(state.wallet.id).catch(() => null)
            setState({ step: 'done', wallet: state.wallet, fingerprint })
          }}
        />
      )
    case 'done':
      return (
        <Screen
          scroll
          layout="padded"
          footer={
            <View style={styles.footer}>
              <GradientButton label={t('decoy.done')} onPress={() => navigation.goBack()} />
            </View>
          }>
          <ScreenTitle
            title={t('decoy.onTitle')}
            subtitle={t('decoy.onSubtitle', { wallet: withId(t, state.wallet.name, state.fingerprint) })}
          />
          <View style={styles.facts}>
            <Txt role="body" tone="muted">
              {t('decoy.factBiometrics')}
            </Txt>
            <Txt role="body" tone="muted">
              {t('decoy.factNotifications')}
            </Txt>
            <Txt role="body" tone="muted">
              {t('decoy.factForgot')}
            </Txt>
          </View>
        </Screen>
      )
  }
}

// `name` is the settings row's value, and `label` the same name with the wallet's id for the caption.
type Decoy =
  | { state: 'loading' }
  | { state: 'unreadable' }
  | { state: 'none' }
  | { state: 'on'; name: string; label: string }

async function fingerprintOf(walletId: string): Promise<string | null> {
  return (await loadRegistry()).wallets.find(w => w.id === walletId)?.fingerprint ?? null
}

// A wallet's name in a sentence, followed by its id as the drawer writes it, since two wallets may share
// a name. The key carries the language's own parentheses.
function withId(t: TFunction, name: string, fingerprint: string | null): string {
  return fingerprint === null ? name : t('decoy.walletWithId', { name, id: formatFingerprint(fingerprint) })
}

// The name of the wallet the decoy opens, or the default name when the list no longer names it.
async function decoyWalletName(
  walletId: string,
  fallback: string,
): Promise<{ name: string; fingerprint: string | null }> {
  const entry = (await loadRegistry()).wallets.find(w => w.id === walletId)
  if (!entry) {
    return { name: fallback, fingerprint: null }
  }
  const meta = await loadWalletMeta(entry.fingerprint)
  return { name: resolveWalletDisplay(entry.fingerprint, meta, fallback).name, fingerprint: entry.fingerprint }
}

// The decoy's settings once it is on (D9 to D11). A change that could not be saved comes back here with
// `failed`, and with `refused` when the decoy save refused it, said under the caption until another row
// is pressed.
function DecoySettings(): React.JSX.Element | null {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const params = useRoute<RouteProp<RootStackParamList, 'DecoyPin'>>().params
  const failed = params?.failed
  const [decoy, setDecoy] = useState<Decoy>({ state: 'loading' })
  const [asking, setAsking] = useState<ConfirmRequest | null>(null)
  const [dismissed, setDismissed] = useState<number | undefined>(undefined)
  const latest = useRef(0)

  const read = useCallback(() => {
    const mine = ++latest.current
    ;(async (): Promise<Decoy> => {
      const wallet = await decoyWalletId()
      if (wallet === null) {
        return { state: 'none' }
      }
      const { name, fingerprint } = await decoyWalletName(wallet, t('drawer.walletName')).catch(() => ({
        name: t('drawer.walletName'),
        fingerprint: null,
      }))
      return { state: 'on', name, label: withId(t, name, fingerprint) }
    })().then(
      next => mine === latest.current && setDecoy(next),
      (err: unknown) => {
        console.warn(`decoy not read: ${reason(err)}`)
        if (mine === latest.current) {
          setDecoy({ state: 'unreadable' })
        }
      },
    )
  }, [t])

  useFocusEffect(read)

  // Turned off meanwhile, so there is nothing here to set.
  useEffect(() => {
    if (decoy.state === 'none' && navigation.canGoBack()) {
      navigation.goBack()
    }
  }, [decoy.state, navigation])

  function open(route: 'DecoyWallet' | 'DecoyChangePin') {
    setDismissed(failed)
    navigation.navigate(route)
  }

  function askTurnOff() {
    setDismissed(failed)
    setAsking({
      title: t('decoy.turnOffTitle'),
      body: t('decoy.turnOffBody'),
      confirm: t('decoy.turnOffConfirm'),
      cancel: t('common.cancel'),
      onConfirm: () => navigation.navigate('DecoyTurnOff'),
    })
  }

  if (decoy.state === 'none') {
    return null
  }

  if (decoy.state === 'loading') {
    return (
      <Screen scroll layout="padded" contentStyle={styles.rows}>
        {[0, 1, 2].map(i => (
          <View key={i} style={styles.skelRow}>
            <Skeleton width={ROW_ICON} height={ROW_ICON} borderRadius={radius.full} />
            <Skeleton width={ROW_LABEL} height={font.leading.base} />
          </View>
        ))}
      </Screen>
    )
  }

  if (decoy.state === 'unreadable') {
    return (
      <Screen key="unreadable" scroll layout="padded">
        <ErrorBox message={t('decoy.readFailed')} style={styles.errorAbove} />
        <GradientButton
          label={t('common.retry')}
          variant="secondary"
          onPress={() => {
            setDecoy({ state: 'loading' })
            read()
          }}
        />
      </Screen>
    )
  }

  return (
    <Screen scroll layout="padded" contentStyle={styles.rows}>
      <MenuRow
        bleed
        icon="eye"
        label={t('decoy.walletRow')}
        value={decoy.name}
        onPress={() => open('DecoyWallet')}
      />
      <MenuRow bleed icon="lock" label={t('decoy.changePin')} onPress={() => open('DecoyChangePin')} />
      <MenuRow bleed divider={false} danger icon="eye-off" label={t('decoy.turnOff')} onPress={askTurnOff} />
      <Txt role="caption" tone="muted">
        {t('decoy.manageCaption', { wallet: decoy.label })}
      </Txt>
      <ErrorBox
        message={
          failed !== undefined && failed !== dismissed
            ? (saveRefusalText(t, params?.refused) ?? t('decoy.saveFailed'))
            : null
        }
        style={styles.errorBelow}
      />
      <ConfirmSheet request={asking} onClose={() => setAsking(null)} />
    </Screen>
  )
}

// Another wallet for the decoy (D2 then D4). The same wallet changes nothing and asks nothing.
function DecoyWallet(): React.JSX.Element {
  const navigation = useNavigation<Nav>()
  const [current, setCurrent] = useState<string | null | undefined>(undefined)
  const [picked, setPicked] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    decoyWalletId().then(
      id => alive && setCurrent(id),
      () => alive && setCurrent(null),
    )
    return () => {
      alive = false
    }
  }, [])

  if (current === undefined) {
    return <WalletRowsSkeleton />
  }
  if (picked === null) {
    return (
      <WalletPick
        current={current}
        onPick={row => (row.id === current ? navigation.goBack() : setPicked(row.id))}
      />
    )
  }
  return (
    <RealPinPad
      onDone={realPin => {
        changeDecoyWallet(picked, realPin).then(
          () => navigation.goBack(),
          (err: unknown) => {
            console.warn(`decoy wallet not changed: ${reason(err)}`)
            navigation.popTo('DecoyPin', { failed: Date.now(), refused: saveRefusalOf(err) })
          },
        )
      }}
    />
  )
}

// A new decoy PIN (D4 then D5).
function DecoyChangePin(): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const [realPin, setRealPin] = useState<string | null>(null)

  if (realPin === null) {
    return <RealPinPad onDone={setRealPin} />
  }
  return (
    <SetPinPad
      key="create"
      setup="create"
      title={t('decoy.create')}
      refusal={t('decoy.sameAsPin')}
      onDone={async pin => {
        try {
          await changeDecoyPin(pin, realPin)
        } catch (err) {
          if (isPinsMustDiffer(err)) {
            throw err
          }
          console.warn(`decoy pin not changed: ${reason(err)}`)
          navigation.popTo('DecoyPin', { failed: Date.now() })
          return
        }
        navigation.goBack()
      }}
    />
  )
}

// Turning the decoy off, after the question on its settings (D10) and the real PIN.
function DecoyTurnOff(): React.JSX.Element {
  const navigation = useNavigation<Nav>()
  return (
    <RealPinPad
      onDone={realPin => {
        turnOffDecoy(realPin).then(
          () => navigation.popTo('PinSettings'),
          (err: unknown) => {
            console.warn(`decoy not turned off: ${reason(err)}`)
            navigation.popTo('DecoyPin', { failed: Date.now() })
          },
        )
      }}
    />
  )
}

export const DecoyPinScreen = fullSessionOnly(DecoySettings)
export const DecoyTurnOnScreen = fullSessionOnly(DecoyTurnOn)
export const DecoyWalletScreen = fullSessionOnly(DecoyWallet)
export const DecoyChangePinScreen = fullSessionOnly(DecoyChangePin)
export const DecoyTurnOffScreen = fullSessionOnly(DecoyTurnOff)

const styles = StyleSheet.create({
  // The list keeps a card's gap under its last card, which with this makes space.lg.
  pickHint: {
    marginTop: space.lg - space.sm,
  },
  addRow: {
    marginTop: space.md,
  },
  footer: stackedFooter,
  facts: {
    gap: space.md,
  },
  // A row's own 16 of padding makes up the 24 under the header, as on the PIN settings.
  rows: {
    paddingTop: rhythm.headerToContent - space.lg,
  },
  skelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingVertical: space.lg,
  },
  errorAbove: {
    marginBottom: space.md,
  },
  errorBelow: {
    marginTop: space.md,
  },
})
