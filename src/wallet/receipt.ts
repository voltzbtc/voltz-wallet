import { sha256 } from '@noble/hashes/sha2.js'
import { create } from 'qrcode'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { holdDirection, holdFigure, holdName, opensRTL, withoutIsolates } from '../i18n/direction'
import { withUnit, formatSats } from './amount'
import { formatFiat, localizeAmount } from './fiat'
import { formatDate, formatTime, type DateTimePrefs } from './history'
import { chargedFigure, chargePaidBy, type Charge, type ChargeRecord } from './merchant'
import type { HistoryItem } from './payment'
import { receiptLink } from './receiptLink'
import { TX_EXPLORER_PRESETS, type ReceiptPrefs } from './settings'
import { knownToken } from './tokens'

// The receipt of a payment to or from someone: what the image and the text say, built only from the
// payment record the SDK keeps. It states nothing the record does not hold, so it carries no figure in
// a local currency (the record has no rate of the hour), no balance, no note, no comment and no contact
// name. A receive gives away nothing that identifies the receiving wallet: no invoice, no Spark or
// on-chain address of its own, and no Spark transfer id or deposit txid, which an explorer resolves to
// that wallet's address.
//
// A charge of charge mode has a receipt of its own (chargeReceiptFor), under the same rule for a
// receive but for one thing: once paid it states the charge's own invoice and its preimage. That invoice
// names nothing of the wallet, unlike one made for its address (docs/receipt.md). It also states the
// currency and the price, since the charge kept the rate it was made at.

type Translate = (key: string, opts?: Record<string, unknown>) => string

// How a receipt writes its dates, and the app's language, in which its link opens the site.
export type ReceiptLocale = DateTimePrefs & { language: string }

export type ReceiptDirection = 'sent' | 'received'

// The shared PNG is RECEIPT_WIDTH pixels wide, a 360 point layout drawn at 3x, and as tall as what
// it holds.
export const RECEIPT_WIDTH = 1080

// The label of each line, as the history detail already words it, except the date, which names the
// moment the payment was made (`Payment.timestamp` is its creation), never a confirmation.
export type ReceiptRowKey =
  | 'fee'
  | 'madeOn'
  | 'network'
  | 'destination'
  | 'output'
  | 'amountInSats'
  | 'received'
  | 'priceUsed'
export type ReceiptRow = { key: ReceiptRowKey; value: string }

// An identifier printed in full, on the image and in the text. Only a preimage that hashes to the
// payment hash is called proof; a Spark transfer's id is the record's id and nothing more, since
// private mode leaves no public record of it.
export type ReceiptIdKey = 'preimage' | 'paymentHash' | 'txid' | 'tokenTx' | 'paymentId'
export type ReceiptId = { key: ReceiptIdKey; value: string }

// What the link of a receipt opens, only where there is something to check: the site's page that checks a
// Lightning proof, or the explorer page of an on-chain or a token send's transaction. The app prints these
// links and never opens or fetches them.
export type ReceiptQrKind = 'proof' | 'mempool' | 'sparkscan'
export type ReceiptQr = { kind: ReceiptQrKind; payload: string }

export type Receipt = {
  direction: ReceiptDirection
  // In the asset's own unit: sats, or a known token by its own ticker.
  amount: string
  rows: ReceiptRow[]
  ids: ReceiptId[]
  // The page to check the payment on. A Lightning one holds the preimage and the signed invoice, which ties
  // the hash to the payee and the amount and is too long to print. In the text and the QR alone.
  link: string | null
  qr: ReceiptQr | null
  // On a charge's receipt alone, the one handed to a customer: it takes a title and a footnote of its
  // own, and over them the shop's name and the line under it, each when the owner set it.
  counter?: { shop: string | null; shopLine: string | null }
}

const HEX_64 = /^[0-9a-f]{64}$/i

// A Lightning preimage proves the payment only when it hashes to the payment hash, so one that does
// not is never shown as proof.
export function preimageProves(paymentHash: string, preimage: string): boolean {
  if (!HEX_64.test(paymentHash) || !HEX_64.test(preimage)) {
    return false
  }
  return bytesToHex(sha256(hexToBytes(preimage))) === paymentHash.toLowerCase()
}

// Fixed public explorers, never the one the person chose in settings, which may be a host of their
// own that a receipt sent to someone else must not name. The Bitcoin one is the first preset, so the
// chain hosts stay named in settings.ts alone (__tests__/chainRelay.test.ts).
export function mempoolTxUrl(txid: string): string {
  return `${TX_EXPLORER_PRESETS[0].url}/tx/${txid.toLowerCase()}`
}

export function sparkscanTxUrl(hash: string): string {
  return `https://sparkscan.io/tx/${hash.toLowerCase()}?network=mainnet`
}

// The amount in the asset's unit. A token is named only when the app recognises it by its identifier,
// since anyone can issue a token whose ticker reads USDB; any other token has no receipt.
function amountText(item: HistoryItem, t: Translate): string | null {
  if (!item.asset) {
    return t('home.sats', { amount: formatSats(item.amountSat) })
  }
  const token = knownToken(item.asset.assetId)
  return token ? withUnit(localizeAmount(item.asset.amount), token.ticker) : null
}

// A fee is stated only on a send, only above zero, and in the unit it was charged in. A token fee the
// SDK did not report is absent from the record, never zero.
function feeText(item: HistoryItem, t: Translate): string | null {
  if (item.direction !== 'sent') {
    return null
  }
  if (item.asset) {
    const token = knownToken(item.asset.assetId)
    return token && item.asset.fee !== undefined ? withUnit(localizeAmount(item.asset.fee), token.ticker) : null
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

type Proof = Pick<Receipt, 'ids' | 'link'> & { linkKind?: ReceiptQrKind }

const NO_PROOF: Proof = { ids: [], link: null }

// A Lightning payment's hash, and over it the preimage that hashes to it, with the page that checks that
// preimage against the invoice. One that proves nothing is not stated, nor is the invoice then.
function lightningProof(
  { paymentHash, preimage, invoice }: { paymentHash?: string | null; preimage?: string | null; invoice?: string },
  language: string,
): Proof {
  if (!paymentHash) {
    return NO_PROOF
  }
  const hash: ReceiptId = { key: 'paymentHash', value: paymentHash }
  if (!preimage || !preimageProves(paymentHash, preimage)) {
    return { ...NO_PROOF, ids: [hash] }
  }
  return {
    ids: [{ key: 'preimage', value: preimage }, hash],
    link: invoice ? receiptLink(invoice, preimage, language) : null,
    linkKind: 'proof',
  }
}

// The identifiers and what can be checked. A receive keeps only a Lightning payment hash, which no
// explorer resolves to the receiving wallet; its own invoice, a Spark transfer id and a deposit txid
// would each lead there.
function proofOf(item: HistoryItem, language: string): Proof {
  const sent = item.direction === 'sent'
  if (item.method === 'lightning') {
    return lightningProof(sent ? item : { paymentHash: item.paymentHash }, language)
  }
  if (!sent) {
    return NO_PROOF
  }
  if (item.method === 'bitcoin' && item.txId) {
    return {
      ids: [{ key: 'txid', value: item.txId }],
      link: HEX_64.test(item.txId) ? mempoolTxUrl(item.txId) : null,
      linkKind: 'mempool',
    }
  }
  if (item.method === 'spark' && item.transferRef) {
    if (item.asset) {
      const hash = item.transferRef
      return {
        ids: [{ key: 'tokenTx', value: hash }],
        link: HEX_64.test(hash) ? sparkscanTxUrl(hash) : null,
        linkKind: 'sparkscan',
      }
    }
    return { ...NO_PROOF, ids: [{ key: 'paymentId', value: item.transferRef }] }
  }
  return NO_PROOF
}

// The level a receipt's QR is drawn at: L for a link that holds an invoice, which leaves it the most room, and
// M, the address card's, for a transaction's.
export function receiptQrLevel(kind: ReceiptQrKind): 'L' | 'M' {
  return kind === 'proof' ? 'L' : 'M'
}

// Whether `payload` fits in a QR at all; past about 4,200 characters in capitals the encoder refuses it.
function fitsQr(payload: string, kind: ReceiptQrKind): boolean {
  try {
    create(payload, { errorCorrectionLevel: receiptQrLevel(kind) })
    return true
  } catch {
    return false
  }
}

// The QR carries the link the text names, so a scan and a tap open the same page. Nothing that is not
// checkable gets one, and a link too long for a QR, as a very long invoice makes it, goes in the text alone.
function qrOf({ link, linkKind }: Proof): ReceiptQr | null {
  return link && linkKind && fitsQr(link, linkKind) ? { kind: linkKind, payload: link } : null
}

// Whether the payment has a receipt: completed, to or from someone, on a rail this module words. A
// conversion between the wallet's own assets, the leg a pool sent back, the refund of a cross-chain send
// and a payment that crossed to or from another chain (whose delivery is the provider's to report) have
// none.
export function hasReceipt(item: HistoryItem): boolean {
  return receiptFor(item, key => key, { locale: 'en-US', use24Hour: true, language: 'en-US' }) !== null
}

function madeOnRow(timestampSeconds: number, prefs: DateTimePrefs): ReceiptRow {
  return { key: 'madeOn', value: `${formatDate(timestampSeconds, prefs)} · ${formatTime(timestampSeconds, prefs)}` }
}

export function receiptFor(item: HistoryItem, t: Translate, prefs: ReceiptLocale): Receipt | null {
  if (item.status !== 'complete' || item.direction === 'converted') {
    return null
  }
  if (item.poolRefund || item.refundOf || item.crossChain || item.crossChainSend || !item.method) {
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
  rows.push(madeOnRow(item.timestamp, prefs))
  rows.push({ key: 'network', value: t(`history.network.${item.method}`) })
  const destination = destinationOf(item)
  if (destination) {
    rows.push({ key: 'destination', value: destination })
  }
  // The output of an on-chain send that pays that address, short enough to sit beside its label.
  if (item.direction === 'sent' && item.method === 'bitcoin' && item.txId && item.vout !== undefined) {
    rows.push({ key: 'output', value: String(item.vout) })
  }
  const proof = proofOf(item, prefs.language)
  return {
    direction: item.direction,
    amount,
    rows,
    ids: proof.ids,
    link: proof.link,
    qr: qrOf(proof),
  }
}

// The receipt of a charge, from the charge and the record that paid it, or null when that record does
// not pay that charge: the payment of another code, for the same amount or not, and one still pending.
// Every figure is the charge's own or the record's. What arrived is stated beside the amount asked only
// when the two differ, and a hash or a time the record lacks drops its line. The proof goes on it whole, with
// the invoice to check it against, or not at all.
export function chargeReceiptFor(
  charge: Charge,
  paid: ChargeRecord,
  prefs: Pick<ReceiptPrefs, 'shopName' | 'shopLine'>,
  t: Translate,
  locale: ReceiptLocale,
): Receipt | null {
  if (chargePaidBy([charge], paid) === null) {
    return null
  }
  const sats = (amount: number): string => t('merchant.sats', { amount: formatSats(amount) })
  // Of a charge made in sats the figure is that amount already.
  const rows: ReceiptRow[] = charge.fiat === null ? [] : [{ key: 'amountInSats', value: sats(charge.sats) }]
  if (paid.amountSat !== charge.sats) {
    rows.push({ key: 'received', value: sats(paid.amountSat) })
  }
  if (charge.fiat !== null) {
    const figure = formatFiat(charge.fiat.rate, charge.fiat.currency)
    // `1 BTC` opens the line left to right, and a figure that reads the other way is held apart from it, or
    // it parts from its symbol. Its pieces are held first, since the placeholder leaves a value that carries
    // an isolate as it is.
    const price = opensRTL(figure) ? holdName(holdDirection(figure)) : figure
    rows.push({ key: 'priceUsed', value: t('home.priceOfOneBitcoin', { price }) })
  }
  if (paid.madeAt !== null) {
    rows.push(madeOnRow(paid.madeAt, locale))
  }
  rows.push({ key: 'network', value: t('history.network.lightning') })
  const proof = lightningProof({ ...paid, invoice: charge.invoice }, locale.language)
  return {
    direction: 'received',
    amount: holdFigure(chargedFigure(charge, t)),
    rows,
    ids: proof.link === null ? proof.ids.filter(id => id.key === 'paymentHash') : proof.ids,
    link: proof.link,
    qr: qrOf(proof),
    counter: { shop: prefs.shopName, shopLine: prefs.shopLine },
  }
}

const ROW_LABEL: Record<ReceiptRowKey, string> = {
  fee: 'history.detail.fee',
  madeOn: 'receipt.madeOn',
  network: 'history.detail.network',
  destination: 'history.detail.destination',
  output: 'receipt.output',
  amountInSats: 'receipt.amountInSats',
  received: 'merchant.received',
  priceUsed: 'receipt.priceUsed',
}

const ID_LABEL: Record<ReceiptIdKey, string> = {
  preimage: 'receipt.proof',
  paymentHash: 'history.detail.paymentHash',
  txid: 'history.detail.txid',
  tokenTx: 'receipt.tokenTx',
  paymentId: 'history.detail.paymentId',
}

const QR_NOTE: Record<ReceiptQrKind, string> = {
  proof: 'receipt.qrProof',
  mempool: 'receipt.qrMempool',
  sparkscan: 'receipt.qrSparkscan',
}

function line(label: string, value: string, t: Translate): string {
  return t('receipt.line', { label, value })
}

export function receiptTitle(receipt: Receipt, t: Translate): string {
  if (receipt.counter) {
    return t('receipt.counterTitle')
  }
  return t(receipt.direction === 'sent' ? 'receipt.sent' : 'receipt.received')
}

// The line that closes a receipt handed to a customer, who could take the paper for a tax document.
export function receiptFootnote(receipt: Receipt, t: Translate): string | null {
  return receipt.counter ? t('receipt.notTax') : null
}

// What the customer compares in the wallet that paid, on the receipt of a charge that holds its proof. A preimage
// ties a hash and never an amount, so the line names both.
export function receiptCompareNote(receipt: Receipt, t: Translate): string | null {
  return receipt.counter && receipt.link ? t('receipt.compare') : null
}

export function receiptRowLabel(key: ReceiptRowKey, t: Translate): string {
  return t(ROW_LABEL[key])
}

export function receiptIdLabel(key: ReceiptIdKey, t: Translate): string {
  return t(ID_LABEL[key])
}

export function receiptQrNote(kind: ReceiptQrKind, t: Translate): string {
  return t(QR_NOTE[kind])
}

// The text that goes beside the image, or alone: the same lines, then the page to check, so whoever
// receives it can verify the payment. It leaves the app, so `t` is the one asData gives and a figure held for the
// image is written without its isolates.
export function receiptText(receipt: Receipt, t: Translate): string {
  const lines = [receiptTitle(receipt, t), withoutIsolates(receipt.amount)]
  if (receipt.counter?.shopLine) {
    lines.unshift(receipt.counter.shopLine)
  }
  if (receipt.counter?.shop) {
    lines.unshift(receipt.counter.shop)
  }
  for (const row of receipt.rows) {
    lines.push(line(receiptRowLabel(row.key, t), withoutIsolates(row.value), t))
  }
  for (const id of receipt.ids) {
    lines.push(line(receiptIdLabel(id.key, t), id.value, t))
  }
  const compare = receiptCompareNote(receipt, t)
  if (compare !== null) {
    lines.push(compare)
  }
  if (receipt.link) {
    lines.push(line(t('receipt.checkAt'), receipt.link, t))
  }
  const footnote = receiptFootnote(receipt, t)
  if (footnote !== null) {
    lines.push(footnote)
  }
  return lines.join('\n')
}

// Widths as a share of the font size, close to the widest letter of each kind in the bold of Roboto and
// San Francisco. A mark that sits on another letter takes none.
const NO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u
const EMOJI = /[\u2600-\u27BF\u{1F000}-\u{1FAFF}]/u
const WIDE = /[MWmw@&%ÆŒæœΜΦΨφψωЖМФШЩЫЮжфшщыю₩₪\u0B80-\u0DFF]/
const CAPITAL = /\p{Lu}/u
const DIGIT = /[0-9]/
const POINT_OR_SPACE = /[\p{P}\p{Z}]/u

function letterWidth(char: string): number {
  if (EMOJI.test(char)) {
    return 1.3
  }
  if (WIDE.test(char)) {
    return 1
  }
  if (CAPITAL.test(char)) {
    return 0.76
  }
  if (DIGIT.test(char)) {
    return 0.65
  }
  return POINT_OR_SPACE.test(char) ? 0.4 : 0.53
}

// The wider of two estimates, since a line that measures more than its estimate leaves the card. A
// sentence averages about 0.6 a character, and CJK takes a full em. A name in capitals passes that
// average, and is added up letter by letter.
export function textWidth(text: string, size: number): number {
  let full = 0
  let average = 0
  let lettered = 0
  for (const char of text) {
    if (NO_WIDTH.test(char)) {
      continue
    }
    if ((char.codePointAt(0) ?? 0) >= 0x2e80 && !EMOJI.test(char)) {
      full += 1
    } else {
      average += 1
      lettered += letterWidth(char)
    }
  }
  return (full + Math.max(average * 0.6, lettered)) * size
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
