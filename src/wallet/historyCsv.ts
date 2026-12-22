import type { HistoryConversionSide, HistoryItem } from './payment'
import { knownToken } from './tokens'

/**
 * A wallet's history as Koinly's Universal CSV (intercom.help/koinly/en/articles/9489976), from the
 * rows the export read. Pure: no file, no network, no clock. The file leaves the device only through
 * the system share sheet, to wherever the person sends it.
 *
 * It states only what the SDK gave. A token amount is its exact base units over its own decimals, and
 * bitcoin is BTC with 8 places, never sats. A token the app does not know by identifier goes under its
 * identifier, never under a name it could have borrowed. Numbers take a dot and no grouping in every
 * language (docs/i18n.md), since a tax tool reads them, not a person.
 */

export const CSV_HEADER = [
  'Date',
  'Sent Amount',
  'Sent Currency',
  'Received Amount',
  'Received Currency',
  'Fee Amount',
  'Fee Currency',
  'Net Worth Amount',
  'Net Worth Currency',
  'Tag',
  'Description',
  'TxHash',
] as const

// What the file says in the person's language beside the figures: where the SDK gave less than a whole
// trade, and which row is a conversion inside a payment.
export type CsvMarkers = {
  // The outgoing side of a conversion is the quote the SDK made for it, not a reported figure.
  quotedOutgoing: string
  // The outgoing side of a conversion is not known at all.
  unknownOutgoing: string
  // The row is the conversion a send or a receive ran inside it, apart from the payment's own row.
  conversionInPayment: string
  // The row is the refund of a send to another network, named by the chain's slug.
  refundOfSend: (chain: string) => string
  // The row is a send to another network whose refund is a row of its own.
  refundedSend: (chain: string) => string
  // The row is the part of a refunded send to another network that did not come back.
  notReturned: (chain: string) => string
}

export type ExportStatus = 'complete' | 'pending' | 'left'

// The conversion a send or a receive ran inside it, once it delivered: the step of a send the wallet
// funded by converting, or of a receive stable balance converted. Both of its sides are the two
// transfers themselves (`build_amm_conversion` in the SDK), so the step is a trade of its own.
type Step = { from: HistoryConversionSide; to: HistoryConversionSide }

function deliveredStep(item: HistoryItem): Step | null {
  const conversion = item.conversion
  if (item.direction === 'converted' || conversion?.status !== 'complete') {
    return null
  }
  const { from, to } = conversion
  return from && to ? { from, to } : null
}

// A send to another network the provider refunded, whose refund is a payment of the same read. Its
// own status is failed, yet what it took out left the wallet and its refund is in it.
function refundFound(item: HistoryItem): boolean {
  return item.direction === 'sent' && item.crossChainSend?.refund?.found !== undefined
}

// Whether a row goes in the file, is counted as pending, or stays out. A conversion still running reads
// as pending even when its leg settled, and a conversion's refund stays out with the failed leg it returns,
// so neither side of a conversion that did not happen reaches the file. A send that failed after the
// conversion funding it delivered still goes in, since the wallet holds what that conversion brought, and
// so does a refunded send whose refund is in the read, which the file states against that refund.
export function exportStatus(item: HistoryItem): ExportStatus {
  if (item.status === 'pending') {
    return 'pending'
  }
  if (item.poolRefund) {
    return 'left'
  }
  if (item.status !== 'complete') {
    return deliveredStep(item) || refundFound(item) ? 'complete' : 'left'
  }
  const conversion = item.conversion?.status
  if (item.direction === 'converted' && (conversion === 'pending' || conversion === 'refundPending')) {
    return 'pending'
  }
  return item.direction === 'converted' && conversion !== undefined && conversion !== 'complete' ? 'left' : 'complete'
}

const BTC = 'BTC'
const BTC_DECIMALS = 8

// Base units over `decimals` places, with no float in between and the trailing zeros kept to `keep`.
function decimal(base: bigint, decimals: number, keep: number): string {
  const digits = base.toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  let fraction = digits.slice(digits.length - decimals)
  while (fraction.length > keep && fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1)
  }
  return fraction ? `${whole}.${fraction}` : whole
}

const btc = (sats: bigint): string => decimal(sats, BTC_DECIMALS, BTC_DECIMALS)

// A whole, non-negative integer, or null for anything that is not one.
function integer(text: string | undefined): bigint | null {
  return text !== undefined && /^\d+$/.test(text) ? BigInt(text) : null
}

// A decimal in exact base units over `decimals` places, or null for anything with more places or no number.
function exactUnits(text: string, decimals: number): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
  return match && (match[2] ?? '').length <= decimals ? BigInt(match[1] + (match[2] ?? '').padEnd(decimals, '0')) : null
}

// A non-negative decimal as the SDK's exact formatting writes it, or null.
function plainDecimal(text: string | undefined): string | null {
  return text !== undefined && /^\d+(\.\d+)?$/.test(text) ? text : null
}

// A token's column name: the ticker of a token the app knows by identifier, else the identifier.
function tokenCurrency(assetId: string): string {
  return knownToken(assetId)?.ticker ?? assetId
}

type Pair = { amount: string; currency: string }

// One side of a conversion, or null when the side says too little to state: no amount, or a token
// with no identifier to name it by.
function sidePair(side: HistoryConversionSide | undefined): Pair | null {
  if (!side) {
    return null
  }
  if (side.ticker === null) {
    const sats = integer(side.amount)
    return sats === null ? null : { amount: btc(sats), currency: BTC }
  }
  const amount = plainDecimal(side.amount)
  return amount === null || side.assetId === undefined ? null : { amount, currency: tokenCurrency(side.assetId) }
}

function sideFee(side: HistoryConversionSide | undefined): Pair | null {
  if (!side || side.fee === undefined) {
    return null
  }
  return sidePair({ ...side, amount: side.fee })
}

// The row's own amount and fee, in its own asset.
function ownPair(item: HistoryItem): { value: Pair; fee: Pair | null } | null {
  if (item.asset === null) {
    if (!Number.isSafeInteger(item.amountSat) || item.amountSat < 0) {
      return null
    }
    const fee = Number.isSafeInteger(item.feesSat) && item.feesSat > 0 ? btc(BigInt(item.feesSat)) : null
    return {
      value: { amount: btc(BigInt(item.amountSat)), currency: BTC },
      fee: fee === null ? null : { amount: fee, currency: BTC },
    }
  }
  const { assetId, baseUnits, decimals, fee } = item.asset
  const base = integer(baseUnits)
  if (base === null || !Number.isInteger(decimals) || decimals < 0) {
    return null
  }
  const currency = tokenCurrency(assetId)
  const feeAmount = plainDecimal(fee)
  return {
    value: { amount: decimal(base, decimals, 0), currency },
    fee: feeAmount === null ? null : { amount: feeAmount, currency },
  }
}

type Row = {
  sent?: Pair
  received?: Pair
  fee?: Pair | null
  markers: string[]
  // A step's row names no transfer, so Koinly never meets one transfer id on two rows.
  txHash: boolean
  // Koinly's tag, which is only ever `cost`, since an untagged receive is an acquisition and no refund is income.
  tag?: 'cost'
  // The payment whose note and transfer the row states, when it is not the one the row is dated by.
  source?: HistoryItem
}

// A trade from its two sides. Koinly books each row as Received minus Sent minus Fee, so a fee goes in
// only where it leaves the wallet on top of a side: the bitcoin transfer that went in. A token side's
// fee is the conversion's, already inside the rate between the two transfers, and the side that arrived is
// what arrived. A quoted fee is the conversion's too, and never goes in.
function tradeRow(from: HistoryConversionSide | undefined, to: HistoryConversionSide, markers: CsvMarkers): Row | null {
  const received = sidePair(to)
  if (!received) {
    return null
  }
  const sent = sidePair(from)
  if (!from || !sent) {
    return { received, markers: [markers.unknownOutgoing], txHash: true }
  }
  const fee = from.ticker === null ? sideFee(from) : null
  return { sent, received, fee, markers: from.quoted ? [markers.quotedOutgoing] : [], txHash: true }
}

// A conversion is one row, on the leg that arrived. The leg that left is listed only until the SDK
// links it away, so a row whose own asset is not the side that arrived is that leg, and the trade is
// stated once, on the other.
function conversionRow(item: HistoryItem, markers: CsvMarkers): Row | null {
  const to = item.conversion?.to
  const received = sidePair(to)
  const own = ownPair(item)
  if (!to || !received || (own && own.value.currency !== received.currency)) {
    return null
  }
  return tradeRow(item.conversion?.from, to, markers)
}

// The payment's own transfer, when it completed.
function paymentRow(item: HistoryItem): Row | null {
  const own = item.status === 'complete' ? ownPair(item) : null
  if (!own) {
    return null
  }
  // A receive's amount is what arrived, and Koinly would take a fee off it again.
  return item.direction === 'sent'
    ? { sent: own.value, fee: own.fee, markers: [], txHash: true }
    : { received: own.value, markers: [], txHash: true }
}

// A refunded send and the refund the same read links to it.
type Refunded = { send: HistoryItem; refund: HistoryItem }

// Each refunded send and its refund, under both ids, when both are in the file and each names the other,
// the send by its refund and the refund by its send. A link on one side alone pairs nothing.
function refundPairs(items: HistoryItem[]): Map<string, Refunded> {
  const byId = new Map(items.map(item => [item.id, item]))
  const pairs = new Map<string, Refunded>()
  for (const refund of items) {
    const send = refund.refundOf ? byId.get(refund.refundOf.send.paymentId) : undefined
    if (
      send?.direction === 'sent' &&
      refund.direction === 'received' &&
      refund.status === 'complete' &&
      send.crossChainSend?.refund?.found?.paymentId === refund.id
    ) {
      const pair = { send, refund }
      pairs.set(send.id, pair)
      pairs.set(refund.id, pair)
    }
  }
  return pairs
}

// What a payment moved in its own asset, in exact base units, which is a send's amount and its fee or a
// receive's amount. `asset` is the token's identifier, null for bitcoin. Null when a figure cannot be stated
// exactly.
type Moved = { asset: string | null; decimals: number; currency: string; units: bigint }

function movedOf(item: HistoryItem): Moved | null {
  const own = ownPair(item)
  if (!own) {
    return null
  }
  const sent = item.direction === 'sent'
  if (item.asset === null) {
    const fee = sent && Number.isSafeInteger(item.feesSat) && item.feesSat > 0 ? BigInt(item.feesSat) : 0n
    return { asset: null, decimals: BTC_DECIMALS, currency: BTC, units: BigInt(item.amountSat) + fee }
  }
  const { assetId, decimals, fee } = item.asset
  const feeUnits = sent && fee !== undefined ? exactUnits(fee, decimals) : 0n
  const units = integer(item.asset.baseUnits)
  return feeUnits === null || units === null
    ? null
    : { asset: assetId, decimals, currency: own.value.currency, units: units + feeUnits }
}

function movedPair(units: bigint, moved: Moved): Pair {
  const keep = moved.asset === null ? BTC_DECIMALS : 0
  return { amount: decimal(units, moved.decimals, keep), currency: moved.currency }
}

// A refunded send and its refund as what left the wallet for good. In one asset the refund is set
// against all the send took out, its fee included. An equal refund leaves nothing to write, and a smaller
// one leaves the rest as a cost on the day it came back, fee and all in Sent, so the amount is never zero,
// which Koinly refuses. A refund larger than that, or in another asset, nets nothing, and each row names
// the other.
function refundedRows(pair: Refunded, markers: CsvMarkers): { send: Row | null; refund: Row | null } {
  const chain = pair.send.crossChainSend?.chain ?? ''
  const out = movedOf(pair.send)
  const back = movedOf(pair.refund)
  if (out && back && out.asset === back.asset && out.decimals === back.decimals && back.units <= out.units) {
    const kept = out.units - back.units
    const cost: Row = { sent: movedPair(kept, out), markers: [markers.notReturned(chain)], txHash: true, tag: 'cost' }
    return { send: null, refund: kept === 0n ? null : { ...cost, source: pair.send } }
  }
  const own = ownPair(pair.send)
  const refund = paymentRow(pair.refund)
  return {
    send: own && { sent: own.value, fee: own.fee, markers: [markers.refundedSend(chain)], txHash: true },
    refund: refund && { ...refund, markers: [markers.refundOfSend(chain)] },
  }
}

// The payment's own row, with a refunded send and its refund stated together. A refund whose send is not
// in the file keeps its row, and says what it is.
function ownRow(item: HistoryItem, markers: CsvMarkers, pairs: Map<string, Refunded>): Row | null {
  const pair = pairs.get(item.id)
  if (pair) {
    const rows = refundedRows(pair, markers)
    return item === pair.send ? rows.send : rows.refund
  }
  const row = paymentRow(item)
  return row && item.refundOf ? { ...row, markers: [markers.refundOfSend(item.refundOf.chain)] } : row
}

// A send funded by a conversion is the conversion and then the send; a receive stable balance
// converted is the receive and then the conversion. Each step row is a trade of its own, so the file
// balances per currency the way the transfers did.
function rowsOf(item: HistoryItem, markers: CsvMarkers, pairs: Map<string, Refunded>): Row[] {
  if (item.direction === 'converted') {
    const row = conversionRow(item, markers)
    return row ? [row] : []
  }
  const step = deliveredStep(item)
  const traded = step ? tradeRow(step.from, step.to, markers) : null
  const stepRow = traded && {
    ...traded,
    markers: [...traded.markers, markers.conversionInPayment],
    txHash: false,
  }
  const own = ownRow(item, markers, pairs)
  const rows = item.direction === 'sent' ? [stepRow, own] : [own, stepRow]
  return rows.filter((row): row is Row => row !== null)
}

// Every row of the file, oldest first, each with the payment it is dated by.
function fileRows(items: HistoryItem[], markers: CsvMarkers): { item: HistoryItem; row: Row }[] {
  const kept = items.filter(item => exportStatus(item) === 'complete').sort((a, b) => a.timestamp - b.timestamp)
  const pairs = refundPairs(kept)
  return kept.flatMap(item => rowsOf(item, markers, pairs).map(row => ({ item, row })))
}

// UTC, as Koinly reads it: YYYY-MM-DD HH:mm:ss.
function utc(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

// OWASP's list of what a spreadsheet takes for the start of a formula.
const FORMULA_START = /^[=+\-@\t\r]/

// RFC 4180 quoting, with the OWASP prefix on text a spreadsheet would run.
export function csvField(value: string): string {
  const guarded = FORMULA_START.test(value) ? `'${value}` : value
  const quote = guarded !== value || /[",\r\n]/.test(guarded)
  return quote ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

function description(item: HistoryItem, markers: string[]): string {
  const own = (item.note ?? item.description ?? '').trim()
  return [own, ...markers].filter(Boolean).join('; ')
}

function line(fields: string[]): string {
  return fields.map(csvField).join(',')
}

const none = (): string => ''
const NO_MARKERS: CsvMarkers = {
  quotedOutgoing: '',
  unknownOutgoing: '',
  conversionInPayment: '',
  refundOfSend: none,
  refundedSend: none,
  notReturned: none,
}

// How many rows of the file the completed items write, so the count a sheet shows is the file's own.
// An item can write none (a conversion's outgoing leg the SDK has not linked away yet, a figure the
// file cannot state, a send its refund returned whole) or two (a payment and the conversion step inside it).
export function exportedRowCount(items: HistoryItem[]): number {
  return fileRows(items, NO_MARKERS).length
}

// The file's text. Only rows whose status is complete go in; the caller counts the pending ones.
export function historyCsv(items: HistoryItem[], markers: CsvMarkers): string {
  const lines = [CSV_HEADER.join(',')]
  for (const { item, row } of fileRows(items, markers)) {
    const source = row.source ?? item
    lines.push(
      line([
        utc(item.timestamp),
        row.sent?.amount ?? '',
        row.sent?.currency ?? '',
        row.received?.amount ?? '',
        row.received?.currency ?? '',
        row.fee?.amount ?? '',
        row.fee?.currency ?? '',
        '',
        '',
        row.tag ?? '',
        description(source, row.markers),
        row.txHash ? source.txId ?? source.paymentHash ?? source.transferRef ?? '' : '',
      ]),
    )
  }
  return `${lines.join('\r\n')}\r\n`
}

// The name the file goes out under, with no personal data: the day it was made, on the phone's own
// calendar, so an export late in the evening is not dated tomorrow.
export function historyCsvName(nowMs: number): string {
  const day = new Date(nowMs)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `voltz-history-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.csv`
}
