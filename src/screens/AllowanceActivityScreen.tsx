import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { FigureRow } from '../components/FigureRow'
import { Row } from '../components/Row'
import { DirectionBadge } from '../components/DirectionBadge'
import { Notice } from '../components/Notice'
import { ErrorBox } from '../components/ErrorBox'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { GradientButton } from '../components/GradientButton'
import { movementLook } from '../components/movementLook'
import { dividerBottom, font, radius, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { onAllowanceSync, sparkAllowanceActivity } from '../wallet/spark'
import { answerWaitsForWallet, onWalletReady } from '../wallet/allowanceRead'
import type { ActivityLabel, AllowanceActivity } from '../wallet/allowance'
import type { HistoryDirection } from '../wallet/payment'
import { usdbFigure } from '../wallet/allowanceFormat'
import { clearsAt, conversionStatusText, formatTime, type DateTimePrefs } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'

// Loading covers both a read in flight and account 2 still waiting for its first sync, where an empty
// list proves nothing (trap 20).
type ActivityState =
  | { phase: 'loading' }
  | { phase: 'read'; activity: AllowanceActivity }
  | { phase: 'failed' }

const SKELETON_ROWS = [0, 1, 2, 3, 4]

const BADGE = 40

// What each movement is, drawn with History's marks: money in from elsewhere arrives, a charge or other
// payment out is sent, and money moved between the wallet and this balance is the wallet's own value
// changing place, drawn as a conversion so it never passes for money arriving or leaving.
const DIRECTION: Record<ActivityLabel, HistoryDirection> = {
  received: 'received',
  out: 'sent',
  added: 'converted',
  movedBack: 'converted',
}

// A row from today names the day, as History's Today heading does, so a time alone never reads as a
// movement whose date was left out.
function rowWhen(atSec: number, prefs: DateTimePrefs, t: (key: string) => string): string {
  return new Date(atSec * 1000).toDateString() === new Date().toDateString()
    ? `${t('history.today')} ${formatTime(atSec, prefs)}`
    : clearsAt(atSec, prefs)
}

/**
 * T7, the movements of the balance for charges. The network does not say who made each charge, so a
 * row names only what moved. The list is called empty only after a sync with nothing missing; anything
 * less shows what was read with the note that recent movements may be missing.
 */
export function AllowanceActivityScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const [state, setState] = useState<ActivityState>({ phase: 'loading' })
  const [walletId, setWalletId] = useState<string | null>(null)
  const alive = useRef(true)
  const seq = useRef(0)
  // A read refused while the wallet was still connecting, made again once it can answer.
  const waiting = useRef(false)
  const walletSeq = useRef(0)
  const offSync = useRef<() => void>(() => {})

  const read = useCallback(function again(wallet: string, retried = 0) {
    const mine = ++seq.current
    sparkAllowanceActivity(wallet).then(answer => {
      if (!alive.current || mine !== seq.current) {
        return
      }
      const waits = answerWaitsForWallet(answer, wallet, retried)
      waiting.current = waits === 'wait' || waits === 'later'
      if (waits === 'now') {
        again(wallet, retried + 1)
        return
      }
      if (waits === 'wait') {
        return
      }
      // A discarded answer changes what is on screen only when that is the skeleton, which nothing else
      // would end while the wallet stays the connected one (R-I4).
      if (answer.kind === 'discarded') {
        setState(prev => (prev.phase === 'loading' ? { phase: 'failed' } : prev))
        return
      }
      if (answer.kind === 'read') {
        setState(
          answer.sync.state === 'waiting'
            ? { phase: 'loading' }
            : { phase: 'read', activity: answer },
        )
        return
      }
      setState(prev => (prev.phase === 'read' ? prev : { phase: 'failed' }))
    })
  }, [])

  // A registry that cannot be read names no wallet. Falling back to the primary one would read the
  // real wallet's activity inside a decoy session (I15), so the read fails and a retry asks again.
  const resolveWallet = useCallback(() => {
    const mine = ++walletSeq.current
    getActiveWalletId().then(
      found => {
        if (!alive.current || mine !== walletSeq.current) {
          return
        }
        const wallet = found ?? PRIMARY_ID
        setWalletId(wallet)
        offSync.current()
        offSync.current = onAllowanceSync(wallet, () => read(wallet))
        read(wallet)
      },
      () => {
        if (alive.current && mine === walletSeq.current) {
          setState({ phase: 'failed' })
        }
      },
    )
  }, [read])

  useEffect(() => {
    alive.current = true
    resolveWallet()
    return () => {
      alive.current = false
      offSync.current()
    }
  }, [resolveWallet])

  useFocusEffect(
    useCallback(() => {
      if (walletId === null) {
        return
      }
      return onWalletReady(() => {
        if (waiting.current) {
          read(walletId)
        }
      })
    }, [walletId, read]),
  )

  const prefs = deviceDateTimePrefs()

  return (
    <Screen scroll layout="padded">
      {/* A read that failed shows no rows, so the note about them stands down with them (Figma C8e). */}
      <ScreenTitle
        title={t('allowance.activity.title')}
        subtitle={state.phase === 'failed' ? undefined : t('allowance.activity.note')}
      />
      <View style={styles.body}>
        {state.phase === 'loading' && (
          <Card padding="none" style={styles.rows}>
            {SKELETON_ROWS.map(i => (
              <Row key={i} gap="md" style={[styles.line, i < SKELETON_ROWS.length - 1 && styles.divider]}>
                <Skeleton width={BADGE} height={BADGE} borderRadius={radius.full} />
                <View style={styles.skeletonText}>
                  <Skeleton width={96} height={font.leading.base} />
                  <Skeleton width={72} height={font.leading.sm} />
                </View>
                <Skeleton width={80} height={font.leading.base} />
              </Row>
            ))}
          </Card>
        )}
        {state.phase === 'failed' && (
          <View style={styles.failed}>
            <ErrorBox message={t('allowance.activity.notRead')} />
            <GradientButton
              label={t('allowance.err.retry')}
              variant="secondary"
              onPress={() => {
                // The skeleton shows the retry was heard; a failure brings the error back.
                setState({ phase: 'loading' })
                if (walletId === null) {
                  resolveWallet()
                } else {
                  read(walletId)
                }
              }}
            />
          </View>
        )}
        {state.phase === 'read' && (
          <>
            {(state.activity.mayMiss || state.activity.sync.state !== 'synced') && (
              <Notice>
                <Txt role="body">{t('allowance.activity.mayMiss')}</Txt>
              </Notice>
            )}
            {state.activity.rows.length === 0 ? (
              state.activity.sync.state === 'synced' && !state.activity.mayMiss ? (
                <EmptyState message={t('allowance.activity.empty')} />
              ) : null
            ) : (
              <Card padding="none" style={styles.rows}>
                {state.activity.rows.map((row, i) => (
                  <Row key={row.id} gap="md" style={[styles.line, i < state.activity.rows.length - 1 && styles.divider]}>
                    <DirectionBadge direction={DIRECTION[row.label]} size={BADGE} />
                    <FigureRow
                      label={
                        <View style={styles.rowText}>
                          <Txt role="bodyStrong">{t(`allowance.activity.${row.label}`)}</Txt>
                          <Txt role="caption" tone="muted" wholeWords>
                            {row.status === 'completed'
                              ? rowWhen(row.atSec, prefs, t)
                              : t('history.rowMeta', {
                                  time: rowWhen(row.atSec, prefs, t),
                                  status: conversionStatusText(row.status, t),
                                })}
                          </Txt>
                        </View>
                      }
                    >
                      {/* Only a completed payment moved money, so only it carries a sign. */}
                      <Txt role="bodyStrong" {...movementLook(row.status, row.label === 'received')}>
                        {row.status === 'completed'
                          ? `${row.label === 'out' || row.label === 'movedBack' ? '−' : '+'}${usdbFigure(row.amount)}`
                          : usdbFigure(row.amount)}
                      </Txt>
                    </FigureRow>
                  </Row>
                ))}
              </Card>
            )}
          </>
        )}
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  // Only the notice and the card it heads ever sit together here, 24 apart as Figma C8c sets them.
  body: { gap: space.xl },
  failed: { gap: space.md },
  rows: { paddingHorizontal: space.lg },
  line: { paddingVertical: space.md },
  rowText: { gap: space.xs },
  // Takes what the badge and the figure bar leave, so the bar sits where the figure will.
  skeletonText: { flex: 1, gap: space.xs },
  divider: dividerBottom(colors),
}))
