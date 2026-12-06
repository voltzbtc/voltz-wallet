import { satsToFiat } from './fiat'
import { knownToken } from './tokens'

// The rules of street protection, kept free of storage, the SDK and React so each one is tested on its
// own. Above a limit the person picks, whatever leaves the wallets on this phone asks for the biometric,
// never the PIN, so a phone taken unlocked from someone whose PIN was watched cannot be emptied.
// streetGuard.ts keeps the state and is the only caller that decides.

// The limit is a sum over this much time, so splitting a send does not get under it.
export const WINDOW_MS = 24 * 60 * 60_000

// How long a raise of the limit, or turning the protection off, waits before it can be applied.
export const LOOSEN_WAIT_MS = 24 * 60 * 60_000

// The limit offered when the protection is turned on, in US dollars, shown in the display currency.
export const SUGGESTED_LIMIT_USD = 100

// Fiat per 1 BTC by currency code, as the SDK's rates give them.
export type Rates = Readonly<Record<string, number>>

export type Limit = { currency: string; amount: number }

// What one send takes out of the wallet, fee included, in the unit the SDK quoted: sats, or a token's
// base units, never a formatted amount.
export type Spend =
  | { kind: 'sats'; sats: number }
  | { kind: 'token'; tokenIdentifier: string; baseUnits: number }

// The boot clock and the identity of its boot, as relock.ts reads them.
export type BootClock = { ms: number; boot: string }

// A point on the boot clock, kept with the boot it was read in.
export type BootStamp = { boot: string; at: number }

function wholeNonNegative(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0
}

// What a spend is worth in `currency`, or null when that cannot be known: no rate for the currency, a
// token the app does not know by identifier, a token with no peg, a peg whose rate is missing, or an
// amount that is not a whole count of units. Unknown is never zero, since the caller asks for the
// biometric on it.
export function spendValue(spend: Spend, currency: string, rates: Rates): number | null {
  if (spend.kind === 'sats') {
    const rate = rates[currency]
    if (!wholeNonNegative(spend.sats) || !(rate > 0)) {
      return null
    }
    return satsToFiat(spend.sats, rate)
  }
  const token = knownToken(spend.tokenIdentifier)
  if (!token?.fiatId || !wholeNonNegative(spend.baseUnits)) {
    return null
  }
  const amount = spend.baseUnits / 10 ** token.decimals
  if (token.fiatId === currency) {
    return amount
  }
  const pegRate = rates[token.fiatId]
  const rate = rates[currency]
  if (!(pegRate > 0) || !(rate > 0)) {
    return null
  }
  return amount * (rate / pegRate)
}

// SUGGESTED_LIMIT_USD in `currency`, cut to two significant digits so the field shows a round figure
// (540 in reais, 92 in euros, 15 000 in yen), or null without the two rates that cross dollars into it.
export function suggestedLimit(currency: string, rates: Rates): number | null {
  const usd = rates.USD
  const rate = rates[currency]
  if (!(usd > 0) || !(rate > 0)) {
    return null
  }
  const value = SUGGESTED_LIMIT_USD * (rate / usd)
  const step = 10 ** (Math.floor(Math.log10(value)) - 1)
  return Math.round(value / step) * step
}

// The least time that can have passed since `stamp`, read on the boot clock alone, which counts sleep
// and which nothing can set. In the stamp's own boot it is the clock's difference. A stamp from another
// boot is older than the whole of this one, so at least `clock.ms`. Only two named boots that differ are
// two boots: a name missing on either side (a read of it that failed) says nothing, and then a stamp at or
// behind the clock reads as this boot's, which can only understate its age, while one ahead of the clock
// can only be from an earlier boot. A stamp ahead of the clock in its own named boot is nothing a clock
// can explain, so it counts as just made. The wall clock is never read: setting it must not age anything.
export function leastElapsed(stamp: BootStamp, clock: BootClock): { ms: number; otherBoot: boolean } {
  const bothNamed = stamp.boot !== '' && clock.boot !== ''
  if (bothNamed && stamp.boot !== clock.boot) {
    return { ms: clock.ms, otherBoot: true }
  }
  if (clock.ms < stamp.at) {
    return bothNamed ? { ms: 0, otherBoot: false } : { ms: clock.ms, otherBoot: true }
  }
  return { ms: clock.ms - stamp.at, otherBoot: false }
}

// A send this phone made while the protection was on, stamped on the boot clock before it went out.
export type LedgerEntry = BootStamp & { spend: Spend }

// The entries that may still be inside the window. One is dropped only once it is certainly older than
// the window, so a restart or a moved wall clock never takes a send out of the sum early.
export function ledgerInWindow(entries: readonly LedgerEntry[], clock: BootClock): LedgerEntry[] {
  return entries.filter(entry => leastElapsed(entry, clock).ms < WINDOW_MS)
}

// Whether a ledger that could not be read before `blind` still hides sends inside the window.
export function blindInWindow(blind: BootStamp | undefined, clock: BootClock): boolean {
  return blind !== undefined && leastElapsed(blind, clock).ms < WINDOW_MS
}

// A send the wallet's history lists, with `spend` null when the record does not say how much left in a
// unit this module reads (a token payment without its metadata).
export type OutgoingRecord = {
  timestampSec: number
  status: 'complete' | 'pending' | 'failed'
  spend: Spend | null
}

// A read of the history lists the newest sends first and says whether it reached past the window or
// the end of the list. A page full of sends inside the window has not said what came before them.
export type HistoryRead = { records: readonly OutgoingRecord[]; reachedPastWindow: boolean }

// The sends of the window that the history lists, or null when the read cannot say. The history's
// timestamps come from the wall clock, so this part only adds sends made with the same wallet on another
// device; the ledger holds the sends of this phone on the boot clock.
export function historyInWindow(read: HistoryRead, nowMs: number): Spend[] | null {
  const from = nowMs - WINDOW_MS
  const spends: Spend[] = []
  for (const record of read.records) {
    if (!Number.isFinite(record.timestampSec)) {
      return null
    }
    if (record.timestampSec * 1000 < from || record.status === 'failed') {
      continue
    }
    if (record.spend === null) {
      return null
    }
    spends.push(record.spend)
  }
  const oldest = read.records[read.records.length - 1]
  const reached = read.reachedPastWindow || (oldest !== undefined && oldest.timestampSec * 1000 < from)
  return reached ? spends : null
}

// What the spends are worth together in `currency`, or null when any one is unknown.
export function totalValue(spends: readonly Spend[], currency: string, rates: Rates): number | null {
  let total = 0
  for (const spend of spends) {
    const value = spendValue(spend, currency, rates)
    if (value === null) {
      return null
    }
    total += value
  }
  return total
}

// What left in the window, or null when it cannot be known. The ledger counts every wallet on this
// phone on a clock nobody can move; the history counts the active wallet on any device. Each covers a
// send the other can miss, and both count a send this phone made with the active wallet, so the larger
// of the two is taken, never their sum.
export function sentInWindow(
  ledger: readonly Spend[] | null,
  history: readonly Spend[] | null,
  currency: string,
  rates: Rates,
): number | null {
  if (ledger === null || history === null) {
    return null
  }
  const fromLedger = totalValue(ledger, currency, rates)
  const fromHistory = totalValue(history, currency, rates)
  if (fromLedger === null || fromHistory === null) {
    return null
  }
  return Math.max(fromLedger, fromHistory)
}

// Why a send asks for the biometric: it takes the sum past the limit, its value or the sum cannot be
// known, the protection's state cannot be read, or it moves everything (the emergency exit).
export type AskReason = 'over' | 'unknown' | 'unreadable' | 'everything'

export type Decision = { ask: false } | { ask: true; reason: AskReason }

// A fraction of a cent in floating point never takes a send over the limit.
const EPSILON = 1e-9

export function decide(input: { limit: Limit; value: number | null; sent: number | null }): Decision {
  if (input.value === null || input.sent === null) {
    return { ask: true, reason: 'unknown' }
  }
  if (input.sent + input.value > input.limit.amount + EPSILON) {
    return { ask: true, reason: 'over' }
  }
  return { ask: false }
}

// Whether `next` asks for no wait: the same currency and no more than `current`. Any other currency is
// taken as a raise, since the rate that would compare them moves.
export function tightens(current: Limit, next: Limit): boolean {
  return next.currency === current.currency && next.amount <= current.amount
}

export type WaitPhase =
  // `restarted` when the phone restarted since the request, which counts the wait from that restart.
  | { phase: 'running'; leftMs: number; restarted: boolean }
  | { phase: 'ready' }

export function waitPhase(requested: BootStamp, clock: BootClock): WaitPhase {
  const { ms, otherBoot } = leastElapsed(requested, clock)
  if (ms >= LOOSEN_WAIT_MS) {
    return { phase: 'ready' }
  }
  return { phase: 'running', leftMs: LOOSEN_WAIT_MS - ms, restarted: otherBoot }
}

// A limit as typed: digits with at most one `decimal` mark and no more than `fraction` decimals, read
// as a number, or null for anything else. Group separators are refused rather than guessed, since the
// same mark groups in one language and divides in another.
export function parseLimitInput(text: string, decimal: string, fraction: number): number | null {
  const trimmed = text.trim()
  const [whole, part, extra] = trimmed.split(decimal)
  if (extra !== undefined || !/^\d+$/.test(whole ?? '') || (part !== undefined && !/^\d+$/.test(part))) {
    return null
  }
  if (part !== undefined && part.length > fraction) {
    return null
  }
  const value = Number(part === undefined ? whole : `${whole}.${part}`)
  return Number.isFinite(value) ? value : null
}

// A limit as the field shows it: no grouping, the language's decimal mark, and no trailing zeros, so
// the text reads back through parseLimitInput as the same amount.
export function limitInputText(amount: number, decimal: string, fraction: number): string {
  const fixed = amount.toFixed(fraction)
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed
  return trimmed.replace('.', decimal)
}
