import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Linking, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { chainDisplayName } from '../wallet/crossChain'
import Clipboard from '@react-native-clipboard/clipboard'
import type {
  HistoryConversion,
  HistoryConversionStatus,
  HistoryConversionSide,
  HistoryItem,
  HistoryLink,
  HistorySuccessAction,
} from '../wallet/payment'
import {
  conversionFigure,
  conversionSides,
  conversionStatusText,
  crossChainArrival,
  directionLabel,
  exactAmountText,
  explorerTxUrl,
  feeText,
  formatDate,
  formatTime,
  historyStatusText,
  httpUrl,
  type ContactNames,
  type DateTimePrefs,
} from '../wallet/history'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { loadTxExplorers, resolveTxExplorerUrl, TX_EXPLORER_PRESETS } from '../wallet/settings'
import { withUnit, formatSats } from '../wallet/amount'
import { sparkGetLinkedPayment, sparkGetPayment, sparkNotesWalletId, type SparkDeposit } from '../wallet/spark'
import { capNote, NOTE_MAX, noteLength, noteText, paymentNotesEra, readNote, setNote } from '../wallet/paymentNotes'
import { answerWithin } from '../wallet/answerWithin'
import { hasReceipt, receiptFor, type Receipt } from '../wallet/receipt'
import { ErrorBox } from './ErrorBox'
import { ReceiptShare } from './ReceiptShare'
import { depositStatusKey } from './PendingDepositRows'
import { refundNeedsHigherFee } from '../wallet/refund'
import { localizeAmount } from '../wallet/fiat'
import { GradientButton } from './GradientButton'
import { Field } from './Field'
import { Skeleton } from './Skeleton'
import { TabIcon } from './TabIcon'
import { font, radius, space, stroke } from '../theme'
import { Sheet, SheetBody } from './Sheet'
import { joinLabels } from '../i18n/join'
import { Row } from './Row'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { Figure } from './Amount'
import { DetailsFold } from './DetailsFold'
import { FigureRow, useListRow } from './FigureRow'
import { useSideBySide } from '../hooks/useSideBySide'
import { makeStyles, useColors } from '../hooks/useTheme'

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
}

// How long Share receipt waits for the payment's own read before saying it could not check it.
const RECEIPT_READ_MS = 10_000

type ReceiptState = { phase: 'idle' } | { phase: 'checking' } | { phase: 'failed' } | { phase: 'ready'; receipt: Receipt }

// The note of the payment shown. `refused` is a read that did not answer, or no wallet whose notes may
// be read, and offers no Add, since a save then could only write over notes nobody read.
type NoteState =
  | { phase: 'loading' }
  | { phase: 'refused' }
  | { phase: 'ready'; text: string | null; walletId: string; era: number }

type Editing = { text: string; saving: boolean; failed: boolean }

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

// The separator is an ellipsis, never an em-dash, which is banned in user-facing text.
function truncateMiddle(value: string, head = 12, tail = 8): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`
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

  function reset() {
    if (copyTimer.current) {
      clearTimeout(copyTimer.current)
    }
    setCopied(null)
  }

  return { copied, copy, reset, explorerBase, explore }
}

export function TransactionDetailSheet({
  item,
  onClose,
  names,
  readPayment = sparkGetPayment,
  onNoteSaved,
  readLink = sparkGetLinkedPayment,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  // The payment a link opened in place of the one the caller gave, until the caller gives another.
  const [linked, setLinked] = useState<HistoryItem | null>(null)
  const linkTurn = useRef(0)
  const givenId = item?.id
  useEffect(() => {
    linkTurn.current += 1
    setLinked(null)
  }, [givenId])
  const shown = item ? linked ?? item : null
  const { copied, copy, reset, explorerBase, explore } = useDetailActions(t, shown != null)
  const [receipt, setReceipt] = useState<ReceiptState>({ phase: 'idle' })
  // Counts openings and closings, so a read that answers after the sheet moved on is dropped.
  const receiptTurn = useRef(0)

  const [note, setNoteState] = useState<NoteState>({ phase: 'loading' })
  const [editing, setEditing] = useState<Editing | null>(null)
  // As the receipt's turn: a note read or save that answers after the sheet moved on is dropped.
  const noteTurn = useRef(0)
  const shownId = shown?.id

  // Another payment, or none, starts with its detail and no receipt.
  useEffect(() => {
    receiptTurn.current += 1
    setReceipt({ phase: 'idle' })
  }, [shownId])

  useEffect(() => {
    const turn = ++noteTurn.current
    setEditing(null)
    setNoteState({ phase: 'loading' })
    if (shownId === undefined) {
      return
    }
    readShownNote(shownId).then(read => {
      if (turn === noteTurn.current) {
        setNoteState(read)
      }
    })
  }, [shownId])

  function close() {
    receiptTurn.current += 1
    noteTurn.current += 1
    linkTurn.current += 1
    setLinked(null)
    setEditing(null)
    reset()
    onClose()
  }

  function editNote() {
    if (note.phase === 'ready') {
      setEditing({ text: note.text ?? '', saving: false, failed: false })
    }
  }

  // A failed save keeps the editor and its text, so nothing typed is lost to a retry.
  function saveNote(paymentId: string) {
    if (!editing || editing.saving || note.phase !== 'ready' || !noteChanged(note.text, editing.text)) {
      return
    }
    const turn = noteTurn.current
    const text = editing.text
    setEditing({ text, saving: true, failed: false })
    setNote(note.walletId, paymentId, text, note.era).then(
      () => {
        if (turn !== noteTurn.current) {
          return
        }
        const kept = noteText(text) || null
        setNoteState({ ...note, text: kept })
        setEditing(null)
        onNoteSaved?.(paymentId, kept)
      },
      () => {
        if (turn === noteTurn.current) {
          setEditing({ text, saving: false, failed: true })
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
    const turn = ++receiptTurn.current
    setReceipt({ phase: 'checking' })
    answerWithin(readPayment(payment.id).catch(() => null), RECEIPT_READ_MS).then(fresh => {
      if (turn !== receiptTurn.current) {
        return
      }
      const made = fresh && fresh.id === payment.id ? receiptFor(fresh, t, prefs) : null
      setReceipt(made ? { phase: 'ready', receipt: made } : { phase: 'failed' })
    })
  }

  // A link opens only what its read answers, and only while the sheet still shows what it was tapped on.
  function openLink(link: HistoryLink) {
    const turn = ++linkTurn.current
    readLink(link).then(
      found => {
        if (turn === linkTurn.current && found) {
          reset()
          setLinked(found)
        }
      },
      () => undefined,
    )
  }

  return (
    <Sheet visible={shown != null} onClose={close} closeLabel={t('history.detail.close')} keyboard ownScroll>
        {shown && receipt.phase === 'ready' ? <ReceiptShare receipt={receipt.receipt} madeAt={shown.timestamp} /> : null}
        {/* The editor takes the sheet's body, as the receipt does, since iOS refuses a Modal over one. */}
        {shown && receipt.phase !== 'ready' && editing ? (
          <NoteEditor
            editing={editing}
            changed={note.phase === 'ready' && noteChanged(note.text, editing.text)}
            onChange={text => setEditing({ ...editing, text: capNote(text) })}
            onSave={() => saveNote(shown.id)}
            onCancel={() => setEditing(null)}
            t={t}
          />
        ) : null}
        {shown && receipt.phase !== 'ready' && !editing && (
          <Detail
            // A new payment starts with its technical details closed.
            key={shown.id}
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
            onEditNote={editNote}
            onOpenLink={openLink}
          />
        )}
    </Sheet>
  )
}

function Detail({
  item,
  names,
  copied,
  onCopy,
  t,
  prefs,
  explorerBase,
  onExplore,
  receipt,
  onShareReceipt,
  note,
  onEditNote,
  onOpenLink,
}: {
  item: HistoryItem
  names: ContactNames | undefined
  copied: string | null
  onCopy: (field: string, value: string) => void
  t: (key: string, opts?: Record<string, unknown>) => string
  prefs: DateTimePrefs
  explorerBase: string | null
  onExplore: (urlFor: (base: string) => string | null) => void
  // Where Share receipt stands, or null for a payment that has no receipt.
  receipt: Exclude<ReceiptState['phase'], 'ready'> | null
  onShareReceipt: () => void
  note: NoteState
  onEditNote: () => void
  onOpenLink: (link: HistoryLink) => void
}): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const received = item.direction === 'received'
  const left = exactAmountText(item, t)
  const amountColor =
    item.status === 'failed'
      ? colors.danger
      : item.status === 'pending'
        ? colors.textSecondary
        : received
          ? colors.success
          : colors.text
  const converted = item.direction === 'converted'

  // A USDC or USDT send opens on what reached the other side, and what left stays a line under it.
  const send = item.crossChainSend
  const arrival = crossChainArrival(item)
  const arrived = send && arrival ? withUnit(localizeAmount(arrival.amount), send.asset) : null
  const fee = feeText(item, t)
  const txUrl = explorerTxUrl(item.method, item.txId, explorerBase ?? TX_EXPLORER_PRESETS[0].url)
  const comment = item.zap?.comment ?? item.comment

  const copyRow = (field: string, label: string, value: string) => (
    <CopyRow
      label={label}
      value={truncateMiddle(value)}
      copied={copied === field}
      onPress={() => onCopy(field, value)}
      copiedLabel={t('history.detail.copied')}
    />
  )

  return (
    <SheetBody>
      <View style={styles.body}>
        <Txt role="section" tone="muted">
          {directionLabel(item, t, names)}
        </Txt>
        <Figure role="title" tabular style={{ color: amountColor }}>
          {/* A conversion stays within the wallet, so it carries no sign, as in the list. */}
          {approxIf(arrival?.estimated, `${converted ? '' : received ? '+' : '\u2212'}${arrived ?? left}`, t)}
        </Figure>
        <View style={styles.statusPill}>
          <Txt role="labelStrong" tone="inherit" style={{ color: amountColor }}>
            {historyStatusText(item, t)}
          </Txt>
        </View>
        {item.zap ? (
          <View style={styles.zapBadge}>
            <TabIcon name="bolt" color={colors.textSecondary} size={14} />
            <Txt role="labelStrong" tone="muted">
              {t('history.zap')}
            </Txt>
          </View>
        ) : null}

        {/* User text, so it never goes through t(), and it wraps unlike the one-line Rows. */}
        {comment ? (
          <View style={styles.comment}>
            <Txt role="caption" tone="muted">
              {t('history.detail.comment')}
            </Txt>
            <Txt role="body">{comment}</Txt>
          </View>
        ) : null}
        {item.successAction ? (
          <SuccessAction action={item.successAction} label={t('history.detail.message')} />
        ) : null}

        <View style={styles.rowsClip}>
          <View style={styles.rows}>
          <InfoRow
            label={t('history.detail.date')}
            value={`${formatDate(item.timestamp, prefs)} · ${formatTime(item.timestamp, prefs)}`}
          />
          {arrived && arrival ? (
            <InfoRow
              label={t(arrival.estimated ? 'history.detail.arrivalEstimate' : 'history.detail.arrived')}
              figure={approxIf(arrival.estimated, arrived, t)}
            />
          ) : null}
          {arrived ? <InfoRow label={t('history.detail.left')} figure={left} /> : null}
          {fee ? <InfoRow label={t('history.detail.fee')} figure={fee} /> : null}
          {/* The full hit to the balance, for a Bitcoin send that went out with a fee. */}
          {item.direction === 'sent' && item.status !== 'failed' && item.asset === null && item.feesSat > 0 ? (
            <InfoRow
              label={t('history.detail.total')}
              figure={t('home.sats', { amount: formatSats(item.amountSat + item.feesSat) })}
            />
          ) : null}
          {item.conversion ? (
            <ConversionRows conversion={item.conversion} {...conversionSides(item)} pillSpeaks={converted} t={t} />
          ) : null}
          {item.description ? <InfoRow label={t('history.detail.description')} value={item.description} /> : null}
          {send ? (
            <InfoRow label={t('history.detail.destinationNetwork')} value={chainDisplayName(send.chain)} />
          ) : null}
          {item.destination ? copyRow('destination', t('history.detail.destination'), item.destination) : null}
          {send?.refund ? <SendRefundRow refund={send.refund} onOpen={onOpenLink} t={t} /> : null}
          {send?.refund?.txHash ? copyRow('refundTx', t('history.detail.refundTxid'), send.refund.txHash) : null}
          {item.crossChain ? (
            <InfoRow
              label={t('history.detail.from')}
              value={t('receive.stableRoute', {
                asset: item.crossChain.asset,
                chain: chainDisplayName(item.crossChain.chain),
              })}
            />
          ) : null}
          {item.crossChain?.txHash
            ? copyRow(
                'sourceTx',
                t('history.detail.sourceTx', { chain: chainDisplayName(item.crossChain.chain) }),
                item.crossChain.txHash,
              )
            : null}
          {item.crossChain?.refund?.txHash
            ? copyRow('refundTx', t('history.detail.refundTxid'), item.crossChain.refund.txHash)
            : null}
          {send?.txHash
            ? copyRow('sourceTx', t('history.detail.sourceTx', { chain: chainDisplayName(send.chain) }), send.txHash)
            : null}
          {item.refundOf ? (
            <LinkRow
              label={t('history.detail.refundOf')}
              value={t('history.detail.view')}
              onPress={() => item.refundOf && onOpenLink(item.refundOf.send)}
              t={t}
            />
          ) : null}
          <NoteRow note={note} onPress={onEditNote} t={t} />
          {hasTechnicalDetails(item) ? (
            <DetailsFold label={t('history.detail.technical')}>
              {item.method ? (
                <InfoRow label={t('history.detail.network')} value={t(`history.network.${item.method}`)} />
              ) : null}
              {item.provider ? <InfoRow label={t('history.detail.provider')} value={item.provider} /> : null}
              {item.txId ? copyRow('txid', t('history.detail.txid'), item.txId) : null}
              {item.transferRef ? copyRow('transferRef', t('history.detail.paymentId'), item.transferRef) : null}
              {item.paymentHash ? copyRow('paymentHash', t('history.detail.paymentHash'), item.paymentHash) : null}
              {item.preimage ? copyRow('preimage', t('history.detail.preimage'), item.preimage) : null}
              {item.invoice ? copyRow('invoice', t('history.detail.invoice'), item.invoice) : null}
            </DetailsFold>
          ) : null}
          </View>
        </View>

        {receipt !== null ? (
          <View style={styles.actions}>
            <GradientButton
              label={t('receipt.share')}
              variant="secondary"
              loading={receipt === 'checking'}
              disabled={receipt === 'checking'}
              icon={<TabIcon name="share" color={colors.text} size={18} />}
              onPress={onShareReceipt}
            />
            <ErrorBox message={receipt === 'failed' ? t('receipt.checkFailed') : null} />
          </View>
        ) : null}
        {txUrl ? (
          <GradientButton
            label={t('history.detail.viewExplorer')}
            variant="secondary"
            onPress={() => onExplore(base => explorerTxUrl(item.method, item.txId, base))}
          />
        ) : null}
      </View>
    </SheetBody>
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
  const styles = useStyles()
  const { t } = useTranslation()
  const { copied, copy, reset, explorerBase, explore } = useDetailActions(t, deposits.length > 0)

  function close() {
    reset()
    onClose()
  }

  return (
    <Sheet visible={deposits.length > 0} onClose={close} closeLabel={t('history.detail.close')}>
      {deposits.length > 0 && (
        <View style={styles.body}>
          <Txt role="section" tone="muted">
            {t('deposits.title')}
          </Txt>
          {deposits.map(deposit => (
            <DepositDetail
              key={`${deposit.txid}:${deposit.vout}`}
              deposit={deposit}
              copied={copied}
              onCopy={copy}
              t={t}
              explorerBase={explorerBase}
              onExplore={explore}
              hidden={hidden}
            />
          ))}
        </View>
      )}
    </Sheet>
  )
}

function DepositDetail({
  deposit,
  copied,
  onCopy,
  t,
  explorerBase,
  onExplore,
  hidden,
}: {
  deposit: SparkDeposit
  copied: string | null
  onCopy: (field: string, value: string) => void
  t: (key: string, opts?: Record<string, unknown>) => string
  explorerBase: string | null
  onExplore: (urlFor: (base: string) => string | null) => void
  hidden: boolean
}): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const key = `${deposit.txid}:${deposit.vout}`
  // A return the network accepted is where the money is going, so the explorer follows it. One
  // signed and not seen yet, or refused, is on no chain, so the explorer stays on the received one.
  const followed =
    deposit.refundTxId && deposit.refundState === 'broadcast' ? deposit.refundTxId : deposit.txid
  const txUrl = explorerTxUrl('bitcoin', followed, explorerBase ?? TX_EXPLORER_PRESETS[0].url)
  // A refused return speaks a sentence, too long for a pill, so it stands as a line.
  const refused = refundNeedsHigherFee(deposit)
  const copyRow = (field: string, label: string, value: string) => (
    <CopyRow
      label={label}
      value={truncateMiddle(value)}
      copied={copied === `${field}:${key}`}
      onPress={() => onCopy(`${field}:${key}`, value)}
      copiedLabel={t('history.detail.copied')}
    />
  )
  return (
    <View style={styles.deposit}>
      <Figure role="title" tabular style={{ color: colors.textSecondary }}>
        {t('deposits.approx', { amount: hidden ? '••••' : formatSats(deposit.amountSat) })}
      </Figure>
      {refused ? (
        <Txt role="body" tone="muted" style={styles.statusLine}>
          {t(depositStatusKey(deposit))}
        </Txt>
      ) : (
        <View style={styles.statusPill}>
          <Txt role="labelStrong" tone="muted">
            {t(depositStatusKey(deposit))}
          </Txt>
        </View>
      )}
      <View style={styles.rowsClip}>
        <View style={styles.rows}>
          <InfoRow label={t('history.detail.network')} value={t('history.network.bitcoin')} />
          {copyRow('txid', t('history.detail.txid'), deposit.txid)}
          {deposit.refundTxId
            ? copyRow('refundTxid', t('history.detail.refundTxid'), deposit.refundTxId)
            : null}
        </View>
      </View>
      {txUrl ? (
        <GradientButton
          label={t('history.detail.viewExplorer')}
          variant="secondary"
          onPress={() => onExplore(base => explorerTxUrl('bitcoin', followed, base))}
        />
      ) : null}
    </View>
  )
}

function hasTechnicalDetails(item: HistoryItem): boolean {
  return Boolean(
    item.method || item.provider || item.txId || item.transferRef || item.paymentHash || item.preimage || item.invoice,
  )
}

// Text from the service that was paid, so it stays plain text. The address is drawn in full, since the
// words beside it are the service's own, and it opens only when it is http(s), only on a tap, and only
// on the host that was paid, since LUD-09 leaves the service free to name any other.
function SuccessAction({
  action,
  label,
}: {
  action: HistorySuccessAction
  label: string
}): React.JSX.Element {
  const styles = useStyles()
  const url = action.kind === 'url' ? httpUrl(action.url) : null
  const opens = action.kind === 'url' && action.foreignHost !== true
  return (
    <View style={styles.comment}>
      <Txt role="caption" tone="muted">
        {label}
      </Txt>
      {action.description ? (
        <Txt role="body">{action.description}</Txt>
      ) : null}
      {action.kind === 'message' ? <Txt role="body">{action.text}</Txt> : null}
      {url && opens ? (
        <Touch onPress={() => Linking.openURL(url)} feedback="link" role="link">
          <Txt role="body" tone="accent">
            {url}
          </Txt>
        </Touch>
      ) : null}
      {url && !opens ? <Txt role="body">{url}</Txt> : null}
    </View>
  )
}

// Each row stands on what the SDK gave, so a side it did not name has no row and a fee it did not
// report is left out, never drawn as zero. What it only quoted for a Convert says so in its label, and
// a quoted fee is never drawn as a fee charged. A conversion that did not go through states no fee, as
// a failed payment states none. A row that is a conversion says its status in the
// pill; on a receive or a send the pill speaks for the payment, so the conversion says its own here.
const UNFINISHED: readonly HistoryConversionStatus[] = ['failed', 'refundPending', 'refunded']

function ConversionRows({
  conversion,
  left,
  arrived,
  pillSpeaks,
  t,
}: {
  conversion: HistoryConversion
  left?: HistoryConversionSide
  arrived?: HistoryConversionSide
  pillSpeaks: boolean
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element {
  const { from, to, automatic, quotedFee } = conversion
  const figure = (side: HistoryConversionSide, value: string) => conversionFigure(side, value, t)
  return (
    <>
      {left?.amount !== undefined ? (
        <InfoRow
          label={t(left.quoted ? 'history.detail.leftQuoted' : 'history.detail.left')}
          figure={figure(left, left.amount)}
        />
      ) : null}
      {arrived?.amount !== undefined ? (
        <InfoRow label={t('history.detail.arrived')} figure={figure(arrived, arrived.amount)} />
      ) : null}
      {[from, to].map(side =>
        side?.fee !== undefined && !UNFINISHED.includes(conversion.status) ? (
          <InfoRow
            key={side.ticker ?? 'sats'}
            label={t('history.detail.conversionFee')}
            figure={figure(side, side.fee)}
          />
        ) : null,
      )}
      {quotedFee ? (
        <InfoRow
          label={t('history.detail.conversionFeeQuoted')}
          figure={figure({ ticker: quotedFee.ticker }, quotedFee.amount)}
        />
      ) : null}
      {automatic ? (
        <InfoRow label={t('history.detail.type')} value={t('history.detail.automatic')} />
      ) : null}
      {pillSpeaks ? null : (
        <InfoRow label={t('history.detail.conversion')} value={conversionStatusText(conversion.status, t)} />
      )}
    </>
  )
}

// A label and its value, laid out by FigureRow: side by side while both fit, the value under the
// label at a large text size. A figure shrinks to fit whole; any other value is cut on one line
// beside its label and wraps under it, where it has the row to itself.
function InfoRow(
  props: { label: string } & ({ value: string; figure?: never } | { figure: string; value?: never }),
): React.JSX.Element {
  const sideBySide = useSideBySide()
  const listRow = useListRow()
  return (
    <FigureRow label={props.label} style={listRow}>
      {props.figure !== undefined ? (
        <Figure role="bodyStrong" tabular>
          {props.figure}
        </Figure>
      ) : (
        <Txt role="bodyStrong" lines={sideBySide ? 1 : undefined}>
          {props.value}
        </Txt>
      )}
    </FigureRow>
  )
}

// A row that opens another payment of the same wallet, drawn as the note's Add.
function LinkRow({
  label,
  value,
  onPress,
  t,
}: {
  label: string
  value: string
  onPress: () => void
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element {
  const listRow = useListRow()
  return (
    <Touch onPress={onPress} feedback="row" label={joinLabels(t, [label, value])}>
      <FigureRow label={label} style={listRow}>
        <Txt role="bodyStrong" tone="accent">
          {value}
        </Txt>
      </FigureRow>
    </Touch>
  )
}

// Where a refunded send's refund stands: a link once it is a payment of this wallet, a line saying it is
// not in the wallet once a synced read answered without it, a skeleton while the first sync is awaited,
// and nothing while no read has answered.
function SendRefundRow({
  refund,
  onOpen,
  t,
}: {
  refund: NonNullable<NonNullable<HistoryItem['crossChainSend']>['refund']>
  onOpen: (link: HistoryLink) => void
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element | null {
  const listRow = useListRow()
  const label = t('history.detail.refundLink')
  const found = refund.found
  if (found) {
    return <LinkRow label={label} value={t('history.detail.view')} onPress={() => onOpen(found)} t={t} />
  }
  if (refund.waiting) {
    return (
      <FigureRow label={label} style={listRow}>
        <Skeleton width={120} height={font.leading.base} borderRadius={radius.full} />
      </FigureRow>
    )
  }
  return refund.absent ? <InfoRow label={label} value={t('history.detail.refundNotYet')} /> : null
}

// The person's note on the payment: Add, the text, a line saying it could not be read, or a skeleton
// while it is read. Only a note that was read can be edited.
function NoteRow({
  note,
  onPress,
  t,
}: {
  note: NoteState
  onPress: () => void
  t: (key: string, opts?: Record<string, unknown>) => string
}): React.JSX.Element {
  const listRow = useListRow()
  const label = t('history.detail.userNote')
  if (note.phase !== 'ready') {
    return (
      <FigureRow label={label} style={listRow}>
        {note.phase === 'loading' ? (
          <Skeleton width={120} height={font.leading.base} borderRadius={radius.full} />
        ) : (
          <Txt role="body" tone="muted">
            {t('history.note.unreadable')}
          </Txt>
        )}
      </FigureRow>
    )
  }
  const value = note.text ?? t('history.note.add')
  return (
    <Touch onPress={onPress} feedback="row" label={joinLabels(t, [label, value])}>
      <FigureRow label={label} style={listRow}>
        {/* User text, so it never goes through t(), and wraps in full beside the label as it does stacked. */}
        <Txt role="bodyStrong" tone={note.text === null ? 'accent' : 'default'}>
          {value}
        </Txt>
      </FigureRow>
    </Touch>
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

// What is only an estimate says so, in the language's own form.
function approxIf(estimated: boolean | undefined, value: string, t: (key: string, o: { amount: string }) => string): string {
  return estimated ? t('send.approxAmount', { amount: value }) : value
}

// The label names the value it copies, since the value shown can be the Copied line instead.
function CopyRow({
  label,
  value,
  copied,
  copiedLabel,
  onPress,
}: {
  label: string
  value: string
  copied: boolean
  copiedLabel: string
  onPress: () => void
}): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t } = useTranslation()
  return (
    <Touch onPress={onPress} feedback="row" label={joinLabels(t, [label, value])}>
      <Row spread pad="default" gap="md" divider>
        <Txt role="body" tone="muted">
          {label}
        </Txt>
        <Row gap="sm" style={styles.value}>
          <Txt role="bodyStrong" tone={copied ? 'muted' : 'default'} lines={1} style={styles.value}>
            {copied ? copiedLabel : value}
          </Txt>
          <TabIcon name="copy" color={colors.textSecondary} size={16} />
        </Row>
      </Row>
    </Touch>
  )
}

const useStyles = makeStyles(colors => ({
  body: {
    gap: space.lg,
    alignItems: 'center',
  },
  statusPill: {
    backgroundColor: colors.surfaceVariant,
    borderRadius: radius.full,
    borderCurve: 'continuous',
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
  },
  // A label pill, so it stays textSecondary rather than the CTA-only primary orange.
  zapBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.surfaceVariant,
    borderRadius: radius.full,
    borderCurve: 'continuous',
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
  },
  comment: {
    alignSelf: 'stretch',
    backgroundColor: colors.surfaceVariant,
    borderRadius: radius.lg,
    borderCurve: 'continuous',
    padding: space.md,
    gap: space.xs,
  },
  // Clips what falls past it, as the last row's divider does below.
  rowsClip: {
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  // Which row ends the list depends on the payment, so the last divider is cut by position rather
  // than by naming that row.
  rows: {
    marginBottom: -stroke.hair,
    gap: space.xs,
  },
  value: {
    flexShrink: 1,
  },
  // Across the sheet with its gap, since the body around them centres what it holds.
  actions: {
    alignSelf: 'stretch',
    gap: space.lg,
  },
  statusLine: {
    textAlign: 'center',
  },
  // One deposit's figure, status, rows and link, laid out as the payment detail lays out its own.
  deposit: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: space.lg,
  },
  // The padding and hairline of the app's list rows.
}))
