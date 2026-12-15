import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Card } from './Card'
import { Notice } from './Notice'
import { ErrorBox } from './ErrorBox'
import { EmptyState } from './EmptyState'
import { Skeleton } from './Skeleton'
import { Txt } from './Txt'
import { TabIcon } from './TabIcon'
import { GradientButton } from './GradientButton'
import { ConfirmSheet, type ConfirmRequest } from './ConfirmSheet'
import { ReceivedAllowanceRow, type ReceivedRowBlock, type ReceivedRowOutcome } from './ReceivedAllowanceRow'
import { space } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import { holdName } from '../i18n/direction'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkListGrantedToMe,
  sparkStartChargeOver,
  sparkSyncState,
} from '../wallet/spark'
import {
  activeFirst,
  maxThisCharge,
  pullDeadlinePassed,
  receivedRowState,
  shortAddress,
  type AllowanceView,
  type PairRecordState,
  type ReceivedRowState,
} from '../wallet/allowance'
import { noteReceivedList, readAllowanceStore } from '../wallet/allowanceStore'
import { readPullInDoubt, samePair, type PullPair, type PullRecord } from '../wallet/pullInDoubt'
import { resumeCharges, takeSettledCharges, type SettledCharge } from '../wallet/chargeResume'
import { exitHoldOnSend, type SendHold } from '../wallet/exitHold'
import { answeredBeforeSync, isDiscardedRead, onWalletReady, waitsForWallet } from '../wallet/allowanceRead'
import { answerWithin } from '../wallet/answerWithin'
import { readBootClock } from '../wallet/relock'
import { formatDate } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'

type Stored = { readAt: number; allowances: AllowanceView[] }

// The list as the tab shows it. `current` is a complete answer read under Synced, the only one that may
// say nobody authorized this wallet; `stale` is any other list on screen, with the time it was read.
type ListState =
  | { phase: 'loading' }
  | { phase: 'current'; readAt: number; allowances: AllowanceView[] }
  | { phase: 'stale'; stored: Stored }
  | { phase: 'failed' }

// The charges in doubt as the last read found them; `unread` is a record the platform refused to read.
type Records = { kind: 'loading' } | { kind: 'read'; records: PullRecord[] } | { kind: 'torn' } | { kind: 'unread' }

type Props = {
  walletId: string
  onCharge: (view: AllowanceView) => void
  onHistory: () => void
}

/**
 * T8, the allowances other wallets granted to this one, each with Charge. A charge in doubt, or one whose
 * deadline passed with no end, holds only its own pair (D-d); a record that cannot be read, or an exit
 * under way, holds every pair. Charge answers only once the records and the exit hold were read, so a tap
 * while they are out never opens a charge on a pair in doubt.
 */
export function ReceivedAllowances({ walletId, onCharge, onHistory }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  const [list, setList] = useState<ListState>({ phase: 'loading' })
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const [records, setRecords] = useState<Records>({ kind: 'loading' })
  const [hold, setHold] = useState<SendHold | null>(null)
  // Pairs whose last resume answered after the deadline, the one case Start over is offered for (D-p).
  const [lapsedPairs, setLapsedPairs] = useState<PullPair[]>([])
  const [settled, setSettled] = useState<SettledCharge[]>([])
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  // What the last Start over could not take, which still stands as it was.
  const [notOver, setNotOver] = useState<PullPair | 'torn' | null>(null)
  const alive = useRef(true)
  const listSeq = useRef(0)
  const recordSeq = useRef(0)
  const stored = useRef<Stored | null>(null)
  const waiting = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const readStore = useCallback(async () => {
    const read = await readAllowanceStore(walletId).catch(() => null)
    if (!alive.current || read?.kind !== 'present') {
      return
    }
    stored.current = read.record.received
    setNames(read.record.names)
  }, [walletId])

  const fallBack = useCallback(() => setList(prev => fellBack(prev, stored.current)), [])

  const readList = useCallback(
    function again(retried = 0) {
      const seq = ++listSeq.current
      const startedAt = Date.now()
      const underSync = sparkSyncState() === 'synced'
      answerWithin(sparkListGrantedToMe(walletId), ALLOWANCE_SYNC_WAIT_MS).then(
        answer => {
          if (!alive.current || seq !== listSeq.current) {
            return
          }
          waiting.current = false
          if (answer === null) {
            fallBack()
            return
          }
          if (answer.complete && underSync) {
            setList({ phase: 'current', readAt: startedAt, allowances: answer.allowances })
            noteReceivedList(walletId, answer, startedAt).catch(() => {})
            return
          }
          // Read before the sync, a list may miss what the sync brings, so the first Synced reads it again. An
          // empty one says nothing yet: it keeps the skeleton while the wait runs, or past it shows as not read.
          // A list cut short under Synced shows as not current and is read again on the next connect or sync.
          const waits = underSync ? 'later' : answeredBeforeSync(answer.allowances.length === 0, retried)
          waiting.current = waits === 'wait' || waits === 'later'
          if (waits === 'now') {
            again(retried + 1)
            return
          }
          if (waits === 'wait') {
            return
          }
          if (answer.allowances.length === 0) {
            fallBack()
            return
          }
          setList({ phase: 'stale', stored: { readAt: startedAt, allowances: answer.allowances } })
        },
        (err: unknown) => {
          if (!alive.current || seq !== listSeq.current) {
            return
          }
          const waits = waitsForWallet(err, walletId, retried)
          waiting.current = waits === 'wait' || waits === 'later'
          if (waits === 'now') {
            again(retried + 1)
            return
          }
          if (waits === 'wait') {
            return
          }
          // A discarded list changes what is on screen only when that is the skeleton, which nothing else
          // would end while the wallet stays the connected one (R-I4).
          if (waits === 'no' && isDiscardedRead(err)) {
            setList(prev => (prev.phase === 'loading' ? fellBack(prev, stored.current) : prev))
            return
          }
          fallBack()
        },
      )
    },
    [walletId, fallBack],
  )

  const readRecords = useCallback(async () => {
    const seq = ++recordSeq.current
    let next: Records
    try {
      const read = await readPullInDoubt(walletId)
      next = read.kind === 'torn' ? { kind: 'torn' } : { kind: 'read', records: read.records }
    } catch {
      next = { kind: 'unread' }
    }
    if (alive.current && seq === recordSeq.current) {
      setRecords(next)
    }
  }, [walletId])

  const takeSettled = useCallback(() => {
    const taken = takeSettledCharges(walletId)
    if (taken.length > 0) {
      setSettled(prev => [...prev.filter(s => !taken.some(n => n.allowanceId === s.allowanceId)), ...taken])
    }
  }, [walletId])

  // The focus resume answers each charge in doubt; one that answers lapsed past its deadline is the only
  // pair Start over is offered for. Any refusal leaves the records as the read after it finds them, and so
  // does a resume with no answer by the cap; the call keeps running, shared, for the next focus to read.
  const resume = useCallback(() => {
    const lapsed = resumeCharges(walletId).then(
      answer =>
        answer.kind === 'read'
          ? answer.charges.filter(c => c.outcome.kind === 'lapsed').map(c => c.record.response)
          : null,
      () => null,
    )
    answerWithin(lapsed, ALLOWANCE_SYNC_WAIT_MS).then(pairs => {
      if (!alive.current) {
        return
      }
      if (pairs !== null) {
        setLapsedPairs(pairs)
      }
      takeSettled()
      return readRecords()
    })
  }, [walletId, readRecords, takeSettled])

  // The wallet whose pairs are listed, as the registry named it to T2, rather than whichever is connected:
  // mid-switch the two differ, and the hold belongs to the listed one.
  const readHold = useCallback(() => {
    exitHoldOnSend(walletId).then(
      next => alive.current && setHold(next),
      () => alive.current && setHold('unread'),
    )
  }, [walletId])

  useFocusEffect(
    useCallback(() => {
      setNotOver(null)
      readStore().finally(() => alive.current && readList())
      readHold()
      takeSettled()
      readRecords().then(resume)
      return onWalletReady(() => {
        if (waiting.current) {
          readList()
        }
      })
    }, [readStore, readList, readHold, takeSettled, readRecords, resume]),
  )

  // One that did not go through leaves the record, the pair's block and its actions, and says so there.
  const startOver = (what: PullRecord | 'torn') => {
    setNotOver(null)
    setConfirm({
      title: t('allowance.received.startOverTitle'),
      body: t('allowance.received.startOverBody'),
      confirm: t('allowance.received.startOver'),
      cancel: t('common.cancel'),
      onConfirm: async () => {
        const over = await sparkStartChargeOver(walletId, what).catch(() => false)
        if (!alive.current) {
          return
        }
        if (over) {
          // Another pair that answered past its deadline keeps its own Start over.
          setLapsedPairs(prev => (what === 'torn' ? [] : prev.filter(pair => !samePair(pair, what.response))))
        } else {
          setNotOver(what === 'torn' ? what : what.response)
        }
        await readRecords()
      },
    })
  }

  const prefs = deviceDateTimePrefs()
  const listed: AllowanceView[] | null =
    list.phase === 'current' ? list.allowances : list.phase === 'stale' ? list.stored.allowances : null
  const shown = listed && activeFirst(listed)
  const recordsRead = records.kind !== 'loading'
  const pageState: PairRecordState | null =
    records.kind === 'torn' ? 'torn' : records.kind === 'unread' ? 'unread' : null
  // A record names its own allowance; the block sits on that row, or the pair's first drawn when it is gone.
  const blockRow = new Map<PullRecord, string>()
  if (records.kind === 'read' && shown) {
    for (const record of records.records) {
      const rows = shown.filter(view => samePair(record.response, pairOf(view)))
      const own = rows.find(view => view.id === record.response.allowanceId) ?? rows[0]
      if (own) {
        blockRow.set(record, own.id)
      }
    }
  }

  const rowOf = (view: AllowanceView): { state: ReceivedRowState; record: PullRecord | null } => {
    const record = records.kind === 'read' ? (records.records.find(r => samePair(r.response, pairOf(view))) ?? null) : null
    const state = receivedRowState({
      record: pageState ?? (record ? 'present' : 'none'),
      deadlinePassed:
        record !== null &&
        pullDeadlinePassed(record.response.expiryTime, record, { wallMs: Date.now(), boot: readBootClock() }),
      answeredAfterDeadline: record !== null && lapsedPairs.some(pair => samePair(pair, record.response)),
      exitHold: hold === 'exit' || hold === 'unread' ? hold : 'none',
    })
    return { state, record }
  }

  return (
    <View style={styles.body}>
      {hold !== null && hold !== 'none' && (
        <Notice>
          {hold === 'exit' && <Txt role="body">{t('allowance.err.exitHeld')}</Txt>}
          <Txt role="body">
            {t(hold === 'exit' ? 'allowance.received.exitHeld' : 'emergencyExit.receiveHeldUnread')}
          </Txt>
        </Notice>
      )}
      {pageState !== null && (
        <View style={styles.block}>
          <Notice tone="danger">
            <Txt role="body">{t('allowance.received.unreadable')}</Txt>
          </Notice>
          <GradientButton
            label={t('allowance.received.seeHistory')}
            variant="secondary"
            icon={<TabIcon name="history" color={colors.text} size={18} />}
            onPress={onHistory}
          />
          {pageState === 'torn' && notOver === 'torn' && <ErrorBox message={t('store.retry')} />}
          {pageState === 'torn' && (
            <GradientButton
              label={t('allowance.received.startOver')}
              variant="secondary"
              icon={<TabIcon name="refresh" color={colors.text} size={18} />}
              onPress={() => startOver('torn')}
            />
          )}
        </View>
      )}
      {list.phase === 'failed' && (
        <View style={styles.block}>
          <ErrorBox message={t('allowance.list.failed')} />
          <GradientButton
            label={t('allowance.err.retry')}
            variant="secondary"
            onPress={() => {
              setList({ phase: 'loading' })
              readList()
            }}
          />
        </View>
      )}
      {list.phase === 'stale' && (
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
      {list.phase === 'current' && list.allowances.length === 0 && (
        <EmptyState message={t('allowance.received.empty')} />
      )}
      {shown !== null && shown.length > 0 && (
        <Card padding="none" style={styles.rows}>
          {shown.map((view, i) => {
            const { state, record } = rowOf(view)
            const max = maxThisCharge(view)
            const chargeable =
              recordsRead && hold === 'none' && state.kind === 'active' && max !== null && max > 0n
            const ownsBlock = record !== null && blockRow.get(record) === view.id
            const block: ReceivedRowBlock | null =
              !ownsBlock || record === null
                ? null
                : state.kind === 'inDoubt'
                  ? { kind: 'inDoubt', amount: record.response.amount }
                  : state.kind === 'lapsed'
                    ? {
                        kind: 'lapsed',
                        amount: record.response.amount,
                        notOver: notOver !== null && notOver !== 'torn' && samePair(notOver, record.response),
                        onHistory,
                        onStartOver: () => startOver(record),
                      }
                    : null
            const done = settled.find(s => s.allowanceId === view.id)
            const outcome: ReceivedRowOutcome | null = done ? { kind: done.outcome, amount: done.amount } : null
            return (
              <ReceivedAllowanceRow
                key={view.id}
                view={view}
                name={holdName(names.get(view.id) || shortAddress(view.ownerAddress))}
                until={formatDate(Number(view.expiryTime), prefs)}
                divider={i < shown.length - 1}
                chargeable={chargeable}
                onCharge={() => onCharge(view)}
                block={block}
                outcome={outcome}
              />
            )
          })}
        </Card>
      )}
      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
    </View>
  )
}

// A list that could not be read now shows the last complete one this device kept, marked with when it
// was read, and never passes for an empty one.
function fellBack(prev: ListState, kept: Stored | null): ListState {
  return prev.phase === 'stale'
    ? prev
    : prev.phase === 'current'
      ? { phase: 'stale', stored: { readAt: prev.readAt, allowances: prev.allowances } }
      : kept
        ? { phase: 'stale', stored: kept }
        : { phase: 'failed' }
}

const pairOf = (view: AllowanceView): PullPair => ({ payerAddress: view.ownerAddress, tokenIdentifier: view.tokenIdentifier })

const useStyles = makeStyles(() => ({
  body: { gap: space.lg },
  block: { gap: space.md },
  rows: { paddingHorizontal: space.md },
  skeletonRow: { gap: space.sm, paddingVertical: space.md },
}))
