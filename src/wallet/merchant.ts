import { formatBtcTrim, formatSats, withUnit } from './amount'
import { pressAmountKey, stripZeros, type KeypadKey } from './amountEntry'
import { formatSmallFiat } from './assets'
import {
  fiatAffixes,
  fiatFractionSize,
  fiatToSats,
  formatFiat,
  localizeAmount,
  satsToFiat,
  type FiatCurrency,
} from './fiat'
import { priceIsOld } from './priceLine'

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

/** What the keypad types in: the display currency, sats or bitcoin. */
export type ChargeUnit = { kind: 'fiat'; currency: FiatCurrency } | { kind: 'sats' } | { kind: 'btc' }

const BTC_PLACES = 8

/** Decimal places the unit takes on the keypad: the currency's own, bitcoin's eight, none for sats. */
export function unitFraction(unit: ChargeUnit): number {
  if (unit.kind === 'btc') {
    return BTC_PLACES
  }
  return unit.kind === 'sats' ? 0 : fiatFractionSize(unit.currency)
}

/**
 * The typed amount after one key, by pressAmountKey's rules with the unit's own places, no integer past
 * MAX_INTEGER_DIGITS, and at a known rate nothing past MAX_CHARGE_SATS. A rate that moved can leave an
 * amount past that limit, so delete is never refused.
 */
export function pressKey(typed: string, key: KeypadKey, unit: ChargeUnit, rate: number | null): string {
  const next = pressAmountKey(typed, key, { places: unitFraction(unit), wholeDigits: MAX_INTEGER_DIGITS })
  if (key === 'del') {
    return next
  }
  const sats = typedSats(next, unit, rate)
  return sats !== null && sats > MAX_CHARGE_SATS ? typed : next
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
 * as it stands, with no margin, by the same rounding the rest of the app uses. Bitcoin needs no rate.
 */
export function typedSats(typed: string, unit: ChargeUnit, rate: number | null): number | null {
  const value = typedValue(typed)
  if (unit.kind === 'sats') {
    return Number.isSafeInteger(value) ? value : null
  }
  if (unit.kind === 'btc') {
    return Math.round(value * 10 ** BTC_PLACES)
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

/**
 * Why an amount on screen cannot be charged, for the line under it. A key that passes the limit is refused,
 * so an amount is over it by a switch of unit or by a rate that came after the digits. A zero is under the
 * least only where it stands for sats (`tooSmall`). Nothing typed, a zero that was typed and an amount
 * nothing converts have no reason to give.
 */
export function chargeRefusal(
  typed: string,
  unit: ChargeUnit,
  rate: number | null,
  tooSmall?: number,
): 'over' | 'under' | null {
  if (typed !== '' && tooSmall !== undefined) {
    return 'under'
  }
  const sats = typedSats(typed, unit, rate)
  if (sats === null || typedValue(typed) === 0) {
    return null
  }
  return sats > MAX_CHARGE_SATS ? 'over' : sats === 0 ? 'under' : null
}

/** MAX_CHARGE_SATS in the unit on screen, cut and never rounded up, so the figure typed as drawn is taken. */
export function mostCharged(unit: ChargeUnit, rate: number | null, t: Translate): string {
  if (unit.kind === 'fiat' && rate !== null) {
    return formatSmallFiat(satsToFiat(MAX_CHARGE_SATS, rate), unit.currency)
  }
  return unit.kind === 'btc'
    ? withUnit(localizeAmount(formatBtcTrim(MAX_CHARGE_SATS)), 'BTC')
    : t('receive.limitSats', { count: MAX_CHARGE_SATS, amount: formatSats(MAX_CHARGE_SATS) })
}

/** The least a charge takes in the unit on screen: the currency's smallest step, or one sat where that is worth none. */
export function leastCharged(unit: ChargeUnit, rate: number | null, t: Translate): string {
  if (unit.kind === 'fiat') {
    const step = 10 ** -unitFraction(unit)
    if (rate === null || fiatToSats(step, rate) > 0) {
      return formatFiat(step, unit.currency)
    }
  }
  return t('receive.limitSats', { count: 1, amount: formatSats(1) })
}

/**
 * The amount being typed, one object since its digits mean nothing without their unit. `unit` is the one
 * they are in and `picked` the one the person chose on the switch, null for none. `tooSmall` is the sats a
 * switch turned into a zero, since the currency writes nothing as small. Another switch converts them and
 * not the zero, and a key drops them.
 */
export type TypedCharge = {
  digits: string
  unit: ChargeUnit | null
  picked: ChargeUnit['kind'] | null
  tooSmall?: number
}

export const NOTHING_TYPED: TypedCharge = { digits: '', unit: null, picked: null }

/** The display currency and what is known of its price. `rate` is null both while it is read and when it is missing. */
export type ChargePrice = { currency: FiatCurrency; rate: number | null; missing: boolean }

/**
 * What is known of the currency's price. `reading` is before the first answer and `none` is a start with no
 * price, or a press that found none. `known` holds one, with the moment its read left. Once that is too old
 * it is `again` while the next read is out and `lapsed` after one that brought nothing. Those two keep
 * the unit on screen, so the digits typed in the currency stay and the next ones count in it.
 */
export type HeldRate =
  | { kind: 'reading' | 'none' | 'again' | 'lapsed' }
  | { kind: 'known'; value: number; readAt: number }

/**
 * The price once a read answers, null for none. The newest read wins whatever the order of the answers, and
 * one that brought nothing leaves a price that still counts.
 */
export function rateAfter(held: HeldRate, read: { value: number; readAt: number } | null, now: number): HeldRate {
  const kept = held.kind === 'known' && !priceIsOld(held.readAt, now) ? held : null
  if (kept !== null && (read === null || kept.readAt > read.readAt)) {
    return kept
  }
  if (read !== null) {
    return { kind: 'known', ...read }
  }
  return { kind: held.kind === 'reading' || held.kind === 'none' ? 'none' : 'lapsed' }
}

function sameUnit(a: ChargeUnit, b: ChargeUnit): boolean {
  return a.kind === b.kind && (a.kind !== 'fiat' || b.kind !== 'fiat' || a.currency === b.currency)
}

/**
 * The unit on screen: the one picked, else the one of the digits typed, else the currency. A currency whose
 * price is missing gives way to sats, but never while digits typed in it stand, since they are the sale being
 * rung up. So a price that lands late turns the screen to the currency only from nothing typed and nothing
 * picked, and it does so in the frame that draws it.
 */
export function unitOnScreen({ digits, unit, picked }: TypedCharge, { currency, missing }: ChargePrice): ChargeUnit {
  const kind = picked ?? unit?.kind ?? 'fiat'
  if (kind !== 'fiat') {
    return { kind }
  }
  const fiat: ChargeUnit = { kind, currency }
  const typedIn = digits !== '' && unit !== null && sameUnit(unit, fiat)
  return missing && !typedIn ? { kind: 'sats' } : fiat
}

/** The digits that count in the unit on screen, none for those of another unit, which are another amount there. */
export function digitsOnScreen(entry: TypedCharge, price: ChargePrice): string {
  return entry.unit !== null && sameUnit(entry.unit, unitOnScreen(entry, price)) ? entry.digits : ''
}

/**
 * The entry after one key. Digits typed over a picked currency that lost its price are sats, and drop the
 * pick, or the price coming back would take them away. The unit outlives its last digit, so a delete never
 * turns the screen to another one, except where the price is missing and the currency is still to come.
 */
export function typeKey(entry: TypedCharge, key: KeypadKey, price: ChargePrice): TypedCharge {
  const unit = unitOnScreen(entry, price)
  const digits = pressKey(digitsOnScreen(entry, price), key, unit, price.rate)
  return {
    digits,
    unit: digits === '' && price.missing ? null : unit,
    picked: entry.picked === unit.kind ? entry.picked : null,
  }
}

/**
 * The entry once a unit is picked, with the digits converted through sats. Nothing converts a currency with
 * no rate, so there they go. A conversion is never refused: it can pass the limit or the digits the keys
 * take, which chargeRefusal says and delete undoes.
 */
export function pickUnit(entry: TypedCharge, kind: ChargeUnit['kind'], price: ChargePrice): TypedCharge {
  const from = unitOnScreen(entry, price)
  const unit: ChargeUnit = kind === 'fiat' ? { kind, currency: price.currency } : { kind }
  const digits = digitsOnScreen(entry, price)
  const { tooSmall } = entry
  if (digits === '' || sameUnit(from, unit)) {
    return { digits, unit, picked: kind, ...(digits !== '' && tooSmall !== undefined && { tooSmall }) }
  }
  return { ...converted(tooSmall ?? typedSats(digits, from, price.rate), unit, price.rate), unit, picked: kind }
}

function converted(
  sats: number | null,
  to: ChargeUnit,
  rate: number | null,
): Pick<TypedCharge, 'digits' | 'tooSmall'> {
  if (sats === null) {
    return { digits: '' }
  }
  if (to.kind !== 'fiat') {
    return { digits: to.kind === 'btc' ? formatBtcTrim(sats) : String(sats) }
  }
  if (rate === null || rate <= 0) {
    return { digits: '' }
  }
  const digits = stripZeros(satsToFiat(sats, rate).toFixed(unitFraction(to)))
  return sats > 0 && Number(digits) === 0 ? { digits, tooSmall: sats } : { digits }
}

/** The entry with an amount put back as it was charged, in its own unit whatever was picked. */
export function putBack({ picked }: TypedCharge, digits: string, unit: ChargeUnit): TypedCharge {
  return { digits, unit, picked: picked && unit.kind }
}

/** The entry of the next sale: nothing typed, in the unit picked for this one. */
export function nextSale({ picked }: TypedCharge): TypedCharge {
  return { ...NOTHING_TYPED, picked }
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

/** The same figure with its currency or unit apart, for a screen that draws it muted beside the digits. */
export function chargedParts(
  { sats, fiat }: { sats: number; fiat: Pick<NonNullable<Charge['fiat']>, 'typed' | 'currency'> | null },
  t: Translate,
): { figure: string; money: { before: string; after: string } | null; unit: string } {
  const unit = t('common.sats')
  if (fiat === null) {
    return { figure: formatSats(sats), money: null, unit }
  }
  const money = fiatAffixes(fiat.currency)
  const whole = formatFiat(Number(fiat.typed), fiat.currency)
  return { figure: whole.slice(money.before.length, whole.length - money.after.length), money, unit }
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
 * null for every other kind, `completed` is the record's own status. The hash, the preimage and the time
 * are the receipt's alone: a record that lacks one still pays its charge, and the receipt leaves that line
 * out.
 */
export type ChargeRecord = {
  direction: 'receive' | 'send'
  completed: boolean
  invoice: string | null
  amountSat: number
  paymentHash: string | null
  /** Null until the record is completed. The SDK's pending record already carries one. */
  preimage: string | null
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
