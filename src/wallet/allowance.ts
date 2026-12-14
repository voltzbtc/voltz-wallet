import { bech32m } from '@scure/base'
import type { Spend } from './streetLimit'
import { toBaseUnitsExact } from './sparkConvert'
import { USDB } from './tokens'

// The switch of everything authorized charges add to the app. Off, the drawer has no entry, no
// allowance method of the SDK is called and the second account is never opened. It stays off until the
// premises only the real SDK can answer are measured and the review series passes; turning it on in a
// store build is a decision of its own.
export const ALLOWANCES_LIVE = false

// What the suite forced, or null for the shipped value.
let forced: boolean | null = null

export function allowancesLive(): boolean {
  return forced ?? ALLOWANCES_LIVE
}

// For the suite alone: forces the switch either way, and null hands it back. __DEV__ is false in a release
// bundle and Metro writes NODE_ENV into every bundle it builds, so outside Jest the switch stays what it
// ships as, whatever is asked.
export function __setAllowancesLiveForTests(on: boolean | null): void {
  forced = __DEV__ && process.env.NODE_ENV === 'test' ? on : null
}

// The one token a charge moves. USDB has 6 decimals, so every amount here is in millionths of a dollar.
export const ALLOWANCE_TOKEN = USDB

// The Spark addresses of the one Voltz service that holds a seed, the treasury, built from its identity
// key (the operator key in k8s-apps apps/voltzapp/gateway-deployment.yaml, which follows the treasury's
// seed). Voltz is never anyone's spender, so none of these can be authorized. A new seed for the treasury
// changes this list in the same release.
export const VOLTZ_SPARK_ADDRESSES: readonly string[] = [
  'spark1pgss9evzkceaf9exmh348j4djjd84zme039prfeess8y2eqzesjpltjwqxa3d0',
]

const MAINNET_HRPS = new Set(['spark', 'sp'])

// A plain Spark address is the protobuf SparkAddress with only its identity key: field 1, 33 bytes, a
// compressed secp256k1 key (addr_mod.rs, to_address_string). Anything after it makes it an invoice.
const KEY_FIELD = 0x0a
const KEY_LENGTH = 33
const PLAIN_LENGTH = 2 + KEY_LENGTH

type AddressRead = { kind: 'plain' | 'invoice'; key: string } | { kind: 'notSpark' }

// The identity key a mainnet Spark address carries, in hex. Two spellings of one address (the legacy
// prefix, upper case) carry the same key, so addresses are compared by it, never by their text.
function readAddress(address: string): AddressRead {
  let decoded: { prefix: string; words: number[] }
  let bytes: Uint8Array
  try {
    // Spark addresses outgrow bech32's 90 character limit once they carry invoice fields.
    decoded = bech32m.decode(address.trim() as `${string}1${string}`, false)
    bytes = bech32m.fromWords(decoded.words)
  } catch {
    return { kind: 'notSpark' }
  }
  const keyed =
    MAINNET_HRPS.has(decoded.prefix.toLowerCase()) &&
    bytes.length >= PLAIN_LENGTH &&
    bytes[0] === KEY_FIELD &&
    bytes[1] === KEY_LENGTH &&
    (bytes[2] === 0x02 || bytes[2] === 0x03)
  if (!keyed) {
    return { kind: 'notSpark' }
  }
  const key = Array.from(bytes.slice(2, PLAIN_LENGTH), b => b.toString(16).padStart(2, '0')).join('')
  return { kind: bytes.length === PLAIN_LENGTH ? 'plain' : 'invoice', key }
}

function keyOf(address: string): string | null {
  const read = readAddress(address)
  return read.kind === 'notSpark' ? null : read.key
}

/**
 * Why an address cannot be the spender, as an i18n key, or null when it can. `own` holds the wallet's own
 * Spark addresses, the main account's and the one that holds the balance for charges.
 */
export function refuseSpender(address: string, own: readonly string[]): string | null {
  const read = readAddress(address)
  if (read.kind === 'notSpark') {
    return 'allowance.form.err.notSpark'
  }
  if (read.kind === 'invoice') {
    return 'allowance.form.err.invoice'
  }
  if (VOLTZ_SPARK_ADDRESSES.some(voltz => keyOf(voltz) === read.key)) {
    return 'allowance.form.err.voltz'
  }
  if (own.some(mine => keyOf(mine) === read.key)) {
    return 'allowance.form.err.own'
  }
  return null
}

export type AmountRead = { units: bigint } | { error: string; count?: number }

/**
 * An amount typed in dollars to USDB base units, exactly. One decimal mark at most, '.' or ',', so the
 * language's comma reads as a decimal mark; both marks, or one mark twice, are refused, so a grouping
 * mark read as a decimal mark only ever shrinks an amount. A place past the token's decimals is refused
 * rather than rounded, though zeros at the end of the fraction are no place. Signs, exponents, spaces
 * inside and zero are refused.
 */
export function parseAllowanceAmount(text: string, decimals = ALLOWANCE_TOKEN.decimals): AmountRead {
  const match = /^([0-9]*)(?:[.,]([0-9]*))?$/.exec(text.trim())
  if (!match || (match[1] === '' && (match[2] ?? '') === '')) {
    return { error: 'allowance.form.err.zero' }
  }
  const fraction = (match[2] ?? '').replace(/0+$/, '')
  if (fraction.length > decimals) {
    return { error: 'allowance.form.err.decimals', count: decimals }
  }
  const units = toBaseUnitsExact(`${match[1] || '0'}${fraction ? `.${fraction}` : ''}`, decimals)
  return units === null ? { error: 'allowance.form.err.zero' } : { units }
}

/**
 * The total as the street protection counts it: the whole total, in USDB base units. The ledger holds a
 * JavaScript number, so a total past the integers a double holds exactly is refused rather than rounded.
 */
export function streetSpendOf(maxTotal: bigint): { spend: Spend } | { error: string } {
  if (maxTotal > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { error: 'allowance.form.err.tooLarge' }
  }
  return { spend: { kind: 'token', tokenIdentifier: ALLOWANCE_TOKEN.identifier, baseUnits: Number(maxTotal) } }
}

// How long an authorization lasts, by chip. A year is 365 days, as the date the review shows.
export type ValidityChip = 'days30' | 'days90' | 'year1'
export const VALIDITY_CHIPS: readonly ValidityChip[] = ['days30', 'days90', 'year1']
export const DEFAULT_VALIDITY: ValidityChip = 'days30'
const CHIP_DAYS: Record<ValidityChip, number> = { days30: 30, days90: 90, year1: 365 }

/** The expiry a chip gives, in Unix seconds, the unit `expiryTime` takes. */
export function expiryFor(chip: ValidityChip, nowMs: number): bigint {
  return BigInt(Math.floor(nowMs / 1000) + CHIP_DAYS[chip] * 86_400)
}

export type AllowanceForm = {
  who: string
  name: string
  total: string
  // Null while "Same as the total" is chosen.
  perCharge: string | null
  chip: ValidityChip
}

export type AllowanceDraft = {
  spenderAddress: string
  name: string
  tokenIdentifier: string
  maxTotal: bigint
  maxPerPayment: bigint
  expiryTime: bigint
  // What the street protection notes for it.
  spend: Spend
}

export type FieldError = { key: string; count?: number }
export type FormErrors = Partial<Record<'who' | 'total' | 'perCharge', FieldError>>

/**
 * The form as a request, or the error of each field that has one. Neither limit is ever unlimited, and
 * the per-charge limit is never above the total.
 */
export function readAllowanceForm(
  form: AllowanceForm,
  own: readonly string[],
  nowMs: number,
): { draft: AllowanceDraft } | { errors: FormErrors } {
  const errors: FormErrors = {}
  const refused = refuseSpender(form.who, own)
  if (refused) {
    errors.who = { key: refused }
  }
  const total = parseAllowanceAmount(form.total)
  let spend: Spend | null = null
  if ('error' in total) {
    errors.total = { key: total.error, count: total.count }
  } else {
    const street = streetSpendOf(total.units)
    if ('error' in street) {
      errors.total = { key: street.error }
    } else {
      spend = street.spend
    }
  }
  const per = form.perCharge === null ? total : parseAllowanceAmount(form.perCharge)
  if (form.perCharge !== null && 'error' in per) {
    errors.perCharge = { key: per.error, count: per.count }
  } else if ('units' in per && 'units' in total && per.units > total.units) {
    errors.perCharge = { key: 'allowance.form.err.perAboveTotal' }
  }
  if (errors.who || errors.total || errors.perCharge || !spend || !('units' in total) || !('units' in per)) {
    return { errors }
  }
  return {
    draft: {
      spenderAddress: form.who.trim(),
      name: form.name.trim(),
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      maxTotal: total.units,
      maxPerPayment: per.units,
      expiryTime: expiryFor(form.chip, nowMs),
      spend,
    },
  }
}

/**
 * The review's line on how the total can go, always shown: charges have no interval, and with a
 * per-charge limit equal to the total the whole of it can go in one charge.
 */
export function reviewLineKey(draft: Pick<AllowanceDraft, 'maxTotal' | 'maxPerPayment'>): string {
  return draft.maxPerPayment === draft.maxTotal ? 'allowance.review.noIntervalOne' : 'allowance.review.noInterval'
}

// An allowance as the screens read it. A limit of null is unlimited, which only an authorization made by
// another wallet can be; Voltz never creates one. `spentAmount` is the operator's count, and it includes
// pulls that later failed (binding, TokenAllowance.spentAmount), so no screen calls it charged.
export type AllowanceStatus = 'active' | 'exhausted' | 'expired' | 'revoked'

export type AllowanceView = {
  id: string
  ownerAddress: string
  spenderAddress: string
  tokenIdentifier: string
  maxPerPayment: bigint | null
  maxTotal: bigint | null
  spentAmount: bigint
  expiryTime: bigint
  status: AllowanceStatus
}

/** The status line, "Cancelling" while a revoke of this allowance is in flight. */
export function statusKey(status: AllowanceStatus, revoking: boolean): string {
  return revoking && status === 'active' ? 'allowance.status.revoking' : `allowance.status.${status}`
}

/** What is left of the total by the operator's count, or null for no total. */
export function remainingOf(view: Pick<AllowanceView, 'maxTotal' | 'spentAmount'>): bigint | null {
  if (view.maxTotal === null) {
    return null
  }
  return view.maxTotal > view.spentAmount ? view.maxTotal - view.spentAmount : 0n
}

/**
 * The most one charge can take now: the smaller of the per-charge limit and what is left, 0 when the
 * allowance is not active, null when neither limit applies.
 */
export function maxThisCharge(view: Pick<AllowanceView, 'maxPerPayment' | 'maxTotal' | 'spentAmount' | 'status'>): bigint | null {
  if (view.status !== 'active') {
    return 0n
  }
  const remaining = remainingOf(view)
  if (remaining === null) {
    return view.maxPerPayment
  }
  return view.maxPerPayment !== null && view.maxPerPayment < remaining ? view.maxPerPayment : remaining
}

// The revoke of one allowance as the screen ran it. `at` and every read's `startedAt` are on one clock.
export type RevokeRun =
  | { phase: 'idle' }
  | { phase: 'inFlight' }
  | { phase: 'rejected' }
  | { phase: 'resolved'; at: number }

// One read of the list after or around the revoke: the allowance's status in it, or absent.
export type ListRead = { startedAt: number; status: AllowanceStatus | 'absent' }

export type CancelState = 'none' | 'revoking' | 'failed' | 'waiting' | 'notConfirmed' | 'cancelled'

// After a revoke resolves with the allowance still active, the list is read once and again this many times.
export const CANCEL_REREADS = 3

/**
 * Where a cancel stands. Cancelled only when a list read that started after the revoke resolved says
 * Revoked: a resolved call alone, or a read already in flight when it resolved, proves nothing. A revoke
 * that rejected failed, whatever a list says.
 */
export function cancelState(revoke: RevokeRun, reads: readonly ListRead[]): CancelState {
  if (revoke.phase === 'idle') {
    return 'none'
  }
  if (revoke.phase === 'inFlight') {
    return 'revoking'
  }
  if (revoke.phase === 'rejected') {
    return 'failed'
  }
  const after = reads.filter(read => read.startedAt > revoke.at)
  if (after.some(read => read.status === 'revoked')) {
    return 'cancelled'
  }
  return after.length > CANCEL_REREADS ? 'notConfirmed' : 'waiting'
}
