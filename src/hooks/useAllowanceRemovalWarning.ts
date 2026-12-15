import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { ConfirmRequest } from '../components/ConfirmSheet'
import { ALLOWANCE_TOKEN } from '../wallet/allowance'
import {
  allowanceRemovalAsks,
  allowanceRemovalNote,
  type AllowanceRemovalNote,
} from '../wallet/allowanceRemoval'
import { withUnit } from '../wallet/amount'
import { formatTokenBalance } from '../wallet/assets'
import { localizeAmount } from '../wallet/fiat'
import { ALLOWANCE_SYNC_WAIT_MS } from '../wallet/spark'
import { getActiveWalletId } from '../wallet/walletRegistry'

/**
 * Asks a removal's question, with the allowances warning before it when the wallet has the feature
 * opened on this device. The warning opens at once over a skeleton while account 2 is read, for at most
 * ALLOWANCE_SYNC_WAIT_MS from that moment, then states what account 2 holds, or that nothing could be checked.
 * Nothing to warn of, or "Remove anyway", puts `today` in the same sheet, since a second Modal cannot
 * be presented while the first is leaving. Without the feature, `today` opens alone and nothing is read.
 */
export function useAllowanceRemovalWarning(
  setAsking: Dispatch<SetStateAction<ConfirmRequest | null>>,
  // Opens the charges screen. Offered only for the session's wallet, the one that screen shows.
  onSee?: () => void,
): (walletId: string, today: ConfirmRequest) => Promise<void> {
  const { t } = useTranslation()
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach(clearTimeout)
      pending.clear()
    }
  }, [])

  return async (walletId, today) => {
    if (!(await allowanceRemovalAsks(walletId))) {
      setAsking(today)
      return
    }
    const seeable = onSee !== undefined && (await getActiveWalletId().catch(() => null)) === walletId
    const warning = (body?: string): ConfirmRequest => ({
      title: today.title,
      body,
      pending: body === undefined,
      confirm: t('allowance.remove.anyway'),
      cancel: today.cancel,
      danger: true,
      leadsOn: true,
      onConfirm: () => setAsking(today),
      extra: seeable ? { label: t('allowance.remove.see'), onPress: onSee } : undefined,
    })
    const waiting = warning()
    // Only the sheet this read opened takes its answer. Once it closed, ran out of time or was asked
    // again, the tap already decided and a later answer is dropped.
    const land = (next: ConfirmRequest) => setAsking(shown => (shown === waiting ? next : shown))
    setAsking(waiting)
    const timer = setTimeout(() => {
      timers.current.delete(timer)
      land(warning(t('allowance.remove.unchecked')))
    }, ALLOWANCE_SYNC_WAIT_MS)
    timers.current.add(timer)
    const note = await allowanceRemovalNote(walletId, true)
    clearTimeout(timer)
    timers.current.delete(timer)
    land(note === null ? today : warning(warningBody(note, t)))
  }
}

// Active first, then the balance, each its own paragraph. A warning with neither says it could not
// check rather than nothing.
function warningBody(note: AllowanceRemovalNote, t: TFunction): string {
  if (note.kind === 'unchecked') {
    return t('allowance.remove.unchecked')
  }
  const paragraphs: string[] = []
  if (note.active) {
    paragraphs.push(t('allowance.remove.active'))
  }
  if (note.balance !== null) {
    const figure = formatTokenBalance(Number(note.balance), ALLOWANCE_TOKEN.decimals, ALLOWANCE_TOKEN.fiatId)
    paragraphs.push(
      t('allowance.remove.balance', { amount: withUnit(localizeAmount(figure), ALLOWANCE_TOKEN.ticker) }),
    )
  }
  return paragraphs.length > 0 ? paragraphs.join('\n\n') : t('allowance.remove.unchecked')
}
