import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { FigureRow } from '../components/FigureRow'
import { Notice } from '../components/Notice'
import { ErrorBox } from '../components/ErrorBox'
import { EmptyState } from '../components/EmptyState'
import { Skeleton } from '../components/Skeleton'
import { Txt } from '../components/Txt'
import { GradientButton } from '../components/GradientButton'
import { movementLook } from '../components/movementLook'
import { dividerBottom, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { onAllowanceSync, sparkAllowanceActivity } from '../wallet/spark'
import { answerWaitsForWallet, onWalletReady } from '../wallet/allowanceRead'
import type { AllowanceActivity } from '../wallet/allowance'
import { usdbFigure } from '../wallet/allowanceFormat'
import { clearsAt, conversionStatusText } from '../wallet/history'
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
      if (waits === 'wait' || answer.kind === 'discarded') {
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
      <ScreenTitle title={t('allowance.activity.title')} />
      <View style={styles.body}>
        {state.phase === 'loading' && (
          <View style={styles.skeletons}>
            {SKELETON_ROWS.map(i => (
              <View key={i} style={styles.skeletonRow}>
                <Skeleton width="40%" height={16} />
                <Skeleton width="25%" height={16} />
              </View>
            ))}
          </View>
        )}
        {state.phase === 'failed' && (
          <View style={styles.failed}>
            <ErrorBox message={t('allowance.activity.mayMiss')} />
            <GradientButton
              label={t('allowance.err.retry')}
              variant="secondary"
              onPress={() => (walletId === null ? resolveWallet() : read(walletId))}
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
                  <FigureRow
                    key={row.id}
                    label={
                      <View>
                        <Txt role="bodyStrong">{t(`allowance.activity.${row.label}`)}</Txt>
                        <Txt role="caption" tone="muted" wholeWords>
                          {row.status === 'completed'
                            ? clearsAt(row.atSec, prefs)
                            : t('history.rowMeta', {
                                time: clearsAt(row.atSec, prefs),
                                status: conversionStatusText(row.status, t),
                              })}
                        </Txt>
                      </View>
                    }
                    style={[styles.line, i < state.activity.rows.length - 1 && styles.divider]}
                  >
                    {/* Only a completed payment moved money, so only it carries a sign. */}
                    <Txt role="bodyStrong" {...movementLook(row.status, false)}>
                      {row.status === 'completed'
                        ? `${row.label === 'out' || row.label === 'movedBack' ? '−' : '+'}${usdbFigure(row.amount)}`
                        : usdbFigure(row.amount)}
                    </Txt>
                  </FigureRow>
                ))}
              </Card>
            )}
            <Txt role="caption" tone="muted">
              {t('allowance.activity.note')}
            </Txt>
          </>
        )}
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  body: { gap: space.lg },
  skeletons: { paddingHorizontal: space.md },
  skeletonRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space.lg },
  failed: { gap: space.md },
  rows: { paddingHorizontal: space.md },
  line: { paddingVertical: space.md },
  divider: dividerBottom(colors),
}))
