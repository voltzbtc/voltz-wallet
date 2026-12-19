import { bech32m, hex } from '@scure/base'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  ChargeInDoubt,
  ChargeNotPrepared,
  ReceiveHeldByExit,
  SpendHeldByExit,
  SpendNotNoted,
  StreetCheckNeeded,
  WalletNotActive,
  WalletNotConnected,
  sdkWords,
  walletErrorKey,
} from './errors'
import { answerWithin } from './answerWithin'
import { leastElapsed, type BootClock, type Spend } from './streetLimit'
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

// For the suite alone, forces the switch either way, and null hands it back. __DEV__ is false in a release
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

// A plain Spark address is the protobuf SparkAddress with only its identity key, field 1 of 33 bytes
// holding a compressed secp256k1 key (addr_mod.rs, to_address_string). Anything after it makes it an
// invoice.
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
 * The spelling the SDK stores and returns for a plain mainnet Spark address, whatever spelling created it:
 * the lowercase `spark` prefix over the key alone (token_allowances.rs, allowance_from). Anything else comes
 * back trimmed and unchanged.
 */
export function canonicalAddress(address: string): string {
  const read = readAddress(address)
  if (read.kind !== 'plain') {
    return address.trim()
  }
  const bytes = Uint8Array.from([KEY_FIELD, KEY_LENGTH, ...hex.decode(read.key)])
  return bech32m.encode('spark', bech32m.toWords(bytes), false)
}

/**
 * What tells one Spark party from another, which is the identity key an address carries, so two spellings
 * of one party compare equal, or else the trimmed text of anything that is not a mainnet Spark address.
 */
export function partyOf(address: string): string {
  return keyOf(address) ?? address.trim()
}

/** Whether `address` is a plain mainnet Spark address of `identity`, a compressed key in hex. */
export function isPlainAddressOf(address: string, identity: string): boolean {
  const read = readAddress(address)
  return read.kind === 'plain' && read.key === identity.toLowerCase()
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

// A keyboard in Arabic, Persian or Urdu types its own digits and the Arabic decimal separator (U+066B),
// which name the same amount. The Arabic thousands separator (U+066C) stays as typed, so it is refused like
// any grouping mark.
function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.')
}

/**
 * An amount typed in dollars to USDB base units, exactly. One decimal mark at most, '.' or ',', so the
 * language's comma reads as a decimal mark; both marks, or one mark twice, are refused, so a grouping
 * mark read as a decimal mark only ever shrinks an amount. Eastern Arabic digits and the Arabic decimal
 * separator read as their Western forms. A place past the token's decimals is refused rather than
 * rounded, though zeros at the end of the fraction are no place. Signs, exponents, spaces inside and any
 * other text that is no number are not valid, while an empty field, a mark alone and zero ask for an
 * amount above zero, since nothing typed there is wrong.
 */
export function parseAllowanceAmount(text: string, decimals = ALLOWANCE_TOKEN.decimals): AmountRead {
  const match = /^([0-9]*)(?:[.,]([0-9]*))?$/.exec(westernDigits(text.trim()))
  if (!match) {
    return { error: 'allowance.form.err.invalid' }
  }
  if (match[1] === '' && (match[2] ?? '') === '') {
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
 * The total as the street protection counts it, which is the whole total in USDB base units. The ledger
 * holds a JavaScript number, so a total past the integers a double holds exactly is refused rather than
 * rounded.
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
      spenderAddress: canonicalAddress(form.who),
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
 * The review's line on how the total can go, always shown, since charges have no interval; with a
 * per-charge limit equal to the total the whole of it can go in one charge.
 */
export function reviewLineKey(draft: Pick<AllowanceDraft, 'maxTotal' | 'maxPerPayment'>): string {
  return draft.maxPerPayment === draft.maxTotal ? 'allowance.review.noIntervalOne' : 'allowance.review.noInterval'
}

/**
 * The review's line as T5 repeats it, only while the authorization is active and something is left, or
 * null. The line is about what can still go, so it is drawn from what is left (`remainingOf`) and the most
 * one charge can take now (`maxThisCharge`), never from the terms as created: when what is left fits in one
 * charge, the whole of it can go at once. An unlimited total, which only another wallet grants, has no
 * figure for the line to name.
 */
export function detailLineKey(
  view: Pick<AllowanceView, 'status' | 'maxTotal' | 'maxPerPayment' | 'spentAmount'>,
): string | null {
  const remaining = remainingOf(view)
  if (view.status !== 'active' || remaining === null || remaining === 0n) {
    return null
  }
  return reviewLineKey({ maxTotal: remaining, maxPerPayment: maxThisCharge(view) ?? remaining })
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
  // Unix seconds. Absent from a view kept on disk before the creation time was kept with it.
  createdAt?: bigint
  status: AllowanceStatus
}

/** The status line, "Cancelling" while a revoke of this allowance is in flight. */
export function statusKey(status: AllowanceStatus, revoking: boolean): string {
  return revoking && status === 'active' ? 'allowance.status.revoking' : `allowance.status.${status}`
}

/**
 * The order a list is drawn in, the active ones before the ended ones and each group as it was received.
 * The operator's list keeps every ended authorization, so one still active could sit below all of them.
 */
export function activeFirst<T extends Pick<AllowanceView, 'status'>>(views: readonly T[]): T[] {
  return [...views.filter(view => view.status === 'active'), ...views.filter(view => view.status !== 'active')]
}

/** What is left of the total by the operator's count, or null for no total. */
export function remainingOf(view: Pick<AllowanceView, 'maxTotal' | 'spentAmount'>): bigint | null {
  if (view.maxTotal === null) {
    return null
  }
  return view.maxTotal > view.spentAmount ? view.maxTotal - view.spentAmount : 0n
}

/**
 * The most one charge can take now, the smaller of the per-charge limit and what is left, 0 when the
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

// The answer of sparkRevokeAllowance. Unanswered means no answer came within ALLOWANCE_SYNC_WAIT_MS, so
// the revoke may or may not have reached the operator.
export type RevokeAnswer = { outcome: 'resolved' } | { outcome: 'rejected'; cause: unknown } | { outcome: 'unanswered' }

// The revoke of one allowance as the screen ran it. `at` and every read's `startedAt` are on one clock.
export type RevokeRun =
  | { phase: 'idle' }
  | { phase: 'inFlight' }
  | { phase: 'rejected'; cause?: unknown }
  | { phase: 'unanswered' }
  | { phase: 'resolved'; at: number }

/** The run a revoke's answer ends, with `at` the moment it answered, on the clock the list reads use. */
export function revokeRunOf(answer: RevokeAnswer, at: number): RevokeRun {
  if (answer.outcome === 'resolved') {
    return { phase: 'resolved', at }
  }
  return answer.outcome === 'rejected' ? { phase: 'rejected', cause: answer.cause } : { phase: 'unanswered' }
}

// One read of the list after or around the revoke, with the allowance's status in it, absent from it, or
// `unread` for a read that failed, which still counts toward the re-reads.
export type ListRead = { startedAt: number; status: AllowanceStatus | 'absent' | 'unread' }

export type CancelState = 'none' | 'revoking' | 'failed' | 'waiting' | 'notConfirmed' | 'cancelled'

// After a revoke resolves with the allowance still active, the list is read once and again this many times.
export const CANCEL_REREADS = 3

/**
 * Where a cancel stands. Cancelled only when a list read that started after the revoke resolved says
 * Revoked, since a resolved call alone, or a read already in flight when it resolved, proves nothing. A
 * revoke that rejected failed, whatever a list says. A revoke with no answer is not confirmed, whatever a
 * list says, since nothing proves it resolved; cancelling again is safe, as revoking a revoked one
 * succeeds. `windowOver` is the end of the re-reads' window after the resolve, which leaves a cancel no
 * read confirmed not confirmed, however few reads answered.
 */
export function cancelState(revoke: RevokeRun, reads: readonly ListRead[], windowOver = false): CancelState {
  if (revoke.phase === 'idle') {
    return 'none'
  }
  if (revoke.phase === 'inFlight') {
    return 'revoking'
  }
  if (revoke.phase === 'rejected') {
    return 'failed'
  }
  if (revoke.phase === 'unanswered') {
    return 'notConfirmed'
  }
  const after = reads.filter(read => read.startedAt > revoke.at)
  if (after.some(read => read.status === 'revoked')) {
    return 'cancelled'
  }
  return windowOver || after.length > CANCEL_REREADS ? 'notConfirmed' : 'waiting'
}

/**
 * The words for where a cancel stands, null before any. A refusal reads as not cancelled, or as the
 * clock when the operator refused the phone's clock, where only a stale revoke says the phone was ahead
 * when it created. Of the general error words only the clock's appear here, since the others say nothing
 * was authorized, or that charges are off, which is false of a cancel.
 */
export function cancelKey(revoke: RevokeRun, reads: readonly ListRead[], windowOver = false): string | null {
  const state = cancelState(revoke, reads, windowOver)
  switch (state) {
    case 'none':
      return null
    case 'revoking':
      return 'allowance.status.revoking'
    case 'failed':
      return revoke.phase === 'rejected' && isClockError(revoke.cause)
        ? allowanceErrorKey('revoke', revoke.cause)
        : 'allowance.cancel.failed'
    case 'waiting':
      return 'allowance.cancel.waiting'
    case 'notConfirmed':
      return 'allowance.cancel.notConfirmed'
    case 'cancelled':
      return 'allowance.cancel.done'
  }
}

// After `expiryTime`, preparing the same pull again is safe once this long has passed (official rule).
export const PULL_RETRY_SAFE_SEC = 600n
// `expiryTime` is the phone's own clock at the prepare plus 300 s, not the operator's, and the operator
// refuses a pull from a phone more than 60 s ahead of it. The margin covers that 60 s with room to spare,
// as long as the phone's clock does not move after the prepare, which the boot clock checks, since both
// clocks are read at the prepare and kept in the record (pullDeadlinePassed).
export const PULL_CLOCK_MARGIN_SEC = 120n

/** When a pull in doubt may be given up on, in Unix seconds. */
export function pullDeadlineSec(expiryTime: bigint): bigint {
  return expiryTime + PULL_RETRY_SAFE_SEC + PULL_CLOCK_MARGIN_SEC
}

// When a pull was prepared, as its record keeps it, by the wall clock in seconds read just before the
// SDK's prepare and by the boot clock read just after it returned, null when it could not be read. The
// SDK stamps the pull inside the prepare, so the wall stamp comes no later than the SDK's and the boot
// stamp no earlier, and the wait counted from them is never shorter.
export type PullWritten = { writtenAtSec: number; writtenBoot: BootClock | null }

/**
 * Whether the deadline of a pull has come. It takes the wall clock at or past the deadline and, in the
 * boot the pull was prepared in, the boot clock moved on from the prepare by at least the deadline less
 * the prepare's wall stamp, so setting the wall clock forward, before the charge or after it, does not
 * shorten it. In another boot only the wall clock decides. With the boot clock unreadable now, or not
 * read at the prepare, nothing tells the boots apart, so the wall clock alone decides as in another boot;
 * waiting on a clock that may never answer would hold the pair forever. The cost is that a wall clock set
 * forward on such a binary can end the wait early, and Start over then lets a second charge of the pair
 * go while the first may still land, within the payer's grant.
 */
export function pullDeadlinePassed(
  expiryTime: bigint,
  written: PullWritten,
  now: { wallMs: number; boot: BootClock | null },
): boolean {
  const deadline = pullDeadlineSec(expiryTime)
  if (!(BigInt(Math.floor(now.wallMs)) >= deadline * 1000n)) {
    return false
  }
  if (!now.boot || !written.writtenBoot) {
    return true
  }
  const elapsed = leastElapsed({ boot: written.writtenBoot.boot, at: written.writtenBoot.ms }, now.boot)
  if (elapsed.otherBoot) {
    return true
  }
  return BigInt(Math.floor(elapsed.ms)) >= (deadline - BigInt(Math.floor(written.writtenAtSec))) * 1000n
}

// The binding's TokenAllowanceErrorReason, by value (breez_sdk_spark.d.ts). Only spark.ts imports the SDK.
export const ALLOWANCE_REASON = {
  NotEnabled: 0,
  NotFound: 1,
  Revoked: 2,
  Expired: 3,
  NotSpendable: 4,
  OverPerPaymentLimit: 5,
  OverTotalLimit: 6,
  RecipientNotAllowed: 7,
  PayerInsufficientFunds: 8,
  AlreadyActive: 9,
  QuotaExceeded: 10,
  PreparedPullStale: 11,
} as const

// The reason of an SdkError.TokenAllowance, or null for any other error or a reason this build does not know.
function allowanceReason(cause: unknown): number | null {
  if (typeof cause !== 'object' || cause === null || (cause as { tag?: unknown }).tag !== 'TokenAllowance') {
    return null
  }
  const reason = (cause as { inner?: { reason?: unknown } }).inner?.reason
  return typeof reason === 'number' && Object.values(ALLOWANCE_REASON).some(known => known === reason) ? reason : null
}

function isTagged(cause: unknown, tag: string): boolean {
  return typeof cause === 'object' && cause !== null && (cause as { tag?: unknown }).tag === tag
}

// The operator's refusals of a request whose timestamp is outside its window, and of a revoke dated
// before the allowance it revokes. One constant each, so a measured wording changes one line.
export const CLOCK_TOO_OLD = 'too old'
export const CLOCK_TOO_FAR_AHEAD = 'too far in the future'
export const CLOCK_STALE_REVOKE = 'stale revoke request'
const CLOCK_TEXTS = [CLOCK_TOO_OLD, CLOCK_TOO_FAR_AHEAD, CLOCK_STALE_REVOKE]

// Every text an error carries, from a tuple variant's sentence, a TokenAllowance error's details and a
// message.
function errorText(cause: unknown): string {
  if (typeof cause !== 'object' || cause === null) {
    return typeof cause === 'string' ? cause.toLowerCase() : ''
  }
  const details = (cause as { inner?: { details?: unknown } }).inner?.details
  const message = (cause as { message?: unknown }).message
  return [sdkWords(cause), details, message]
    .filter((text): text is string => typeof text === 'string')
    .join('\n')
    .toLowerCase()
}

/** Whether the operator refused a request for the phone's clock. */
export function isClockError(cause: unknown): boolean {
  const text = errorText(cause)
  return CLOCK_TEXTS.some(clock => text.includes(clock))
}

export type AllowanceAction = 'create' | 'revoke' | 'prepare' | 'read'

const CREATE_REASON_KEYS: Record<number, string> = {
  [ALLOWANCE_REASON.AlreadyActive]: 'allowance.review.alreadyActive',
  [ALLOWANCE_REASON.QuotaExceeded]: 'allowance.review.quota',
}

const PREPARE_REASON_KEYS: Record<number, string> = {
  [ALLOWANCE_REASON.PayerInsufficientFunds]: 'allowance.charge.couldNotCover',
  [ALLOWANCE_REASON.OverPerPaymentLimit]: 'allowance.charge.overPer',
  [ALLOWANCE_REASON.OverTotalLimit]: 'allowance.charge.overTotal',
  [ALLOWANCE_REASON.Expired]: 'allowance.charge.invalid',
  [ALLOWANCE_REASON.Revoked]: 'allowance.charge.invalid',
  [ALLOWANCE_REASON.NotFound]: 'allowance.charge.invalid',
  [ALLOWANCE_REASON.NotSpendable]: 'allowance.charge.invalid',
  [ALLOWANCE_REASON.RecipientNotAllowed]: 'allowance.charge.recipient',
}

/**
 * The words for an error of an allowance call. A create whose outcome is unknown checks the list rather
 * than say nothing was authorized; a revoke that did not resolve is never a success.
 */
export function allowanceErrorKey(action: AllowanceAction, cause: unknown): string {
  // A list read changes nothing, so only the operator's switch has words of its own there.
  if (action === 'read') {
    return allowanceReason(cause) === ALLOWANCE_REASON.NotEnabled ? 'allowance.err.notEnabled' : 'allowance.list.failed'
  }
  // Refused before the SDK was asked, so nothing was created and there is nothing to check.
  if (cause instanceof AllowanceRefused) {
    return cause.key
  }
  if (cause instanceof AllowanceNotReady || cause instanceof AllowanceIdentityMismatch) {
    return 'allowance.err.notReady'
  }
  if (cause instanceof SpendHeldByExit && cause.hold === 'exit') {
    if (action === 'create') {
      return 'allowance.review.exitHeld'
    }
    if (action === 'prepare') {
      return 'allowance.charge.exitHeld'
    }
  }
  if (cause instanceof SpendHeldByExit) {
    return walletErrorKey(cause.hold === 'exit' ? 'exitHeld' : 'exitHeldUnread')
  }
  // The charging side is held by its own exit as a receive, and an unread plan says so rather than
  // call the exit alive.
  if (cause instanceof ReceiveHeldByExit) {
    if (cause.hold === 'exit') {
      return action === 'prepare' ? 'allowance.charge.exitHeld' : walletErrorKey('receiveHeld')
    }
    return walletErrorKey('receiveHeldUnread')
  }
  if (cause instanceof SpendNotNoted) {
    return 'allowance.review.notNoted'
  }
  // Only the add and the move send a transfer, and one with no answer may still land, so its words say to
  // check the balances before trying again.
  if (cause instanceof AllowanceTransferUnknown) {
    return 'allowance.move.unknown'
  }
  // A create checks that its wallet is the one connected and active before the SDK is asked, and again
  // after account 2 opens (sparkCreateAllowance, allowanceStillCurrent), so these leave nothing created.
  // SparkConnectSuperseded is read by name, since spark.ts, which defines it, imports this module.
  if (
    action === 'create' &&
    (cause instanceof WalletNotConnected ||
      cause instanceof WalletNotActive ||
      (cause as Error | null)?.name === 'SparkConnectSuperseded')
  ) {
    return 'allowance.err.notReady'
  }
  if (cause instanceof StreetCheckNeeded) {
    return walletErrorKey('streetCheck')
  }
  if (isClockError(cause)) {
    return action === 'revoke' && errorText(cause).includes(CLOCK_STALE_REVOKE)
      ? 'allowance.cancel.clockAhead'
      : 'allowance.err.clock'
  }
  // err.notEnabled says cancelling still works, which a refused cancel contradicts.
  if (action === 'revoke') {
    return 'allowance.cancel.failed'
  }
  const reason = allowanceReason(cause)
  if (reason === ALLOWANCE_REASON.NotEnabled) {
    // The receiver cannot turn allowances on for the payer, so its words are not the payer's own.
    return action === 'prepare' ? 'allowance.charge.notEnabled' : 'allowance.err.notEnabled'
  }
  if (action === 'create') {
    if (reason !== null) {
      return CREATE_REASON_KEYS[reason] ?? 'allowance.review.refused'
    }
    return isTagged(cause, 'InvalidInput') ? 'allowance.review.refused' : 'allowance.review.checking'
  }
  if (reason !== null) {
    return PREPARE_REASON_KEYS[reason] ?? 'allowance.charge.invalid'
  }
  // Preparing moves nothing, so any other failure says the charge was not prepared and can be tried again.
  return isTagged(cause, 'NetworkError') ? 'allowance.charge.offline' : 'allowance.charge.prepareFailed'
}

// What `pullPayment` answered, its status or what it threw.
export type PullAnswer = { status: 'completed' | 'pending' | 'failed' } | { error: unknown }

// What a charge in doubt has come to. `received`, `notCharged` and `refused` clear the record; `checking`
// and `lapsed` keep it. `reasonKey` names what the operator last answered when it is worth saying while
// the outcome is still open, such as a phone clock to set right.
export type PullOutcome =
  | { kind: 'received' }
  | { kind: 'notCharged' }
  | { kind: 'refused'; key: string }
  | { kind: 'checking'; reasonKey?: string }
  | { kind: 'lapsed'; reasonKey?: string }

// `first` is the call made right after the record is written, in the same flow. `resume` is any call on a
// record that already existed, so an earlier call may have reached the operator.
export type PullCall = 'first' | 'resume'

// Refusals whose condition nothing later changes, since a grant's limits and recipients are fixed and a
// grant made again is a new id. Any other refusal can turn, since the coordinator records the pull as
// signed before it hears its peers and retries the broadcast for about five minutes, so the pull still
// lands once a rival reservation of the same grant is released.
const TERMINAL_PULL_REASONS: ReadonlySet<number> = new Set([
  ALLOWANCE_REASON.NotEnabled,
  ALLOWANCE_REASON.NotFound,
  ALLOWANCE_REASON.Revoked,
  ALLOWANCE_REASON.Expired,
  ALLOWANCE_REASON.RecipientNotAllowed,
  ALLOWANCE_REASON.OverPerPaymentLimit,
])

// Whether a call heard from the operator, by a returned status or by a refusal the SDK classed as an
// allowance one. An operator out of reach is a NetworkError and an answer the SDK did not class a
// SparkError (error.rs, From<SparkWalletError>, 0.32.0). The first can come after the operator took the
// pull and the second also covers the SDK's own failures, so no other error proves the call was answered.
function operatorAnswered(answer: PullAnswer): boolean {
  return 'status' in answer || isTagged(answer.error, 'TokenAllowance')
}

function stillOpen(final: boolean, reasonKey: string | undefined): PullOutcome {
  const kind = final ? 'lapsed' : 'checking'
  return reasonKey === undefined ? { kind } : { kind, reasonKey }
}

/**
 * What one pull call proves, tested in this order. Received only on Completed. Not charged only on
 * PreparedPullStale, the one answer that proves the operator never took the pull; it comes before the
 * clock, since a pull resent past its window is refused as too old and the SDK reports that refusal as
 * PreparedPullStale carrying the operator's words. Then a clock refusal keeps checking on any call and
 * names the clock, which the person can set right. On the first call only a refusal whose condition
 * nothing later changes ends the charge; any other keeps checking with its reason until the deadline,
 * since the operator's retry can still land the pull. On a resume no refusal proves anything about the
 * earlier call, since the operator checks its feature switch before looking the transaction up, treats
 * an expired but executable transfer as new, and refuses a grant revoked after the first call at signing
 * time. Past the deadline an open outcome is final, without ever saying nothing was charged, only when
 * the operator answered the call; with no connection the first pull may have landed and History may not
 * show it yet, so the charge keeps checking and Start over stays away.
 */
export function classifyPullOutcome(answer: PullAnswer, call: PullCall, deadlinePassed: boolean): PullOutcome {
  const final = deadlinePassed && operatorAnswered(answer)
  if ('status' in answer) {
    return answer.status === 'completed' ? { kind: 'received' } : stillOpen(final, undefined)
  }
  const reason = allowanceReason(answer.error)
  if (reason === ALLOWANCE_REASON.PreparedPullStale) {
    return { kind: 'notCharged' }
  }
  if (isClockError(answer.error)) {
    return stillOpen(final, allowanceErrorKey('prepare', answer.error))
  }
  if (reason === null || call === 'resume') {
    return stillOpen(final, undefined)
  }
  const key = allowanceErrorKey('prepare', answer.error)
  return TERMINAL_PULL_REASONS.has(reason) ? { kind: 'refused', key } : stillOpen(final, key)
}

/** The words for a pull outcome. */
export function pullOutcomeKey(outcome: PullOutcome): string {
  if (outcome.kind === 'refused') {
    return outcome.key
  }
  return `allowance.charge.${outcome.kind}`
}

// The pair's record as the charge screen reads it after a charge rejected, where `failed` is a read that
// rejected.
export type RecordAfterRejection = 'present' | 'absent' | 'torn' | 'failed'

// How a charge ended for the screen, by its outcome, by no answer within the cap, or by a rejection with
// the record of its pair read after it.
export type ChargeSettlement =
  | { outcome: PullOutcome }
  | { unanswered: true }
  | { rejected: unknown; record: RecordAfterRejection }

// What the charge screen shows. `say` is a line, an optional clock line under it, and whether See History
// and Start over are offered; `resume` asks for a fresh resume with Cobrar inactive.
export type ChargeVerdict =
  | { kind: 'say'; key: string; clockKey?: string; history: boolean; startOver: boolean }
  | { kind: 'resume' }

const CLOCK_KEY = 'allowance.err.clock'

function say(key: string, extra: { clockKey?: string; history?: boolean; startOver?: boolean } = {}): ChargeVerdict {
  const { clockKey, history = false, startOver = false } = extra
  return clockKey === undefined
    ? { kind: 'say', key, history, startOver }
    : { kind: 'say', key, clockKey, history, startOver }
}

/**
 * What the charge screen says once a charge settles. An open outcome never shows its reason, since the
 * reason keys say nothing was charged while the pull can still land; only the clock, which the person can
 * set right, rides as a second line. A rejection is decided by the pair's record read after it, since a
 * clear that failed after an unreached call leaves a record the resume sends, so any record, or a read
 * that proves nothing, is still checking. With no record, an exit names its hold, a charge of the wallet
 * under way asks for a fresh resume, a typed refusal made before anything was sent could not prepare the
 * charge, and any other cause says the record was not saved, since spark.ts rejects a record write that
 * failed with the platform's own error. Neither of the last two charged anything.
 */
export function chargeVerdict(settled: ChargeSettlement): ChargeVerdict {
  if ('outcome' in settled) {
    const { outcome } = settled
    if (outcome.kind === 'checking' || outcome.kind === 'lapsed') {
      const clockKey = outcome.reasonKey === CLOCK_KEY ? CLOCK_KEY : undefined
      const final = outcome.kind === 'lapsed'
      return say(pullOutcomeKey(outcome), { clockKey, history: final, startOver: final })
    }
    return say(pullOutcomeKey(outcome))
  }
  if ('unanswered' in settled) {
    return say('allowance.charge.checking')
  }
  const { rejected, record } = settled
  if (record === 'torn') {
    return say('allowance.received.unreadable', { history: true, startOver: true })
  }
  if (record !== 'absent') {
    return say('allowance.charge.checking')
  }
  if (rejected instanceof ReceiveHeldByExit) {
    return say(allowanceErrorKey('prepare', rejected))
  }
  if (rejected instanceof ChargeInDoubt && rejected.reason === 'busy') {
    return { kind: 'resume' }
  }
  if (refusedBeforeRecord(rejected)) {
    return say('allowance.charge.prepareFailed')
  }
  return say('allowance.charge.notSaved')
}

// The refusals sparkCharge makes, each by its type, before it writes the pair's record or before its call.
function refusedBeforeRecord(cause: unknown): boolean {
  return (
    cause instanceof WalletNotConnected ||
    cause instanceof AllowanceNotReady ||
    cause instanceof ChargeNotPrepared ||
    cause instanceof ChargeInDoubt
  )
}

// A pair's record as the received list reads it, which is none, one present, a torn file, or a read the
// platform refused. A torn or refused file holds every pair, since it names none.
export type PairRecordState = 'none' | 'present' | 'torn' | 'unread'

export type ReceivedRow = {
  record: PairRecordState
  // The record's deadline passed (pullDeadlinePassed).
  deadlinePassed: boolean
  // A call made after the deadline answered with no end, as a `lapsed` resume outcome is.
  answeredAfterDeadline: boolean
  exitHold: 'none' | 'exit' | 'unread'
}

export type ReceivedRowState =
  | { kind: 'active' }
  | { kind: 'inDoubt' }
  | { kind: 'lapsed' }
  | { kind: 'unreadable'; startOver: boolean }
  | { kind: 'held'; hold: 'exit' | 'unread' }

/**
 * The state of one row of the received list. A file that cannot be read holds every row, and only a torn
 * one can be set aside, since a read the platform refused proves nothing about the file (trap 19). A
 * record is in doubt until a call after its deadline answered with no end, so offline past the deadline
 * still checks; only then is it lapsed and can start over. A record outranks the exit, which sends
 * nothing and so leaves it as it is. With no record, an exit holds the row.
 */
export function receivedRowState(row: ReceivedRow): ReceivedRowState {
  if (row.record === 'unread' || row.record === 'torn') {
    return { kind: 'unreadable', startOver: row.record === 'torn' }
  }
  if (row.record === 'present') {
    return row.deadlinePassed && row.answeredAfterDeadline ? { kind: 'lapsed' } : { kind: 'inDoubt' }
  }
  if (row.exitHold !== 'none') {
    return { kind: 'held', hold: row.exitHold }
  }
  return { kind: 'active' }
}

export type ActivityLabel = 'added' | 'movedBack' | 'out' | 'received'

// The main wallet's token payments by txHash, the one link the two sides of a transfer share.
export type MainTxHashes = { sent: ReadonlySet<string>; received: ReadonlySet<string> }

/**
 * The label of a payment of the balance for charges. A receive the main wallet sent is an Add, a send
 * the main wallet received moved back to it; the network does not say who made any other send, so it is
 * only Out.
 */
export function activityLabel(
  payment: { direction: 'send' | 'receive'; txHash: string | null },
  main: MainTxHashes,
): ActivityLabel {
  const hash = payment.txHash
  if (payment.direction === 'receive') {
    return hash !== null && main.sent.has(hash) ? 'added' : 'received'
  }
  return hash !== null && main.received.has(hash) ? 'movedBack' : 'out'
}

/** An address cut to what tells it apart: every plain mainnet address opens the same way. */
export function shortAddress(address: string): string {
  return address.length > 16 ? `${address.slice(0, 6)}…${address.slice(-8)}` : address
}

export type UsageNotice = { id: string; name: string; amount: bigint }

/**
 * What each allowance used since the last list seen on this device, as one notice per allowance whose
 * operator count grew, named by the person's name for it or else by its short address. An allowance
 * never seen before has nothing to compare with.
 */
export function usageNotices(
  list: readonly Pick<AllowanceView, 'id' | 'spenderAddress' | 'spentAmount'>[],
  lastSeen: ReadonlyMap<string, bigint>,
  names: ReadonlyMap<string, string>,
): UsageNotice[] {
  return list.flatMap(view => {
    const seen = lastSeen.get(view.id)
    if (seen === undefined || view.spentAmount <= seen) {
      return []
    }
    const name = names.get(view.id)?.trim() || shortAddress(view.spenderAddress)
    return [{ id: view.id, name, amount: view.spentAmount - seen }]
  })
}

/**
 * The notices after a reread of the list within one opening, where each keeps the amount it showed unless
 * the reread saw more used, and one the reread adds joins the end. A notice never shrinks or goes away
 * within the opening, since it is what the amount saved as seen was shown by.
 */
export function updatedNotices(shown: readonly UsageNotice[], fresh: readonly UsageNotice[]): UsageNotice[] {
  const byId = new Map(fresh.map(notice => [notice.id, notice]))
  const kept = shown.map(notice => {
    const next = byId.get(notice.id)
    return next !== undefined && next.amount > notice.amount ? next : notice
  })
  const added = fresh.filter(notice => !shown.some(old => old.id === notice.id))
  return [...kept, ...added]
}

// What account 2's own sync lets its figures claim, as sparkAllowanceSync answers it.
export type AllowanceSyncState = { state: 'synced' | 'waiting' | 'stale'; lastSyncedAt: number | null }

// An answer of a read of account 2, never a rejection. `failed` carries what refused or failed; the read
// had no answer within ALLOWANCE_SYNC_WAIT_MS when `unanswered`; `discarded` when, as it came, the wallet
// asked about was no longer the connected one or the instance read was closed, so nothing of it is shown.
export type Account2Answer<T> =
  | ({ kind: 'read' } & T)
  | { kind: 'failed'; cause: unknown }
  | { kind: 'unanswered' }
  | { kind: 'discarded' }

// Account 2's balance for charges, with USDB in base units, the sats it also holds, and its sync.
export type AllowanceBalance = { sync: AllowanceSyncState; usdb: bigint; sats: bigint }

// One payment of account 2, USDB only, amount and fees in base units.
export type AllowanceActivityRow = {
  id: string
  label: ActivityLabel
  amount: bigint
  fees: bigint
  atSec: number
  status: 'completed' | 'pending' | 'failed'
}

// Account 2's payments newest first. `mayMiss` when a row may be missing or misnamed, as when account 2 is
// not synced, its list is cut short, or the main account's list failed, was cut short or is not synced.
export type AllowanceActivity = { sync: AllowanceSyncState; rows: AllowanceActivityRow[]; mayMiss: boolean }

// What the balance card shows. `keep` leaves the card as it was, for an answer that is discarded.
export type BalanceCard =
  | { show: 'loading' }
  | { show: 'figure'; usdb: bigint; sats: bigint; stale: boolean }
  | { show: 'notRead' }
  | { show: 'keep' }

/**
 * The balance card for a read of account 2 (trap 20 applied to it), `inFlight` while the read is out. A
 * figure shows under synced; under stale only when account 2 synced on this device before (`syncedAt`
 * from the store, or the instance's own last sync), since a folder that never synced reads zero; any
 * failure or silence shows no figure.
 */
export function balanceCard(answer: Account2Answer<AllowanceBalance> | 'inFlight', syncedAt: number | null): BalanceCard {
  if (answer === 'inFlight') {
    return { show: 'loading' }
  }
  if (answer.kind === 'discarded') {
    return { show: 'keep' }
  }
  if (answer.kind !== 'read') {
    return { show: 'notRead' }
  }
  const { sync, usdb, sats } = answer
  if (sync.state === 'waiting') {
    return { show: 'loading' }
  }
  if (sync.state === 'synced') {
    return { show: 'figure', usdb, sats, stale: false }
  }
  return syncedAt !== null || sync.lastSyncedAt !== null ? { show: 'figure', usdb, sats, stale: true } : { show: 'notRead' }
}

// --- The payer's new authorization, its form (T3), review and authorize run (T4), and move (T6) ---

// The read of the wallet's own two Spark addresses the form waits on (sparkOwnAllowanceAddresses),
// `inFlight` while it is out, and `walletUnread` while the registry cannot say which wallet's to read.
export type OwnAddressRead = 'inFlight' | 'walletUnread' | Account2Answer<{ addresses: string[] }>

// What the form shows and whether Revisar goes. `draft` is set only when it does. `checking` while the
// own addresses are out, so Revisar waits without an error. `notice` is the line under Revisar.
export type FormState = {
  errors: FormErrors
  checking: boolean
  notice: string | null
  draft: AllowanceDraft | null
}

/**
 * The form as T3 shows it (M1, M2). An address's own shape is read on the device and refused at once;
 * whether it is the wallet's own waits for the read of both addresses, and a read that failed or never
 * answered speaks of the connection, never of a wrong address (trap 26). An exit begun with the form
 * open holds Revisar with `allowance.err.exitHeld`.
 */
export function formState(form: AllowanceForm, own: OwnAddressRead, nowMs: number, exitHeld = false): FormState {
  const local = readAllowanceForm(form, [], nowMs)
  const errors: FormErrors = 'errors' in local ? { ...local.errors } : {}
  let checking = false
  if (!errors.who) {
    if (own === 'inFlight') {
      checking = true
    } else if (own === 'walletUnread') {
      // A local read that failed; connection words would point at the wrong thing to fix.
      errors.who = { key: 'allowance.err.walletUnread' }
    } else if (own.kind === 'read') {
      const refused = refuseSpender(form.who, own.addresses)
      if (refused) {
        errors.who = { key: refused }
      }
    } else {
      errors.who = { key: 'allowance.err.offline' }
    }
  }
  const valid = 'draft' in local && !errors.who && !checking
  return {
    errors,
    checking,
    notice: exitHeld ? 'allowance.err.exitHeld' : null,
    draft: valid && !exitHeld ? local.draft : null,
  }
}

// A list of the allowances account 2 granted as sparkListGranted answers it.
export type ListedAllowances = { allowances: readonly AllowanceView[]; complete: boolean }

/**
 * The allowance a create whose answer never came made, found in a list read after it as the one to the
 * same spender, with the same token, both limits and expiry, that the list read before the create did
 * not hold. Null without a complete list from before, since an older match could then pass for new, and
 * null for two matches, which prove neither.
 */
export function createdBy(
  draft: Pick<AllowanceDraft, 'spenderAddress' | 'tokenIdentifier' | 'maxTotal' | 'maxPerPayment' | 'expiryTime'>,
  before: ListedAllowances | null,
  after: ListedAllowances | null,
): AllowanceView | null {
  if (!before?.complete || !after) {
    return null
  }
  const known = new Set(before.allowances.map(view => view.id))
  const spender = partyOf(draft.spenderAddress)
  const matches = after.allowances.filter(
    view =>
      !known.has(view.id) &&
      partyOf(view.spenderAddress) === spender &&
      view.tokenIdentifier === draft.tokenIdentifier &&
      view.maxTotal === draft.maxTotal &&
      view.maxPerPayment === draft.maxPerPayment &&
      view.expiryTime === draft.expiryTime,
  )
  return matches.length === 1 ? matches[0] : null
}

// What T4 offers to add to account 2 with the create, `loading` while a balance is out, `noDollars` when
// a synced main account holds none, `hidden` when no synced figure proves the gap, the balance covers the
// total, or the main account holds some dollars short of the gap, otherwise the gap and the balance.
export type TopUpOffer =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'noDollars' }
  | { kind: 'offer'; amount: bigint; balance: bigint }

/**
 * The top-up toggle of T4 (D-c). The amount is worked out only on a synced balance, so a stale, waiting
 * or failed read hides the toggle and the create still goes on its own. `main` is the main account's
 * USDB, where the gap comes from; the toggle shows only when a synced figure of it covers the gap
 * (Figma B4c), so an add bound to be refused is never offered. Only a synced zero says the wallet has no
 * dollars (Figma B4d): a figure before the sync proves nothing, and some dollars short of the gap are not
 * none.
 */
export function topUpOffer(
  balance: Account2Answer<AllowanceBalance> | 'inFlight',
  total: bigint,
  main: MoveSource,
): TopUpOffer {
  if (balance === 'inFlight') {
    return { kind: 'loading' }
  }
  if (balance.kind !== 'read' || balance.sync.state !== 'synced' || balance.usdb >= total) {
    return { kind: 'hidden' }
  }
  if (main === 'inFlight') {
    return { kind: 'loading' }
  }
  if (main === 'failed' || main.sync !== 'synced') {
    return { kind: 'hidden' }
  }
  if (main.units === 0n) {
    return { kind: 'noDollars' }
  }
  const amount = total - balance.usdb
  return main.units < amount ? { kind: 'hidden' } : { kind: 'offer', amount, balance: balance.usdb }
}

// Whether a read of account 2 proves the balance for charges holds `total`; only a synced figure does.
export function balanceCovers(balance: Account2Answer<AllowanceBalance> | 'inFlight', total: bigint): boolean {
  return balance !== 'inFlight' && balance.kind === 'read' && balance.sync.state === 'synced' && balance.usdb >= total
}

/**
 * The body of T4's done state. It says the payee can charge now only when the balance for charges is
 * proven to hold the total, by `covered` (balanceCovers on the read the run started from) or by an add
 * that completed, since the toggle adds exactly the gap. Anything else says each charge waits for the
 * balance.
 */
export function doneBodyKey(topUp: 'none' | 'added' | 'failed' | 'unknown', covered: boolean): string {
  return covered || topUp === 'added' ? 'allowance.review.doneBody' : 'allowance.review.doneNoBalance'
}

// The create's answer as the run takes it, which is the allowance, what sparkCreateAllowance threw, or
// nothing within the screen's wait.
export type CreateAnswer =
  | { outcome: 'resolved'; view: AllowanceView }
  | { outcome: 'rejected'; cause: unknown }
  | { outcome: 'unanswered' }

// The status sparkAddToAllowance or sparkMoveFromAllowance returned, or what it threw.
export type TransferAnswer = { status: 'complete' | 'pending' | 'failed' } | { error: unknown }

// The send's answer, or an unknown outcome once `ms` pass without one. A token transfer has no idempotency
// key, so a send that never answers may still land; it ends as unknown, like a thrown unknown, and is
// never sent again. The send itself keeps running, and its late answer goes nowhere.
export async function transferWithin(
  send: Promise<'complete' | 'pending' | 'failed'>,
  leg: 'add' | 'move',
  ms: number,
): Promise<TransferAnswer> {
  const answer = await answerWithin<TransferAnswer>(
    send.then(
      status => ({ status }),
      (error: unknown) => ({ error }),
    ),
    ms,
  )
  return answer ?? { error: new AllowanceTransferUnknown(leg, null) }
}

// The review's run after Autorizar (T4). `refused` said nothing was authorized and lets Autorizar go
// again; `checking` re-reads the list after a create with no answer; `done` carries how the top-up went.
export type ReviewRun =
  | { step: 'idle' }
  | { step: 'creating'; topUp: bigint | null }
  | { step: 'refused'; key: string }
  | { step: 'checking'; rereads: number }
  | { step: 'unconfirmed' }
  | { step: 'toppingUp'; created: AllowanceView; amount: bigint }
  | { step: 'done'; created: AllowanceView; topUp: 'none' | 'added' | 'failed' | 'unknown' }

// How many times the list is re-read after a create with no answer, the first at once and each next
// one CREATE_REREAD_SPACING_MS after the last (D-b).
export const CREATE_REREADS = 2
export const CREATE_REREAD_SPACING_MS = 10_000

/**
 * The run a tap on Autorizar starts. A connection that has not synced (`online` false) calls nothing and
 * says the balance is still updating, which holds with or without a network. `topUp` is the amount of the
 * toggle when it is on, sent only after the create resolves, and with no approval of its own, since the
 * street ask, if any, is made once for the create, and the Add stays between the wallet's own accounts.
 */
export function startAuthorize(run: ReviewRun, online: boolean, topUp: bigint | null): ReviewRun {
  if (run.step !== 'idle' && run.step !== 'refused') {
    return run
  }
  if (!online) {
    return { step: 'refused', key: 'errors.balanceSettling' }
  }
  return { step: 'creating', topUp: topUp !== null && topUp > 0n ? topUp : null }
}

/**
 * The run once the create answered. A refusal made before the SDK or by the operator says its words and
 * starts no Add; anything else, or no answer, re-reads the list, and is never sent again. An answer that
 * comes after the run moved on changes nothing.
 */
export function afterCreate(run: ReviewRun, answer: CreateAnswer): ReviewRun {
  if (run.step !== 'creating') {
    return run
  }
  if (answer.outcome === 'resolved') {
    return run.topUp === null
      ? { step: 'done', created: answer.view, topUp: 'none' }
      : { step: 'toppingUp', created: answer.view, amount: run.topUp }
  }
  if (answer.outcome === 'unanswered') {
    return { step: 'checking', rereads: 0 }
  }
  const key = allowanceErrorKey('create', answer.cause)
  return key === 'allowance.review.checking' ? { step: 'checking', rereads: 0 } : { step: 'refused', key }
}

/**
 * The run after one re-read of the list, with what createdBy found in it. Found is done without the Add,
 * even when the toggle was on, since the create was never proven to the run (D-b); the screen offers
 * Adicionar on T2. Not found after CREATE_REREADS is unconfirmed.
 */
export function afterReread(run: ReviewRun, found: AllowanceView | null): ReviewRun {
  if (run.step !== 'checking') {
    return run
  }
  if (found) {
    return { step: 'done', created: found, topUp: 'none' }
  }
  const rereads = run.rereads + 1
  return rereads >= CREATE_REREADS ? { step: 'unconfirmed' } : { step: 'checking', rereads }
}

/**
 * The run once the Add after a create answered. Only a refusal before the send says the dollars were not
 * added; a send with no answer, Pending or Failed is unknown, since a token transfer has no idempotency
 * key, and the screen re-reads the balances and never sends again.
 */
export function afterTopUp(run: ReviewRun, answer: TransferAnswer): ReviewRun {
  if (run.step !== 'toppingUp') {
    return run
  }
  if ('status' in answer) {
    return { step: 'done', created: run.created, topUp: answer.status === 'complete' ? 'added' : 'unknown' }
  }
  return { step: 'done', created: run.created, topUp: answer.error instanceof AllowanceTransferUnknown ? 'unknown' : 'failed' }
}

// The line T4 says for its run, or null while nothing is to be said.
export function reviewKey(run: ReviewRun): string | null {
  switch (run.step) {
    case 'refused':
      return run.key
    case 'checking':
      return 'allowance.review.checking'
    case 'unconfirmed':
      return 'allowance.review.unconfirmed'
    case 'done':
      if (run.topUp === 'failed') {
        return 'allowance.review.doneTopUpFailed'
      }
      return run.topUp === 'unknown' ? 'allowance.review.doneTopUpUnknown' : 'allowance.review.done'
    default:
      return null
  }
}

// Which way T6 moves the dollars, `add` from the main account to account 2 and `back` the other way.
export type MoveDirection = 'add' | 'back'

// The source account's USDB as T6 reads it, `inFlight` while out and `failed` for a read with no figure.
export type MoveSource = 'inFlight' | 'failed' | { units: bigint; sync: 'synced' | 'waiting' | 'stale' }

// Account 2's balance read as the source of a move back. A discarded read is no figure of this wallet.
export function moveSourceOf(answer: Account2Answer<AllowanceBalance> | 'inFlight'): MoveSource {
  if (answer === 'inFlight') {
    return 'inFlight'
  }
  return answer.kind === 'read' ? { units: answer.usdb, sync: answer.sync.state } : 'failed'
}

// How a move ended. `unknown` may have moved the amount; `exitUnread` is a plan that could not be read.
export type MoveOutcome = 'done' | 'pending' | 'refused' | 'unknown' | 'exitHeld' | 'exitUnread'

// The sheet's run. `moving` names the wallet the send was made for, so another wallet's answer is
// `discarded` (I22) and shows nothing.
export type MoveRun =
  | { step: 'idle' }
  | { step: 'moving'; walletId: string }
  | { step: 'answered'; outcome: MoveOutcome }
  | { step: 'discarded' }

/**
 * How a move ended, from its answer. "Pronto" is only Completed (M10). Only a refusal before the send
 * proves nothing left; a send with no answer, or one the SDK returned as Failed, is unknown, since a token
 * transfer has no idempotency key (P17).
 */
export function moveOutcomeOf(answer: TransferAnswer): MoveOutcome {
  if ('status' in answer) {
    return answer.status === 'complete' ? 'done' : answer.status === 'pending' ? 'pending' : 'unknown'
  }
  const { error } = answer
  if (error instanceof AllowanceTransferUnknown) {
    return 'unknown'
  }
  if (error instanceof SpendHeldByExit || error instanceof ReceiveHeldByExit) {
    return error.hold === 'exit' ? 'exitHeld' : 'exitUnread'
  }
  return 'refused'
}

// What the sheet reads to draw itself. `amount` is the typed amount in base units, null when it does
// not read.
export type MoveSheetInput = {
  walletId: string
  connectedWalletId: string | null
  online: boolean
  source: MoveSource
  amount: bigint | null
  run: MoveRun
}

// What T6 shows. `available` is null while the source is loading (`loading`) or unread; `over` says the
// typed amount passes it; `all` is what "Tudo" fills, null when the chip hides; `history` offers History
// after an unknown move.
export type MoveSheet = {
  loading: boolean
  available: bigint | null
  stale: boolean
  over: boolean
  all: bigint | null
  enabled: boolean
  notice: string | null
  history: boolean
}

/**
 * The move sheet (D-d). "Tudo" fills the whole synced figure and hides under stale (M12), so a stale
 * amount is never moved. The button is off while the connection has not synced (`online` false), after a
 * wallet switch (M13, I22), while the source loads, while a move is out, and after any answer but a
 * refusal, so an unknown move is never sent again (M11). The notice asks the person to try again, so it
 * shows only while a move can still be started, in place of the figure's own stale line and of the line
 * of a refused move.
 */
export function moveSheet(input: MoveSheetInput): MoveSheet {
  const { source, run } = input
  const loading = source === 'inFlight' || (source !== 'failed' && source.sync === 'waiting')
  const figure = loading || typeof source === 'string' ? null : source
  const sameWallet = input.connectedWalletId === input.walletId
  const free = run.step === 'idle' || (run.step === 'answered' && run.outcome === 'refused')
  // Only what a synced figure shows can move (Figma C7i). A stale figure can sit below what the account
  // holds, so it never holds the button; without a synced figure the move still goes, and the operator
  // refuses an amount the account does not hold.
  const over = figure !== null && figure.sync === 'synced' && input.amount !== null && input.amount > figure.units
  const notice = input.online || !free ? null : 'errors.balanceSettling'
  return {
    loading,
    available: figure ? figure.units : null,
    stale: figure !== null && figure.sync !== 'synced' && notice === null,
    over,
    all: figure && figure.sync === 'synced' && figure.units > 0n ? figure.units : null,
    enabled: sameWallet && input.online && !loading && free && !over && input.amount !== null && input.amount > 0n,
    notice,
    history: run.step === 'answered' && run.outcome === 'unknown',
  }
}

// The run a tap on the button starts, only when the sheet lets it go.
export function startMove(input: MoveSheetInput): MoveRun {
  return moveSheet(input).enabled ? { step: 'moving', walletId: input.walletId } : input.run
}

/**
 * The run once the move answered. An answer for a wallet that is no longer the connected one is
 * discarded (I22). Unknown and Pending ask the screen for one re-read of both balances, never a send.
 */
export function afterMove(run: MoveRun, answer: TransferAnswer, connectedWalletId: string | null): MoveRun {
  if (run.step !== 'moving') {
    return run
  }
  if (run.walletId !== connectedWalletId) {
    return { step: 'discarded' }
  }
  return { step: 'answered', outcome: moveOutcomeOf(answer) }
}

// Whether the run just reached an answer that leaves the balances to re-read once.
export function moveNeedsReread(run: MoveRun): boolean {
  return run.step === 'answered' && (run.outcome === 'unknown' || run.outcome === 'pending')
}

// The line T6 says for its run, or null while nothing is to be said.
export function moveKey(direction: MoveDirection, run: MoveRun): string | null {
  if (run.step !== 'answered') {
    return null
  }
  switch (run.outcome) {
    case 'done':
      return direction === 'add' ? 'allowance.move.addedDone' : 'allowance.move.backDone'
    case 'pending':
      return 'allowance.move.pending'
    case 'unknown':
      return 'allowance.move.unknown'
    case 'exitHeld':
      return 'allowance.move.exitHeld'
    case 'exitUnread':
      return walletErrorKey('exitHeldUnread')
    default:
      return 'allowance.move.refused'
  }
}
