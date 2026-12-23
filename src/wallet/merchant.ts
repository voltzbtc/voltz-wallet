import { formatSats } from './amount'
import { fiatFractionSize, fiatToSats, formatFiat, type FiatCurrency } from './fiat'

/**
 * The charge mode's rules, apart from React and the SDK: the amount typed on its keypad, what it
 * charges in sats, and which receive pays which charge.
 *
 * A charge is a BOLT11 invoice made for the amount, and "Paid" is tied to that invoice alone. A
 * receive pays a charge only when its record is a completed Lightning receive of the same invoice
 * (docs/merchant-mode.md). The app's invoices carry no Spark route hint, so every payment of one
 * reaches the wallet over Lightning and its record names the invoice.
 */

/** How long a charge's invoice stays payable, enough to pay at a counter and short enough that a stale rate does not linger. */
export const CHARGE_EXPIRY_SECS = 600

/** The description every charge carries, neutral and the same for every owner. */
export const CHARGE_DESCRIPTION = 'Voltz'

/** Digits before the decimal mark, enough for any sale and short of a figure a double rounds. */
export const MAX_INTEGER_DIGITS = 9

/**
 * The most one charge asks for, in sats, whatever unit it was typed in: the largest amount the keypad
 * types in sats. Neither the SDK nor its server refuses an invoice for more, so the limit is the app's.
 */
export const MAX_CHARGE_SATS = 10 ** MAX_INTEGER_DIGITS - 1

/** How long an expired charge is still watched, for a payment that left before the expiry. */
export const WATCH_AFTER_EXPIRY_MS = 60 * 60 * 1000

/** The most charges watched at once; the oldest goes first. */
export const MAX_WATCHED = 10

/** What the keypad types in: the display currency, or sats when no rate is known for it. */
export type ChargeUnit = { kind: 'fiat'; currency: FiatCurrency } | { kind: 'sats' }

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'decimal' | 'del'

/** Decimal places the unit takes on the keypad: the currency's own, none for sats. */
export function unitFraction(unit: ChargeUnit): number {
  return unit.kind === 'sats' ? 0 : fiatFractionSize(unit.currency)
}

/**
 * The typed amount after one key, kept as digits with at most one '.', never localized, so it parses
 * as it reads. '' is nothing typed. A key that would break the unit's rules leaves it as it was: no
 * second mark, no mark where the unit takes no decimals, no decimal past the unit's places, no integer
 * past MAX_INTEGER_DIGITS, no leading zero, and at a known rate nothing past MAX_CHARGE_SATS. A rate
 * that moved can leave an amount past that limit, so delete is never refused.
 */
export function pressKey(typed: string, key: KeypadKey, unit: ChargeUnit, rate: number | null): string {
  if (key === 'del') {
    return typed.slice(0, -1)
  }
  const next = keyed(typed, key, unit)
  const sats = typedSats(next, unit, rate)
  return sats !== null && sats > MAX_CHARGE_SATS ? typed : next
}

function keyed(typed: string, key: Exclude<KeypadKey, 'del'>, unit: ChargeUnit): string {
  const fraction = unitFraction(unit)
  const mark = typed.indexOf('.')
  if (key === 'decimal') {
    if (fraction === 0 || mark >= 0) {
      return typed
    }
    return typed === '' ? '0.' : `${typed}.`
  }
  if (mark >= 0) {
    return typed.length - mark - 1 < fraction ? typed + key : typed
  }
  if (typed === '0') {
    return key
  }
  return typed.length < MAX_INTEGER_DIGITS ? typed + key : typed
}

/** The typed amount as a number, 0 for nothing typed. */
export function typedValue(typed: string): number {
  if (typed === '' || typed === '.') {
    return 0
  }
  const value = Number(typed)
  return Number.isFinite(value) && value >= 0 ? value : 0
}

/**
 * The typed amount in sats, or null when nothing converts it: a currency amount without a rate, or
 * digits that are no whole count of sats. It has no limit, since it is what the screen states beside
 * the typed amount; chargeSats is what may become an invoice. A currency amount is converted at the rate
 * as it stands, with no margin, by the same rounding the rest of the app uses.
 */
export function typedSats(typed: string, unit: ChargeUnit, rate: number | null): number | null {
  const value = typedValue(typed)
  if (unit.kind === 'sats') {
    return Number.isSafeInteger(value) ? value : null
  }
  return rate !== null && rate > 0 ? fiatToSats(value, rate) : null
}

/**
 * What a charge of the typed amount asks for, in sats, or null when it cannot be charged: nothing
 * typed, an amount that rounds to no sat or passes MAX_CHARGE_SATS, or a currency amount without a rate.
 */
export function chargeSats(typed: string, unit: ChargeUnit, rate: number | null): number | null {
  const sats = typedSats(typed, unit, rate)
  return sats !== null && sats > 0 && sats <= MAX_CHARGE_SATS ? sats : null
}

export type Charge = {
  /** The BOLT11 invoice as the SDK made it. */
  invoice: string
  sats: number
  /** The typed amount and the rate it was charged at, for a charge made in a currency. */
  fiat: { typed: string; currency: FiatCurrency; rate: number } | null
  /** Milliseconds since the epoch. */
  createdAt: number
  expiresAt: number
}

export function newCharge(
  invoice: string,
  sats: number,
  fiat: Charge['fiat'],
  now: number,
): Charge {
  return { invoice, sats, fiat, createdAt: now, expiresAt: now + CHARGE_EXPIRY_SECS * 1000 }
}

type Translate = (key: string, opts?: Record<string, unknown>) => string

/**
 * The figure a charge was made for, in the unit it was typed in. Paid and the receipt both take it from
 * here, so the paper never states another amount than the screen did.
 */
export function chargedFigure(charge: Charge, t: Translate): string {
  return charge.fiat !== null
    ? formatFiat(Number(charge.fiat.typed), charge.fiat.currency)
    : t('merchant.sats', { amount: formatSats(charge.sats) })
}

/** Milliseconds until the charge's invoice expires, never below 0. */
export function msLeft(charge: Charge, now: number): number {
  return Math.max(0, charge.expiresAt - now)
}

export function hasExpired(charge: Charge, now: number): boolean {
  return now >= charge.expiresAt
}

/**
 * The charges still worth watching, the newest MAX_WATCHED less those expired longer than
 * WATCH_AFTER_EXPIRY_MS ago. A payment that left just before an expiry can land after it, so a charge
 * stays watched for a while after the cashier made a new one.
 */
export function chargesToWatch(charges: readonly Charge[], now: number): Charge[] {
  return [...charges]
    .filter(charge => now - charge.expiresAt < WATCH_AFTER_EXPIRY_MS)
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-MAX_WATCHED)
}

/** Unix seconds of the oldest charge watched, the lower bound of a history read for them. */
export function watchedSince(charges: readonly Charge[]): number | null {
  if (charges.length === 0) {
    return null
  }
  return Math.floor(Math.min(...charges.map(charge => charge.createdAt)) / 1000)
}

/**
 * What a payment record says that bears on a charge. `invoice` is the BOLT11 of a Lightning record and
 * null for every other kind, `completed` is the record's own status. The hash and the time are the
 * receipt's alone: a record that lacks one still pays its charge, and the receipt leaves that line out.
 */
export type ChargeRecord = {
  direction: 'receive' | 'send'
  completed: boolean
  invoice: string | null
  amountSat: number
  paymentHash: string | null
  /** Unix seconds the payment was made at. */
  madeAt: number | null
}

/**
 * The charge a record pays, or null. Only a completed receive whose invoice is a watched charge's:
 * a pending receive of the same invoice already names it, and is not yet money, and a receive of any
 * other kind or invoice is somebody else's payment. BOLT11 is case-insensitive.
 */
export function chargePaidBy(charges: readonly Charge[], record: ChargeRecord): Charge | null {
  if (record.direction !== 'receive' || !record.completed || record.invoice === null) {
    return null
  }
  const invoice = record.invoice.toLowerCase()
  return charges.find(charge => charge.invoice.toLowerCase() === invoice) ?? null
}

/**
 * Whether the system keeps the person holding the phone inside the app: `pinned` and `locked` are
 * Android's app pinning and lock task, `guided` is iOS's Guided Access. `unknown` is a read in flight, one
 * that failed, and a binary that cannot tell.
 */
export type LockState = 'none' | 'pinned' | 'locked' | 'guided' | 'unknown'

/**
 * Whether the owner set up a printer that prints with no system screen. `reading` until the search
 * answers, so a slow one never sends a press to the phone's print screen.
 */
export type ClosedPrinter = 'reading' | 'none' | 'ready'

/** The buttons Paid draws. A `closed` print shows no system screen, and an `open` one is the phone's print screen. */
export type CounterOffers = { print: 'closed' | 'open' | null; send: boolean }

/**
 * The phone's print screen and its share sheet show the owner's apps, files and contacts to whoever holds
 * it, so both wait for the owner's switch and for a lock state read as `none`. Every other state shuts
 * them, `unknown` included: pinning and Guided Access say the holder stays in the app, and a read without
 * an answer says nothing. A printer set up by the owner needs neither.
 */
export function counterOffers(
  prefs: { phoneScreens: boolean },
  lock: LockState,
  printer: ClosedPrinter,
): CounterOffers {
  const open = prefs.phoneScreens && lock === 'none'
  if (printer === 'ready') {
    return { print: 'closed', send: open }
  }
  return { print: printer === 'none' && open ? 'open' : null, send: open }
}
