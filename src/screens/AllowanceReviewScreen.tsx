import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { FigureRow } from '../components/FigureRow'
import { Toggle } from '../components/Toggle'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { ErrorBox } from '../components/ErrorBox'
import { Notice } from '../components/Notice'
import { ChunkedAddress } from '../components/ChunkedAddress'
import { GradientButton } from '../components/GradientButton'
import { TabIcon } from '../components/TabIcon'
import { dividerBottom, space, stackedFooter } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import { StreetCaption, streetOptionsFor, useStreetAsk } from '../hooks/useStreetReview'
import { STREET_NOT_AUTHORIZED, useStreetBiometry } from '../hooks/useStreetBiometry'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { holdName } from '../i18n/direction'
import type { RootStackParamList } from '../navigation/RootNavigator'
import {
  CREATE_REREADS,
  CREATE_REREAD_SPACING_MS,
  afterCreate,
  afterReread,
  afterTopUp,
  balanceCovers,
  createdBy,
  doneBodyKey,
  reviewKey,
  reviewLineKey,
  shortAddress,
  startAuthorize,
  ALLOWANCE_TOKEN,
  topUpOffer,
  transferWithin,
  type Account2Answer,
  type AllowanceBalance,
  type CreateAnswer,
  type ListedAllowances,
  type MoveSource,
  type ReviewRun,
} from '../wallet/allowance'
import { draftFromParam, usdbFigure, viewToParam } from '../wallet/allowanceFormat'
import { onWalletReady } from '../wallet/allowanceRead'
import { setAllowanceName } from '../wallet/allowanceStore'
import { formatDate } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  requireConnected,
  sparkAddToAllowance,
  sparkAllowanceBalance,
  sparkCreateAllowance,
  sparkGetWalletInfo,
  sparkListGranted,
  sparkStreetCheckAllowance,
  sparkSyncState,
} from '../wallet/spark'
import { PRIMARY_ID } from '../wallet/seed'
import { getActiveWalletId } from '../wallet/walletRegistry'

type Nav = NativeStackNavigationProp<RootStackParamList>

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

// A promise's answer, or `null` once ALLOWANCE_SYNC_WAIT_MS passes without one.
function within<T>(promise: Promise<T>): Promise<{ value: T } | { error: unknown } | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ALLOWANCE_SYNC_WAIT_MS)
    promise.then(
      value => {
        clearTimeout(timer)
        resolve({ value })
      },
      (error: unknown) => {
        clearTimeout(timer)
        resolve({ error })
      },
    )
  })
}

// The main account's USDB, where a top-up comes from, read only while `walletId` is the connected wallet
// at both ends of the read, so a switch never offers a gap from another wallet's dollars (I22).
async function mainOf(walletId: string): Promise<MoveSource> {
  requireConnected(walletId)
  const info = await sparkGetWalletInfo()
  requireConnected(walletId)
  const held = info.tokens.find(token => token.identifier === ALLOWANCE_TOKEN.identifier)
  return { units: BigInt(held?.balanceBaseUnits ?? 0), sync: info.sync }
}

// The granted list as createdBy takes it, or null when it failed or never answered.
async function listed(walletId: string): Promise<ListedAllowances | null> {
  const read = await within(sparkListGranted(walletId))
  return read !== null && 'value' in read ? read.value : null
}

/**
 * T4, the review of a new authorization and its one Autorizar. The line on how the total can go always
 * shows (I3). The press asks the street protection once, creates, and only then adds to the balance for
 * charges when the toggle is on; a refused create starts no add, and a create that never answered is
 * looked for in the list, never sent again (D-b).
 */
export function AllowanceReviewScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  const navigation = useNavigation<Nav>()
  const route = useRoute<RouteProp<RootStackParamList, 'AllowanceReview'>>()
  const [draft] = useState(() => draftFromParam(route.params.draft))
  const [walletId, setWalletId] = useState<string | null>(null)
  const [balance, setBalance] = useState<Account2Answer<AllowanceBalance> | 'inFlight'>('inFlight')
  // The main account's USDB, where a top-up comes from.
  const [main, setMain] = useState<MoveSource>('inFlight')
  const mainRef = useRef<MoveSource>('inFlight')
  const mainSeq = useRef(0)
  const [topUpOn, setTopUpOn] = useState(true)
  const [run, setRun] = useState<ReviewRun>({ step: 'idle' })
  // Whether the balance for charges, as read when the run started, held the total. The read is taken once
  // and a tap waits for it, so this is the latest proven figure; the only change the screen can prove
  // after the tap is its own completed add.
  const [coveredAtTap, setCoveredAtTap] = useState(false)
  // Set by Convert, so the return from it reads the main account again rather than keep a zero it may
  // have changed.
  const convertedAway = useRef(false)
  const [streetRefused, setStreetRefused] = useState(false)
  const runRef = useRef<ReviewRun>({ step: 'idle' })
  // When the read that brought the created view started, the create's send or the list re-read that found
  // it, so T5 dates those figures rather than calling them never read when its own first read fails.
  const createdReadAt = useRef<number | null>(null)
  const busy = useRef(false)
  const alive = useRef(true)
  const streetBiometry = useStreetBiometry()

  const move = useCallback((next: ReviewRun) => {
    runRef.current = next
    if (alive.current) {
      setRun(next)
    }
  }, [])

  // Capped like the other reads, so a main account that never answers stops holding Autorizar and the
  // create goes alone. Only the latest read may answer.
  const readMain = useCallback((wallet: string) => {
    const mine = ++mainSeq.current
    within(mainOf(wallet)).then(read => {
      if (!alive.current || mine !== mainSeq.current) {
        return
      }
      const next: MoveSource = read !== null && 'value' in read ? read.value : 'failed'
      mainRef.current = next
      setMain(next)
    })
  }, [])

  useEffect(() => {
    alive.current = true
    // A registry that cannot be read names no wallet, and in a decoy session the primary is not this
    // session's, so the failure holds Autorizar instead of falling back to PRIMARY_ID (I15).
    getActiveWalletId().then(
      id => {
        const wallet = id ?? PRIMARY_ID
        if (!alive.current) {
          return
        }
        setWalletId(wallet)
        sparkAllowanceBalance(wallet).then(answer => {
          if (alive.current) {
            setBalance(answer)
          }
        })
        readMain(wallet)
      },
      (cause: unknown) => {
        if (alive.current) {
          setBalance({ kind: 'failed', cause })
          move({ step: 'refused', key: 'allowance.err.notReady' })
        }
      },
    )
    return () => {
      alive.current = false
    }
  }, [move, readMain])

  // A main account read before its first sync, or one that failed, is read again when the wallet can
  // answer, so the top-up is not hidden for the whole screen. A re-read keeps the figure on screen until
  // it answers.
  useEffect(() => {
    if (walletId === null) {
      return
    }
    return onWalletReady(() => {
      const current = mainRef.current
      if (current === 'failed' || (current !== 'inFlight' && current.sync !== 'synced')) {
        readMain(walletId)
      }
    })
  }, [walletId, readMain])

  // "Wait for the sync" leaves with the sync it waited for. Nothing was sent, so Autorizar answers again.
  useSyncRefresh(() => {
    const now = runRef.current
    if (now.step === 'refused' && now.key === 'errors.balanceSettling' && sparkSyncState() !== 'stale') {
      move({ step: 'idle' })
    }
  })

  // Back from Convert the zero is dropped before the re-read, so the screen never says there are no
  // dollars while a figure that may show them is out.
  useFocusEffect(
    useCallback(() => {
      if (!convertedAway.current || walletId === null) {
        return
      }
      convertedAway.current = false
      mainRef.current = 'inFlight'
      setMain('inFlight')
      readMain(walletId)
    }, [walletId, readMain]),
  )

  const toConvert = () => {
    convertedAway.current = true
    navigation.navigate('Convert')
  }

  const streetCheck = useCallback(
    () => (walletId === null ? Promise.reject(new Error('no wallet')) : sparkStreetCheckAllowance(walletId, draft)),
    [walletId, draft],
  )
  const streetLine = useStreetAsk(walletId, streetCheck)

  const offer = topUpOffer(balance, draft.maxTotal, main)
  // The words beside the switch, which a screen reader does not read as its name.
  const topUpLabel = offer.kind === 'offer' ? t('allowance.review.topUp', { amount: usdbFigure(offer.amount) }) : undefined

  const authorize = async () => {
    if (walletId === null || busy.current || offer.kind === 'loading') {
      return
    }
    const topUp = offer.kind === 'offer' && topUpOn ? offer.amount : null
    const started = startAuthorize(runRef.current, sparkSyncState() !== 'stale', topUp)
    if (started.step !== 'creating') {
      move(started)
      return
    }
    busy.current = true
    setStreetRefused(false)
    setCoveredAtTap(balanceCovers(balance, draft.maxTotal))
    move(started)
    try {
      // The list before the create, so an unknown create can be told from an allowance that was there. It
      // is read ahead of the street ask, since the read can take ALLOWANCE_SYNC_WAIT_MS and the approval
      // lives only APPROVAL_MS.
      const before = await listed(walletId)
      if (!alive.current) {
        return
      }
      // The one biometric ask of the press; the add after the create takes none (M9).
      const street = await streetOptionsFor(() => sparkStreetCheckAllowance(walletId, draft), {
        title: t('street.promptAllowance'),
        cancel: t('common.cancel'),
      })
      if (!alive.current) {
        return
      }
      if (street === null) {
        setStreetRefused(true)
        return
      }
      const sentAt = Date.now()
      const created = await within(sparkCreateAllowance(walletId, draft, ...street))
      const answer: CreateAnswer =
        created === null
          ? { outcome: 'unanswered' }
          : 'value' in created
            ? { outcome: 'resolved', view: created.value }
            : { outcome: 'rejected', cause: created.error }
      let next = afterCreate(runRef.current, answer)
      if (answer.outcome === 'resolved') {
        createdReadAt.current = sentAt
      }
      move(next)
      for (let reread = 0; next.step === 'checking' && reread < CREATE_REREADS; reread += 1) {
        if (reread > 0) {
          await wait(CREATE_REREAD_SPACING_MS)
        }
        const readAt = Date.now()
        const after = await listed(walletId)
        next = afterReread(next, createdBy(draft, before, after))
        if (next.step === 'done') {
          createdReadAt.current = readAt
        }
        move(next)
      }
      if (next.step === 'toppingUp') {
        // Capped like the create, so an add that never answers ends as doneTopUpUnknown and the name is kept.
        const transfer = await transferWithin(sparkAddToAllowance(walletId, next.amount), 'add', ALLOWANCE_SYNC_WAIT_MS)
        next = afterTopUp(next, transfer)
        move(next)
      }
      if (next.step === 'done' && draft.name.length > 0) {
        // The name is private and kept by the new allowance's id; a refused write leaves it unnamed.
        await setAllowanceName(walletId, next.created.id, draft.name).catch(() => {})
      }
    } finally {
      // A press that ends before the create, refused at the street ask or failed there, goes back to idle
      // so Autorizar can go again. Idle rather than the run before the press, since a refusal that press
      // replaced would otherwise show again under the new one.
      if (runRef.current === started) {
        move({ step: 'idle' })
      }
      busy.current = false
    }
  }

  // Held for drawing only; what is saved is `draft.name`.
  const name = holdName(draft.name || shortAddress(draft.spenderAddress))
  const prefs = deviceDateTimePrefs()
  const line = reviewKey(run)
  const working = run.step === 'creating' || run.step === 'checking' || run.step === 'toppingUp'

  if (run.step === 'done') {
    const created = run.created
    return (
      <Screen
        scroll
        layout="padded"
        footer={
          <View style={styles.footer}>
            <GradientButton
              label={t('allowance.review.seeIt')}
              onPress={() => {
                navigation.popTo('Allowances')
                navigation.navigate('AllowanceDetail', {
                  view: viewToParam(created),
                  readAt: createdReadAt.current ?? undefined,
                })
              }}
            />
          </View>
        }
      >
        <ScreenTitle title={t('allowance.review.done')} />
        <View style={styles.body}>
          <Txt role="body">
            {t(doneBodyKey(run.topUp, coveredAtTap), { name, total: usdbFigure(draft.maxTotal) })}
          </Txt>
          {line !== null && line !== 'allowance.review.done' && (
            <Notice tone="warning">
              <Txt role="body">{t(line)}</Txt>
            </Notice>
          )}
        </View>
      </Screen>
    )
  }

  // What the last tap on Autorizar came to. The footer asks this list whether there is an answer, so the
  // box and what it holds cannot disagree.
  const answers = [
    streetRefused && <ErrorBox key="street" message={t(STREET_NOT_AUTHORIZED[streetBiometry.word])} />,
    run.step === 'refused' && line !== null && <ErrorBox key="refused" message={t(line)} />,
    (run.step === 'checking' || run.step === 'unconfirmed') && line !== null && (
      <Notice key="unknown" tone="warning">
        <Txt role="body">{t(line)}</Txt>
      </Notice>
    ),
  ].filter(Boolean)
  const caption = streetLine && !working && run.step !== 'unconfirmed'
  const footer = (
    <View style={styles.footer}>
      {/* The answer to a tap on Autorizar and the reason the biometric is asked sit above both buttons,
          in view at any text size, never at the end of a body that can run behind the footer (Figma B6a,
          B4e). */}
      {(answers.length > 0 || caption) && (
        <FooterAnswer>
          <View style={styles.answers}>
            {answers}
            {caption && <StreetCaption word={streetBiometry.word} style={styles.caption} />}
          </View>
        </FooterAnswer>
      )}
      {run.step === 'unconfirmed' ? (
        <GradientButton label={t('allowance.menu')} variant="secondary" onPress={() => navigation.popTo('Allowances')} />
      ) : (
        <>
          {offer.kind === 'noDollars' && !working && (
            <GradientButton label={t('allowance.review.convert')} variant="secondary" onPress={toConvert} />
          )}
          <GradientButton
            label={t(working ? 'allowance.review.authorizing' : 'allowance.review.authorize')}
            onPress={authorize}
            loading={working}
            disabled={walletId === null || offer.kind === 'loading'}
            icon={caption ? <TabIcon name={streetBiometry.icon} color={colors.onPrimary} size={18} /> : undefined}
          />
        </>
      )}
    </View>
  )

  return (
    <Screen scroll layout="padded" footer={footer}>
      <ScreenTitle title={t('allowance.review.title')} />
      <View style={styles.body}>
        <Card padding="none" style={styles.rows}>
          <FigureRow label={t('allowance.review.who')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{name}</Txt>
          </FigureRow>
          {/* A named payee shows its address on a row of its own (Figma B4); an unnamed one is already
              named by its address above. */}
          {draft.name.length > 0 && (
            <View style={[styles.line, styles.divider]}>
              <ChunkedAddress value={draft.spenderAddress} chunked={false} />
            </View>
          )}
          <FigureRow label={t('allowance.form.total')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{usdbFigure(draft.maxTotal)}</Txt>
          </FigureRow>
          <FigureRow label={t('allowance.form.perCharge')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{usdbFigure(draft.maxPerPayment)}</Txt>
          </FigureRow>
          <FigureRow label={t('allowance.form.until')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{formatDate(Number(draft.expiryTime), prefs)}</Txt>
          </FigureRow>
          <FigureRow label={t('allowance.review.from')} style={styles.line}>
            <Txt role="bodyStrong">{t('allowance.balance.title')}</Txt>
          </FigureRow>
        </Card>
        <Notice tone="warning">
          <Txt role="caption">
            {t(reviewLineKey(draft), {
              name,
              total: usdbFigure(draft.maxTotal),
              per: usdbFigure(draft.maxPerPayment),
            })}
          </Txt>
        </Notice>
        {offer.kind === 'loading' && (
          <Card style={styles.topUp}>
            <Skeleton width="80%" height={16} />
            <Skeleton width="60%" height={12} />
          </Card>
        )}
        {offer.kind === 'offer' && (
          <Card style={styles.topUp}>
            <View style={styles.toggleRow}>
              <Txt role="bodyStrong" style={styles.toggleLabel}>
                {topUpLabel}
              </Txt>
              <Toggle
                value={topUpOn}
                onValueChange={setTopUpOn}
                disabled={run.step !== 'idle' && run.step !== 'refused'}
                accessibilityLabel={topUpLabel}
              />
            </View>
            <Txt role="caption" tone="muted">
              {t('allowance.review.topUpNote', { balance: usdbFigure(offer.balance) })}
            </Txt>
          </Card>
        )}
        {offer.kind === 'noDollars' && (
          <Card>
            <Txt role="caption">{t('allowance.review.noDollars')}</Txt>
          </Card>
        )}
        {offer.kind === 'hidden' &&
          balance !== 'inFlight' &&
          balance.kind === 'read' &&
          balance.sync.state === 'stale' &&
          balance.usdb < draft.maxTotal && (
            <View style={styles.stale}>
              <Txt role="caption" tone="muted">
                {t('allowance.review.topUpNote', { balance: usdbFigure(balance.usdb) })}
              </Txt>
              <Txt role="caption" tone="muted">
                {t('allowance.balance.stale')}
              </Txt>
            </View>
          )}
      </View>
    </Screen>
  )
}

// Screen's footer spans the screen's width, so every footer pads its own action.
const useStyles = makeStyles(colors => ({
  footer: stackedFooter,
  // The footer's own gap, kept between what FooterAnswer holds.
  answers: { gap: stackedFooter.gap },
  // The footer's gap already separates the caption from the button under it.
  caption: { marginBottom: 0 },
  body: { gap: space.lg },
  rows: { paddingHorizontal: space.md },
  line: { paddingVertical: space.md },
  divider: dividerBottom(colors),
  topUp: { gap: space.sm },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  toggleLabel: { flex: 1 },
  stale: { gap: space.xs },
}))
