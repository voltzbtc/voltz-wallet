import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useFocusEffect, useRoute, type RouteProp } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { ChunkedAddress } from '../components/ChunkedAddress'
import { FigureRow } from '../components/FigureRow'
import { Notice } from '../components/Notice'
import { ErrorBox } from '../components/ErrorBox'
import { MenuRow } from '../components/MenuRow'
import { Txt } from '../components/Txt'
import { Field } from '../components/Field'
import { Sheet } from '../components/Sheet'
import { GradientButton } from '../components/GradientButton'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { dividerBottom, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { holdName } from '../i18n/direction'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { ALLOWANCE_SYNC_WAIT_MS, sparkListGranted, sparkRevokeAllowance } from '../wallet/spark'
import {
  CANCEL_REREADS,
  cancelKey,
  cancelState,
  detailLineKey,
  maxThisCharge,
  remainingOf,
  revokeRunOf,
  shortAddress,
  statusKey,
  type AllowanceView,
  type ListRead,
  type RevokeRun,
} from '../wallet/allowance'
import { readAllowanceStore, setAllowanceName } from '../wallet/allowanceStore'
import { usdbAmount, usdbFigure, viewFromParam } from '../wallet/allowanceFormat'
import { answerWithin } from '../wallet/answerWithin'
import { isDiscardedRead } from '../wallet/allowanceRead'
import { formatDate } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'

// After a revoke resolves the list is read once and then CANCEL_REREADS more times, all within one window
// of the wait account 2's reads share, counted from the resolve. The first read waits a moment so it
// starts after the resolve.
const FIRST_REREAD_MS = 1_000
const REREAD_SPACING_MS = Math.floor((ALLOWANCE_SYNC_WAIT_MS - 2 * FIRST_REREAD_MS) / CANCEL_REREADS)

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * T5, one authorization the wallet granted: its limits, what the operator counts as used, its status,
 * a private name, and cancelling it. "Cancelled" shows only once a list read that started after the
 * revoke resolved says Revoked (I2), and an exit never holds the cancel (I5).
 */
export function AllowanceDetailScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const route = useRoute<RouteProp<RootStackParamList, 'AllowanceDetail'>>()
  const [view, setView] = useState<AllowanceView>(() => viewFromParam(route.params.view))
  const [walletId, setWalletId] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [revoke, setRevoke] = useState<RevokeRun>({ phase: 'idle' })
  const [reads, setReads] = useState<ListRead[]>([])
  const [windowOver, setWindowOver] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameFailed, setRenameFailed] = useState(false)
  // When the read whose view is shown started, absent for a view no list read; the figures are marked
  // not updated once a later read fails, or when the wallet itself could not be named.
  const [readAt, setReadAt] = useState<number | null>(route.params.readAt ?? null)
  const [stale, setStale] = useState(false)
  const [walletUnread, setWalletUnread] = useState(false)
  const shownAt = useRef(route.params.readAt ?? 0)
  const alive = useRef(true)
  const busy = useRef(false)
  const id = view.id

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const readName = useCallback((wallet: string) => {
    readAllowanceStore(wallet).then(read => {
      if (alive.current) {
        setName(read.kind === 'present' ? (read.record.names.get(id) ?? null) : null)
      }
    })
  }, [id])

  // A read's view replaces the shown one only when no read that started later is already on screen.
  const show = useCallback((found: AllowanceView, startedAt: number) => {
    if (!alive.current || startedAt < shownAt.current) {
      return
    }
    shownAt.current = startedAt
    setView(found)
    setReadAt(startedAt)
    setStale(false)
  }, [])

  // The list read again on each focus, since T5 opens with the view T2 showed, which can be its stored
  // list. A read discarded for a wallet change says nothing about this one.
  const reread = useCallback(
    (wallet: string) => {
      const startedAt = Date.now()
      answerWithin(
        sparkListGranted(wallet).catch((err: unknown) => (isDiscardedRead(err) ? ('discarded' as const) : null)),
        ALLOWANCE_SYNC_WAIT_MS,
      ).then(list => {
        if (!alive.current || list === 'discarded') {
          return
        }
        const found = list?.allowances.find(item => item.id === id)
        if (found) {
          show(found, startedAt)
        } else if (startedAt >= shownAt.current) {
          setStale(true)
        }
      })
    },
    [id, show],
  )

  // A registry that cannot be read names no wallet. Falling back to the primary one would write a
  // rename into the real wallet's record inside a decoy session (I15); the next focus asks again.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false
      getActiveWalletId().then(
        found => {
          if (cancelled) {
            return
          }
          const wallet = found ?? PRIMARY_ID
          setWalletUnread(false)
          setWalletId(wallet)
          readName(wallet)
          reread(wallet)
        },
        () => {
          if (!cancelled) {
            setWalletUnread(true)
            setStale(true)
          }
        },
      )
      return () => {
        cancelled = true
      }
    }, [readName, reread]),
  )

  // Held for drawing only; the rename field and what it saves take `name`.
  const shownName = holdName(name || shortAddress(view.spenderAddress))

  // One list read after the resolve, given until `deadline`: the status it found, 'absent' when the list
  // no longer carries the id, or 'unread' when it failed, was discarded for a wallet change or had no
  // answer by the deadline. Each of those leaves the cancel unconfirmed, and a late answer goes nowhere.
  const readOnce = async (wallet: string, deadline: number): Promise<ListRead> => {
    const startedAt = Date.now()
    const list = await answerWithin(
      sparkListGranted(wallet).catch(() => null),
      Math.max(0, deadline - startedAt),
    )
    if (list === null) {
      return { startedAt, status: 'unread' }
    }
    const found = list.allowances.find(item => item.id === id)
    if (found) {
      show(found, startedAt)
    }
    return { startedAt, status: found ? found.status : 'absent' }
  }

  const cancel = async () => {
    // One revoke in flight per authorization; a second tap while it runs asks nothing again.
    if (walletId === null || busy.current) {
      return
    }
    busy.current = true
    setReads([])
    setWindowOver(false)
    setRevoke({ phase: 'inFlight' })
    try {
      const answer = await sparkRevokeAllowance(walletId, id)
      const run = revokeRunOf(answer, Date.now())
      if (!alive.current) {
        return
      }
      setRevoke(run)
      if (run.phase !== 'resolved') {
        return
      }
      // Nothing waits past the window: a read gets only the time left in it, and its end leaves the
      // cancel not confirmed with cancelling offered again.
      const deadline = run.at + ALLOWANCE_SYNC_WAIT_MS
      const seen: ListRead[] = []
      for (let i = 0; i <= CANCEL_REREADS; i++) {
        const pause = i === 0 ? FIRST_REREAD_MS : REREAD_SPACING_MS
        if (Date.now() + pause >= deadline) {
          break
        }
        await wait(pause)
        if (!alive.current) {
          return
        }
        const read = await readOnce(walletId, deadline)
        if (!alive.current) {
          return
        }
        seen.push(read)
        setReads([...seen])
        if (read.status === 'revoked') {
          return
        }
      }
      setWindowOver(true)
    } finally {
      busy.current = false
    }
  }

  const askCancel = () => {
    setConfirm({
      title: t('allowance.cancel.title'),
      body: t('allowance.cancel.body', { name: shownName }),
      confirm: t('allowance.detail.cancel'),
      cancel: t('allowance.cancel.back'),
      danger: true,
      onConfirm: () => {
        cancel().catch(() => {})
      },
    })
  }

  // The store keeps a name trimmed and an empty one as none, so the field is compared as it would be kept.
  const renameChanged = renaming !== null && renaming.trim() !== (name ?? '')

  const saveName = () => {
    if (renaming === null || !renameChanged) {
      return
    }
    if (walletId === null) {
      setRenameFailed(true)
      return
    }
    const next = renaming
    setAllowanceName(walletId, id, next).then(
      () => {
        if (alive.current) {
          setName(next.trim() || null)
          setRenaming(null)
        }
      },
      () => {
        if (alive.current) {
          setRenameFailed(true)
        }
      },
    )
  }

  const state = cancelState(revoke, reads, windowOver)
  const key = cancelKey(revoke, reads, windowOver)
  const inProgress = state === 'revoking' || state === 'waiting'
  const prefs = deviceDateTimePrefs()
  const total = view.maxTotal === null ? t('allowance.row.unlimited') : usdbFigure(view.maxTotal)
  const offerCancel = view.status === 'active' && !inProgress && state !== 'cancelled' && !walletUnread
  // The review's line that the total can go at any time repeats while the authorization is active. Only a
  // list read can say that it is, so a view no read answered draws no line, and neither does a wallet that
  // could not be named or a cancel in flight or done.
  const lineKey = readAt !== null && !walletUnread && !inProgress && state !== 'cancelled' ? detailLineKey(view) : null
  // The line names money that can still go, so it reads what is left of the same read, while the rows keep
  // the terms as created.
  const left = remainingOf(view)
  const leftPerCharge = maxThisCharge(view)

  return (
    <Screen scroll layout="padded">
      <ScreenTitle title={shownName} identifier={!name} />
      <View style={styles.body}>
        {state === 'failed' || state === 'notConfirmed' ? (
          <ErrorBox message={t(key ?? 'allowance.cancel.failed')} />
        ) : state === 'waiting' ? (
          <Notice>
            <Txt role="body">{t('allowance.cancel.waiting')}</Txt>
          </Notice>
        ) : state === 'cancelled' ? (
          <Card>
            <Txt role="body">{t('allowance.cancel.done')}</Txt>
          </Card>
        ) : null}
        <Card padding="none" style={styles.rows}>
          <FigureRow label={t('allowance.detail.used')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">
              {t('allowance.detail.usedOf', { used: usdbAmount(view.spentAmount), total })}
            </Txt>
          </FigureRow>
          <FigureRow label={t('allowance.form.total')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{total}</Txt>
          </FigureRow>
          <FigureRow label={t('allowance.form.perCharge')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">
              {view.maxPerPayment === null ? t('allowance.row.unlimited') : usdbFigure(view.maxPerPayment)}
            </Txt>
          </FigureRow>
          <FigureRow label={t('allowance.form.until')} style={[styles.line, styles.divider]}>
            <Txt role="bodyStrong">{formatDate(Number(view.expiryTime), prefs)}</Txt>
          </FigureRow>
          {/* A record written before creation times were kept has none; the row comes with the first read. */}
          {view.createdAt !== undefined && (
            <FigureRow label={t('allowance.detail.created')} style={[styles.line, styles.divider]}>
              <Txt role="bodyStrong">{formatDate(Number(view.createdAt), prefs)}</Txt>
            </FigureRow>
          )}
          <FigureRow label={t('allowance.detail.status')} style={[styles.line, styles.divider]}>
            {/* The network can still list it as active for a while after a read said it was revoked. */}
            <Txt role="bodyStrong">{t(statusKey(state === 'cancelled' ? 'revoked' : view.status, inProgress))}</Txt>
          </FigureRow>
          {/* The payee's address on a row of its own, unlabelled, as on the review (Figma C4b). */}
          <View style={styles.line}>
            <ChunkedAddress value={view.spenderAddress} chunked={false} />
          </View>
        </Card>
        {stale && (
          <Txt role="caption" tone="muted">
            {readAt === null
              ? t('allowance.list.failed')
              : t('allowance.list.notUpdated', { date: formatDate(readAt / 1000, prefs) })}
          </Txt>
        )}
        <Txt role="caption" tone="muted">
          {t('allowance.detail.usedNote')}
        </Txt>
        {lineKey !== null && left !== null && (
          <Notice tone="warning">
            <Txt role="caption">
              {t(lineKey, {
                name: shownName,
                total: usdbFigure(left),
                per: usdbFigure(leftPerCharge ?? left),
              })}
            </Txt>
          </Notice>
        )}
        <MenuRow
          icon="edit"
          label={t('allowance.detail.rename')}
          onPress={() => {
            setRenameFailed(false)
            setRenaming(name ?? '')
          }}
        />
        {/* Changing the limits starts with this cancel, so the line that says so goes where the button goes. */}
        {offerCancel && (
          <>
            <Txt role="caption" tone="muted">
              {t('allowance.detail.changeLimits')}
            </Txt>
            <GradientButton label={t('allowance.detail.cancel')} variant="danger" onPress={askCancel} />
          </>
        )}
      </View>
      <ConfirmSheet request={confirm} onClose={() => setConfirm(null)} />
      <Sheet visible={renaming !== null} onClose={() => setRenaming(null)} closeLabel={t('allowance.cancel.back')} keyboard>
        <View style={styles.sheet}>
          <Field
            label={t('allowance.form.name')}
            placeholder={t('allowance.form.nameHint')}
            hint={t('allowance.form.nameNote')}
            value={renaming ?? ''}
            onChangeText={setRenaming}
            maxLength={40}
          />
          {renameFailed && <ErrorBox message={t('allowance.detail.renameFailed')} />}
          {/* Concealed rather than unmounted while nothing changed, so the sheet keeps one height. */}
          <GradientButton label={t('allowance.detail.save')} onPress={saveName} disabled={!renameChanged} />
        </View>
      </Sheet>
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  body: { gap: space.lg },
  rows: { paddingHorizontal: space.md },
  line: { paddingVertical: space.md },
  divider: dividerBottom(colors),
  sheet: { gap: space.md },
}))
