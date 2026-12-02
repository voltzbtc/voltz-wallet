import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { formatSats } from './amount'
import { localizeAmount } from './fiat'
import { formatDate, formatTime, type DateTimePrefs } from './history'
import type { HistoryItem } from './payment'
import { knownToken } from './tokens'

// The receipt of a payment to or from someone: what the image and the text say, built only from the
// payment record the SDK keeps. It states nothing the record does not hold, so it carries no figure in
// a local currency (the record has no rate of the hour), no balance, no note, no comment and no contact
// name. A receive gives away nothing that identifies the receiving wallet: no invoice, no Spark or
// on-chain address of its own, and no Spark transfer id or deposit txid, which an explorer resolves to
// that wallet's address.

type Translate = (key: string, opts?: Record<string, unknown>) => string

export type ReceiptDirection = 'sent' | 'received'

// The label of each line, as the history detail already words it, except the date, which names the
// moment the payment was made (`Payment.timestamp` is its creation), never a confirmation.
export type ReceiptRowKey = 'fee' | 'madeOn' | 'network' | 'destination' | 'paymentId' | 'transactionId'
export type ReceiptRow = { key: ReceiptRowKey; value: string }

// What goes to the text only, in full: the payment hash and the preimage of a Lightning payment, the
// txid of an on-chain send, the id of a Spark transfer.
export type ReceiptProofKey = 'paymentHash' | 'preimage' | 'txid' | 'paymentId'
export type ReceiptProof = { key: ReceiptProofKey; value: string }

export type Receipt = {
  direction: ReceiptDirection
  // In the asset's own unit: sats, or a known token by its own ticker.
  amount: string
  // The image's lines, in order.
  rows: ReceiptRow[]
  proof: ReceiptProof[]
}

// The shared PNG in pixels, and the card's viewBox: portrait 4:5, a 360 by 450 point layout drawn at
// 3x, which a chat shows whole.
export const RECEIPT_WIDTH = 1080
export const RECEIPT_HEIGHT = 1350

// The image names a payment by the first characters of its identifier, enough to match it against a
// full one and short enough to stay on one line.
export const SHORT_ID_LENGTH = 8

const HEX_64 = /^[0-9a-f]{64}$/i

// A Lightning preimage proves the payment only when it hashes to the payment hash, so one that does
// not is never shown as proof.
export function preimageProves(paymentHash: string, preimage: string): boolean {
  if (!HEX_64.test(paymentHash) || !HEX_64.test(preimage)) {
    return false
  }
  return bytesToHex(sha256(hexToBytes(preimage))) === paymentHash.toLowerCase()
}

// The amount in the asset's unit. A token is named only when the app recognises it by its identifier,
// since anyone can issue a token whose ticker reads USDB; any other token has no receipt.
function amountText(item: HistoryItem, t: Translate): string | null {
  if (!item.asset) {
    return t('home.sats', { amount: formatSats(item.amountSat) })
  }
  const token = knownToken(item.asset.assetId)
  return token ? `${localizeAmount(item.asset.amount)} ${token.ticker}` : null
}

// A fee is stated only on a send, only above zero, and in the unit it was charged in. A token fee the
// SDK did not report is absent from the record, never zero.
function feeText(item: HistoryItem, t: Translate): string | null {
  if (item.direction !== 'sent') {
    return null
  }
  if (item.asset) {
    const token = knownToken(item.asset.assetId)
    return token && item.asset.fee !== undefined ? `${localizeAmount(item.asset.fee)} ${token.ticker}` : null
  }
  return item.feesSat > 0 ? t('home.sats', { amount: formatSats(item.feesSat) }) : null
}

// Whom a send went to, only as the record holds it and only in a form a person reads: a lightning
// address, or the address an on-chain send paid. A node key, an invoice and a Spark invoice stay out.
function destinationOf(item: HistoryItem): string | null {
  if (item.direction !== 'sent') {
    return null
  }
  if (item.method === 'lightning') {
    return item.lnAddress ?? null
  }
  if (item.method === 'bitcoin') {
    return item.destination ?? null
  }
  return null
}

// The identifier the image shortens and the proof the text carries in full. A receive keeps only a
// Lightning payment hash, which no explorer resolves to the receiving wallet.
function identify(item: HistoryItem): { id: ReceiptRow | null; proof: ReceiptProof[] } {
  const short = (value: string) => value.slice(0, SHORT_ID_LENGTH)
  const sent = item.direction === 'sent'
  if (item.method === 'lightning' && item.paymentHash) {
    const hash = item.paymentHash
    const proof: ReceiptProof[] = [{ key: 'paymentHash', value: hash }]
    if (sent && item.preimage && preimageProves(hash, item.preimage)) {
      proof.push({ key: 'preimage', value: item.preimage })
    }
    return { id: { key: 'paymentId', value: short(hash) }, proof }
  }
  if (!sent) {
    return { id: null, proof: [] }
  }
  if (item.method === 'bitcoin' && item.txId) {
    return { id: { key: 'transactionId', value: short(item.txId) }, proof: [{ key: 'txid', value: item.txId }] }
  }
  if (item.method === 'spark' && item.transferRef) {
    return {
      id: { key: 'paymentId', value: short(item.transferRef) },
      proof: [{ key: 'paymentId', value: item.transferRef }],
    }
  }
  return { id: null, proof: [] }
}

// Whether the payment has a receipt: completed, to or from someone, on a rail this module words. A
// conversion between the wallet's own assets, the leg a pool sent back and a payment that crossed to
// or from another chain (whose delivery is the provider's to report) have none.
export function hasReceipt(item: HistoryItem): boolean {
  return receiptFor(item, key => key, { locale: 'en-US', use24Hour: true }) !== null
}

export function receiptFor(item: HistoryItem, t: Translate, prefs: DateTimePrefs): Receipt | null {
  if (item.status !== 'complete' || item.direction === 'converted') {
    return null
  }
  if (item.poolRefund || item.crossChain || item.crossChainSend || !item.method) {
    return null
  }
  const amount = amountText(item, t)
  if (amount === null) {
    return null
  }
  const rows: ReceiptRow[] = []
  const fee = feeText(item, t)
  if (fee) {
    rows.push({ key: 'fee', value: fee })
  }
  rows.push({ key: 'madeOn', value: `${formatDate(item.timestamp, prefs)} · ${formatTime(item.timestamp, prefs)}` })
  rows.push({ key: 'network', value: t(`history.network.${item.method}`) })
  const destination = destinationOf(item)
  if (destination) {
    rows.push({ key: 'destination', value: destination })
  }
  const { id, proof } = identify(item)
  if (id) {
    rows.push(id)
  }
  return { direction: item.direction, amount, rows, proof }
}

const ROW_LABEL: Record<ReceiptRowKey, string> = {
  fee: 'history.detail.fee',
  madeOn: 'receipt.madeOn',
  network: 'history.detail.network',
  destination: 'history.detail.destination',
  paymentId: 'history.detail.paymentId',
  transactionId: 'history.detail.txid',
}

const PROOF_LABEL: Record<ReceiptProofKey, string> = {
  paymentHash: 'history.detail.paymentHash',
  preimage: 'history.detail.preimage',
  txid: 'history.detail.txid',
  paymentId: 'history.detail.paymentId',
}

export function receiptTitle(receipt: Receipt, t: Translate): string {
  return t(receipt.direction === 'sent' ? 'receipt.sent' : 'receipt.received')
}

export function receiptRowLabel(key: ReceiptRowKey, t: Translate): string {
  return t(ROW_LABEL[key])
}

// The text that goes beside the image, or alone: the same lines, with the full identifiers in place of
// the short one, so whoever receives it can check the payment.
export function receiptText(receipt: Receipt, t: Translate): string {
  const lines = [receiptTitle(receipt, t), receipt.amount]
  for (const row of receipt.rows) {
    if (row.key === 'paymentId' || row.key === 'transactionId') {
      continue
    }
    lines.push(t('receipt.line', { label: receiptRowLabel(row.key, t), value: row.value }))
  }
  for (const item of receipt.proof) {
    lines.push(t('receipt.line', { label: t(PROOF_LABEL[item.key]), value: item.value }))
  }
  return lines.join('\n')
}

// Glyph widths as a share of the font size, close enough to fit one line of the card: Latin and most
// scripts average about 0.6, and CJK and other wide scripts take a full em.
function glyphWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0
  return code >= 0x2e80 ? 1 : 0.6
}

export function textWidth(text: string, size: number): number {
  let width = 0
  for (const char of text) {
    width += glyphWidth(char) * size
  }
  return width
}

// A row's value on one line beside its label: in the largest size from `max` down to `min` that fits
// `width`, then cut in the middle at `min`, since both ends of an address or an id are the parts a
// person compares.
export function fitRowValue(
  value: string,
  width: number,
  max: number,
  min: number,
): { text: string; size: number } {
  for (let size = max; size >= min; size -= 1) {
    if (textWidth(value, size) <= width) {
      return { text: value, size }
    }
  }
  const chars = Array.from(value)
  let keep = chars.length - 1
  while (keep > 2) {
    const head = Math.ceil(keep / 2)
    const cut = `${chars.slice(0, head).join('')}…${chars.slice(chars.length - (keep - head)).join('')}`
    if (textWidth(cut, min) <= width) {
      return { text: cut, size: min }
    }
    keep -= 1
  }
  return { text: '…', size: min }
}
