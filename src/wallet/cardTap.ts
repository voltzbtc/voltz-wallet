import { answerWithin } from './answerWithin'
import { CardNotPayable, CardRefused } from './errors'
import type { NfcRead } from './nfc'
import { paymentInput } from './paymentInput'
import type { SparkCardRequest } from './spark'

/**
 * A Lightning card touched to a charge, apart from React and the SDK. It holds which texts are a card,
 * which hosts may be asked, the one request that hands a card's server the charge's invoice, and the
 * rules by which a tap of a card takes an answer.
 *
 * The card's server is a host the card's writer chose, and it pays whatever invoice it is sent (LUD-03).
 * Its OK says it accepted the invoice, and its ERROR does not prove that it will not pay, since a server
 * can answer ERROR for a payment still in flight. So neither decides a charge. Paid comes only from the
 * receive of the charge's own invoice (merchant.ts, chargePaidBy), and one code goes to one card's server.
 *
 * Nothing here may log. The card's URL and its `k1` let whoever holds them ask the card's server for
 * money, and the reason is a stranger's text.
 */

/** The code on screen at the instant it is asked for. Null stands for a screen with no code up. */
export type CodeNow = {
  /** The screen's own number for the code, never shared by two codes of one mount. */
  seq: number
  invoice: string
  sats: number
  expired: boolean
  /** Whether the exit PIN is over the code. */
  covered: boolean
}

export type TapStep =
  | 'scanning'
  | 'reading'
  | 'refused'
  | 'outOfRange'
  | 'noAnswer'
  | 'cannotPay'
  | 'notRead'
  | 'sent'
  | 'accepted'
  | 'unknown'
  | 'declined'

export type CardLink = {
  /** The card's text as the SDK's parse reads it. */
  input: string
  /** The URL the SDK fetches for it, which is what the host is judged on. */
  url: string
}

/**
 * One touch of a card, with the code it was made for. Each later step is a new object, so an answer
 * asked for by an earlier step names a tap that is no longer the current one.
 */
export type Tap = {
  id: number
  seq: number
  invoice: string
  sats: number
  /** Null until an iPhone read lands, and for a card that is not a payment card. */
  link: CardLink | null
  step: TapStep
  /** On `refused` only, the time before which the same card held still is not read again. */
  restUntil?: number
  /** What the card's server said, cleaned, on `refused` and `declined`. */
  reason?: string
  /** On `outOfRange`, the limit in sats, over the tap's `sats` for a minimum and under it for a maximum. */
  amount?: number
}

/** A press that takes the code off the screen, kept with the code it was asked for. */
export type LeaveAsked = { press: 'cancel' | 'again' | 'exit'; seq: number; invoice: string }

/** What an iPhone read of a card came to, a read that threw included. */
export type CardRead = NfcRead | { kind: 'timedOut' } | { kind: 'failed' }

export type CardAnswer =
  | { kind: 'accepted' }
  | { kind: 'declined'; reason?: string }
  | { kind: 'unknown' }

export type TapAnswer =
  | { kind: 'read'; read: CardRead }
  | { kind: 'parsed'; request: SparkCardRequest }
  | { kind: 'parseFailed'; error: unknown }
  | { kind: 'answered'; answer: CardAnswer }

export type CardCallback = { callback: string; k1: string; invoice: string }

/** The tap after an answer, with the one thing to ask next, or 'drop' for an answer nobody waits for. */
export type TapOutcome =
  | 'drop'
  | { tap: Tap | null; parse?: undefined; send?: undefined }
  | { tap: Tap; parse: string; send?: undefined }
  | { tap: Tap; parse?: undefined; send: CardCallback }

const CARD_SCHEME = /^lnurlw:(?:\/\/)?/i

// React Native's URL takes a host from almost any text, so the whole URL is matched here. A fragment is
// left out, since the parameters added after one would never reach the server.
const CARD_URL =
  // eslint-disable-next-line no-control-regex
  /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d{1,5})?(?:\/[^\s\u0000-\u001f\u007f-\u009f\\@?#]*)?(?:\?[^\s\u0000-\u001f\u007f-\u009f\\@#]*)?$/
// A URL parser reads a host whose last label is a number as an IPv4 address, hex and short forms included.
const IP_HOST = /\.(?:\d+|0x[0-9a-f]*)$/
const LOCAL_HOST = /(?:^|\.)(?:localhost|local|internal|home\.arpa|onion)$/

/** The host of a URL a card may name, or null for one the app does not ask. */
export function acceptedHost(url: string): string | null {
  const host = CARD_URL.exec(url)?.[1]
  return host === undefined || IP_HOST.test(host) || LOCAL_HOST.test(host) ? null : host
}

/**
 * The link of a payment card, or null for any other text. An address, an invoice and a web link are not
 * cards, and asking about one would make the shop's phone call a host the customer picked.
 */
export function cardLink(text: string): CardLink | null {
  const bare = paymentInput(text)
  const scheme = CARD_SCHEME.exec(bare)?.[0]
  if (scheme === undefined) {
    return null
  }
  // A host reads the same in any case and the app's checks take it in lower, while the path keeps its own.
  const rest = bare.slice(scheme.length).replace(/^[A-Za-z0-9.-]+/, host => host.toLowerCase())
  const url = `https://${rest}`
  return acceptedHost(url) === null ? null : { input: `lnurlw://${rest}`, url }
}

const K1 = /^[\x20-\x7e]{1,128}$/

/**
 * Where the invoice may go, or null when it may go nowhere. The answer has to come from the host the
 * card's own URL names, and the callback has to stay on it, or a card could send the shop's phone to
 * any host.
 */
export function callbackFor(
  request: SparkCardRequest,
  cardUrl: string,
): { callback: string; k1: string } | null {
  const host = acceptedHost(cardUrl)
  if (
    host === null ||
    acceptedHost(request.url) !== host ||
    acceptedHost(request.callback) !== host ||
    !K1.test(request.k1)
  ) {
    return null
  }
  return { callback: request.callback, k1: request.k1 }
}

/** The callback with its two parameters, after whatever query it already has (LUD-03). */
export function callbackUrl({ callback, k1, invoice }: CardCallback): string {
  const joint = callback.includes('?') ? '&' : '?'
  return `${callback}${joint}k1=${encodeURIComponent(k1)}&pr=${encodeURIComponent(invoice)}`
}

const MAX_REASON_CHARS = 80
const FIRST_CHARS = new RegExp(`^.{0,${MAX_REASON_CHARS}}`, 'u')
// Every control but those `\s` folds, the marks that reorder text, which could draw the server's words over
// the app's, and the marks with no width. The two joiners stay, since Persian and Hindi are written with them.
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

/** A server's reason fit to be quoted on one line, or undefined when it gave none. */
export function cleanReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string') {
    return undefined
  }
  const line = reason.replace(UNSEEN, '').replace(/\s+/g, ' ').trim()
  return FIRST_CHARS.exec(line)?.[0].trimEnd() || undefined
}

const MAX_ANSWER_CHARS = 16 * 1024
const UNKNOWN: CardAnswer = { kind: 'unknown' }

function parsedObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

// A client error can carry the server's own refusal. A timeout, a rate limit and a server error are
// passing failures, whatever body comes with them.
const speaksForServer = (status: number): boolean =>
  (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 408 && status !== 429)

/** What a card's server answered to the invoice. Anything but its own plain OK or ERROR is unknown. */
export function cardAnswer(status: number, body: string): CardAnswer {
  const said = body.length > MAX_ANSWER_CHARS ? null : parsedObject(body)
  if (said?.status === 'OK' && status === 200) {
    return { kind: 'accepted' }
  }
  if (said?.status === 'ERROR' && speaksForServer(status)) {
    return { kind: 'declined', reason: cleanReason(said.reason) }
  }
  return UNKNOWN
}

/** How long a card's server is waited for. One that pays later is still found by the invoice's receive. */
export const CARD_ANSWER_WAIT_MS = 30_000

async function askCard(send: CardCallback, signal: AbortSignal): Promise<CardAnswer> {
  try {
    const response = await fetch(callbackUrl(send), { method: 'GET', credentials: 'omit', signal })
    return cardAnswer(response.status, await response.text())
  } catch {
    return UNKNOWN
  }
}

/**
 * Sends the charge's invoice to the card's server, the only request that carries it. It never rejects,
 * because once it starts the server may hold the invoice, and every way it can end has to say so.
 */
export async function sendChargeToCard(send: CardCallback): Promise<CardAnswer> {
  const controller = new AbortController()
  const answer = await answerWithin(askCard(send, controller.signal), CARD_ANSWER_WAIT_MS)
  if (answer === null) {
    controller.abort()
    return UNKNOWN
  }
  return answer
}

/** The steps at which a card's server has, or may have, the code's invoice. No step leads out of them. */
export const HANDED_OUT: ReadonlySet<TapStep> = new Set(['sent', 'accepted', 'unknown', 'declined'])

/** The steps of a tap that ended before the invoice left the phone, so its server can pay nothing. */
export const OPEN_ENDINGS: ReadonlySet<TapStep> = new Set([
  'refused',
  'outOfRange',
  'noAnswer',
  'cannotPay',
  'notRead',
])

/** Whether a tap was made for the code on screen. A tap of a code that left it is nobody's. */
export function isTapOf(tap: Tap, code: CodeNow): boolean {
  return tap.seq === code.seq && tap.invoice === code.invoice
}

/** Whether a card touched now may start a tap. */
export function letsIn(current: Tap | null, code: CodeNow | null, now: number): boolean {
  if (code === null || code.expired || code.covered) {
    return false
  }
  if (current === null || !isTapOf(current, code)) {
    return true
  }
  return OPEN_ENDINGS.has(current.step) && now >= (current.restUntil ?? 0)
}

/** How long a card that cannot pay, or was refused, rests on Android, so one held there is not read again at once. */
export const REFUSED_REST_MS = 2_500

const ASKED_AT: Record<TapAnswer['kind'], TapStep> = {
  read: 'scanning',
  parsed: 'reading',
  parseFailed: 'reading',
  answered: 'sent',
}

/**
 * What an answer does to the tap that asked for it. `from` is that tap as it was when it asked, and
 * `current` and `code` are what is there now. An answer counts only while its tap is still the current
 * one and its code is still on screen, or a card touched for one sale could pay the next one's code.
 *
 * Before the invoice leaves the phone, a code that expired or went under the exit PIN ends the tap with
 * nothing sent. After it, the answer is what that server said about this code and is kept whatever else
 * holds. `restUntil` is when a card its server refuses may be read again.
 */
export function cardStep(
  current: Tap | null,
  from: Tap,
  answer: TapAnswer,
  code: CodeNow | null,
  restUntil: number,
): TapOutcome {
  if (current !== from) {
    return 'drop'
  }
  if (code === null || !isTapOf(from, code)) {
    return 'drop'
  }
  if (ASKED_AT[answer.kind] !== from.step) {
    return 'drop'
  }
  if (answer.kind === 'answered') {
    return { tap: answered(from, answer.answer) }
  }
  if (code.expired || code.covered) {
    return { tap: null }
  }
  switch (answer.kind) {
    case 'read':
      return afterRead(from, answer.read)
    case 'parsed':
      return afterParse(from, answer.request)
    case 'parseFailed':
      return { tap: afterFailedParse(from, answer.error, restUntil) }
  }
}

function afterRead(from: Tap, read: CardRead): TapOutcome {
  switch (read.kind) {
    case 'address': {
      const link = cardLink(read.value)
      return link === null
        ? { tap: { ...from, step: 'cannotPay' } }
        : { tap: { ...from, link, step: 'reading' }, parse: link.input }
    }
    case 'noAddress':
      return { tap: { ...from, step: 'cannotPay' } }
    case 'cancelled':
    case 'timedOut':
      return { tap: null }
    case 'busy':
    case 'failed':
      return { tap: { ...from, step: 'notRead' } }
  }
}

// The invoice sent is the one the tap was made with and never one read from the screen at this point.
function afterParse(from: Tap, request: SparkCardRequest): TapOutcome {
  const target = from.link === null ? null : callbackFor(request, from.link.url)
  if (target === null) {
    return { tap: { ...from, step: 'cannotPay' } }
  }
  const msat = BigInt(from.sats) * 1000n
  if (msat < request.minMsat) {
    return { tap: { ...from, step: 'outOfRange', amount: Number((request.minMsat + 999n) / 1000n) } }
  }
  if (msat > request.maxMsat) {
    return { tap: { ...from, step: 'outOfRange', amount: Number(request.maxMsat / 1000n) } }
  }
  return {
    tap: { ...from, step: 'sent' },
    send: { callback: target.callback, k1: target.k1, invoice: from.invoice },
  }
}

function afterFailedParse(from: Tap, error: unknown, restUntil: number): Tap {
  if (error instanceof CardRefused) {
    return { ...from, step: 'refused', restUntil, reason: cleanReason(error.reason) }
  }
  return { ...from, step: error instanceof CardNotPayable ? 'cannotPay' : 'noAnswer' }
}

function answered(from: Tap, answer: CardAnswer): Tap {
  return answer.kind === 'declined'
    ? { ...from, step: 'declined', reason: answer.reason }
    : { ...from, step: answer.kind }
}
