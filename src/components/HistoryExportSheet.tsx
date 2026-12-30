import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { asData } from '../i18n/direction'
import { Sheet } from './Sheet'
import { Txt } from './Txt'
import { FigureRow, useListRow } from './FigureRow'
import { Skeleton } from './Skeleton'
import { GradientButton } from './GradientButton'
import { ErrorBox } from './ErrorBox'
import { Notice } from './Notice'
import { TabIcon } from './TabIcon'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { exportedRowCount, exportStatus, historyCsv, historyCsvName } from '../wallet/historyCsv'
import type { HistoryItem } from '../wallet/payment'
import { shareCsvFile } from '../wallet/addressCard'
import { chainDisplayName } from '../wallet/crossChain'
import { sparkReadHistoryForExport } from '../wallet/spark'
import { getActiveWalletId, loadRegistry } from '../wallet/walletRegistry'
import { loadWalletMeta } from '../wallet/walletMeta'
import { resolveWalletDisplay } from '../wallet/walletIdentity'
import { font, radius } from '../theme'
import { useColors } from '../hooks/useTheme'

type Phase = 'reading' | 'ready' | 'exporting' | 'stale' | 'failed' | 'empty'

type Props = { visible: boolean; onClose: () => void }

// The session's wallet in front, by the name the person gave it. The list is the session's view, so the
// decoy session names its one wallet and no other.
async function walletInFront(defaultName: string): Promise<{ id: string; name: string } | null> {
  const [active, registry] = await Promise.all([getActiveWalletId(), loadRegistry()])
  const entry = registry.wallets.find(wallet => wallet.id === active)
  if (!entry) {
    return null
  }
  const meta = await loadWalletMeta(entry.fingerprint).catch(() => null)
  return { id: entry.id, name: resolveWalletDisplay(entry.fingerprint, meta, defaultName).name }
}

// Shows the wallet in front, how many completed payments go in the file and how many pending ones
// stay out, then the system share sheet on the CSV. It reads only on a synced connection,
// waits while the sync is under way, and makes no file from a history that may be incomplete or that
// failed to read.
export function HistoryExportSheet({ visible, onClose }: Props): React.JSX.Element {
  const colors = useColors()
  const listRow = useListRow()
  const { t, i18n } = useTranslation()
  const [phase, setPhase] = useState<Phase>('reading')
  const [wallet, setWallet] = useState<string | null>(null)
  const [rows, setRows] = useState<HistoryItem[]>([])
  const [pending, setPending] = useState(0)
  const [shareFailed, setShareFailed] = useState(false)
  // Each read's turn, so an answer that lands after the sheet closed or read again is dropped.
  const turn = useRef(0)
  const exporting = useRef(false)

  const read = useCallback(async () => {
    const mine = ++turn.current
    setPhase('reading')
    setShareFailed(false)
    try {
      const named = await walletInFront(t('drawer.walletName'))
      if (mine !== turn.current) {
        return
      }
      setWallet(named?.name ?? null)
      const answer = await sparkReadHistoryForExport()
      if (mine !== turn.current) {
        return
      }
      if (answer.state === 'waiting') {
        return
      }
      if (answer.state === 'stale') {
        setPhase('stale')
        return
      }
      if (!named || named.id !== answer.walletId) {
        setPhase('failed')
        return
      }
      const complete = answer.items.filter(item => exportStatus(item) === 'complete')
      setRows(complete)
      setPending(answer.items.filter(item => exportStatus(item) === 'pending').length)
      setPhase(exportedRowCount(complete) > 0 ? 'ready' : 'empty')
    } catch (err) {
      if (mine === turn.current) {
        console.warn(`history export read failed: ${(err as Error | null)?.name ?? 'unknown'}`)
        setPhase('failed')
      }
    }
  }, [t])

  useEffect(() => {
    if (visible) {
      read()
    } else {
      turn.current += 1
      setRows([])
    }
  }, [visible, read])

  // The read waits for the connection's sync and runs again once it lands or the wait runs out.
  useSyncRefresh(() => {
    if (visible && phase === 'reading') {
      read()
    }
  })

  const exportCsv = useCallback(async () => {
    if (exporting.current || phase !== 'ready') {
      return
    }
    exporting.current = true
    setShareFailed(false)
    setPhase('exporting')
    try {
      const text = historyCsv(rows, {
        quotedOutgoing: t('history.export.quotedOutgoing'),
        unknownOutgoing: t('history.export.unknownOutgoing'),
        conversionInPayment: t('history.export.conversionInPayment'),
        refundOfSend: chain => t('history.export.refundOfSend', { chain: chainDisplayName(chain) }),
        refundedSend: chain => t('history.export.refundedSend', { chain: chainDisplayName(chain) }),
        notReturned: chain => t('history.export.notReturned', { chain: chainDisplayName(chain) }),
      })
      await shareCsvFile(text, historyCsvName(Date.now()), asData(t)('history.export.title'))
    } catch (err) {
      // Only the kind of failure is logged, since the platform's message can carry the file's path.
      console.warn(`history export share failed: ${(err as Error | null)?.name ?? 'unknown'}`)
      setShareFailed(true)
    } finally {
      exporting.current = false
      setPhase(current => (current === 'exporting' ? 'ready' : current))
    }
  }, [phase, rows, t])

  const counted = phase === 'ready' || phase === 'exporting' || phase === 'empty'
  const showsCounts = phase === 'reading' || counted

  return (
    <Sheet visible={visible} onClose={onClose} closeLabel={t('common.close')}>
      <Txt role="subheading" wholeWords unspacedWraps>{t('history.export.title')}</Txt>
      <View>
        <FigureRow label={t('history.export.wallet')} style={listRow}>
          {wallet === null ? (
            <Skeleton width={96} height={font.leading.base} borderRadius={radius.full} />
          ) : (
            <Txt role="bodyStrong" lines={1}>
              {wallet}
            </Txt>
          )}
        </FigureRow>
        {showsCounts && (
          <FigureRow label={t('history.export.completed')} style={listRow}>
            {counted ? (
              <Txt role="bodyStrong" tabular>
                {new Intl.NumberFormat(i18n.language).format(exportedRowCount(rows))}
              </Txt>
            ) : (
              <Skeleton width={64} height={font.leading.base} borderRadius={radius.full} />
            )}
          </FigureRow>
        )}
        {(phase === 'reading' || (counted && phase !== 'empty' && pending > 0)) && (
          <FigureRow label={t('history.export.leftOut')} style={listRow}>
            {phase === 'reading' ? (
              <Skeleton width={64} height={font.leading.base} borderRadius={radius.full} />
            ) : (
              <Txt role="bodyStrong">
                {t('history.export.pending', {
                  count: pending,
                  formatted: new Intl.NumberFormat(i18n.language).format(pending),
                })}
              </Txt>
            )}
          </FigureRow>
        )}
      </View>
      {phase === 'stale' && (
        <Notice>
          <Txt role="body">{t('history.export.stale')}</Txt>
        </Notice>
      )}
      {phase === 'failed' && <ErrorBox message={t('history.export.failed')} />}
      {shareFailed && <ErrorBox message={t('history.export.shareFailed')} />}
      {phase === 'empty' ? (
        <Txt role="body" tone="muted">
          {t('history.export.empty')}
        </Txt>
      ) : null}
      {(phase === 'reading' || phase === 'ready' || phase === 'exporting') && (
        <Txt role="body" tone="muted">
          {t('history.export.body')}
        </Txt>
      )}
      {(phase === 'reading' || phase === 'ready' || phase === 'exporting') && (
        <GradientButton
          label={t('history.export.action')}
          onPress={exportCsv}
          disabled={phase === 'reading'}
          loading={phase === 'exporting'}
          icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
        />
      )}
      {(phase === 'stale' || phase === 'failed') && (
        <GradientButton label={t('common.retry')} variant="secondary" onPress={read} />
      )}
      <GradientButton label={t('common.close')} variant="secondary" onPress={onClose} />
    </Sheet>
  )
}
