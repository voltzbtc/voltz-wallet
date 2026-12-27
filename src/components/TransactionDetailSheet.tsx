import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Linking } from 'react-native'
import { useTranslation } from 'react-i18next'
import Clipboard from '@react-native-clipboard/clipboard'
import type { HistoryItem, HistoryLink } from '../wallet/payment'
import type { ContactNames } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { loadTxExplorers, resolveTxExplorerUrl, TX_EXPLORER_PRESETS } from '../wallet/settings'
import { sparkGetLinkedPayment, sparkGetPayment, sparkNotesWalletId, type SparkDeposit } from '../wallet/spark'
import { capNote, NOTE_MAX, noteLength, noteText, paymentNotesEra, readNote, setNote } from '../wallet/paymentNotes'
import { answerWithin } from '../wallet/answerWithin'
import { hasReceipt, receiptFor, type Receipt } from '../wallet/receipt'
import { ErrorBox } from './ErrorBox'
import { ReceiptShare } from './ReceiptShare'
import { DepositDetails, TransactionDetail, type NoteState } from './TransactionDetail'
import { GradientButton } from './GradientButton'
import { Field } from './Field'
import { Sheet, SheetBody } from './Sheet'
import { Txt } from './Txt'

type Props = {
  item: HistoryItem | null
  onClose: () => void
  names?: ContactNames
  // The read of one payment that Share receipt asks before it draws anything. The SDK's by default.
  readPayment?: (id: string) => Promise<HistoryItem>
  // Once a note is kept or removed, so the list's row takes the new title without another read.
  onNoteSaved?: (id: string, note: string | null) => void
  // The read behind a link to another payment of the same wallet. Null opens nothing.
  readLink?: (link: HistoryLink) => Promise<HistoryItem | null>
  // Given that read when a link is pressed. What it finds becomes `item`, so the payment shown has one
  // holder, the caller.
  onFollow?: (read: Promise<HistoryItem | null>) => void
}

// How long Share receipt waits for the payment's own read before saying it could not check it.
const RECEIPT_READ_MS = 10_000

type ReceiptState = { phase: 'idle' } | { phase: 'checking' } | { phase: 'failed' } | { phase: 'ready'; receipt: Receipt }

type Editing = { text: string; saving: boolean; failed: boolean }

// What the detail keeps about one payment, under that payment's id. It is read and written only while
// that payment is the one shown, so nothing of one is drawn under another, not even in the render that
// changes them.
type Held = { id: string | undefined; note: NoteState; editing: Editing | null; receipt: ReceiptState }

const startOf = (id: string | undefined): Held => ({
  id,
  note: { phase: 'loading' },
  editing: null,
  receipt: { phase: 'idle' },
})

// The notes of the wallet the session is on, read as that wallet stands now. The era is taken before
// the read, so a save for a wallet removed meanwhile writes nothing.
async function readShownNote(paymentId: string): Promise<NoteState> {
  try {
    const walletId = await sparkNotesWalletId()
    if (walletId === null) {
      return { phase: 'refused' }
    }
    const era = paymentNotesEra(walletId)
    return { phase: 'ready', text: await readNote(walletId, paymentId), walletId, era }
  } catch {
    return { phase: 'refused' }
  }
}

// The copy and the explorer both detail sheets offer. The chosen explorer is read each time the
// sheet opens rather than when its screen mounts, so a screen that never opens one, such as Home,
// never reads the settings for it.
function useDetailActions(t: (key: string) => string, open: boolean) {
  const [copied, setCopied] = useState<string | null>(null)
  // Null until the stored preference answers, and the link uses the default preset meanwhile.
  const [explorerBase, setExplorerBase] = useState<string | null>(null)
  // The read this opening started, null when it failed. A press waits for it, so one made before it
  // answers still opens the explorer the person chose rather than the one drawn meanwhile.
  const explorerRead = useRef<Promise<string | null>>(Promise.resolve(null))
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    let alive = true
    const read = loadTxExplorers()
      .then(resolveTxExplorerUrl)
      .catch(() => null)
    explorerRead.current = read
    read.then(base => {
      if (alive && base !== null) {
        setExplorerBase(base)
      }
    })
    return () => {
      alive = false
    }
  }, [open])

  // A read that failed leaves the base the link was drawn with.
  async function explore(urlFor: (base: string) => string | null) {
    const base = (await explorerRead.current) ?? explorerBase ?? TX_EXPLORER_PRESETS[0].url
    const url = urlFor(base)
    if (url) {
      await Linking.openURL(url)
    }
  }

  useEffect(
    () => () => {
      if (copyTimer.current) {
        clearTimeout(copyTimer.current)
      }
    },
    [],
  )

  function copy(field: string, value: string) {
    Clipboard.setString(value)
    setCopied(field)
    // The Copied line replaces the value only on screen, and a screen reader hears nothing of it.
    AccessibilityInfo.announceForAccessibility(t('history.detail.copied'))
    if (copyTimer.current) {
      clearTimeout(copyTimer.current)
    }
    copyTimer.current = setTimeout(() => setCopied(null), 2000)
  }

  const reset = useCallback(() => {
    if (copyTimer.current) {
      clearTimeout(copyTimer.current)
    }
    setCopied(null)
  }, [])

  return { copied, copy, reset, explorerBase, explore }
}

export function TransactionDetailSheet({
  item: shown,
  onClose,
  names,
  readPayment = sparkGetPayment,
  onNoteSaved,
  readLink = sparkGetLinkedPayment,
  onFollow,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  const shownId = shown?.id
  const { copied, copy, reset, explorerBase, explore } = useDetailActions(t, shown != null)
  const [held, setHeld] = useState(() => startOf(shownId))
  const { note, editing, receipt } = held.id === shownId ? held : startOf(shownId)
  const hold = useCallback((id: string, part: Partial<Omit<Held, 'id'>>) => {
    setHeld(prev => (prev.id === id ? { ...prev, ...part } : prev))
  }, [])
  // Counts the payments shown, none included, so a note read or save that answers after the detail moved
  // on is dropped, even when it moved on and came back to the same payment.
  const turn = useRef(0)
  // The same for the receipt, which one payment can ask for more than once.
  const receiptTurn = useRef(0)

  // Another payment, or none, starts with its detail, its own note, no editor, no receipt and nothing copied.
  useEffect(() => {
    const mine = ++turn.current
    receiptTurn.current += 1
    setHeld(startOf(shownId))
    reset()
    if (shownId === undefined) {
      return
    }
    readShownNote(shownId).then(read => {
      if (mine === turn.current) {
        hold(shownId, { note: read })
      }
    })
  }, [shownId, hold, reset])

  function editNote(paymentId: string) {
    if (note.phase === 'ready') {
      hold(paymentId, { editing: { text: note.text ?? '', saving: false, failed: false } })
    }
  }

  // A failed save keeps the editor and its text, so nothing typed is lost to a retry.
  function saveNote(paymentId: string) {
    if (!editing || editing.saving || note.phase !== 'ready' || !noteChanged(note.text, editing.text)) {
      return
    }
    const mine = turn.current
    const text = editing.text
    hold(paymentId, { editing: { text, saving: true, failed: false } })
    setNote(note.walletId, paymentId, text, note.era).then(
      () => {
        if (mine !== turn.current) {
          return
        }
        const kept = noteText(text) || null
        hold(paymentId, { note: { ...note, text: kept }, editing: null })
        onNoteSaved?.(paymentId, kept)
      },
      () => {
        if (mine === turn.current) {
          hold(paymentId, { editing: { text, saving: false, failed: true } })
        }
      },
    )
  }

  // The receipt states the payment as the SDK has it now, not as the list read it, so a press reads it
  // again and draws only a payment that is still completed. A read that fails or does not answer draws
  // nothing and says so.
  function shareReceipt(payment: HistoryItem) {
    if (receipt.phase === 'checking') {
      return
    }
    const mine = ++receiptTurn.current
    hold(payment.id, { receipt: { phase: 'checking' } })
    answerWithin(readPayment(payment.id).catch(() => null), RECEIPT_READ_MS).then(fresh => {
      if (mine !== receiptTurn.current) {
        return
      }
      const made = fresh && fresh.id === payment.id ? receiptFor(fresh, t, prefs) : null
      hold(payment.id, { receipt: made ? { phase: 'ready', receipt: made } : { phase: 'failed' } })
    })
  }

  return (
    <Sheet visible={shown != null} onClose={onClose} closeLabel={t('history.detail.close')} keyboard ownScroll>
        {shown && receipt.phase === 'ready' ? <ReceiptShare receipt={receipt.receipt} madeAt={shown.timestamp} /> : null}
        {/* The editor takes the sheet's body, as the receipt does, since iOS refuses a Modal over one. */}
        {shown && receipt.phase !== 'ready' && editing ? (
          <NoteEditor
            editing={editing}
            changed={note.phase === 'ready' && noteChanged(note.text, editing.text)}
            onChange={text => hold(shown.id, { editing: { ...editing, text: capNote(text) } })}
            onSave={() => saveNote(shown.id)}
            onCancel={() => hold(shown.id, { editing: null })}
            t={t}
          />
        ) : null}
        {shown && receipt.phase !== 'ready' && !editing && (
          // A new payment starts at its top, with its technical details closed.
          <SheetBody key={shown.id}>
            <TransactionDetail
              item={shown}
              names={names}
              copied={copied}
              onCopy={copy}
              t={t}
              prefs={prefs}
              explorerBase={explorerBase}
              onExplore={explore}
              receipt={hasReceipt(shown) ? receipt.phase : null}
              onShareReceipt={() => shareReceipt(shown)}
              note={note}
              onEditNote={() => editNote(shown.id)}
              onOpenLink={link => onFollow?.(readLink(link))}
            />
          </SheetBody>
        )}
    </Sheet>
  )
}

// A deposit still on its way has no payment yet, so it has a detail of its own: where it stands,
// its transaction on the chain, and that transaction in the explorer the person chose. The figure
// is the gross amount, as on its row, since none of it is in the balance yet. The caller passes
// only what the latest read still lists, so a deposit claimed meanwhile takes the sheet down.
export function DepositDetailSheet({
  deposits,
  onClose,
  hidden = false,
}: {
  deposits: readonly SparkDeposit[]
  onClose: () => void
  // Home's hidden balance hides a deposit's figure here too, as on the card it opens from.
  hidden?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const { copied, copy, reset, explorerBase, explore } = useDetailActions(t, deposits.length > 0)

  function close() {
    reset()
    onClose()
  }

  return (
    <Sheet visible={deposits.length > 0} onClose={close} closeLabel={t('history.detail.close')}>
      {deposits.length > 0 && (
        <DepositDetails
          deposits={deposits}
          copied={copied}
          onCopy={copy}
          t={t}
          explorerBase={explorerBase}
          onExplore={explore}
          hidden={hidden}
        />
      )}
    </Sheet>
  )
}

// The note's editor, in the sheet's body. The count is in code points, as the limit is.
// A note is kept trimmed and an empty one as none, so the text is compared as it would be kept.
function noteChanged(kept: string | null, typed: string): boolean {
  return noteText(typed) !== (kept ?? '')
}

function NoteEditor({
  editing,
  changed,
  onChange,
  onSave,
  onCancel,
  t,
}: {
  editing: Editing
  changed: boolean
  onChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element {
  return (
    <SheetBody>
      <Txt role="bodyStrong">{t('history.detail.userNote')}</Txt>
      <Field
        value={editing.text}
        onChangeText={onChange}
        multiline
        autoFocus
        editable={!editing.saving}
        accessibilityLabel={t('history.detail.userNote')}
        hint={t('history.note.count', { used: noteLength(editing.text), max: NOTE_MAX })}
      />
      <ErrorBox message={editing.failed ? t('history.note.saveFailed') : null} />
      {/* Concealed rather than unmounted while nothing changed, so Cancel under it stays put. */}
      <GradientButton
        label={t('history.note.save')}
        loading={editing.saving}
        disabled={editing.saving || !changed}
        onPress={onSave}
      />
      <GradientButton
        label={t('history.note.cancel')}
        variant="secondary"
        disabled={editing.saving}
        onPress={onCancel}
      />
    </SheetBody>
  )
}
