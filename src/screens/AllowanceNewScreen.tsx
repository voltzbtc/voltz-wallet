import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Clipboard from '@react-native-clipboard/clipboard'
import { useTranslation } from 'react-i18next'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Field } from '../components/Field'
import { Touch } from '../components/Touch'
import { TabIcon } from '../components/TabIcon'
import { Txt } from '../components/Txt'
import { ErrorBox } from '../components/ErrorBox'
import { FigureRow } from '../components/FigureRow'
import { GradientButton } from '../components/GradientButton'
import { SegmentedControl } from '../components/SegmentedControl'
import { space, stackedFooter } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import type { RootStackParamList } from '../navigation/RootNavigator'
import {
  ALLOWANCE_TOKEN,
  DEFAULT_VALIDITY,
  VALIDITY_CHIPS,
  expiryFor,
  formState,
  type FieldError,
  type OwnAddressRead,
  type ValidityChip,
} from '../wallet/allowance'
import { draftToParam } from '../wallet/allowanceFormat'
import { onWalletReady } from '../wallet/allowanceRead'
import { exitHoldOnSigner } from '../wallet/exitHold'
import { formatDate } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { sparkOwnAllowanceAddresses } from '../wallet/spark'
import { PRIMARY_ID } from '../wallet/seed'
import { getActiveWalletId } from '../wallet/walletRegistry'

type Nav = NativeStackNavigationProp<RootStackParamList>

/**
 * T3, a new authorization: who will charge, a private name, the total, the per-charge limit and how long
 * it lasts. Revisar opens the review only once the wallet's own two addresses have been read, so an own
 * address is refused here; a read that never answers speaks of the connection, never of a wrong address
 * (trap 26). Nothing is sent from this screen.
 */
export function AllowanceNewScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  const navigation = useNavigation<Nav>()
  const route = useRoute<RouteProp<RootStackParamList, 'AllowanceNew'>>()
  const [walletId, setWalletId] = useState<string | null>(null)
  const [own, setOwn] = useState<OwnAddressRead>('inFlight')
  const [who, setWho] = useState('')
  const [name, setName] = useState('')
  const [total, setTotal] = useState('')
  const [perCharge, setPerCharge] = useState<string | null>(null)
  const [chip, setChip] = useState<ValidityChip>(DEFAULT_VALIDITY)
  const [exitHeld, setExitHeld] = useState(false)
  const alive = useRef(true)
  const ownSeq = useRef(0)
  const ownRef = useRef<OwnAddressRead>('inFlight')
  const walletSeq = useRef(0)
  const opening = useRef(false)

  // A registry that cannot be read names no wallet, and in a decoy session the primary is not this
  // session's, so the failure holds Revisar as `walletUnread` instead of falling back to PRIMARY_ID
  // (I15). Only the latest ask may answer.
  const resolveWallet = useCallback(() => {
    const mine = ++walletSeq.current
    getActiveWalletId().then(
      id => {
        if (alive.current && mine === walletSeq.current) {
          setWalletId(id ?? PRIMARY_ID)
        }
      },
      () => {
        if (alive.current && mine === walletSeq.current) {
          ownRef.current = 'walletUnread'
          setOwn('walletUnread')
        }
      },
    )
  }, [])

  useEffect(() => {
    alive.current = true
    resolveWallet()
    return () => {
      alive.current = false
    }
  }, [resolveWallet])

  // An unread registry is asked again when a wallet connects or syncs, so the hold lifts without leaving
  // the form.
  useEffect(() => {
    if (own !== 'walletUnread') {
      return
    }
    return onWalletReady(resolveWallet)
  }, [own, resolveWallet])

  const readOwn = useCallback((wallet: string) => {
    const seq = ++ownSeq.current
    ownRef.current = 'inFlight'
    setOwn('inFlight')
    sparkOwnAllowanceAddresses(wallet).then(answer => {
      if (alive.current && seq === ownSeq.current) {
        ownRef.current = answer
        setOwn(answer)
      }
    })
  }, [])

  // A read that did not answer is made again when the wallet can answer, so a form opened while the
  // wallet connects is not left on the connection message.
  useEffect(() => {
    if (walletId === null) {
      return
    }
    readOwn(walletId)
    return onWalletReady(() => {
      const current = ownRef.current
      if (typeof current !== 'string' && current.kind !== 'read') {
        readOwn(walletId)
      }
    })
  }, [walletId, readOwn])

  const scanned = route.params?.scanned
  const picked = route.params?.picked
  useEffect(() => {
    if (scanned) {
      setWho(scanned)
    }
  }, [scanned, picked])

  const paste = async () => {
    // An empty read, as iOS gives behind its paste prompt, is nothing to do (trap 14).
    const text = (await Clipboard.getString().catch(() => '')).trim()
    if (text.length > 0 && alive.current) {
      setWho(text)
    }
  }

  const form = { who, name, total, perCharge, chip }
  const now = Date.now()
  const state = formState(form, own, now, exitHeld)
  const errorOf = (error: FieldError | undefined, text: string | null) =>
    error && text !== null && text.trim().length > 0 ? t(error.key, { count: error.count }) : undefined

  const review = async () => {
    if (walletId === null || opening.current) {
      return
    }
    const ready = formState(form, own, Date.now(), exitHeld).draft
    if (!ready) {
      return
    }
    opening.current = true
    try {
      // An unreadable exit record holds the wallet as an exit does.
      const hold = await exitHoldOnSigner(walletId).catch(() => 'unread' as const)
      if (!alive.current) {
        return
      }
      if (hold !== 'none') {
        setExitHeld(true)
        return
      }
      navigation.navigate('AllowanceReview', { draft: draftToParam(ready) })
    } finally {
      opening.current = false
    }
  }

  const prefs = deviceDateTimePrefs()
  const until = formatDate(Number(expiryFor(chip, now)), prefs)
  const unit = <Txt role="body" tone="muted">{ALLOWANCE_TOKEN.ticker}</Txt>

  return (
    <Screen
      scroll
      keyboard
      layout="padded"
      footer={
        <View style={styles.footer}>
          {state.notice !== null && (
            <FooterAnswer>
              <ErrorBox message={t(state.notice)} />
            </FooterAnswer>
          )}
          <GradientButton label={t('allowance.form.review')} onPress={review} disabled={state.draft === null} />
        </View>
      }
    >
      <ScreenTitle title={t('allowance.form.title')} />
      <View style={styles.body}>
        <Field
          label={t('allowance.form.who')}
          hint={t('allowance.form.whoHint')}
          value={who}
          onChangeText={setWho}
          autoCapitalize="none"
          autoCorrect={false}
          multiline
          submitBehavior="blurAndSubmit"
          ltr
          error={errorOf(state.errors.who, who)}
          trailing={
            <View style={styles.actions}>
              <Touch onPress={paste} feedback="surface" label={t('allowance.form.paste')}>
                <TabIcon name="paste" color={colors.textSecondary} size={20} strokeWidth={2} />
              </Touch>
              <Touch
                onPress={() => navigation.navigate('Scan', { mode: 'spark' })}
                feedback="surface"
                label={t('allowance.form.scan')}
              >
                <TabIcon name="scan" color={colors.textSecondary} size={20} strokeWidth={2} />
              </Touch>
            </View>
          }
        />
        <View style={styles.group}>
          <Field
            label={t('allowance.form.name')}
            placeholder={t('allowance.form.nameHint')}
            value={name}
            onChangeText={setName}
          />
          <Txt role="caption" tone="muted">
            {t('allowance.form.nameNote')}
          </Txt>
        </View>
        <Field
          label={t('allowance.form.total')}
          value={total}
          onChangeText={setTotal}
          keyboardType="decimal-pad"
          trailing={unit}
          error={errorOf(state.errors.total, total)}
        />
        {perCharge === null ? (
          <FigureRow label={t('allowance.form.perCharge')}>
            <View style={styles.same}>
              <Txt role="bodyStrong">{t('allowance.form.perSame')}</Txt>
              <Touch onPress={() => setPerCharge(total)} label={t('allowance.form.change')}>
                <Txt role="labelStrong" tone="accent">
                  {t('allowance.form.change')}
                </Txt>
              </Touch>
            </View>
          </FigureRow>
        ) : (
          <Field
            label={t('allowance.form.perCharge')}
            value={perCharge}
            onChangeText={setPerCharge}
            keyboardType="decimal-pad"
            trailing={unit}
            error={errorOf(state.errors.perCharge, perCharge)}
          />
        )}
        <View style={styles.group}>
          <Txt role="labelStrong">{t('allowance.form.until')}</Txt>
          <SegmentedControl
            options={VALIDITY_CHIPS.map(value => ({ value, label: t(`allowance.form.${value}`) }))}
            value={chip}
            onChange={setChip}
          />
          <Txt role="caption" tone="muted">
            {t('allowance.form.untilDate', { date: until })}
          </Txt>
        </View>
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(() => ({
  body: { gap: space.lg },
  group: { gap: space.sm },
  actions: { flexDirection: 'row', gap: space.sm },
  same: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  // Screen's footer spans the screen's width, so the footer pads its own action.
  footer: stackedFooter,
}))
