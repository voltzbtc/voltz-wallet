import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  useFocusEffect,
  useNavigation,
  usePreventRemove,
  useRoute,
  type RouteProp,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import Clipboard from '@react-native-clipboard/clipboard'
import {
  sparkConnectedWalletId,
  sparkDiscardBatch,
  sparkFindBatch,
  sparkGetWalletInfo,
  sparkPrepareSendBatch,
  sparkSendBatch,
  sparkStreetCheckBatch,
  sparkTokenBalance,
  type SparkBatchQuote,
  type BalanceSync,
} from '../wallet/spark'
import {
  checkLine,
  checkList,
  batchPayGate,
  parseBatchText,
  type BatchLine,
  type BatchToken,
  type LineIssue,
} from '../wallet/batch'
import { clearBatch, readBatchInDoubt, type BatchInDoubtRecord } from '../wallet/batchInDoubt'
import {
  BatchInDoubt,
  BatchLinesRefused,
  BatchMismatch,
  BatchNotReady,
  BatchOutcomeUnknown,
  classifyWalletError,
  walletErrorKey,
} from '../wallet/errors'
import { exitHoldOnSend, type SendHold } from '../wallet/exitHold'
import { knownToken } from '../wallet/tokens'
import { formatBaseUnitsExact, fromBaseUnits } from '../wallet/sparkConvert'
import { localizeAmount } from '../wallet/fiat'
import { answerWithin } from '../wallet/answerWithin'
import { STREET_NOT_SENT, useStreetBiometry } from '../hooks/useStreetBiometry'
import { StreetCaption, streetOptionsFor, useStreetAsk } from '../hooks/useStreetReview'
import { useSideBySide } from '../hooks/useSideBySide'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { GradientButton } from '../components/GradientButton'
import { ErrorBox } from '../components/ErrorBox'
import { Notice } from '../components/Notice'
import { SectionLabel } from '../components/SectionLabel'
import { GlassCard } from '../components/GlassCard'
import { MenuRow } from '../components/MenuRow'
import { ChunkedAddress } from '../components/ChunkedAddress'
import { Sheet } from '../components/Sheet'
import { Field } from '../components/Field'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { ReceivedOverlay } from '../components/ReceivedOverlay'
import { Skeleton } from '../components/Skeleton'
import { Amount, Figure } from '../components/Amount'
import { FigureRow } from '../components/FigureRow'
import { Touch } from '../components/Touch'
import { Txt } from '../components/Txt'
import { Row } from '../components/Row'
import { TabIcon } from '../components/TabIcon'
import { dividerTop, rhythm, space, stackedFooter } from '../theme'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { useColors } from '../hooks/useTheme'
import { withUnit } from '../wallet/amount'

// Pay several at once: a list of people paid in one token transaction (docs/batch-send.md). The rules
// live in batch.ts and spark.ts; this screen asks them and draws their answers.

// A prepare that has not answered by then is no answer; the list stays and a tap prepares again.
const PREPARE_WAIT_MS = 30_000

// Literal keys, so the locale test sees each one the code asks for.
const ISSUE_KEY: Record<Exclude<LineIssue, 'tooManyPlaces'>, string> = {
  notSpark: 'batch.notSpark',
  otherNetwork: 'batch.otherNetwork',
  noAmount: 'batch.noAmount',
  badAmount: 'batch.badAmount',
  zero: 'batch.zero',
  refused: 'batch.refused',
}

type Unit = BatchToken & { ticker: string }

type Balance = { balance: bigint; sync: BalanceSync }

// The wallet's batch in doubt as the screen holds it: not read yet, none, or the record (null when its
// bytes could not be read or the read was refused, which shows the doubt without its lines).
type Doubt =
  | { state: 'reading' }
  | { state: 'none' }
  | { state: 'doubt'; record: BatchInDoubtRecord | null }

// What the review shows is the handle's own orders, total and count, never the list as it now stands.
type Quote = SparkBatchQuote

type Result = { status: 'complete' | 'pending'; count: number; total: bigint; unit: Unit }

// An exact figure with at least two places, as every token figure in the app shows, and never rounded:
// a list of money is checked against what it says.
function figure(amount: bigint, decimals: number): string {
  const [whole, fraction = ''] = formatBaseUnitsExact(amount, decimals).split('.')
  const places = Math.min(decimals, Math.max(2, fraction.length))
  return localizeAmount(places > 0 ? `${whole}.${fraction.padEnd(places, '0')}` : whole)
}

export function BatchScreen(): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const route = useRoute<RouteProp<RootStackParamList, 'Batch'>>()
  const { assetId } = route.params
  const streetBiometry = useStreetBiometry()
  const sideBySide = useSideBySide()

  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )

  const [unit, setUnit] = useState<Unit | null>(() => {
    const known = knownToken(assetId)
    return known ? { identifier: assetId, decimals: known.decimals, ticker: known.ticker } : null
  })
  // Every token the wallet lists, so a doubt about another token's batch is drawn in that token's units.
  const [units, setUnits] = useState<Unit[]>([])
  const [balance, setBalance] = useState<Balance | null>(null)
  // The token's units and its balance fail apart: units the screen cannot read keep Review off, while
  // a balance it cannot read counts as stale, so the review opens and Pay stays off.
  const [unitsError, setUnitsError] = useState<string | null>(null)
  const [balanceError, setBalanceError] = useState<string | null>(null)
  const loadError = unitsError ?? balanceError
  const [lines, setLines] = useState<BatchLine[]>([])
  const [doubt, setDoubt] = useState<Doubt>({ state: 'reading' })
  const [quote, setQuote] = useState<Quote | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [streetRefused, setStreetRefused] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [sheet, setSheet] = useState<{ index: number | null } | null>(null)
  const [draft, setDraft] = useState({ address: '', amount: '' })
  const [draftIssue, setDraftIssue] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)

  // A review still held when the screen goes is let go, so its prepare never lingers in spark.ts.
  const heldQuote = useRef<Quote | null>(null)
  heldQuote.current = quote
  useEffect(
    () => () => {
      if (heldQuote.current) {
        sparkDiscardBatch(heldQuote.current.handle)
      }
    },
    [],
  )

  // Only the newest prepare answers: an edit of the list, a back from the review or a second tap moves
  // this on, and an older answer that lands later is let go.
  const prepareSeq = useRef(0)
  // The connected wallet when the screen read its doubt; every doubt call is keyed by it.
  const walletId = useRef<string | null>(null)
  // While Pay is in flight the pay owns the screen: a doubt read lands only once it has ended, and its
  // own end (a result, an error, or the record spark.ts kept) decides what shows.
  const payInFlight = useRef(false)

  // Lets the review go, and any prepare still on its way, so its handle is never paid.
  const dropReview = useCallback(() => {
    prepareSeq.current += 1
    setPreparing(false)
    setQuote(current => {
      if (current) {
        sparkDiscardBatch(current.handle)
      }
      return null
    })
    setStreetRefused(null)
  }, [])

  // The one writer of a shown doubt. No review is held beside a doubt, so whatever ends the doubt,
  // Pay pays only a list reviewed after it.
  const showDoubt = useCallback(
    (record: BatchInDoubtRecord | null) => {
      dropReview()
      setDoubt({ state: 'doubt', record })
    },
    [dropReview],
  )

  // Send is held while an emergency exit is under way. Read on each focus and again at the press of
  // Pay; only the newest read lands.
  const [exitHold, setExitHold] = useState<SendHold | 'reading'>('reading')
  const exitRead = useRef<Promise<SendHold> | null>(null)
  const readExitHold = useCallback((): Promise<SendHold> => {
    const read = exitHoldOnSend(sparkConnectedWalletId())
    exitRead.current = read
    read.then(hold => {
      if (exitRead.current === read && mounted.current) {
        setExitHold(hold)
      }
    })
    return read
  }, [])

  const readDoubt = useCallback(async () => {
    const id = sparkConnectedWalletId()
    walletId.current = id
    if (id === null) {
      setDoubt({ state: 'none' })
      return
    }
    let read: Awaited<ReturnType<typeof readBatchInDoubt>>
    try {
      read = await readBatchInDoubt(id)
    } catch {
      // A read the platform refused is no answer, so the doubt stands.
      read = { kind: 'torn' }
    }
    if (!mounted.current || payInFlight.current) {
      return
    }
    if (read.kind === 'none') {
      setDoubt({ state: 'none' })
    } else {
      showDoubt(read.kind === 'doubt' ? read.record : null)
    }
  }, [showDoubt])

  // The token's units and the balance are two reads, so a list can be checked while the balance is
  // still on its way; only the balance decides Review and Pay.
  const load = useCallback(async () => {
    const said = (cause: unknown) => {
      const code = classifyWalletError(cause)
      return code === 'unknown' ? t('batch.balanceFailed') : t(walletErrorKey(code))
    }
    const tokens = sparkGetWalletInfo().then(info => {
      if (!mounted.current) {
        return
      }
      setUnitsError(null)
      const listed = info.tokens.map(token => ({
        identifier: token.identifier,
        decimals: token.decimals,
        ticker: token.ticker,
      }))
      setUnits(listed)
      setUnit(current => listed.find(token => token.identifier === assetId) ?? current)
    }, cause => {
      if (mounted.current) {
        setUnitsError(said(cause))
      }
    })
    const read = sparkTokenBalance(assetId).then(
      answer => {
        if (mounted.current) {
          setBalance(answer)
          setBalanceError(null)
        }
      },
      cause => {
        if (mounted.current) {
          setBalance(current => (current ? { ...current, sync: 'stale' } : current))
          setBalanceError(said(cause))
        }
      },
    )
    await Promise.all([tokens, read])
  }, [assetId, t])

  useFocusEffect(
    useCallback(() => {
      readExitHold()
      readDoubt()
      load()
    }, [readExitHold, readDoubt, load]),
  )
  useSyncRefresh(load)

  // The newest units for the search's answer, which the search itself does not wait on.
  const unitOfRef = useRef(unitOf)
  unitOfRef.current = unitOf

  // A doubt is looked for in the history only on a synced balance, and found clears it. Not found or
  // no answer leaves it as it was; nothing here sends.
  const synced = balance?.sync === 'synced'
  const recordToFind = doubt.state === 'doubt' ? doubt.record : null
  useEffect(() => {
    const id = walletId.current
    if (!synced || doubt.state !== 'doubt' || id === null) {
      return
    }
    let live = true
    sparkFindBatch(id).then(found => {
      if (!live || !mounted.current) {
        return
      }
      if (found.state === 'none') {
        setDoubt({ state: 'none' })
      } else if (found.state === 'found') {
        const shown = recordToFind ? unitOfRef.current(recordToFind.tokenIdentifier) : null
        setDoubt({ state: 'none' })
        if (recordToFind !== null && shown !== null) {
          setResult({
            status: found.status,
            count: found.count,
            total: recordToFind.total,
            unit: shown,
          })
        }
      }
    })
    return () => {
      live = false
    }
  }, [synced, doubt.state, recordToFind])

  function unitOf(identifier: string): Unit | null {
    return identifier === unit?.identifier
      ? unit
      : units.find(item => item.identifier === identifier) ??
          (knownToken(identifier)
            ? {
                identifier,
                decimals: knownToken(identifier)!.decimals,
                ticker: knownToken(identifier)!.ticker,
              }
            : null)
  }

  const list = checkList(lines)
  const stage: 'list' | 'review' | 'paying' | 'unknown' =
    doubt.state === 'doubt' ? 'unknown' : paying ? 'paying' : quote ? 'review' : 'list'
  const held = exitHold === 'exit' || exitHold === 'unread'

  // Leaving the review drops its prepare, and any answer still on its way.
  const backToList = useCallback(() => {
    dropReview()
    setError(null)
  }, [dropReview])

  // While Pay is in flight the batch may be on its way, so back does nothing; on the review it returns
  // to the list. The interception ends with a result, so the overlay can leave.
  const intercept = (stage === 'review' || stage === 'paying') && result === null
  usePreventRemove(intercept, () => {
    if (!paying) {
      backToList()
    }
  })
  useLayoutEffect(() => {
    navigation.setOptions({
      gestureEnabled: !intercept,
      title: stage === 'review' || stage === 'paying' ? t('batch.review') : t('batch.title'),
    })
  }, [navigation, intercept, stage, t])

  function editLines(next: BatchLine[]) {
    prepareSeq.current += 1
    setPreparing(false)
    setLines(next)
    setError(null)
  }

  async function pasteList() {
    if (!unit) {
      return
    }
    const text = await Clipboard.getString().catch(() => '')
    // iOS can answer the read that shows its paste prompt with nothing, so an empty read waits for the
    // next tap rather than saying anything.
    if (!mounted.current || text.trim() === '') {
      return
    }
    editLines([...lines, ...parseBatchText(text, unit)])
  }

  function openSheet(index: number | null) {
    const line = index === null ? null : lines[index]
    setDraft({ address: line?.address ?? '', amount: line?.amountText ?? '' })
    setDraftIssue(null)
    setSheet({ index })
  }

  async function pasteAddress() {
    const text = await Clipboard.getString().catch(() => '')
    if (mounted.current && text.trim() !== '') {
      setDraft(current => ({ ...current, address: text.trim() }))
      setDraftIssue(null)
    }
  }

  function saveDraft() {
    if (!unit || !sheet) {
      return
    }
    const line = checkLine(draft.address, draft.amount, unit)
    if (line.issue !== null) {
      setDraftIssue(issueText(line.issue))
      return
    }
    editLines(
      sheet.index === null
        ? [...lines, line]
        : lines.map((item, i) => (i === sheet.index ? line : item)),
    )
    setSheet(null)
  }

  function removeDraft() {
    if (sheet?.index === null || sheet === null) {
      return
    }
    editLines(lines.filter((_, i) => i !== sheet.index))
    setSheet(null)
  }

  function issueText(issue: LineIssue): string {
    return issue === 'tooManyPlaces'
      ? t('batch.tooManyPlaces', { token: unit?.ticker ?? '', count: unit?.decimals ?? 0 })
      : t(ISSUE_KEY[issue])
  }

  function markRefused(indices: number[]) {
    setLines(current =>
      current.map((line, i) => (indices.includes(i) ? { ...line, issue: 'refused' } : line)),
    )
  }

  const balanceRead = (balance !== null || balanceError !== null) && exitHold !== 'reading'
  const mayReview =
    unit !== null &&
    list.ready &&
    !held &&
    balanceRead &&
    doubt.state === 'none' &&
    !preparing &&
    unitsError === null

  async function review() {
    if (!unit || !mayReview) {
      return
    }
    const seq = ++prepareSeq.current
    setPreparing(true)
    setError(null)
    const orders = list.lines.map(line => ({
      address: line.address,
      amount: line.amount as bigint,
    }))
    const prepare = sparkPrepareSendBatch(unit.identifier, orders)
    let answer: Quote | null = null
    let failure: unknown = null
    try {
      answer = await answerWithin(prepare, PREPARE_WAIT_MS)
    } catch (cause) {
      failure = cause
    }
    const current = mounted.current && prepareSeq.current === seq
    if (!current || (answer === null && failure === null)) {
      // An answer the screen no longer waits for is let go, so its prepare is never paid.
      prepare.then(
        late => sparkDiscardBatch(late.handle),
        () => undefined,
      )
    }
    if (!current) {
      return
    }
    setPreparing(false)
    if (answer) {
      setStreetRefused(null)
      setQuote(answer)
      return
    }
    if (failure instanceof BatchLinesRefused) {
      markRefused(failure.lines)
    } else if (failure instanceof BatchMismatch && failure.kind === 'invoice') {
      markRefused(failure.lines)
    } else if (failure instanceof BatchMismatch) {
      setError(t('batch.mismatch'))
    } else if (failure instanceof BatchInDoubt) {
      readDoubt()
    } else if (failure !== null && classifyWalletError(failure).startsWith('exitHeld')) {
      readExitHold()
    } else {
      const code = failure === null ? 'unknown' : classifyWalletError(failure)
      setError(code === 'unknown' ? t('send.reviewFailed') : t(walletErrorKey(code)))
    }
  }

  const streetAsks = useStreetAsk(quote?.handle ?? null, () =>
    quote ? sparkStreetCheckBatch(quote.handle) : Promise.reject(new Error('no review')),
  )

  const gate = quote
    ? batchPayGate(quote.total, balance?.balance ?? null, balance?.sync ?? 'waiting')
    : null

  async function pay() {
    if (!quote || !unit || paying || gate !== 'ok') {
      return
    }
    // Busy before the reads, so a second press cannot pass while they are out.
    payInFlight.current = true
    setPaying(true)
    setError(null)
    try {
      await payReviewed(quote, unit)
    } finally {
      payInFlight.current = false
      if (mounted.current) {
        setPaying(false)
      }
    }
  }

  async function payReviewed(reviewed: Quote, shown: Unit) {
    const { handle } = reviewed
    const hold = await readExitHold()
    if (!mounted.current) {
      return
    }
    if (hold !== 'none') {
      setExitHold(hold)
      return
    }
    const street = await streetOptionsFor(() => sparkStreetCheckBatch(handle), {
      title: t('street.promptSend'),
      cancel: t('common.cancel'),
    })
    if (!mounted.current) {
      return
    }
    if (street === null) {
      setStreetRefused(handle)
      setError(t(STREET_NOT_SENT[streetBiometry.word]))
      return
    }
    try {
      const sent = await sparkSendBatch(handle, ...street)
      if (!mounted.current) {
        return
      }
      setQuote(null)
      if (sent.status === 'failed') {
        setError(t('send.failed'))
      } else {
        setResult({ status: sent.status, count: sent.count, total: reviewed.total, unit: shown })
      }
    } catch (cause) {
      if (!mounted.current) {
        return
      }
      if (cause instanceof BatchOutcomeUnknown) {
        // The record spark.ts kept is the one shown and cleared; this batch is never offered again.
        showDoubt(cause.record)
      } else if (cause instanceof BatchInDoubt) {
        // The read ignores an answer that lands while a pay is in flight, so the pay lets go first
        // instead of relying on its `finally` running before the read answers.
        payInFlight.current = false
        readDoubt()
      } else if (cause instanceof BatchNotReady) {
        // Nothing was noted or sent and the review stays, so Pay can go once the balance allows.
        setError(
          cause.reason === 'over'
            ? t('batch.moreThanYouHave', {
                amount: withUnit(figure(balance?.balance ?? 0n, shown.decimals), shown.ticker),
              })
            : t('batch.notUpdated'),
        )
        load()
      } else if (classifyWalletError(cause) === 'streetCheck') {
        setStreetRefused(handle)
        setError(t(STREET_NOT_SENT[streetBiometry.word]))
      } else {
        // A proven refusal, an exit hold or a spent handle: nothing left and the prepare is gone, so
        // the list stays and Review prepares it again. A failure before the handle was spent leaves it
        // held in spark.ts, so it is let go here.
        sparkDiscardBatch(handle)
        setQuote(null)
        const code = classifyWalletError(cause)
        if (code === 'exitHeld' || code === 'exitHeldUnread') {
          setExitHold(code === 'exitHeld' ? 'exit' : 'unread')
        }
        setError(code === 'unknown' ? t('send.failed') : t(walletErrorKey(code)))
      }
    }
  }

  function startOver() {
    const record = doubt.state === 'doubt' ? doubt.record : null
    const count = record?.lines.length ?? 0
    setConfirm({
      title: t('batch.startOverTitle'),
      body: record ? t('batch.startOverBody', { count }) : t('batch.startOverTorn'),
      confirm: t('batch.startOver'),
      cancel: t('common.cancel'),
      danger: true,
      onConfirm: async () => {
        const id = walletId.current
        if (id === null) {
          return
        }
        // Only the record on screen is cleared; when another stands, or none, the screen reads again.
        let cleared: boolean
        try {
          cleared = await clearBatch(id, record ?? 'torn')
        } catch {
          cleared = false
        }
        if (!cleared) {
          readDoubt()
          return
        }
        if (!mounted.current) {
          return
        }
        // The list comes back as it was, checked again, only when it was for this token.
        const rebuilt =
          record && unit && record.tokenIdentifier === unit.identifier
            ? record.lines.map(line =>
                checkLine(line.address, formatBaseUnitsExact(line.amount, unit.decimals), unit),
              )
            : []
        setLines(rebuilt)
        setError(null)
        setDoubt({ state: 'none' })
      },
    })
  }

  if (result) {
    const sent = result.status === 'complete'
    const { decimals, ticker } = result.unit
    return (
      <ReceivedOverlay
        visible
        amount={{
          value: Number(formatBaseUnitsExact(result.total, decimals)),
          unit: ticker,
          // Two places, like every other token figure in the app.
          format: (n: number) => localizeAmount(fromBaseUnits(Math.round(n * 100), 2)),
        }}
        label={t(sent ? 'batch.paid' : 'batch.onItsWay', { count: result.count })}
        pending={sent ? undefined : t('send.pendingDelivery')}
        onDone={() => navigation.goBack()}
      />
    )
  }

  const holdLine = held
    ? t(exitHold === 'exit' ? 'emergencyExit.sendHeld' : 'emergencyExit.sendHeldUnread')
    : null
  const amountOf = (amount: bigint, shown: Unit) =>
    withUnit(figure(amount, shown.decimals), shown.ticker)

  if (stage === 'unknown') {
    const record = doubt.state === 'doubt' ? doubt.record : null
    const shown = record ? unitOf(record.tokenIdentifier) : null
    const count = record?.lines.length ?? 0
    return (
      <Screen
        scroll
        layout="padded"
        footer={
          <View style={styles.footer}>
            <GradientButton
              label={t('batch.seeHistory')}
              onPress={() =>
                navigation.navigate('Main', { screen: 'Tabs', params: { screen: 'History' } })
              }
            />
            <GradientButton label={t('batch.startOver')} variant="secondary" onPress={startOver} />
          </View>
        }>
        <ScreenTitle
          title={t('batch.unknownTitle')}
          subtitle={
            record && shown
              ? t('batch.unknownSubtitle', { count, amount: amountOf(record.total, shown) })
              : undefined
          }
        />
        <Notice>
          <Txt role="body">
            {record ? t('batch.unknownNotice', { count }) : t('batch.unknownTorn')}
          </Txt>
        </Notice>
        {record && shown && (
          <View style={styles.afterNotice}>
            <GlassCard style={styles.card}>
              {record.lines.map((line, i) => (
                <LineRow
                  key={i}
                  index={i}
                  address={line.address}
                  amount={amountOf(line.amount, shown)}
                />
              ))}
            </GlassCard>
          </View>
        )}
        <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
      </Screen>
    )
  }

  if (stage === 'review' || stage === 'paying') {
    const q = quote as Quote
    const left = balance !== null && balance.balance >= q.total ? balance.balance - q.total : null
    const streetRetry = streetRefused === q.handle
    const gateLine =
      gate === 'notSynced'
        ? t('batch.notUpdated')
        : gate === 'over' && unit && balance
        ? t('batch.moreThanYouHave', { amount: amountOf(balance.balance, unit) })
        : null
    const reviewLine = holdLine ?? error ?? balanceError ?? gateLine
    const streetLine = streetAsks && !streetRetry && holdLine === null
    return (
      <Screen
        scroll
        layout="padded"
        footer={
          <View style={styles.footer}>
            {(reviewLine || streetLine) && (
              <FooterAnswer>
                <View style={styles.answers}>
                  <ErrorBox message={reviewLine} />
                  {streetLine && <StreetCaption word={streetBiometry.word} />}
                </View>
              </FooterAnswer>
            )}
            <GradientButton
              label={streetRetry ? t('common.retry') : t('batch.pay', { count: q.count })}
              icon={
                streetAsks ? (
                  <TabIcon
                    name={streetBiometry.icon}
                    color={colors.onPrimary}
                    size={20}
                    strokeWidth={2.5}
                  />
                ) : undefined
              }
              onPress={pay}
              loading={paying}
              disabled={gate !== 'ok' || held}
            />
          </View>
        }>
        <View style={styles.hero}>
          <SectionLabel>{t('batch.youSend')}</SectionLabel>
          {unit && (
            <Amount
              value={figure(q.total, unit.decimals)}
              unit={unit.ticker}
              role="titleLarge"
              style={styles.heroAmount}
            />
          )}
        </View>
        <View style={styles.section}>
          <Txt role="bodyStrong" style={styles.toPeople}>
            {t('batch.toPeople', { count: q.count })}
          </Txt>
          <GlassCard style={styles.card}>
            {q.lines.map((line, i) => (
              <LineRow
                key={i}
                index={i}
                address={line.address}
                amount={unit ? amountOf(line.amount, unit) : ''}
              />
            ))}
          </GlassCard>
        </View>
        <View style={styles.section}>
          <GlassCard style={styles.card}>
            <MenuRow label={t('batch.peopleLabel')} value={String(q.count)} />
            <MenuRow
              label={t('batch.total')}
              value={unit ? amountOf(q.total, unit) : undefined}
              divider={left !== null}
            />
            {left !== null && unit && (
              <MenuRow
                label={t('batch.left', { token: unit.ticker })}
                value={
                  balance?.sync === 'synced'
                    ? amountOf(left, unit)
                    : `${amountOf(left, unit)} ${t('home.notUpdated')}`
                }
                divider={false}
              />
            )}
          </GlassCard>
        </View>
      </Screen>
    )
  }

  const listError =
    list.over > 0
      ? t('batch.tooMany', { count: list.over })
      : list.invalid > 0
      ? t('batch.fixLines', { count: list.invalid })
      : null
  const over = unit && balance && list.total > balance.balance
  const listLine = loadError ?? listError ?? error
  const summary =
    lines.length > 0 && unit ? (
      <View key="summary">
        <FigureRow label={<Txt role="bodyStrong">{t('batch.people', { count: lines.length })}</Txt>}>
          <Figure role="bodyBold" tabular>
            {amountOf(list.total, unit)}
          </Figure>
        </FigureRow>
        {balance === null ? (
          balanceError === null && <Skeleton width="50%" height={space.lg} />
        ) : (
          <Txt role="caption" tone={over ? 'danger' : 'muted'}>
            {t(over ? 'batch.moreThanYouHave' : 'batch.youHave', {
              amount: amountOf(balance.balance, unit),
            })}
            {balance.sync === 'synced' ? '' : ` ${t('home.notUpdated')}`}
          </Txt>
        )}
      </View>
    ) : null
  const answer = listLine ? <ErrorBox key="answer" message={listLine} /> : null
  return (
    <Screen
      scroll
      layout="padded"
      footer={
        <View style={styles.footer}>
          {/* Stacked, the summary alone takes the whole cap, so the answer stands before it there
              rather than under the fold. Keyed, the two trade places without mounting again, which
              would read the answer out a second time. */}
          {(summary || answer) && (
            <FooterAnswer>
              <View style={styles.answers}>{sideBySide ? [summary, answer] : [answer, summary]}</View>
            </FooterAnswer>
          )}
          {holdLine === null && lines.length > 0 && (
            <GradientButton
              label={t('batch.review')}
              onPress={review}
              loading={preparing}
              disabled={!mayReview}
            />
          )}
        </View>
      }>
      {doubt.state === 'reading' ? (
        <Skeleton width="100%" height={space.xxl} />
      ) : holdLine !== null ? (
        <Notice>
          <Txt role="body">{holdLine}</Txt>
        </Notice>
      ) : (
        <View>
          <Txt role="body" tone="muted">
            {t('batch.hint')}
          </Txt>
          <Row gap="sm" style={styles.hintActions}>
            <View style={lines.length === 0 ? styles.grow : undefined}>
              <GradientButton
                label={t('batch.pasteList')}
                variant="secondary"
                icon={<TabIcon name="paste" color={colors.text} size={18} strokeWidth={2} />}
                onPress={pasteList}
              />
            </View>
            {lines.length === 0 && (
              <View style={styles.grow}>
                <GradientButton
                  label={t('batch.addPerson')}
                  variant="secondary"
                  icon={<TabIcon name="plus" color={colors.text} size={18} strokeWidth={2} />}
                  onPress={() => openSheet(null)}
                />
              </View>
            )}
          </Row>
        </View>
      )}
      {lines.length > 0 && (
        <View style={styles.section}>
          <SectionLabel style={styles.sectionLabel}>
            {t('batch.people', { count: lines.length })}
          </SectionLabel>
          {lines.map((line, i) => {
            const repeats = list.repeats.get(line.address) ?? 0
            return (
              <LineRow
                key={i}
                index={i}
                address={line.address}
                amount={
                  unit && line.amount !== null ? amountOf(line.amount, unit) : line.amountText
                }
                warning={repeats > 1 ? t('batch.appears', { count: repeats }) : undefined}
                issue={line.issue !== null ? issueText(line.issue) : undefined}
                onPress={holdLine === null ? () => openSheet(i) : undefined}
              />
            )
          })}
          {holdLine === null && (
            <View style={styles.addRow}>
              <Touch onPress={() => openSheet(null)} feedback="row" label={t('batch.addPerson')}>
                <Row gap="xs" pad="default">
                  <TabIcon name="plus" color={colors.primaryInk} size={18} strokeWidth={2.5} />
                  <Txt role="bodyStrong" tone="accent">
                    {t('batch.addPerson')}
                  </Txt>
                </Row>
              </Touch>
            </View>
          )}
        </View>
      )}
      <Sheet
        visible={sheet !== null}
        onClose={() => setSheet(null)}
        closeLabel={t('common.close')}
        keyboard>
        <View style={styles.sheet}>
          <Txt role="subheading" wholeWords unspacedWraps>{t('batch.addPerson')}</Txt>
          <View style={styles.fields}>
            <Field
              label={t('batch.address')}
              value={draft.address}
              onChangeText={text => {
                setDraft(current => ({ ...current, address: text }))
                setDraftIssue(null)
              }}
              autoCapitalize="none"
              autoCorrect={false}
              ltr
              trailing={
                <Touch onPress={pasteAddress} feedback="surface" label={t('send.paste')}>
                  <TabIcon name="paste" color={colors.textSecondary} size={20} strokeWidth={2} />
                </Touch>
              }
            />
            <Field
              label={t('batch.amountIn', { token: unit?.ticker ?? '' })}
              value={draft.amount}
              onChangeText={text => {
                setDraft(current => ({ ...current, amount: text }))
                setDraftIssue(null)
              }}
              keyboardType="decimal-pad"
              error={draftIssue ?? undefined}
            />
          </View>
          <View style={styles.sheetActions}>
            <GradientButton
              label={t(sheet?.index === null ? 'batch.add' : 'batch.save')}
              onPress={saveDraft}
            />
            {sheet !== null && sheet.index !== null && (
              <GradientButton
                label={t('common.remove')}
                variant="secondary"
                onPress={removeDraft}
              />
            )}
          </View>
        </View>
      </Sheet>
    </Screen>
  )
}

// One person of the list: the address cut in the middle, the amount, and under them what the check says.
function LineRow({
  index,
  address,
  amount,
  warning,
  issue,
  onPress,
}: {
  index: number
  address: string
  amount: string
  warning?: string
  issue?: string
  onPress?: () => void
}): React.JSX.Element {
  const colors = useColors()
  const body = (
    <View style={[styles.line, index > 0 && dividerTop(colors)]}>
      <FigureRow label={<ChunkedAddress value={address} chunked={false} />}>
        <Figure role="bodyBold" tabular>
          {amount}
        </Figure>
      </FigureRow>
      {(warning || issue) && (
        <View>
          {warning && (
            <Row gap="xs" style={styles.note}>
              <TabIcon name="alert" color={colors.primaryInk} size={14} strokeWidth={2.5} />
              <Txt role="caption" tone="muted">
                {warning}
              </Txt>
            </Row>
          )}
          {issue && (
            <Row gap="xs" style={styles.note}>
              <TabIcon name="alert" color={colors.danger} size={14} strokeWidth={2.5} />
              <Txt role="caption" tone="danger">
                {issue}
              </Txt>
            </Row>
          )}
        </View>
      )}
    </View>
  )
  return onPress ? (
    <Touch onPress={onPress} feedback="row" label={address}>
      {body}
    </Touch>
  ) : (
    body
  )
}

const styles = StyleSheet.create({
  footer: stackedFooter,
  // The footer's own gap, kept between what FooterAnswer holds.
  answers: { gap: stackedFooter.gap },
  hintActions: { marginTop: rhythm.hintToContent },
  grow: { flex: 1 },
  section: { marginTop: rhythm.section },
  sectionLabel: { marginBottom: rhythm.sectionLabelToList },
  line: { paddingVertical: space.md },
  note: { marginTop: space.xs },
  addRow: { marginTop: space.xs },
  hero: { alignItems: 'center' },
  heroAmount: { marginTop: space.sm },
  toPeople: { marginBottom: space.md },
  // GlassCard's own padding at the sides; each row brings its own above and below.
  card: { paddingVertical: 0 },
  afterNotice: { marginTop: rhythm.titleToContent },
  sheet: { gap: rhythm.groupToAction },
  fields: { gap: space.lg },
  sheetActions: { gap: space.md },
})
