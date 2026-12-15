import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { Notice } from '../components/Notice'
import { ErrorBox } from '../components/ErrorBox'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { GradientButton } from '../components/GradientButton'
import { AllowanceBalanceCard } from '../components/AllowanceBalanceCard'
import { AllowanceRow } from '../components/AllowanceRow'
import { AllowanceMoveSheet } from '../components/AllowanceMoveSheet'
import { AllowanceAddressSheet } from '../components/AllowanceAddressSheet'
import { ReceivedAllowances } from '../components/ReceivedAllowances'
import { SegmentedControl } from '../components/SegmentedControl'
import { space, stackedFooter } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useSideBySide } from '../hooks/useSideBySide'
import { holdName } from '../i18n/direction'
import type { RootStackParamList } from '../navigation/RootNavigator'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  closeAllowanceAccount,
  onAllowanceSync,
  sparkAllowanceBalance,
  sparkListGranted,
  sparkRevokesInFlight,
  type GrantedList,
} from '../wallet/spark'
import {
  activeFirst,
  allowanceErrorKey,
  balanceCard,
  shortAddress,
  updatedNotices,
  usageNotices,
  type AllowanceView,
  type BalanceCard,
  type UsageNotice,
} from '../wallet/allowance'
import {
  noteAllowanceIntroSeen,
  noteAllowanceSynced,
  noteGrantedList,
  noteSpentSeen,
  readAllowanceStore,
  type AllowanceStoreRead,
} from '../wallet/allowanceStore'
import { usdbFigure, viewToParam } from '../wallet/allowanceFormat'
import { answerWaitsForWallet, isDiscardedRead, onWalletReady, waitsForWallet } from '../wallet/allowanceRead'
import { formatDate } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'
import { exitHoldOnSigner } from '../wallet/exitHold'
import type { MoveDirection } from '../wallet/allowance'

type Nav = NativeStackNavigationProp<RootStackParamList>

type Stored = { readAt: number; allowances: AllowanceView[] }

type Tab = 'granted' | 'received'

// The granted list as the screen shows it. `failed` keeps what this device stored, if anything, and the
// words for why, so a list that could not be read never passes for an empty one.
type ListState =
  | { phase: 'loading' }
  | { phase: 'read'; readAt: number; allowances: AllowanceView[] }
  | { phase: 'failed'; key: 'allowance.err.notEnabled' | null; stored: Stored | null }

const STARTING: BalanceCard & { show: 'loading' } = { show: 'loading' }

// A list read that never answers would keep its skeleton for good; past the same wait as account 2's
// other reads it counts as failed.
function listWithin(walletId: string): Promise<GrantedList> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('granted list unanswered')), ALLOWANCE_SYNC_WAIT_MS)
    sparkListGranted(walletId).then(
      list => {
        clearTimeout(timer)
        resolve(list)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/**
 * T2, the authorizations this wallet granted and its balance for charges, behind T1 on the first open
 * per wallet on this device. The screen is the one that holds account 2 open for reading: T5 and T7 are
 * pushed above it, and its unmount closes the account (D-f).
 */
export function AllowancesScreen(): React.JSX.Element {
  const sideBySide = useSideBySide()
  const { t } = useTranslation()
  const navigation = useNavigation<Nav>()
  const styles = useStyles()
  const [walletId, setWalletId] = useState<string | null>(null)
  const [store, setStore] = useState<AllowanceStoreRead | null>(null)
  const [introDone, setIntroDone] = useState(false)
  const [card, setCard] = useState<Exclude<BalanceCard, { show: 'keep' }>>(STARTING)
  const [list, setList] = useState<ListState>({ phase: 'loading' })
  // What each authorization used since the last look, kept for the rest of this opening.
  const [notices, setNotices] = useState<UsageNotice[] | null>(null)
  // The seen amounts this opening's notices count from: the saved ones as the first complete list found
  // them, and the first amount of an authorization first seen in this opening.
  const baseline = useRef<Map<string, bigint> | null>(null)
  const alive = useRef(true)
  const listSeq = useRef(0)
  const balanceSeq = useRef(0)
  const storeRef = useRef<AllowanceStoreRead | null>(null)
  // The amounts the shown list carries, saved as seen once the list is on screen.
  const [toNoteSeen, setToNoteSeen] = useState<AllowanceView[] | null>(null)
  // Reads refused while the wallet was still connecting, made again once it can answer.
  const waiting = useRef({ list: false, balance: false })
  const [moving, setMoving] = useState<MoveDirection | null>(null)
  // Cancels T5 sent and left still out: their rows say Cancelling until each answers.
  const [revoking, setRevoking] = useState<ReadonlySet<string>>(new Set())
  // A new authorization waits on the exit record; held until it reads as none, unread included.
  const [exitFree, setExitFree] = useState(false)
  // The granted side is where the screen opens; the received tab hides the balance and New (D-c).
  const [tab, setTab] = useState<Tab>('granted')
  const [showAddress, setShowAddress] = useState(false)
  // The registry did not answer which wallet is open, so nothing was read; a retry asks it again.
  const [walletUnread, setWalletUnread] = useState(false)
  const walletSeq = useRef(0)

  // A registry that cannot be read names no wallet. Falling back to the primary one would read and
  // write the real wallet's record inside a decoy session (I15).
  const resolveWallet = useCallback(() => {
    const seq = ++walletSeq.current
    setWalletUnread(false)
    getActiveWalletId().then(
      async id => {
        const wallet = id ?? PRIMARY_ID
        const read = await readAllowanceStore(wallet)
        if (seq !== walletSeq.current || !alive.current) {
          return
        }
        storeRef.current = read
        setWalletId(wallet)
        setStore(read)
        setIntroDone(read.kind === 'present' && read.record.introSeenAt !== null)
      },
      () => {
        if (seq === walletSeq.current && alive.current) {
          setWalletUnread(true)
        }
      },
    )
  }, [])

  useEffect(() => {
    alive.current = true
    resolveWallet()
    return () => {
      alive.current = false
      // Account 2 stays open for reading only while this screen, or one pushed above it, is open.
      closeAllowanceAccount().catch(() => {})
    }
  }, [resolveWallet])

  const syncedAt = (): number | null => {
    const read = storeRef.current
    return read?.kind === 'present' ? read.record.syncedAt : null
  }

  // A re-read told by a sync keeps the card as it is until its answer, since a discarded answer changes
  // nothing; only a retry the person asked for shows the skeleton meanwhile.
  const readBalance = useCallback(function again(wallet: string, retry = false, retried = 0) {
    const seq = ++balanceSeq.current
    if (retry) {
      setCard(STARTING)
    }
    sparkAllowanceBalance(wallet).then(answer => {
      if (!alive.current || seq !== balanceSeq.current) {
        return
      }
      const waits = answerWaitsForWallet(answer, wallet, retried)
      waiting.current.balance = waits === 'wait' || waits === 'later'
      if (waits === 'now') {
        again(wallet, false, retried + 1)
        return
      }
      // A read refused while the wallet connects keeps the card as it is.
      if (waits === 'wait') {
        return
      }
      const next = balanceCard(answer, syncedAt())
      // A discarded read keeps what the card showed, except a skeleton: with the wallet still the
      // connected one, no connect or sync is coming to end it, so it says the figure was not read (R-I4).
      setCard(prev => (next.show !== 'keep' ? next : prev.show === 'loading' ? { show: 'notRead' } : prev))
    })
  }, [])

  const refreshStore = useCallback(async (wallet: string) => {
    const read = await readAllowanceStore(wallet)
    if (alive.current) {
      storeRef.current = read
      setStore(read)
    }
    return read
  }, [])

  const readList = useCallback(
    function again(wallet: string, retried = 0) {
      const seq = ++listSeq.current
      setList(prev => (prev.phase === 'read' ? prev : { phase: 'loading' }))
      const startedAt = Date.now()
      listWithin(wallet).then(
        async granted => {
          if (!alive.current || seq !== listSeq.current) {
            return
          }
          waiting.current.list = false
          if (!granted.complete) {
            setList(prev => ({ phase: 'failed', key: null, stored: keptOf(prev, storeRef.current) }))
            return
          }
          setList({ phase: 'read', readAt: startedAt, allowances: granted.allowances })
          const read = storeRef.current
          const seen = (baseline.current ??= new Map(read?.kind === 'present' ? read.record.spentSeen : []))
          for (const view of granted.allowances) {
            if (!seen.has(view.id)) {
              seen.set(view.id, view.spentAmount)
            }
          }
          const fresh = usageNotices(granted.allowances, seen, read?.kind === 'present' ? read.record.names : new Map())
          setNotices(prev => updatedNotices(prev ?? [], fresh))
          // Saved by the effect below, after the notices above are drawn with what it saves (R-I5).
          setToNoteSeen(granted.allowances)
          noteGrantedList(wallet, granted, startedAt).catch(() => {})
        },
        (err: unknown) => {
          if (!alive.current || seq !== listSeq.current) {
            return
          }
          const waits = waitsForWallet(err, wallet, retried)
          waiting.current.list = waits === 'wait' || waits === 'later'
          if (waits === 'now') {
            again(wallet, retried + 1)
            return
          }
          // A list refused while the wallet connects keeps its skeleton.
          if (waits === 'wait') {
            return
          }
          // A discarded list changes what is on screen only when that is a skeleton, which nothing else
          // would end while the wallet stays the connected one (R-I4).
          if (waits === 'no' && isDiscardedRead(err)) {
            setList(prev =>
              prev.phase === 'loading' ? { phase: 'failed', key: null, stored: keptOf(prev, storeRef.current) } : prev,
            )
            return
          }
          const key = allowanceErrorKey('read', err) === 'allowance.err.notEnabled' ? 'allowance.err.notEnabled' : null
          setList(prev => ({ phase: 'failed', key, stored: keptOf(prev, storeRef.current) }))
        },
      )
    },
    [],
  )

  // The seen amounts are saved after the list that carries them was drawn, so a notice is shown once.
  useEffect(() => {
    if (walletId === null || toNoteSeen === null) {
      return
    }
    noteSpentSeen(
      walletId,
      toNoteSeen.map(view => ({ id: view.id, spentAmount: view.spentAmount })),
    ).catch(() => {})
  }, [walletId, toNoteSeen])

  // Reads start once T1 is behind; a sync of account 2, a failed one, the wait running out or a return
  // from the background each read the figure and the list again.
  useEffect(() => {
    if (walletId === null || !introDone) {
      return
    }
    const off = onAllowanceSync(walletId, sync => {
      if (sync.state === 'synced') {
        noteAllowanceSynced(walletId)
          .then(() => refreshStore(walletId))
          .catch(() => {})
      }
      readBalance(walletId)
      readList(walletId)
    })
    return off
  }, [walletId, introDone, readBalance, readList, refreshStore])

  // The figure, the list and the names are read on every return to this screen, after a rename, a
  // cancel or a charge. While it is in front, a read refused because the wallet was still connecting is
  // made again once the wallet connects, syncs or stops waiting for its sync.
  useFocusEffect(
    useCallback(() => {
      if (walletId === null || !introDone) {
        return
      }
      refreshStore(walletId).catch(() => {})
      readList(walletId)
      readBalance(walletId)
      exitHoldOnSigner(walletId).then(
        hold => alive.current && setExitFree(hold === 'none'),
        () => alive.current && setExitFree(false),
      )
      let blurred = false
      const out = sparkRevokesInFlight(walletId)
      setRevoking(new Set(out.keys()))
      // A revoke never rejects; once it answers, the list read after it says what the network holds.
      out.forEach((answer, id) =>
        answer.then(() => {
          if (!alive.current || blurred) {
            return
          }
          setRevoking(prev => new Set([...prev].filter(other => other !== id)))
          readList(walletId)
        }),
      )
      const off = onWalletReady(() => {
        if (waiting.current.list) {
          readList(walletId)
        }
        if (waiting.current.balance) {
          readBalance(walletId)
        }
      })
      return () => {
        blurred = true
        off()
      }
    }, [walletId, introDone, refreshStore, readList, readBalance]),
  )

  const onIntroOk = () => {
    if (walletId === null) {
      return
    }
    // A refused write leaves T1 to show again next time, and never stops the list.
    noteAllowanceIntroSeen(walletId).catch(() => {})
    setIntroDone(true)
  }

  if (store === null) {
    return (
      <Screen scroll layout="padded">
        <ScreenTitle title={t('allowance.menu')} />
        {walletUnread && (
          <View style={styles.failed}>
            <ErrorBox message={t('allowance.list.failed')} />
            <GradientButton label={t('allowance.err.retry')} variant="secondary" onPress={resolveWallet} />
          </View>
        )}
      </Screen>
    )
  }

  if (!introDone) {
    return (
      <Screen
        scroll
        layout="padded"
        footer={
          <View style={styles.footer}>
            <GradientButton label={t('allowance.intro.ok')} onPress={onIntroOk} />
          </View>
        }
      >
        <ScreenTitle title={t('allowance.menu')} />
        <View style={styles.intro}>
          {(['body1', 'body2', 'body3', 'body4'] as const).map(key => (
            <Txt key={key} role="body">
              {t(`allowance.intro.${key}`)}
            </Txt>
          ))}
        </View>
      </Screen>
    )
  }

  const names = store.kind === 'present' ? store.record.names : new Map<string, string>()
  const prefs = deviceDateTimePrefs()
  const listed: AllowanceView[] | null =
    list.phase === 'read' ? list.allowances : list.phase === 'failed' ? (list.stored?.allowances ?? null) : null
  const shown = listed && activeFirst(listed)
  const shownAt = list.phase === 'read' ? list.readAt : list.phase === 'failed' ? list.stored?.readAt : undefined

  const toHistory = () => navigation.navigate('Main', { screen: 'Tabs', params: { screen: 'History' } })
  const tabs = (
    <SegmentedControl<Tab>
      options={[
        { label: t('allowance.tab.granted'), value: 'granted' },
        { label: t('allowance.tab.received'), value: 'received' },
      ]}
      value={tab}
      onChange={setTab}
    />
  )

  if (tab === 'received' && walletId !== null) {
    return (
      <Screen
        scroll
        layout="padded"
        footer={
          <View style={styles.footer}>
            <GradientButton
              label={t('allowance.received.showAddress')}
              variant="secondary"
              // Pinned under the list, so a label that wraps to three lines at the largest sizes takes
              // the list's height; one line that shrinks keeps it.
              singleLine={!sideBySide}
              onPress={() => setShowAddress(true)}
            />
          </View>
        }
      >
        <ScreenTitle title={t('allowance.menu')} />
        <View style={styles.body}>
          {tabs}
          <ReceivedAllowances
            walletId={walletId}
            onCharge={view => navigation.navigate('AllowanceCharge', { view: viewToParam(view) })}
            onHistory={toHistory}
          />
        </View>
        <AllowanceAddressSheet walletId={walletId} visible={showAddress} onClose={() => setShowAddress(false)} />
      </Screen>
    )
  }

  return (
    <Screen scroll layout="padded">
      <ScreenTitle title={t('allowance.menu')} />
      <View style={styles.body}>
        {tabs}
        <AllowanceBalanceCard
          card={card}
          onActivity={() => navigation.navigate('AllowanceActivity')}
          onRetry={() => walletId !== null && readBalance(walletId, true)}
          onAdd={() => setMoving('add')}
          onMoveBack={() => setMoving('back')}
        />
        <GradientButton
          label={t('allowance.new')}
          variant="secondary"
          disabled={!exitFree}
          onPress={() => navigation.navigate('AllowanceNew')}
        />
        {list.phase === 'read' &&
          (notices ?? []).map(notice => (
            <Notice key={notice.id}>
              <Txt role="body">
                {t('allowance.notice.used', { name: holdName(notice.name), amount: usdbFigure(notice.amount) })}
              </Txt>
            </Notice>
          ))}
        {list.phase === 'failed' && list.key !== null && <ErrorBox message={t(list.key)} />}
        {list.phase === 'failed' && list.stored === null && (
          <View style={styles.failed}>
            <ErrorBox message={t('allowance.list.failed')} />
            <GradientButton
              label={t('allowance.err.retry')}
              variant="secondary"
              onPress={() => walletId !== null && readList(walletId)}
            />
          </View>
        )}
        {list.phase === 'failed' && list.stored !== null && (
          <Txt role="caption" tone="muted">
            {t('allowance.list.notUpdated', { date: formatDate(list.stored.readAt / 1000, prefs) })}
          </Txt>
        )}
        {list.phase === 'loading' && (
          <Card padding="none" style={styles.rows}>
            {[0, 1, 2].map(i => (
              <View key={i} style={styles.skeletonRow}>
                <Skeleton width="50%" height={16} />
                <Skeleton width="80%" height={12} />
              </View>
            ))}
          </Card>
        )}
        {shown !== null && shown.length === 0 && list.phase === 'read' && (
          <EmptyState message={t('allowance.empty.granted')} />
        )}
        {shown !== null && shown.length > 0 && (
          <Card padding="none" style={styles.rows}>
            {shown.map((view, i) => (
              <AllowanceRow
                key={view.id}
                view={view}
                name={holdName(names.get(view.id) || shortAddress(view.spenderAddress))}
                until={formatDate(Number(view.expiryTime), prefs)}
                revoking={revoking.has(view.id)}
                divider={i < shown.length - 1}
                onPress={() => navigation.navigate('AllowanceDetail', { view: viewToParam(view), readAt: shownAt })}
              />
            ))}
          </Card>
        )}
      </View>
      {walletId !== null && (
        <AllowanceMoveSheet
          walletId={walletId}
          direction={moving}
          onClose={() => setMoving(null)}
          onMoved={() => readBalance(walletId)}
          onHistory={() => {
            setMoving(null)
            toHistory()
          }}
        />
      )}
    </Screen>
  )
}

// A read that fails or comes back incomplete keeps the list this opening already shows, dated when that
// list was read, and only otherwise the last complete one this device kept.
function keptOf(prev: ListState, read: AllowanceStoreRead | null): Stored | null {
  return prev.phase === 'read' ? { readAt: prev.readAt, allowances: prev.allowances } : storedOf(read)
}

function storedOf(read: AllowanceStoreRead | null): Stored | null {
  return read?.kind === 'present' && read.record.granted !== null ? read.record.granted : null
}

// Screen's footer spans the screen's width, so every footer pads its own actions.
const useStyles = makeStyles(() => ({
  footer: stackedFooter,
  intro: { gap: space.md },
  body: { gap: space.lg },
  failed: { gap: space.md },
  rows: { paddingHorizontal: space.md },
  skeletonRow: { gap: space.sm, paddingVertical: space.md },
}))
