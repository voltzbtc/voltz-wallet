import type { HistoryStatus } from './payment'
import { mempoolTxUrl, preimageProves, sparkscanTxUrl } from './receipt'
import { readReceiptLink, type ReceiptLinkRead } from './receiptLink'

// Whether the payment of a receipt someone hands over reached this wallet, from what the wallet and the Spark
// operators hold and never from what the paper prints. Pure: the reads are spark.ts's, and when to make them is
// the screen's.

export type ReceiptReading =
  | ReceiptLinkRead
  /** More than one receipt, so none is taken for the one meant. */
  | { kind: 'several' }
  /** The link of an on-chain or a token receipt, to an explorer. */
  | { kind: 'otherKind' }
  | { kind: 'none' }

// White space and the full-width colon, which stands between label and link in the text of a Japanese or a
// Chinese receipt with no space around it.
const BETWEEN_PIECES = /[\s\uFF1A]+/
const EXPLORER_TX = /\/tx\/([0-9a-f]{64})(?:\?network=mainnet)?$/

function isExplorerReceipt(piece: string): boolean {
  const link = piece.toLowerCase()
  const id = EXPLORER_TX.exec(link)?.[1]
  return id !== undefined && [mempoolTxUrl(id), sparkscanTxUrl(id), sparkscanTxUrl(id).split('?')[0]].includes(link)
}

// The receipt in a scanned code or a pasted message. Each piece is taken whole, so a link inside a payment URI
// is not one. A receipt that comes twice, in another case or for another language, is one receipt.
export function readReceiptText(text: string): ReceiptReading {
  const links = new Map<string | undefined, ReceiptLinkRead>()
  let explorer = false
  for (const piece of text.split(BETWEEN_PIECES)) {
    const link = readReceiptLink(piece)
    if (link) {
      links.set(piece.toLowerCase().split('#')[1], link)
    }
    explorer ||= isExplorerReceipt(piece)
  }
  const [first] = links.values()
  if (links.size > 1 || (first && explorer)) {
    return { kind: 'several' }
  }
  return first ?? { kind: explorer ? 'otherKind' : 'none' }
}

/** What the SDK reads in the receipt's invoice. */
export type ReceiptInvoice = {
  invoice: string
  paymentHash: string
  mainnet: boolean
  /** Null for an invoice that names no amount. */
  amountMsat: bigint | null
  /** Unix seconds, as whoever made the invoice wrote them. */
  madeAt: number
}

/** `held` is an HTLC whose preimage the receiver has not released. */
export type HtlcState = 'held' | 'shared' | 'returned'

type PaymentOfHash = {
  id: string
  direction: 'received' | 'sent'
  amountSat: number
  /** Unix seconds, null when the record has none. */
  madeAt: number | null
}

/**
 * A payment of the invoice's hash in this wallet's own record. The status is the SDK's and never the history's,
 * which reads a receive as pending while dollar mode converts it.
 */
export type OwnPayment = PaymentOfHash & { status: HistoryStatus; invoice: string | null; htlc: HtlcState | null }

/** A payment of the invoice's hash as the Spark operators hold it, who know no invoice and no status. */
export type AskedPayment = PaymentOfHash & { htlc: HtlcState }

export type ReceiptFacts = {
  connected: boolean
  preimage: string
  /** `unanswered` when the read never came back, which says nothing of the invoice. */
  invoice: ReceiptInvoice | 'unreadable' | 'unanswered'
  /** The wallet's payments of the hash. Null when they could not be read, never empty for that. */
  list: OwnPayment[] | null
  /** The operators' payments of the hash. Null when they were not asked, refused or never answered. */
  lookup: AskedPayment[] | null
  /** The records read by the ids the lookup named. */
  found: OwnPayment[]
}

export type CannotTellReason = 'offline' | 'failedRead' | 'notUpdated'

// Each state that speaks of a payment carries the payment or its amount, so none can be drawn without it.
export type ReceiptVerdict =
  | { state: 'unreadable' }
  | { state: 'testnet' }
  | { state: 'mismatch'; received: OwnPayment | null }
  | { state: 'received'; payment: OwnPayment; invoiceHasAmount: boolean }
  | { state: 'otherAmount'; payment: OwnPayment }
  | { state: 'sent'; payment: OwnPayment }
  | { state: 'onItsWay'; amountSat: number; otherAmount: boolean }
  | { state: 'notCompleted'; amountSat: number; historyIncomplete: boolean }
  | { state: 'triedToSend'; amountSat: number }
  | { state: 'notHere' }
  | { state: 'cannotTell'; reason: CannotTellReason }

// The operators may hold no HTLC data for a transfer made before 1 February 2026 (models/adaptors.rs at 0.32.0),
// so for an older invoice their empty answer proves nothing.
const OPERATORS_HOLD_FROM = Date.UTC(2026, 1, 1) / 1000

const completed = (p: OwnPayment): boolean => p.status === 'complete'
const received = (p: PaymentOfHash): boolean => p.direction === 'received'

// An invoice is written in thousandths of a sat and a record in sats, so the two can differ by the rounding.
function sameAmount(invoiceMsat: bigint, amountSat: number): boolean {
  const apart = invoiceMsat - BigInt(amountSat) * 1000n
  return apart >= -1000n && apart <= 1000n
}

// The one payment a state shows. Two of one hash can be made on purpose, so the one of the paper's own invoice
// is taken, else the oldest, and amounts are never added.
function shown<T extends PaymentOfHash & { invoice?: string | null }>(payments: T[], invoice: string): T | null {
  const own = payments.filter(p => p.invoice?.toLowerCase() === invoice.toLowerCase())
  const time = (p: T): number => p.madeAt ?? Infinity
  return (own.length > 0 ? own : payments).reduce<T | null>(
    (oldest, p) => (oldest === null || time(p) < time(oldest) ? p : oldest),
    null,
  )
}

// Whether the operators are to be asked for the hash, the one thing of a receipt that leaves the phone. Not when
// the paper alone or a completed payment in the wallet's record already answers.
export function needsLookup({ invoice, preimage, list }: Omit<ReceiptFacts, 'lookup' | 'found'>): boolean {
  if (typeof invoice === 'string' || !invoice.mainnet || !preimageProves(invoice.paymentHash, preimage)) {
    return false
  }
  return !list?.some(completed)
}

// The first state that holds wins, and an answer that is missing never reads as an empty one.
export function verdictOf(facts: ReceiptFacts): ReceiptVerdict {
  const { invoice, preimage, list, lookup } = facts
  if (invoice === 'unreadable') {
    return { state: 'unreadable' }
  }
  if (invoice === 'unanswered') {
    return { state: 'cannotTell', reason: facts.connected ? 'failedRead' : 'offline' }
  }
  if (!invoice.mainnet) {
    return { state: 'testnet' }
  }
  const records = [...(list ?? []), ...facts.found.filter(completed)]
  const receives = records.filter(received)
  const sends = records.filter(p => !received(p))
  const paid = shown(receives.filter(completed), invoice.invoice)
  // Before the payment, since whoever holds a true receipt can put its hash in another invoice.
  if (!preimageProves(invoice.paymentHash, preimage)) {
    return { state: 'mismatch', received: paid }
  }
  if (paid) {
    const invoiceHasAmount = invoice.amountMsat !== null
    return invoice.amountMsat === null || sameAmount(invoice.amountMsat, paid.amountSat)
      ? { state: 'received', payment: paid, invoiceHasAmount }
      : { state: 'otherAmount', payment: paid }
  }
  const sent = shown(sends.filter(completed), invoice.invoice)
  if (sent) {
    return { state: 'sent', payment: sent }
  }

  // A held HTLC counts for neither state below: anyone can lock a sat to a hash they choose, to any wallet.
  const asked = (lookup ?? []).filter(received)
  const pending = receives.filter(p => p.status === 'pending' && p.htlc === 'shared')
  const coming = shown(pending, invoice.invoice) ?? shown(asked.filter(p => p.htlc === 'shared'), invoice.invoice)
  if (coming) {
    const otherAmount = invoice.amountMsat !== null && !sameAmount(invoice.amountMsat, coming.amountSat)
    return { state: 'onItsWay', amountSat: coming.amountSat, otherAmount }
  }
  const failed = receives.filter(p => p.status === 'failed')
  const lost = shown(failed, invoice.invoice) ?? shown(asked.filter(p => p.htlc === 'returned'), invoice.invoice)
  if (lost) {
    return { state: 'notCompleted', amountSat: lost.amountSat, historyIncomplete: lookup === null }
  }
  const tried = shown(sends, invoice.invoice)
  if (tried && lookup !== null && asked.length === 0) {
    return { state: 'triedToSend', amountSat: tried.amountSat }
  }
  if (list?.length === 0 && lookup?.length === 0 && invoice.madeAt >= OPERATORS_HOLD_FROM) {
    return { state: 'notHere' }
  }
  if (!facts.connected || lookup === null) {
    return { state: 'cannotTell', reason: 'offline' }
  }
  return { state: 'cannotTell', reason: list === null ? 'failedRead' : 'notUpdated' }
}
