import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { loadRegistry } from '../wallet/walletRegistry'
import { loadWalletMeta } from '../wallet/walletMeta'
import { resolveWalletDisplay } from '../wallet/walletIdentity'
import { decoyWalletId } from '../wallet/pin'
import { changeDecoyPin, changeDecoyWallet, turnOffDecoy, turnOnDecoy } from '../wallet/decoy'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { fullSessionOnly } from '../navigation/fullSessionOnly'
import { useAnnounced } from '../hooks/useAnnounced'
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
import { font, radius, rhythm, space } from '../theme'

// The decoy PIN's screens, all in the full session (fullSessionOnly): turning it on, the settings once it
// is on, and the steps each setting takes. Every change asks the real PIN on the keypad first, and
// wallet/decoy.ts checks it again before it writes.

type Nav = NativeStackNavigationProp<RootStackParamList>

const reason = (err: unknown): string => (err as Error)?.message ?? String(err)

// Read by name, which survives any transpilation of the class (wallet/pin.ts, PinsMustDiffer).
export const isPinsMustDiffer = (err: unknown): boolean => (err as Error | null)?.name === 'PinsMustDiffer'

// The size of a MenuRow's mark, and about what its label takes, as on the PIN settings.
const ROW_ICON = 22
const ROW_LABEL = 150

// The keypad that sets a PIN. A PIN the rules refuse for being the other PIN starts the keypad over with
// `refusal` said above it, rather than offer Try again on a PIN that can never be saved; any other
// rejection is a write that failed, which the keypad itself says.
export function SetPinPad({
  setup,
  refusal,
  onDone,
}: {
  setup: 'create' | 'change'
  refusal: string
  onDone: (pin: string) => Promise<void>
}): React.JSX.Element {
  const [round, setRound] = useState(0)
  const [refused, setRefused] = useState<string | null>(null)
  useAnnounced(refused)
  return (
    <View style={styles.pad}>
      {refused !== null && (
        <Txt role="caption" tone="danger" accessibilityRole="alert" style={styles.refused}>
          {refused}
        </Txt>
      )}
      <PinScreen
        key={round}
        mode="set"
        setup={setup}
        onDone={async pin => {
          try {
            await onDone(pin)
          } catch (err) {
            if (!isPinsMustDiffer(err)) {
              throw err
            }
            setRefused(refusal)
            setRound(n => n + 1)
          }
        }}
      />
    </View>
  )
}

// The wallets to choose the decoy's from (D2), as cards like the Wallets screen's, or, with one wallet,
// the way to add a second (D3). `current` marks the decoy's wallet when it is being changed.
function WalletPick({ current, onPick }: { current: string | null; onPick: (row: WalletRow) => void }) {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const [rows, setRows] = useState<WalletRow[] | 'loading' | 'failed'>('loading')
  // Only the latest read lands, so a slow one from an earlier focus never draws over a newer list.
  const latest = useRef(0)

  const read = useCallback(() => {
    const mine = ++latest.current
    ;(async () => {
      const reg = await loadRegistry()
      return Promise.all(
        reg.wallets.map(async w => {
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

  if (rows.length < 2) {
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
        rows={rows}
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
  | { step: 'done'; wallet: Picked }

// Turning the decoy on (D2 to D7): the wallet, the real PIN, the decoy PIN twice, and what changes.
function DecoyTurnOn(): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const [state, setState] = useState<TurnOn>({ step: 'pick' })

  switch (state.step) {
    case 'pick':
      return <WalletPick current={null} onPick={row => setState({ step: 'pin', wallet: { id: row.id, name: row.name } })} />
    case 'pin':
      return <RealPinPad onDone={realPin => setState({ step: 'create', wallet: state.wallet, realPin })} />
    case 'create':
      return (
        <SetPinPad
          key="create"
          setup="create"
          refusal={t('decoy.sameAsPin')}
          onDone={async pin => {
            await turnOnDecoy(state.wallet.id, state.realPin, pin)
            setState({ step: 'done', wallet: state.wallet })
          }}
        />
      )
    case 'done':
      return (
        <Screen
          layout="padded"
          footer={<GradientButton label={t('decoy.done')} onPress={() => navigation.goBack()} />}>
          <ScreenTitle title={t('decoy.onTitle')} subtitle={t('decoy.onSubtitle', { wallet: state.wallet.name })} />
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

type Decoy = { state: 'loading' } | { state: 'unreadable' } | { state: 'none' } | { state: 'on'; name: string }

// The name of the wallet the decoy opens, or the default name when the list no longer names it.
async function decoyWalletName(walletId: string, fallback: string): Promise<string> {
  const entry = (await loadRegistry()).wallets.find(w => w.id === walletId)
  if (!entry) {
    return fallback
  }
  return resolveWalletDisplay(entry.fingerprint, await loadWalletMeta(entry.fingerprint), fallback).name
}

// The decoy's settings once it is on (D9 to D11). A change that could not be saved comes back here with
// `failed`, said under the caption until another row is pressed.
function DecoySettings(): React.JSX.Element | null {
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const failed = useRoute<RouteProp<RootStackParamList, 'DecoyPin'>>().params?.failed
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
      const name = await decoyWalletName(wallet, t('drawer.walletName')).catch(() => t('drawer.walletName'))
      return { state: 'on', name }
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
      <Screen layout="padded" contentStyle={styles.rows}>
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
      <Screen layout="padded">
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
        {t('decoy.manageCaption', { wallet: decoy.name })}
      </Txt>
      <ErrorBox message={failed !== undefined && failed !== dismissed ? t('decoy.saveFailed') : null} style={styles.errorBelow} />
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
            navigation.popTo('DecoyPin', { failed: Date.now() })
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
  pad: {
    flex: 1,
  },
  // Above the keypad's own title, in its gutter.
  refused: {
    textAlign: 'center',
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
  },
  // The list keeps a card's gap under its last card, which with this makes space.lg.
  pickHint: {
    marginTop: space.lg - space.sm,
  },
  addRow: {
    marginTop: space.md,
  },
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
