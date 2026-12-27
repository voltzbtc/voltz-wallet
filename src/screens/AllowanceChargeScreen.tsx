import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Field } from '../components/Field'
import { FigureRow } from '../components/FigureRow'
import { Notice } from '../components/Notice'
import { ErrorBox } from '../components/ErrorBox'
import { GradientButton } from '../components/GradientButton'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { SuccessMark } from '../components/SuccessMark'
import { Txt } from '../components/Txt'
import { space, stackedFooter } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useAnnounced } from '../hooks/useAnnounced'
import { holdName } from '../i18n/direction'
import type { RootStackParamList } from '../navigation/RootNavigator'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkCharge,
  sparkConnectedWalletId,
  sparkPrepareCharge,
  sparkStartChargeOver,
} from '../wallet/spark'
import {
  ALLOWANCE_TOKEN,
  allowanceErrorKey,
  chargeVerdict,
  maxThisCharge,
  parseAllowanceAmount,
  pullDeadlinePassed,
  receivedRowState,
  remainingOf,
  shortAddress,
  type ChargeSettlement,
  type ChargeVerdict,
  type PairRecordState,
  type PullOutcome,
  type RecordAfterRejection,
} from '../wallet/allowance'
import { usdbFigure, viewFromParam } from '../wallet/allowanceFormat'
import { readAllowanceStore } from '../wallet/allowanceStore'
import { readPullInDoubt, samePair, sameRecord, type PreparedPull, type PullPair, type PullRecord } from '../wallet/pullInDoubt'
import { resumeCharges } from '../wallet/chargeResume'
import { exitHoldOnSend, type SendHold } from '../wallet/exitHold'
import { ChargeInDoubt, ReceiveHeldByExit } from '../wallet/errors'
import { answerWithin } from '../wallet/answerWithin'
import { readBootClock } from '../wallet/relock'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'

type Nav = NativeStackNavigationProp<RootStackParamList>

// The pair as the focus check found it. Charge opens only once this wallet's own resume answered and the
// record and the exit hold were read (D-l); a pair in doubt, lapsed or unreadable shows T8's words for it
// and no Charge (D-q). Lapsed and unreadable offer See History, and Start over where T8 offers it: on a
// lapse a call after the deadline answered (D-p) and on a torn file, never on a read the platform refused
// (D-e). `unresolved` is a session wallet that could not be read, which is never taken to be the primary
// one (I15).
type Gate =
  | { kind: 'checking' }
  | { kind: 'unresolved' }
  | { kind: 'open' }
  | { kind: 'held'; hold: 'exit' | 'unread' }
  | { kind: 'inDoubt'; amount: bigint }
  | { kind: 'lapsed'; amount: bigint }
  | { kind: 'unreadable'; startOver: boolean }

type Said = Extract<ChargeVerdict, { kind: 'say' }>

// One charge on this screen. `idle` carries what the last attempt could not do, which never charged.
type Step =
  | { kind: 'idle'; error: string | null }
  | { kind: 'preparing' }
  | { kind: 'charging'; amount: bigint }
  | { kind: 'settled'; verdict: Said; amount: bigint }

const RECEIVED_KEY = 'allowance.charge.received'
const CHECKING_KEY = 'allowance.charge.checking'
const NOT_SAVED_KEY = 'allowance.charge.notSaved'
const PREPARE_FAILED_KEY = 'allowance.charge.prepareFailed'
const NOT_OVER_KEY = 'store.retry'

/**
 * T9, one charge on an allowance granted to this wallet. The amount is read in USDB base units, exactly;
 * the prepare decides the rest and its answer is what the confirm names. A prepare or a charge that does
 * not answer within the cap says so and a late prepare never opens the confirm (D-k). Once a charge
 * settles the screen says how and offers no other (D-m); only a charge that was never written, or one
 * refused before it, lets the person try again.
 */
export function AllowanceChargeScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const navigation = useNavigation<Nav>()
  const { params } = useRoute<RouteProp<RootStackParamList, 'AllowanceCharge'>>()
  const [view] = useState(() => viewFromParam(params.view))
  const [walletId, setWalletId] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [gate, setGate] = useState<Gate>({ kind: 'checking' })
  const [step, setStep] = useState<Step>({ kind: 'idle', error: null })
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  // The last Start over did not go through, so the pair is as it was.
  const [notOver, setNotOver] = useState(false)
  const alive = useRef(true)
  const checkSeq = useRef(0)
  const stepSeq = useRef(0)
  // A tap lands before the state it set is drawn, so two taps in one tick would start two calls.
  const busy = useRef(false)
  const stepRef = useRef(step)
  stepRef.current = step

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const pair: PullPair = { payerAddress: view.ownerAddress, tokenIdentifier: view.tokenIdentifier }
  const pairRef = useRef(pair)
  // The record this focus found lapsed, whose call the operator answered past the deadline.
  const lapsed = useRef<PullRecord | null>(null)

  const show = useCallback((seq: number, settled: ChargeSettlement, amount: bigint, wallet: string, again: (w: string) => void) => {
    if (!alive.current || seq !== stepSeq.current) {
      return
    }
    const verdict = chargeVerdict(settled)
    if (verdict.kind === 'resume') {
      // Another call of this wallet holds its turn, so the pair is checked afresh before anything else.
      busy.current = false
      setStep({ kind: 'idle', error: null })
      again(wallet)
      return
    }
    // Neither charged anything, so the line shows as the last attempt's error and Charge opens again.
    if (verdict.key === NOT_SAVED_KEY || verdict.key === PREPARE_FAILED_KEY) {
      busy.current = false
      setStep({ kind: 'idle', error: verdict.key })
      return
    }
    setStep({ kind: 'settled', verdict, amount })
  }, [])

  // Each focus runs this wallet's resume, then reads the pair's record and the exit hold. A resume that
  // answers this pair while the screen says it is checking updates what it says. A resume with no answer
  // by the cap counts as none, so the record decides and a pair on disk stays in doubt; the call keeps
  // running and the next focus reads its answer. `keep` leaves an ended pair's words and actions up while
  // it is read again, which offers no Charge meanwhile. A record found lapsed stays so when that read hears
  // nothing, since the answer past its deadline still stands; an end the operator gives replaces it.
  const check = useCallback(
    function again(wallet: string, keep = false) {
      const seq = ++checkSeq.current
      if (!keep) {
        lapsed.current = null
      }
      setGate(prev => (keep && (prev.kind === 'lapsed' || prev.kind === 'unreadable') ? prev : { kind: 'checking' }))
      const hold = exitHoldOnSend(sparkConnectedWalletId()).catch((): SendHold => 'unread')
      const resumed = answerWithin(
        resumeCharges(wallet).then(
          answer =>
            answer.kind === 'read'
              ? (answer.charges.find(charge => samePair(charge.record.response, pairRef.current))?.outcome ?? null)
              : null,
          (): PullOutcome | null => null,
        ),
        ALLOWANCE_SYNC_WAIT_MS,
      )
      resumed.then(async outcome => {
        let record: PairRecordState = 'none'
        let found: PullRecord | null = null
        try {
          const read = await readPullInDoubt(wallet)
          if (read.kind === 'torn') {
            record = 'torn'
          } else {
            found = read.records.find(r => samePair(r.response, pairRef.current)) ?? null
            record = found ? 'present' : 'none'
          }
        } catch {
          record = 'unread'
        }
        const exit = await hold
        if (!alive.current || seq !== checkSeq.current) {
          return
        }
        const current = stepRef.current
        if (outcome && current.kind === 'settled' && current.verdict.key === CHECKING_KEY) {
          show(stepSeq.current, { outcome }, current.amount, wallet, again)
        }
        const heardNothing = outcome === null || outcome.kind === 'checking'
        const stillLapsed =
          heardNothing && found !== null && lapsed.current !== null && sameRecord(found, lapsed.current)
        const state = receivedRowState({
          record,
          deadlinePassed:
            found !== null &&
            pullDeadlinePassed(found.response.expiryTime, found, { wallMs: Date.now(), boot: readBootClock() }),
          answeredAfterDeadline: found !== null && (outcome?.kind === 'lapsed' || stillLapsed),
          exitHold: exit === 'none' ? 'none' : exit,
        })
        lapsed.current = state.kind === 'lapsed' ? found : null
        setGate(
          state.kind === 'active'
            ? { kind: 'open' }
            : state.kind === 'held'
              ? { kind: 'held', hold: state.hold }
              : state.kind === 'unreadable'
                ? { kind: 'unreadable', startOver: state.startOver }
                : { kind: state.kind, amount: found?.response.amount ?? 0n },
        )
      })
    },
    [show],
  )

  useFocusEffect(
    useCallback(() => {
      let cancelled = false
      setNotOver(false)
      getActiveWalletId().then(
        found => {
          if (cancelled) {
            return
          }
          const wallet = found ?? PRIMARY_ID
          setWalletId(wallet)
          readAllowanceStore(wallet).then(
            read => alive.current && setName(read.kind === 'present' ? (read.record.names.get(view.id) ?? null) : null),
            () => {},
          )
          check(wallet)
        },
        () => {
          if (cancelled) {
            return
          }
          checkSeq.current++
          setWalletId(null)
          setGate({ kind: 'unresolved' })
        },
      )
      return () => {
        cancelled = true
      }
    }, [check, view.id]),
  )

  const max = maxThisCharge(view)
  const read = text.trim().length > 0 ? parseAllowanceAmount(text) : null
  const units = read !== null && 'units' in read ? read.units : null
  const overMax = units !== null && max !== null && units > max
  const shownName = holdName(name || shortAddress(view.ownerAddress))
  const errorArgs = {
    max: view.maxPerPayment === null ? '' : usdbFigure(view.maxPerPayment),
    remaining: usdbFigure(remainingOf(view) ?? 0n),
  }

  // Nothing charges on a lapsed or unreadable pair until it starts over, so its actions take Charge's place.
  const ended = gate.kind === 'lapsed' || gate.kind === 'unreadable'
  // A record the device cannot read offers no Start over, so no line asks to try one again.
  const startsOver = gate.kind === 'lapsed' || (gate.kind === 'unreadable' && gate.startOver)
  const endedLine =
    gate.kind === 'lapsed'
      ? t('allowance.received.lapsed', { amount: usdbFigure(gate.amount) })
      : gate.kind === 'unreadable'
        ? t('allowance.received.unreadable')
        : null
  // One notice at a time above the button. What holds Charge now wins over what the last attempt could not
  // do, since that attempt charged nothing and its line may ask to try again while Charge cannot answer.
  // An ended pair says why in the body, over the actions that take Charge's place, so the last attempt's
  // line gives way to that too.
  const holding =
    gate.kind === 'held'
      ? t(gate.hold === 'exit' ? 'allowance.charge.exitHeld' : 'emergencyExit.receiveHeldUnread')
      : gate.kind === 'inDoubt'
        ? t('allowance.received.inDoubt', { amount: usdbFigure(gate.amount) })
        : null
  const settledLine =
    step.kind !== 'settled'
      ? null
      : step.verdict.key === RECEIVED_KEY
        ? t(RECEIVED_KEY, { amount: usdbFigure(step.amount) })
        : [t(step.verdict.key, errorArgs), step.verdict.clockKey && t(step.verdict.clockKey)].filter(Boolean).join(' ')
  // A Notice and a title say nothing to a screen reader as they appear, unlike the errors here, which are
  // an ErrorBox or a Field. A charge in flight answers on its own, so the gate behind it stays quiet.
  useAnnounced(step.kind === 'charging' ? null : (settledLine ?? holding ?? endedLine))

  const charge = async (prepared: PreparedPull, wallet: string) => {
    if (busy.current) {
      return
    }
    busy.current = true
    const seq = ++stepSeq.current
    setStep({ kind: 'charging', amount: prepared.amount })
    const run: Promise<ChargeSettlement> = sparkCharge(wallet, prepared).then(
      outcome => ({ outcome }),
      async (rejected: unknown) => ({ rejected, record: await recordAfter(wallet, pairRef.current) }),
    )
    const first = await answerWithin(run, ALLOWANCE_SYNC_WAIT_MS)
    if (first !== null) {
      show(seq, first, prepared.amount, wallet, check)
      return
    }
    // The call keeps running, and its answer replaces the checking line while the screen is up.
    show(seq, { unanswered: true }, prepared.amount, wallet, check)
    run.then(late => show(seq, late, prepared.amount, wallet, check))
  }

  const prepare = async () => {
    if (walletId === null || busy.current || gate.kind !== 'open' || units === null || overMax) {
      return
    }
    busy.current = true
    setNotOver(false)
    const wallet = walletId
    const seq = ++stepSeq.current
    setStep({ kind: 'preparing' })
    const exit = await exitHoldOnSend(sparkConnectedWalletId()).catch((): SendHold => 'unread')
    if (!alive.current || seq !== stepSeq.current) {
      return
    }
    if (exit !== 'none') {
      busy.current = false
      setGate({ kind: 'held', hold: exit })
      setStep({ kind: 'idle', error: null })
      return
    }
    const answer = await answerWithin(
      sparkPrepareCharge(wallet, view, units).then(
        prepared => ({ prepared }),
        (cause: unknown) => ({ cause }),
      ),
      ALLOWANCE_SYNC_WAIT_MS,
    )
    if (!alive.current || seq !== stepSeq.current) {
      return
    }
    busy.current = false
    // A prepare writes and sends nothing, so one with no answer by the cap charged nothing, and its late
    // answer reaches no one.
    if (answer === null) {
      stepSeq.current++
      setStep({ kind: 'idle', error: 'allowance.charge.offline' })
      return
    }
    if ('cause' in answer) {
      setStep({ kind: 'idle', error: null })
      if (answer.cause instanceof ChargeInDoubt) {
        check(wallet)
        return
      }
      if (answer.cause instanceof ReceiveHeldByExit) {
        setGate({ kind: 'held', hold: answer.cause.hold })
        return
      }
      setStep({ kind: 'idle', error: allowanceErrorKey('prepare', answer.cause) })
      return
    }
    const { prepared } = answer
    setStep({ kind: 'idle', error: null })
    setConfirm({
      title: t('allowance.charge.confirm', { amount: usdbFigure(prepared.amount), name: shownName }),
      identifier: !name,
      confirm: t('allowance.charge.button'),
      cancel: t('common.cancel'),
      onConfirm: () => charge(prepared, wallet),
    })
  }

  const toHistory = () => navigation.navigate('Main', { screen: 'Tabs', params: { screen: 'History' } })

  // Start over takes the pair's record as it is on disk now, or sets aside a torn one, then goes back to
  // the list, which reads the pair afresh. One that did not go through stays here, says so and reads the
  // pair again.
  const startOver = () => {
    setNotOver(false)
    setConfirm({
      title: t('allowance.received.startOverTitle'),
      body: t('allowance.received.startOverBody'),
      confirm: t('allowance.received.startOver'),
      cancel: t('common.cancel'),
      onConfirm: async () => {
        if (walletId === null) {
          return
        }
        const what = await recordToStartOver(walletId, pairRef.current)
        const over =
          what === 'gone' || (what !== 'unread' && (await sparkStartChargeOver(walletId, what).catch(() => false)))
        if (!alive.current) {
          return
        }
        if (over) {
          navigation.goBack()
          return
        }
        setNotOver(true)
        check(walletId, true)
      },
    })
  }

  const unit = (
    <Txt role="body" tone="muted">
      {ALLOWANCE_TOKEN.ticker}
    </Txt>
  )
  const title = <ScreenTitle title={t('allowance.charge.title', { name: shownName })} />
  const sheet = <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
  // History is the step the line asks for first, so it leads (D8b); Start over follows it.
  const actions = (history: boolean, again: boolean) => (
    <>
      {history && <GradientButton label={t('allowance.received.seeHistory')} onPress={toHistory} />}
      {again && <GradientButton label={t('allowance.received.startOver')} variant="secondary" onPress={startOver} />}
    </>
  )

  if (step.kind === 'settled' && step.verdict.key === RECEIVED_KEY) {
    return (
      <Screen
        key="received"
        layout="center"
        footer={
          <View style={styles.footer}>
            <GradientButton label={t('allowance.charge.done')} onPress={() => navigation.goBack()} />
          </View>
        }
      >
        <View style={styles.received}>
          <SuccessMark />
          <ScreenTitle centered title={t(RECEIVED_KEY, { amount: usdbFigure(step.amount) })} />
        </View>
      </Screen>
    )
  }

  if (step.kind === 'charging' || step.kind === 'settled') {
    const said = step.kind === 'settled' ? step.verdict : null
    // Only a call this screen still waits on draws the loading button; a settled checking says the app
    // checks on its own, so it offers Done.
    const final = said !== null && (said.history || said.startOver)
    const footer = (
      <View style={styles.footer}>
        {final && notOver && (
          <FooterAnswer>
            <ErrorBox message={t(NOT_OVER_KEY)} />
          </FooterAnswer>
        )}
        {said === null ? (
          <GradientButton label={t('allowance.charge.charging')} loading onPress={() => {}} />
        ) : final ? (
          actions(said.history, said.startOver)
        ) : (
          <GradientButton label={t('allowance.charge.done')} onPress={() => navigation.goBack()} />
        )}
      </View>
    )
    return (
      <Screen scroll layout="padded" footer={footer}>
        {title}
        <View style={styles.body}>
          {said !== null && (
            <Notice tone={toneOf(said.key)}>
              <Txt role="body">{t(said.key, errorArgs)}</Txt>
              {said.clockKey !== undefined && <Txt role="body">{t(said.clockKey)}</Txt>}
            </Notice>
          )}
          <FigureRow label={t('allowance.charge.amount')}>
            <Txt role="bodyStrong">{usdbFigure(step.amount)}</Txt>
          </FigureRow>
        </View>
        {sheet}
      </Screen>
    )
  }

  const canCharge = gate.kind === 'open' && step.kind === 'idle' && units !== null && !overMax
  const failed =
    gate.kind === 'unresolved'
      ? t(PREPARE_FAILED_KEY)
      : ended
        ? startsOver && notOver
          ? t(NOT_OVER_KEY)
          : null
        : step.kind === 'idle' && step.error !== null
          ? t(step.error, errorArgs)
          : null
  const fieldError =
    read !== null && 'error' in read
      ? t(read.error, { count: read.count })
      : overMax && max !== null
        ? t('allowance.charge.max', { max: usdbFigure(max) })
        : undefined
  return (
    <Screen
      scroll
      keyboard
      layout="padded"
      footer={
        <View style={styles.footer}>
          {/* The answer to a tap on Charge, and what keeps Charge from answering, sit above the button,
              where neither the keyboard nor a long body at the largest text size can hide them. */}
          {(holding !== null || failed !== null) && (
            <FooterAnswer>
              {holding !== null ? (
                <Notice>
                  <Txt role="body">{holding}</Txt>
                </Notice>
              ) : (
                <ErrorBox message={failed} />
              )}
            </FooterAnswer>
          )}
          {ended ? (
            actions(true, startsOver)
          ) : (
            <GradientButton
              label={t(step.kind === 'preparing' ? 'allowance.charge.preparing' : 'allowance.charge.button')}
              loading={step.kind === 'preparing'}
              disabled={!canCharge}
              onPress={prepare}
            />
          )}
        </View>
      }
    >
      {title}
      <View style={styles.body}>
        {endedLine !== null && (
          <Notice tone={gate.kind === 'unreadable' ? 'danger' : undefined}>
            <Txt role="body">{endedLine}</Txt>
          </Notice>
        )}
        {!ended && (
          <Field
            label={t('allowance.charge.amount')}
            value={text}
            onChangeText={setText}
            keyboardType="decimal-pad"
            trailing={unit}
            hint={max !== null ? t('allowance.charge.max', { max: usdbFigure(max) }) : undefined}
            error={fieldError}
          />
        )}
      </View>
      {sheet}
    </Screen>
  )
}

// A charge that ended, or a hold, reads as a warning; one the network refused, or a record that cannot
// be read, as danger.
function toneOf(key: string): 'warning' | 'danger' {
  return key === CHECKING_KEY ||
    key === 'allowance.charge.lapsed' ||
    key === 'allowance.charge.exitHeld' ||
    key === 'emergencyExit.receiveHeldUnread'
    ? 'warning'
    : 'danger'
}

// The pair's record read after a charge rejected, which decides what the rejection proves (D-j).
async function recordAfter(wallet: string, pair: PullPair): Promise<RecordAfterRejection> {
  try {
    const read = await readPullInDoubt(wallet)
    if (read.kind === 'torn') {
      return 'torn'
    }
    return read.records.some(r => samePair(r.response, pair)) ? 'present' : 'absent'
  } catch {
    return 'failed'
  }
}

// What Start over takes: the pair's record, or a torn file set aside. A record already gone leaves nothing
// to take, and a read the platform refused proves nothing about the file, so nothing is taken then either.
async function recordToStartOver(wallet: string, pair: PullPair): Promise<PullRecord | 'torn' | 'gone' | 'unread'> {
  try {
    const read = await readPullInDoubt(wallet)
    if (read.kind === 'torn') {
      return 'torn'
    }
    return read.records.find(r => samePair(r.response, pair)) ?? 'gone'
  } catch {
    return 'unread'
  }
}

const useStyles = makeStyles(() => ({
  body: { gap: space.lg },
  // Screen's footer spans the screen's width, so every footer pads its own actions.
  footer: stackedFooter,
  received: { alignSelf: 'stretch', alignItems: 'center', gap: space.lg },
}))
