import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { AccessibilityInfo, Linking, ScrollView, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import Clipboard from '@react-native-clipboard/clipboard'
import type { HistoryItem, HistoryLink } from '../wallet/payment'
import type { ContactNames } from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { loadTxExplorers, resolveTxExplorerUrl, TX_EXPLORER_PRESETS } from '../wallet/settings'
import {
  sparkConnectedWalletId,
  sparkGetLinkedPayment,
  sparkGetPayment,
  sparkNotesWalletId,
  type SparkDeposit,
} from '../wallet/spark'
import { capNote, NOTE_MAX, noteLength, noteText, paymentNotesEra, readNote, setNote } from '../wallet/paymentNotes'
import { answerWithin } from '../wallet/answerWithin'
import { hasReceipt, receiptFor, type Receipt } from '../wallet/receipt'
import { EmptyState } from './EmptyState'
import { ErrorBox } from './ErrorBox'
import { ReceiptShare } from './ReceiptShare'
import { DepositDetails, TransactionDetail, type NoteState } from './TransactionDetail'
import { GradientButton } from './GradientButton'
import { Field } from './Field'
import { Sheet, SheetBody } from './Sheet'
import { Txt } from './Txt'
import { openModalCount } from './UnderLock'
import type { TextInputRef } from './Text'
import { space } from '../theme'
import { useFocusOnShow } from '../hooks/useFocusOnShow'
import { HeldWidth, paneWindow, type Pane } from '../hooks/useWindowLayout'
import type { Standing } from '../hooks/useSelectedItem'

type Props = {
  item: HistoryItem | null
  onClose: () => void
  names?: ContactNames
  // The read of one payment that Share receipt asks before it draws anything. The SDK's by default.
  readPayment?: (id: string) => Promise<HistoryItem>
  // Once a note is kept or removed, so the list's row takes the new title without another read. The payment
  // can be another than the one shown by then, and one the list no longer holds.
  onNoteSaved?: (id: string, note: string | null) => void
  // The read behind a link to another payment of the same wallet. Null opens nothing.
  readLink?: (link: HistoryLink) => Promise<HistoryItem | null>
  // Given that read when a link is pressed. What it finds becomes `item`, so the payment shown has one
  // holder, the caller. It finds nothing when the detail is under another sheet by the time it answers.
  onFollow?: (read: Promise<HistoryItem | null>) => void
  // Where the detail stands beside the list, in a window with room for both. The note's editor and the
  // receipt stay in the sheet there too, over both panes. Null is a window that shows one at a time.
  pane?: Pane | null
  paneBottom?: number
  // Where the payment stands in the list. One the list never held is not drawn beside it, where it would
  // read as a row that is not there, so it opens in the sheet in every window. One whose row left is
  // dropped from beside it, once the note's editor or the receipt over it is closed.
  standing?: Standing | null
  // Moves with every touch on a row. A touch on the payment already shown reads again a note that could not
  // be read, which closing the sheet and opening it does everywhere else.
  touches?: number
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

// The copy and the explorer both details offer. The chosen explorer is read as a detail comes up, in its
// sheet or beside the list, rather than when its screen mounts, so a screen that never opens one, such as
// Home, never reads the settings for it. A payment chosen after another, with the detail up all along,
// keeps that reading.
function useDetailActions(t: (key: string) => string, open: boolean) {
  const [copied, setCopied] = useState<string | null>(null)
  // Null until the stored preference answers, and the link uses the default preset meanwhile.
  const [explorerBase, setExplorerBase] = useState<string | null>(null)
  // The read started as this detail came up, null when it failed. A press waits for it, so one made before it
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
  item,
  onClose,
  names,
  readPayment = sparkGetPayment,
  onNoteSaved,
  readLink = sparkGetLinkedPayment,
  onFollow,
  pane = null,
  paneBottom = 0,
  standing = 'listed',
  touches = 0,
}: Props): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  const shownId = item?.id
  const [held, setHeld] = useState(() => startOf(shownId))
  const { note, editing, receipt } = held.id === shownId ? held : startOf(shownId)
  const over = editing !== null || receipt.phase === 'ready'
  // Beside the list a last copy could go on saying Pending with no row to correct it, so the choice ends in
  // the render that takes the row away, or in the one that closes what is open over it, since a read of the
  // list must not take the text being typed. A sheet keeps that copy, since it is read and closed.
  const ended = pane !== null && standing === 'left' && !over
  const shown = ended ? null : item
  const { copied, copy, reset, explorerBase, explore } = useDetailActions(t, shown != null)
  const hold = useCallback((id: string, part: Partial<Omit<Held, 'id'>>) => {
    setHeld(prev => (prev.id === id ? { ...prev, ...part } : prev))
  }, [])
  // Counts the payments shown, none included, so a note read or save that answers after the detail moved
  // on is dropped, even when it moved on and came back to the same payment.
  const turn = useRef(0)
  // The same for the receipt, which one payment can ask for more than once.
  const receiptTurn = useRef(0)

  const readInto = useCallback(
    (id: string) => {
      const mine = turn.current
      readShownNote(id).then(read => {
        if (mine === turn.current) {
          hold(id, { note: read })
        }
      })
    },
    [hold],
  )

  // Another payment, or none, starts with its detail, its own note, no editor, no receipt and nothing copied.
  useEffect(() => {
    turn.current += 1
    receiptTurn.current += 1
    setHeld(startOf(shownId))
    reset()
    if (shownId !== undefined) {
      readInto(shownId)
    }
  }, [shownId, readInto, reset])

  const unread = useRef<string | undefined>(undefined)
  unread.current = note.phase === 'refused' ? shownId : undefined
  useEffect(() => {
    const id = unread.current
    if (id !== undefined) {
      hold(id, { note: { phase: 'loading' } })
      readInto(id)
    }
  }, [touches, hold, readInto])

  function editNote(paymentId: string) {
    if (note.phase === 'ready') {
      hold(paymentId, { editing: { text: note.text ?? '', saving: false, failed: false } })
    }
  }

  // A save that lands after the detail moved on still tells the list, or its row would keep the old title
  // until the next read. It does not once the connection is on another wallet, since a payment between two
  // wallets has one id in both and the note is of one.
  // A failed save keeps the editor and its text, so nothing typed is lost to a retry. One whose editor
  // was closed meanwhile puts the note back as it was and opens nothing.
  function saveNote(paymentId: string) {
    if (!editing || editing.saving || note.phase !== 'ready' || !noteChanged(note.text, editing.text)) {
      return
    }
    const mine = turn.current
    const text = editing.text
    hold(paymentId, { editing: { text, saving: true, failed: false } })
    setNote(note.walletId, paymentId, text, note.era).then(
      () => {
        const kept = noteText(text) || null
        const here = mine === turn.current
        if (here) {
          hold(paymentId, { note: { ...note, text: kept }, editing: null })
        }
        if (here || sparkConnectedWalletId() === note.walletId) {
          onNoteSaved?.(paymentId, kept)
        }
      },
      () => {
        if (mine === turn.current) {
          setHeld(prev =>
            prev.id !== paymentId
              ? prev
              : prev.editing
                ? { ...prev, editing: { text, saving: false, failed: true } }
                : { ...prev, note },
          )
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
      const made = fresh && fresh.id === payment.id ? receiptFor(fresh, t, { ...prefs, language: i18n.language }) : null
      const late = made !== null && covered()
      hold(payment.id, { receipt: late ? { phase: 'idle' } : made ? { phase: 'ready', receipt: made } : { phase: 'failed' } })
    })
  }

  const beside = pane !== null && standing !== 'elsewhere'
  const now = useRef({ beside, over })
  now.current = { beside, over }

  // Whether the detail has something over it, asked as a read behind one of its buttons answers. The button
  // leaves the screen free, so the note's editor can be open by then, or beside the list any other sheet,
  // and what the read brings gives way: it would take the text being typed, or need a second Modal.
  function covered(): boolean {
    return now.current.over || (now.current.beside && openModalCount() > 0)
  }

  function openLink(link: HistoryLink) {
    onFollow?.(readLink(link).then(found => (covered() ? null : found)))
  }

  // The detail that stood beside the list moves into the sheet when the window no longer holds both. With
  // another Modal up it cannot, since iOS refuses a second one and drops it with no error, so the choice
  // ends there. Whether one is up is asked only then, and of the last frame: this sheet counts too.
  const drawn = useRef({ beside, up: false })
  const wanted = shown != null && (!beside || over)
  const refused = wanted && !beside && drawn.current.beside && !drawn.current.up && openModalCount() > 0
  const inSheet = wanted && !refused
  useLayoutEffect(() => {
    drawn.current = { beside, up: inSheet }
    if (refused || (ended && item != null)) {
      onClose()
    }
  })
  const { field, onShow } = useFocusOnShow(inSheet && editing !== null)

  // Beside the list a close ends what the sheet holds and keeps the payment. A save under way still
  // lands, so until it does the note reads as loading and no editor can open on the text it replaces.
  function close() {
    if (!beside || !shown) {
      onClose()
    } else if (receipt.phase === 'ready') {
      hold(shown.id, { receipt: { phase: 'idle' } })
    } else {
      hold(shown.id, editing?.saving ? { editing: null, note: { phase: 'loading' } } : { editing: null })
    }
  }

  const body = shown && (
    <TransactionDetail
      item={shown}
      names={names}
      copied={copied}
      onCopy={copy}
      t={t}
      prefs={prefs}
      explorerBase={explorerBase}
      onExplore={explore}
      receipt={!hasReceipt(shown) ? null : receipt.phase === 'ready' ? 'idle' : receipt.phase}
      onShareReceipt={() => shareReceipt(shown)}
      note={note}
      onEditNote={() => editNote(shown.id)}
      onOpenLink={openLink}
      heading={beside}
    />
  )

  return (
    <>
      {pane && (
        <View testID="detail-pane" style={styles.pane}>
          <HeldWidth.Provider value={paneWindow(pane)}>
            {beside && shown ? (
              // Another payment starts at its top, as in the sheet. The tap on the status bar stays the
              // list's, since iOS scrolls neither while two scrolls on the screen ask for it.
              <ScrollView
                key={shown.id}
                scrollsToTop={false}
                alwaysBounceVertical={false}
                contentContainerStyle={[styles.paneBody, { paddingBottom: paneBottom }, pane.content]}>
                {body}
              </ScrollView>
            ) : (
              <View style={[styles.paneEmpty, pane.content]}>
                <EmptyState icon="history" message={t('history.choose')} />
              </View>
            )}
          </HeldWidth.Provider>
        </View>
      )}
      <Sheet
        visible={inSheet}
        onClose={close}
        onShow={onShow}
        closeLabel={t('history.detail.close')}
        keyboard
        ownScroll>
        {shown && receipt.phase === 'ready' ? <ReceiptShare receipt={receipt.receipt} madeAt={shown.timestamp} /> : null}
        {/* The editor takes the sheet's body, as the receipt does, since iOS refuses a Modal over one. */}
        {shown && receipt.phase !== 'ready' && editing ? (
          <NoteEditor
            editing={editing}
            changed={note.phase === 'ready' && noteChanged(note.text, editing.text)}
            onChange={text => hold(shown.id, { editing: { ...editing, text: capNote(text) } })}
            onSave={() => saveNote(shown.id)}
            onCancel={() => hold(shown.id, { editing: null })}
            field={field}
            // The sheet is already up under it, except beside the list, where the sheet opens on it.
            autoFocus={!beside}
            t={t}
          />
        ) : null}
        {shown && !beside && receipt.phase !== 'ready' && !editing && (
          // A new payment starts at its top, with its technical details closed.
          <SheetBody key={shown.id}>{body}</SheetBody>
        )}
      </Sheet>
    </>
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
  field,
  autoFocus,
  t,
}: {
  editing: Editing
  changed: boolean
  onChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
  field: Ref<TextInputRef>
  autoFocus: boolean
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element {
  return (
    <SheetBody>
      <Txt role="bodyStrong">{t('history.detail.userNote')}</Txt>
      <Field
        ref={field}
        value={editing.text}
        onChangeText={onChange}
        multiline
        autoFocus={autoFocus}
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

const styles = StyleSheet.create({
  pane: { flex: 1 },
  // The list's own room above its first line, so its first day and the detail's title start on one line.
  paneBody: { paddingTop: space.xl },
  paneEmpty: { flex: 1, justifyContent: 'center' },
})
