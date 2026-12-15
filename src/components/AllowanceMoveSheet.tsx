import React, { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Sheet } from './Sheet'
import { Field } from './Field'
import { Txt } from './Txt'
import { Touch } from './Touch'
import { Skeleton } from './Skeleton'
import { ErrorBox } from './ErrorBox'
import { Notice } from './Notice'
import { GradientButton } from './GradientButton'
import { space } from '../theme'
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
} from '../wallet/allowance'
import { usdbFigure } from '../wallet/allowanceFormat'
import { formatBaseUnitsExact } from '../wallet/sparkConvert'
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
  const [moved, setMoved] = useState<bigint | null>(null)
  const runRef = useRef<MoveRun>({ step: 'idle' })
  const session = useRef(0)

  const setRunBoth = (next: MoveRun) => {
    runRef.current = next
    setRun(next)
  }

  useEffect(() => {
    if (direction === null) {
      return
    }
    session.current += 1
    const mine = session.current
    setShown(direction)
    setTyped('')
    setMoved(null)
    setSource('inFlight')
    setRunBoth({ step: 'idle' })
    readSource(walletId, direction).then(read => {
      if (session.current === mine) {
        setSource(read)
      }
    })
  }, [direction, walletId])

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

  const go = async () => {
    const started = startMove(input)
    if (started.step !== 'moving' || runRef.current.step === 'moving' || amount === null) {
      return
    }
    const mine = session.current
    setRunBoth(started)
    // A send that never answers ends as move.unknown with History, never as a sheet stuck on Movendo.
    const answer = await transferWithin(
      shown === 'add' ? sparkAddToAllowance(walletId, amount) : sparkMoveFromAllowance(walletId, amount),
      shown === 'add' ? 'add' : 'move',
      ALLOWANCE_SYNC_WAIT_MS,
    )
    if (session.current !== mine) {
      return
    }
    const next = afterMove(runRef.current, answer, sparkConnectedWalletId())
    setRunBoth(next)
    if (next.step !== 'answered') {
      return
    }
    setMoved(amount)
    onMoved()
    if (moveNeedsReread(next)) {
      // One re-read of the figure, never a second send.
      readSource(walletId, shown).then(again => {
        if (session.current === mine) {
          setSource(again)
        }
      })
    }
  }

  const line = moveKey(shown, run)
  const outcome = run.step === 'answered' ? run.outcome : null
  const ended = outcome === 'done' || outcome === 'pending' || outcome === 'unknown'
  const error =
    outcome === 'refused' || outcome === 'exitHeld' || outcome === 'exitUnread'
      ? line
      : sheet.notice
  const amountError = typed.length > 0 && 'error' in read ? t(read.error, { count: read.count }) : undefined

  return (
    <Sheet visible={direction !== null} onClose={onClose} closeLabel={t('common.close')} keyboard>
      <View style={styles.body}>
        <Txt role="title">{t(shown === 'add' ? 'allowance.move.addTitle' : 'allowance.move.backTitle')}</Txt>
        <Txt role="caption" tone="muted">
          {t(shown === 'add' ? 'allowance.move.addNote' : 'allowance.move.backNote')}
        </Txt>
        {!ended && (
          <Field
            label={t('allowance.form.total')}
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
                <Txt role="caption" tone="muted">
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
              <Touch onPress={() => setTyped(formatBaseUnitsExact(sheet.all ?? 0n, ALLOWANCE_TOKEN.decimals))} label={t('allowance.move.all')}>
                <Txt role="bodyStrong" tone="accent">
                  {t('allowance.move.all')}
                </Txt>
              </Touch>
            )}
          </View>
        )}
        {(outcome === 'done' || outcome === 'pending') && line !== null && (
          <Txt role="body">{t(line, { amount: usdbFigure(moved ?? 0n) })}</Txt>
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
            <GradientButton label={t('common.close')} onPress={onClose} />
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
      </View>
    </Sheet>
  )
}

const useStyles = makeStyles(() => ({
  body: { gap: space.lg },
  available: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  figure: { gap: space.xs },
  actions: { gap: space.sm },
}))
