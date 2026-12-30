import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { Row } from '../components/Row'
import { MenuRow } from '../components/MenuRow'
import { Notice } from '../components/Notice'
import { TabIcon, type TabIconName } from '../components/TabIcon'
import { Txt } from '../components/Txt'
import { GradientButton } from '../components/GradientButton'
import { ErrorBox } from '../components/ErrorBox'
import { Field } from '../components/Field'
import { SectionLabel } from '../components/SectionLabel'
import { Skeleton } from '../components/Skeleton'
import { Toggle } from '../components/Toggle'
import { font, radius, rhythm, space, stackedFooter, touch } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { useAccent } from '../wallet/dollarMode'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { resolveDefaultFiat } from '../wallet/deviceLocale'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'
import { ChargeModeHeldByExit, startChargeMode } from '../wallet/merchantMode'
import { exitHoldOnSigner, type SendHold } from '../wallet/exitHold'
import { canPickPrinter, counterHasReceipts, pickPrinter } from '../wallet/receiptOut'
import {
  loadReceiptPrefs,
  saveReceiptPrefs,
  SHOP_LINE_MAX,
  SHOP_NAME_MAX,
  type PickedPrinter,
  type ReceiptPrefs,
} from '../wallet/settings'

// The platform switch's own size, so the row keeps its shape when the setting is read.
const SWITCH_WIDTH = 51
const SWITCH_HEIGHT = 31

// The active wallet's exit, as startChargeMode asks it. A read that fails or never answers is 'unread',
// which holds the start as an exit does and is never shown as one.
const readHold = (): Promise<SendHold> =>
  getActiveWalletId()
    .then(id => exitHoldOnSigner(id ?? PRIMARY_ID))
    .catch((): SendHold => 'unread')

const LANDED = Promise.resolve(true)

const AT_START = { start: 0, end: 0 }

// What the owner types for the top of the receipt.
const TYPED = ['shopName', 'shopLine'] as const
type Typed = (typeof TYPED)[number]

// The owner's receipt settings of the active wallet, as the file holds them and as the card draws them.
// Null until they are read, a read the platform refused included, since a switch drawn off before that
// would say the phone's screens are closed when the file has them open.
function useReceiptSettings() {
  const [stored, setStored] = useState<(ReceiptPrefs & { walletId: string }) | null>(null)
  const [typed, setTyped] = useState<Record<Typed, string>>({ shopName: '', shopLine: '' })
  const [phoneScreens, setPhoneScreens] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [printer, setPrinter] = useState<PickedPrinter | null>(null)
  const [savingPrinter, setSavingPrinter] = useState(false)
  const [notSaved, setNotSaved] = useState(false)
  const alive = useRef(true)
  // Whether every write so far landed, for Start to wait on. A failure is answered once, to whoever
  // waited on it, and does not hold the next Start.
  const writes = useRef<Promise<boolean>>(LANDED)

  useEffect(() => {
    alive.current = true
    getActiveWalletId()
      .then(async id => {
        const walletId = id ?? PRIMARY_ID
        const read = await loadReceiptPrefs(walletId, 'rejects')
        if (alive.current) {
          setStored({ ...read, walletId })
          setTyped({ shopName: read.shopName ?? '', shopLine: read.shopLine ?? '' })
          setPhoneScreens(read.phoneScreens)
          setPrinter(read.printer)
        }
      })
      .catch((err: unknown) => console.warn(`receipt settings not read: ${(err as Error)?.name ?? 'unknown'}`))
    return () => {
      alive.current = false
    }
  }, [])

  function save(change: Partial<ReceiptPrefs>): Promise<boolean> {
    if (stored === null) {
      return LANDED
    }
    setNotSaved(false)
    const write = saveReceiptPrefs(stored.walletId, change).then(
      () => {
        setStored(current => current && { ...current, ...change })
        return true
      },
      (err: unknown) => {
        console.warn(`receipt settings not saved: ${(err as Error)?.name ?? 'unknown'}`)
        setNotSaved(true)
        return false
      },
    )
    const all = Promise.all([writes.current, write]).then(([before, now]) => before && now)
    writes.current = all
    all.then(() => {
      if (writes.current === all) {
        writes.current = LANDED
      }
    })
    return write
  }

  // Each field that reads other than the file does, so one a failed write left behind goes with the next.
  const saveTyped = (): void => {
    const changed = TYPED.filter(key => stored !== null && typed[key] !== (stored[key] ?? ''))
    if (changed.length > 0) {
      save(Object.fromEntries(changed.map(key => [key, typed[key]])))
    }
  }
  // Text typed and left by the back gesture never loses focus first, so leaving the screen writes it.
  const leave = useRef(saveTyped)
  leave.current = saveTyped
  useEffect(() => () => leave.current(), [])

  // As the switch below, a printer the file refused goes back to the one the counter would print on.
  async function keepPrinter(next: PickedPrinter | null): Promise<void> {
    setPrinter(next)
    setSavingPrinter(true)
    if (!(await save({ printer: next }))) {
      setPrinter(printer)
    }
    setSavingPrinter(false)
  }

  return {
    loaded: stored !== null,
    typed,
    type: (key: Typed, text: string): void => setTyped(current => ({ ...current, [key]: text })),
    saveTyped,
    phoneScreens,
    switching,
    // A switch the file refused goes back to what the file holds, which is what the counter would get.
    async switchPhoneScreens(on: boolean): Promise<void> {
      setPhoneScreens(on)
      setSwitching(true)
      if (!(await save({ phoneScreens: on }))) {
        setPhoneScreens(!on)
      }
      setSwitching(false)
    },
    printer,
    savingPrinter,
    // A list closed without a choice leaves the printer as it was, and so does one that answers after the
    // screen is gone, since the mode may have started on the settings of before.
    async choosePrinter(): Promise<void> {
      try {
        const picked = await pickPrinter(printer)
        if (picked !== null && alive.current) {
          await keepPrinter(picked)
        }
      } catch (err) {
        console.warn(`printers not listed: ${(err as Error | null)?.name ?? 'unknown'}`)
      }
    },
    removePrinter: (): Promise<void> => keepPrinter(null),
    notSaved,
    // Everything on the card, written. False when some of it was not, so the mode never starts on
    // settings other than the ones the owner sees.
    settled(): Promise<boolean> {
      saveTyped()
      return writes.current
    },
  }
}

// One line the owner types for the top of the receipt. Android scrolls a text longer than its line to the caret,
// which stays where typing left it, and iOS goes back to the start by itself. So the caret is held at the start at
// rest. A touch reports where it put the caret before the focus, and a hold still on by then moves it back.
function ReceiptField({ onLeave, ...props }: React.ComponentProps<typeof Field> & { onLeave: () => void }) {
  const { t } = useTranslation()
  const [atRest, setAtRest] = useState(true)
  return (
    <Field
      {...props}
      selection={Platform.OS === 'android' && atRest ? AT_START : undefined}
      onSelectionChange={() => setAtRest(false)}
      onFocus={() => setAtRest(false)}
      onBlur={() => {
        setAtRest(true)
        onLeave()
      }}
      placeholder={t('merchant.shopNameOptional')}
      autoCapitalize="words"
      autoCorrect={false}
      returnKeyType="done"
    />
  )
}

// What turning charge mode on means, read before the phone is handed over, and its one way on. Once
// the mode starts, App takes the navigator down for the charge screen (App.tsx, onChargeModeChanged),
// so this screen never sees its own success.
export function MerchantIntroScreen(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { accent } = useAccent()
  const styles = useStyles()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const [currency, setCurrency] = useState<string>(() => resolveDefaultFiat(i18n.language))
  // Null while the wallet's exit is read; only 'none' lets the start through.
  const [hold, setHold] = useState<SendHold | null>(null)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState(false)
  const receipts = useReceiptSettings()

  useEffect(() => {
    let live = true
    resolveDisplayCurrency(i18n.language)
      .then(cur => live && setCurrency(cur))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [i18n.language])

  useFocusEffect(
    useCallback(() => {
      let live = true
      readHold().then(answer => live && setHold(answer))
      return () => {
        live = false
      }
    }, []),
  )

  async function start(): Promise<void> {
    setStarting(true)
    setFailed(false)
    if (!(await receipts.settled())) {
      setStarting(false)
      return
    }
    try {
      await startChargeMode((await getActiveWalletId()) ?? PRIMARY_ID)
    } catch (err) {
      if (err instanceof ChargeModeHeldByExit) {
        // The refusal does not say whether an exit is alive or its plan unread, so the notice reads again.
        setHold(await readHold())
      } else {
        console.warn(`charge mode not started: ${(err as Error)?.message ?? String(err)}`)
        setFailed(true)
      }
      setStarting(false)
    }
  }

  const facts: { icon: TabIconName; text: string }[] = [
    { icon: 'currency', text: t('merchant.introCan', { currency }) },
    { icon: 'eye-off', text: t('merchant.introCannot') },
    { icon: 'lock', text: t('merchant.introExit') },
  ]

  const held = hold === 'exit' || hold === 'unread'

  return (
    <Screen
      scroll
      keyboard={counterHasReceipts()}
      layout="padded"
      measure="step"
      footer={
        <View style={styles.footer}>
          {(held || receipts.notSaved || failed) && (
            <FooterAnswer>
              <View style={styles.answers}>
                {/* A setting that was not written holds Start as a start that failed does, so both answer over it. */}
                {receipts.notSaved && <ErrorBox message={t('street.writeFailed')} />}
                {failed && <ErrorBox message={t('merchant.startFailed')} />}
                {held && (
                  <Notice>
                    <Txt role="caption">{t(hold === 'exit' ? 'merchant.exitHeld' : 'merchant.exitUnknown')}</Txt>
                  </Notice>
                )}
              </View>
            </FooterAnswer>
          )}
          {!held && (
            <GradientButton label={t('merchant.start')} disabled={hold !== 'none'} loading={starting} onPress={start} />
          )}
        </View>
      }>
      <ScreenTitle title={t('merchant.introTitle')} subtitle={t('merchant.introBody')} />
      <Card padding="inset">
        {facts.map((fact, i) => (
          <Row key={fact.icon} pad="default" gap="md" divider={i < facts.length - 1}>
            <TabIcon name={fact.icon} color={accent} size={20} />
            <Txt role="body" style={styles.factText}>
              {fact.text}
            </Txt>
          </Row>
        ))}
      </Card>
      <Txt role="caption" tone="muted" style={styles.tip}>
        {t(Platform.OS === 'ios' ? 'merchant.introPinIos' : 'merchant.introPinAndroid')}
      </Txt>
      <SectionLabel style={styles.receiptsLabel}>{t('merchant.receipts')}</SectionLabel>
      <View style={styles.receipts}>
        {/* For the owner, before the phone is handed over: the counter has neither the camera nor the history. */}
        <Card padding="inset">
          <MenuRow
            icon="scan"
            label={t('receiptCheck.row')}
            onPress={() => navigation.navigate('Scan', { mode: 'receipt' })}
            divider={false}
          />
        </Card>
        {counterHasReceipts() && (
          <Card gap="lg">
            {receipts.loaded ? (
              <>
                <ReceiptField
                  label={t('merchant.shopName')}
                  value={receipts.typed.shopName}
                  onChangeText={text => receipts.type('shopName', text)}
                  onLeave={receipts.saveTyped}
                  maxLength={SHOP_NAME_MAX}
                />
                <ReceiptField
                  label={t('merchant.shopLine')}
                  value={receipts.typed.shopLine}
                  onChangeText={text => receipts.type('shopLine', text)}
                  onLeave={receipts.saveTyped}
                  maxLength={SHOP_LINE_MAX}
                />
              </>
            ) : (
              TYPED.map(key => (
                <View key={key} style={styles.fieldSkeleton}>
                  <Skeleton width="60%" height={font.leading.sm} />
                  <Skeleton height={touch.selector} borderRadius={radius.lg} />
                </View>
              ))
            )}
            <View style={styles.phoneScreens}>
              <Row gap="md">
                <Txt role="body" wholeWords unspacedWraps style={styles.factText}>
                  {t('merchant.phoneScreens')}
                </Txt>
                {receipts.loaded ? (
                  <Toggle
                    value={receipts.phoneScreens}
                    onValueChange={receipts.switchPhoneScreens}
                    disabled={receipts.switching}
                    accessibilityLabel={t('merchant.phoneScreens')}
                  />
                ) : (
                  <Skeleton width={SWITCH_WIDTH} height={SWITCH_HEIGHT} borderRadius={radius.full} />
                )}
              </Row>
              <Txt role="caption" tone="muted">
                {t(Platform.OS === 'ios' ? 'merchant.phoneScreensIos' : 'merchant.phoneScreensAndroid')}
              </Txt>
            </View>
            {canPickPrinter() && (
              <View style={styles.printer}>
                {receipts.loaded ? (
                  <MenuRow
                    label={t('merchant.printer')}
                    value={receipts.printer?.name ?? t('merchant.choosePrinter')}
                    onPress={receipts.choosePrinter}
                    disabled={receipts.savingPrinter}
                    divider={receipts.printer !== null}
                  />
                ) : (
                  <MenuRow
                    label={t('merchant.printer')}
                    right={<Skeleton width="40%" height={font.leading.base} />}
                    divider={false}
                  />
                )}
                {receipts.printer !== null && (
                  <MenuRow
                    danger
                    label={t('merchant.removePrinter')}
                    onPress={receipts.removePrinter}
                    disabled={receipts.savingPrinter}
                    right={null}
                    divider={false}
                  />
                )}
              </View>
            )}
          </Card>
        )}
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  factText: {
    flex: 1,
    color: colors.text,
  },
  tip: {
    marginTop: space.sm,
  },
  receiptsLabel: {
    marginTop: rhythm.section,
    marginBottom: rhythm.sectionLabelToList,
  },
  receipts: {
    gap: space.lg,
  },
  fieldSkeleton: {
    gap: space.sm,
  },
  phoneScreens: {
    gap: space.sm,
  },
  // The rows bring their own space above and below, in place of the card's.
  printer: {
    marginVertical: -space.lg,
  },
  footer: stackedFooter,
  answers: {
    gap: space.md,
  },
}))
