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

// What the file says, in the person's language, where the SDK gave less than a whole trade.
export type CsvMarkers = {
  // The outgoing side of a conversion is the quote the SDK made for it, not a reported figure.
  quotedOutgoing: string
  // The outgoing side of a conversion is not known at all.
  unknownOutgoing: string
}

export type ExportStatus = 'complete' | 'pending' | 'left'

// Whether a row goes in the file, is counted as pending, or stays out. A conversion still running reads
// as pending even when its leg settled, and a pool's refund stays out with the failed leg it returns,
// so neither side of a conversion that did not happen reaches the file.
export function exportStatus(item: HistoryItem): ExportStatus {
  if (item.status === 'pending') {
    return 'pending'
  }
  if (item.status !== 'complete' || item.poolRefund) {
    return 'left'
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

type Row = { sent?: Pair; received?: Pair; fee?: Pair | null; marker?: string }

// A conversion is one row, on the leg that arrived. The leg that left is listed only until the SDK
// links it away, so a row whose own asset is not the side that arrived is that leg, and the trade is
// stated once, on the other.
function conversionRow(item: HistoryItem, markers: CsvMarkers): Row | null {
  const conversion = item.conversion
  const from = conversion?.from
  const received = sidePair(conversion?.to)
  const own = ownPair(item)
  if (!received || (own && own.value.currency !== received.currency)) {
    return null
  }
  const sent = sidePair(from)
  if (!from || !sent) {
    return { received, fee: sideFee(conversion?.to), marker: markers.unknownOutgoing }
  }
  const quoted = conversion?.quotedFee
  // A quoted fee names its asset by ticker alone, so it is stated only on the side that ticker names.
  const quotedFee = quoted && quoted.ticker === from.ticker ? sideFee({ ...from, fee: quoted.amount }) : null
  const fee = sideFee(from) ?? sideFee(conversion?.to) ?? quotedFee
  return { sent, received, fee, ...(from.quoted ? { marker: markers.quotedOutgoing } : {}) }
}

function rowOf(item: HistoryItem, markers: CsvMarkers): Row | null {
  if (item.direction === 'converted') {
    return conversionRow(item, markers)
  }
  const own = ownPair(item)
  if (!own) {
    return null
  }
  // A receive's amount is what arrived, and Koinly would take a fee off it again.
  return item.direction === 'sent' ? { sent: own.value, fee: own.fee } : { received: own.value }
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

function description(item: HistoryItem, marker: string | undefined): string {
  const own = item.note ?? item.description ?? ''
  const base = own.trim()
  if (!marker) {
    return base
  }
  return base ? `${base}; ${marker}` : marker
}

function line(fields: string[]): string {
  return fields.map(csvField).join(',')
}

// The file's text. Only rows whose status is complete go in; the caller counts the pending ones.
export function historyCsv(items: HistoryItem[], markers: CsvMarkers): string {
  const lines = [CSV_HEADER.join(',')]
  const kept = items.filter(item => exportStatus(item) === 'complete').sort((a, b) => a.timestamp - b.timestamp)
  for (const item of kept) {
    const row = rowOf(item, markers)
    if (!row || (!row.sent && !row.received)) {
      continue
    }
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
        '',
        description(item, row.marker),
        item.txId ?? item.paymentHash ?? item.transferRef ?? '',
      ]),
    )
  }
  return `${lines.join('\r\n')}\r\n`
}

// The name the file goes out under, with no personal data: the day it was made, in UTC.
export function historyCsvName(nowMs: number): string {
  return `voltz-history-${new Date(nowMs).toISOString().slice(0, 10)}.csv`
}
