import React, { useEffect, useReducer, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Sheet } from './Sheet'
import { Field } from './Field'
import { Txt } from './Txt'
import { Touch } from './Touch'
import { Skeleton } from './Skeleton'
import { ErrorBox } from './ErrorBox'
import { Card } from './Card'
import { DirectionBadge } from './DirectionBadge'
import { FigureRow } from './FigureRow'
import { Notice } from './Notice'
import { GradientButton } from './GradientButton'
import { radius, space, touch } from '../theme'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { makeStyles } from '../hooks/useTheme'
import {
  ALLOWANCE_TOKEN,
  afterMove,
  moveKey,
  moveNeedsReread,
  moveSheet,
  moveSourceOf,
  parseAllowanceAmount,
  startMove,
  transferWithin,
  type MoveDirection,
  type MoveRun,
  type MoveSource,
  type TransferAnswer,
} from '../wallet/allowance'
import { usdbFieldText, usdbFigure } from '../wallet/allowanceFormat'
import { clearsAt, conversionStatusText } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkAddToAllowance,
  sparkAllowanceBalance,
  sparkConnectedWalletId,
  sparkGetWalletInfo,
  sparkMoveFromAllowance,
  sparkSyncState,
} from '../wallet/spark'

type Props = {
  walletId: string
  // Null while the sheet is closed.
  direction: MoveDirection | null
  onClose: () => void
  // Called once a move answered, whatever the answer, so the screen re-reads its own figures.
  onMoved: () => void
  onHistory: () => void
}

// A move that is out, by wallet. It lives outside the sheet, so closing and opening the sheet again
// neither forgets the send nor lets a second one go beside it, since a token transfer has no
// idempotency key. The entry leaves once the SDK's send settles, which can be long after the wait passed
// and the sheet said unknown; until then a reopened sheet says unknown again and offers no new move.
type Leg = { direction: MoveDirection; amount: bigint; answer: Promise<TransferAnswer> }
const legs = new Map<string, Leg>()

// Where the dollars of a move come from: the wallet's own USDB to add, account 2's balance to move back.
async function readSource(walletId: string, direction: MoveDirection): Promise<MoveSource> {
  if (direction === 'back') {
    return moveSourceOf(await sparkAllowanceBalance(walletId))
  }
  try {
    const info = await sparkGetWalletInfo()
    const held = info.tokens.find(token => token.identifier === ALLOWANCE_TOKEN.identifier)
    return { units: BigInt(held?.balanceBaseUnits ?? 0), sync: info.sync }
  } catch {
    return 'failed'
  }
}

/**
 * T6, one sheet for both moves between the wallet and its balance for charges. A move has no
 * idempotency key, so an answer that does not prove the outcome leaves the button off, offers History
 * and re-reads the figures once (M11); "Pronto" is said only for Completed (M10), and an answer that
 * arrives for a wallet that is no longer connected is dropped (I22).
 */
export function AllowanceMoveSheet({ walletId, direction, onClose, onMoved, onHistory }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const [shown, setShown] = useState<MoveDirection>(direction ?? 'add')
  const [source, setSource] = useState<MoveSource>('inFlight')
  const [typed, setTyped] = useState('')
  const [run, setRun] = useState<MoveRun>({ step: 'idle' })
  // The amount of the move that answered and when, in seconds, for the line and the pending row.
  const [moved, setMoved] = useState<{ amount: bigint; atSec: number } | null>(null)
  const runRef = useRef<MoveRun>({ step: 'idle' })
  const session = useRef(0)
  const reads = useRef(0)

  const setRunBoth = (next: MoveRun) => {
    runRef.current = next
    setRun(next)
  }

  // Only the last read asked for lands, so one that began before a sync never replaces the synced figure.
  const readFigure = (way: MoveDirection) => {
    const mine = session.current
    reads.current += 1
    const nth = reads.current
    readSource(walletId, way).then(figure => {
      if (session.current === mine && reads.current === nth) {
        setSource(figure)
      }
    })
  }
  const readFigureRef = useRef(readFigure)
  readFigureRef.current = readFigure

  // Takes the leg's answer into the sheet when the sheet is still the session that waits for it.
  const follow = async (leg: Leg, mine: number) => {
    const answer = await leg.answer
    if (session.current !== mine) {
      return
    }
    const next = afterMove(runRef.current, answer, sparkConnectedWalletId())
    setRunBoth(next)
    if (next.step !== 'answered') {
      return
    }
    setMoved({ amount: leg.amount, atSec: Math.floor(Date.now() / 1000) })
    onMoved()
    if (moveNeedsReread(next)) {
      // One re-read of the figure, never a second send.
      readFigure(leg.direction)
    }
  }
  const followRef = useRef(follow)
  followRef.current = follow

  useEffect(() => {
    if (direction === null) {
      return
    }
    session.current += 1
    const mine = session.current
    // A move still out for this wallet is shown as it is, whichever way the sheet was opened.
    const leg = legs.get(walletId)
    const way = leg?.direction ?? direction
    setShown(way)
    setTyped(leg ? usdbFieldText(leg.amount) : '')
    setMoved(null)
    setSource('inFlight')
    setRunBoth(leg ? { step: 'moving', walletId } : { step: 'idle' })
    if (leg) {
      followRef.current(leg, mine)
    }
    readFigureRef.current(way)
  }, [direction, walletId])

  // The button waits for a sync, so the sheet hears it and needs no tap to let the move go. The sync is
  // read as the sheet draws, and a read that fails again changes no state, so the draw is asked for.
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  useSyncRefresh(() => {
    redraw()
    if (direction !== null && runRef.current.step !== 'moving') {
      readFigure(shown)
    }
  })

  const read = parseAllowanceAmount(typed)
  const amount = 'units' in read ? read.units : null
  const input = {
    walletId,
    connectedWalletId: sparkConnectedWalletId(),
    online: sparkSyncState() !== 'stale',
    source,
    amount,
    run,
  }
  const sheet = moveSheet(input)

  const go = () => {
    const started = startMove(input)
    if (started.step !== 'moving' || runRef.current.step === 'moving' || amount === null || legs.has(walletId)) {
      return
    }
    setRunBoth(started)
    const send = shown === 'add' ? sparkAddToAllowance(walletId, amount) : sparkMoveFromAllowance(walletId, amount)
    // A send that never answers ends as move.unknown with History, never as a sheet stuck on Movendo.
    const answer = transferWithin(send, shown === 'add' ? 'add' : 'move', ALLOWANCE_SYNC_WAIT_MS)
    const leg: Leg = { direction: shown, amount, answer }
    legs.set(walletId, leg)
    const release = () => {
      if (legs.get(walletId) === leg) {
        legs.delete(walletId)
      }
    }
    send.then(release, release)
    return follow(leg, session.current)
  }

  const line = moveKey(shown, run)
  const outcome = run.step === 'answered' ? run.outcome : null
  const ended = outcome === 'done' || outcome === 'pending' || outcome === 'unknown'
  // What holds the button now wins over what the last attempt could not do, which moved nothing.
  const error =
    sheet.notice ?? (outcome === 'refused' || outcome === 'exitHeld' || outcome === 'exitUnread' ? line : null)
  const amountError = typed.length > 0 && 'error' in read ? t(read.error, { count: read.count }) : undefined

  return (
    <Sheet visible={direction !== null} onClose={onClose} closeLabel={t('common.close')} keyboard>
      {/* With the keyboard up, or at a large text size, the content passes the sheet's cap, and the button
          ends it. A tap reaches the button or the chip with the keyboard still up. */}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <Txt role="title" wholeWords unspacedWraps>{t(shown === 'add' ? 'allowance.move.addTitle' : 'allowance.move.backTitle')}</Txt>
        <Txt role="caption" tone="muted">
          {t(shown === 'add' ? 'allowance.move.addNote' : 'allowance.move.backNote')}
        </Txt>
        {!ended && (
          <Field
            // No line above the box (Figma C7), so the input is named by the sheet's title.
            accessibilityLabel={t(shown === 'add' ? 'allowance.move.addTitle' : 'allowance.move.backTitle')}
            value={typed}
            onChangeText={setTyped}
            keyboardType="decimal-pad"
            error={amountError}
            invalid={amountError !== undefined}
            editable={run.step !== 'moving'}
            trailing={<Txt role="bodyStrong">{ALLOWANCE_TOKEN.ticker}</Txt>}
          />
        )}
        {outcome !== 'done' && outcome !== 'pending' && (
          <View style={styles.available}>
            {sheet.loading ? (
              <Skeleton width={160} height={14} />
            ) : sheet.available !== null ? (
              <View style={styles.figure}>
                {/* An amount past the figure turns it to the danger tone, and the button stays off (Figma C7i). */}
                <Txt role="caption" tone={sheet.over ? 'danger' : 'muted'}>
                  {t('allowance.move.available', { amount: usdbFigure(sheet.available) })}
                </Txt>
                {sheet.stale && (
                  <Txt role="caption" tone="muted">
                    {t('allowance.balance.stale')}
                  </Txt>
                )}
              </View>
            ) : null}
            {sheet.all !== null && !ended && (
              <Touch
                onPress={() => setTyped(usdbFieldText(sheet.all ?? 0n))}
                feedback="surface"
                style={styles.chip}
              >
                <Txt role="label">{t('allowance.move.all')}</Txt>
              </Touch>
            )}
          </View>
        )}
        {outcome === 'pending' && moved !== null && (
          // The move as History will list it, still pending (Figma C7f).
          <Card padding="none">
            <View style={styles.row}>
              <DirectionBadge direction={shown === 'add' ? 'sent' : 'received'} size={40} />
              <FigureRow
                style={styles.rowBody}
                label={
                  <View>
                    <Txt role="bodyStrong">{t(shown === 'add' ? 'allowance.activity.added' : 'allowance.activity.movedBack')}</Txt>
                    <Txt role="caption" tone="muted" wholeWords>
                      {t('history.rowMeta', {
                        time: clearsAt(moved.atSec, deviceDateTimePrefs()),
                        status: conversionStatusText('pending', t),
                      })}
                    </Txt>
                  </View>
                }
              >
                <Txt role="bodyBold" tone="muted">
                  {usdbFigure(moved.amount)}
                </Txt>
              </FigureRow>
            </View>
          </Card>
        )}
        {(outcome === 'done' || outcome === 'pending') && line !== null && (
          <Txt role="body" tone={outcome === 'pending' ? 'muted' : undefined}>
            {t(line, { amount: usdbFigure(moved?.amount ?? 0n) })}
          </Txt>
        )}
        {outcome === 'unknown' && line !== null && (
          <Notice tone="warning">
            <Txt role="body">{t(line)}</Txt>
          </Notice>
        )}
        {error !== null && <ErrorBox message={t(error)} />}
        {ended ? (
          <View style={styles.actions}>
            {sheet.history && <GradientButton label={t('batch.seeHistory')} variant="secondary" onPress={onHistory} />}
            {/* A leg still on its way has no outcome to confirm, so Fechar is the secondary (C7f). */}
            <GradientButton
              label={t('common.close')}
              variant={outcome === 'pending' ? 'secondary' : 'primary'}
              onPress={onClose}
            />
          </View>
        ) : (
          <GradientButton
            label={t(
              run.step === 'moving'
                ? 'allowance.move.moving'
                : shown === 'add'
                  ? 'allowance.move.add'
                  : 'allowance.move.back',
            )}
            onPress={go}
            loading={run.step === 'moving'}
            disabled={!sheet.enabled && run.step !== 'moving'}
          />
        )}
      </ScrollView>
    </Sheet>
  )
}

const useStyles = makeStyles(colors => ({
  // The sheet's own gap, which stops at the scroll view and so is given again inside it.
  body: { gap: space.lg },
  available: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  figure: { flex: 1, gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.lg },
  rowBody: { flex: 1 },
  // A chip, as on Send: the label role on surfaceVariant at the button radius (Figma C7).
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceVariant,
  },
  actions: { gap: space.sm },
}))
