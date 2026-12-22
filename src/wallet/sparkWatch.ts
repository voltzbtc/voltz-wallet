import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import { getBreezLnurlDomain, getSparkReaderPubkey } from '../config'
import { answerWithin } from './answerWithin'
import { deletionHolds, noteGatewayDeleted } from './deletionMark'
import { ReaderHeldByExit, ReaderTaken } from './errors'
import { sparkReadReader, sparkReaderHeldByExit, sparkSetVoltzReader, type SparkReaderState } from './spark'
import { TEMPLATE_SEPARATOR, isValidTemplate, type PushPlatform, type TemplateRenderer } from './push'
import { signedSecond, withinStep } from './pushTurn'
import type { IdentitySigner } from './identitySigner'

// The notice that Spark money arrived while the app was closed (docs/spark-notice.md). The wallet names
// the Voltz reader at the operators, on its owner's word, and registers this phone with the gateway; a
// watcher that holds only the reader's key sees the arrival and the gateway sends the push. Turning it off
// removes the reader and asks the gateway to forget the wallet's rows. This module is the one writer of
// the pending-off marker and of the queue of forgets the gateway is still owed.

// The statement the wallet's identity key signs for each request, in its own namespace, since the SDK
// refuses to sign `breez-lnurl:` (trap 37). The gateway rebuilds it byte for byte.
export const WATCH_VERSION = 'voltz-spark-watch:v1'

export function watchStatement(
  domain: string,
  pubkey: string,
  reader: string,
  platform: PushPlatform,
  token: string,
  locale: string,
  titles: string,
  bodies: string,
  timestamp: number,
): string {
  return [WATCH_VERSION, 'watch', domain, pubkey, reader, platform, token, locale, titles, bodies, String(timestamp)].join(
    '\n',
  )
}

export function forgetStatement(domain: string, pubkey: string, timestamp: number): string {
  return [WATCH_VERSION, 'forget', domain, pubkey, String(timestamp)].join('\n')
}

// Whether this build carries the notice at all: a reader key and the domain whose gateway sends pushes.
export function sparkNoticeAvailable(): boolean {
  return getSparkReaderPubkey() !== null && Boolean(getBreezLnurlDomain())
}

// --- Wording -----------------------------------------------------------------------------------------

// The three notices, in the order the gateway reads them by position: bitcoin with an amount the watcher
// verified, bitcoin without one, and a token. The gateway picks the second whenever the amount was not
// proven, so a phone always has a wording for what arrived.
export const WATCH_EVENTS = ['sparkReceived', 'sparkReceivedPlain', 'tokenReceived'] as const

type WatchEvent = (typeof WATCH_EVENTS)[number]
type Side = 'Title' | 'Body'

const AMOUNT = '{amount}'
const TOKEN = '{token}'
const FALLBACK_LOCALE = 'en-US'

type Rule = { amount: boolean; token: boolean }

// A body states the amount unless the set is plain or the notice is the unproven one, and a title never
// does. `{token}` belongs only to the token notice, and a plain set names no token either, since a decoy
// wallet never received it.
function ruleFor(event: WatchEvent, side: Side, plain: boolean): Rule {
  return {
    amount: side === 'Body' && !plain && event !== 'sparkReceivedPlain',
    token: event === 'tokenReceived' && !plain,
  }
}

function keyFor(event: WatchEvent, side: Side, plain: boolean): string {
  // The unproven notice is the bitcoin notice's plain twin in every set.
  const unproven = event === 'sparkReceivedPlain'
  const base = unproven ? 'sparkReceived' : event
  const key = `push.${base}${side}`
  if (!plain && !unproven) {
    return key
  }
  // The bitcoin title has no marker to drop, so its plain twin reuses it.
  return base === 'sparkReceived' && side === 'Title' ? key : `${key}Plain`
}

// Anything the gateway reads as a marker, by its own pattern. It fills only `{amount}` and `{token}` and
// refuses any other, which a translation can bring in (`{montant}`), so such a part falls back to English.
const MARKER = /\{[^{}\s]*\}/g

function obeys(text: string, rule: Rule): boolean {
  return (
    isValidTemplate(text) &&
    (text.match(MARKER) ?? []).every(marker => marker === AMOUNT || marker === TOKEN) &&
    text.includes(AMOUNT) === rule.amount &&
    (rule.token || !text.includes(TOKEN))
  )
}

/**
 * The wording of the three notices, rendered now because the gateway sends them while the app is closed. A
 * part that breaks its rule falls back to English, and null when even English breaks one. While a decoy PIN
 * exists (`plain`), no part states an amount or names a token.
 */
export function sparkWatchTemplates(
  locale: string,
  render: TemplateRenderer,
  plain: boolean,
): { titles: string; bodies: string } | null {
  const part = (event: WatchEvent, side: Side): string | null => {
    const rule = ruleFor(event, side, plain)
    const key = keyFor(event, side, plain)
    const rendered = render(key, locale)
    if (obeys(rendered, rule)) {
      return rendered
    }
    const english = render(key, FALLBACK_LOCALE)
    return obeys(english, rule) ? english : null
  }
  const titles = WATCH_EVENTS.map(event => part(event, 'Title'))
  const bodies = WATCH_EVENTS.map(event => part(event, 'Body'))
  if ([...titles, ...bodies].some(text => text === null)) {
    return null
  }
  return { titles: titles.join(TEMPLATE_SEPARATOR), bodies: bodies.join(TEMPLATE_SEPARATOR) }
}

// --- Registration ------------------------------------------------------------------------------------

export type WatchDeps = {
  gatewayUrl: string
  domain: string
  platform: PushPlatform
  token: string
  signer: IdentitySigner
  locale: string
  render: TemplateRenderer
  plain: boolean
  now?: () => number
  request?: typeof fetch
}

async function refusalCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.json()) as { error?: unknown } | null
    return typeof body?.error === 'string' ? body.error : undefined
  } catch {
    return undefined
  }
}

/**
 * Tells the gateway to send this phone the wallet's Spark notices. Called only once the operators said the
 * wallet names the Voltz reader. Answers false only for a build without the reader or a wallet held by a
 * deletion; throws when the gateway did not take it, and the next connect tries again.
 *
 * Sent on every call, never skipped as unchanged. The gateway drops this phone's row on paths the process
 * never hears of (a turn-off on another phone and the watcher's withdrawal after it, the cascade when this
 * phone's push row goes, a data erase), and only a new registration brings it back. A refresh of a live
 * row keeps its opt-in time, so sending again moves no arrival out of the window.
 */
export async function registerSparkWatch(deps: WatchDeps): Promise<boolean> {
  const reader = getSparkReaderPubkey()
  if (!reader) {
    return false
  }
  const pubkey = deps.signer.pubkey
  if (await deletionHolds({ pubkey })) {
    return false
  }
  const text = sparkWatchTemplates(deps.locale, deps.render, deps.plain)
  if (!text) {
    throw new Error('spark notices could not be worded')
  }
  const fields = { pubkey, reader, platform: deps.platform, token: deps.token, locale: deps.locale, ...text }
  // Past the last second the process signed (pushTurn.ts), so it lands after the device registration it
  // rides on and after every forget queued before it.
  const timestamp = signedSecond(await signedAfterForgets(pubkey, Math.floor((deps.now ?? Date.now)() / 1000)))
  const signature = await withinStep(
    deps.signer.sign(
      watchStatement(deps.domain, pubkey, reader, deps.platform, deps.token, deps.locale, text.titles, text.bodies, timestamp),
    ),
    'the watch signature',
  )
  const response = await withinStep(
    (deps.request ?? fetch)(`${deps.gatewayUrl.replace(/\/+$/, '')}/api/spark/watch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...fields, signature, timestamp }),
    }),
    'the watch registration',
  )
  if (response.status !== 200) {
    // The body is read inside the registration turn, so it is bounded as the request is.
    const code = response.status === 409 ? await withinStep(refusalCode(response), 'the watch refusal') : undefined
    if (code === 'deleted') {
      noteGatewayDeleted({ pubkey })
    }
    throw new Error(`spark watch registration failed with ${response.status}${code ? ` ${code}` : ''}`)
  }
  return true
}

// A forget removes every row signed at or before its own second, so a turn-on in the same second as a
// turn-off whose forget is still queued signs one second after it. A queue that cannot be read sends no
// forget, so none of it can remove this registration.
async function signedAfterForgets(pubkey: string, now: number): Promise<number> {
  const queued = await loadWatchForgets().catch((): WatchForget[] => [])
  return queued.filter(entry => entry.pubkey === pubkey).reduce((at, entry) => Math.max(at, entry.timestamp + 1), now)
}

// --- Device records ------------------------------------------------------------------------------------

// Both records outlive the wallet's words, its removal from this phone and the Forgot PIN erase, which
// clears named services only: a turn-off that has not finished is finished by the next connect of that
// key, here or after the wallet is restored, and a forget goes whenever the network allows.
const OFF_SERVICE = 'com.voltz.wallet.sparkwatch.off'
const FORGET_SERVICE = 'com.voltz.wallet.sparkwatch.forget'

const PUBKEY = /^0[23][0-9a-f]{64}$/

// One turn for every read and write of both records, so a turn-off and a connect never interleave.
let queue: Promise<unknown> = Promise.resolve()

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work)
  queue = run.catch(() => undefined)
  return run
}

// Throws when the entry does not parse: writing over it would drop a turn-off or a forget still owed.
async function readList<T>(service: string, valid: (value: unknown) => value is T): Promise<T[]> {
  const creds = await Keychain.getGenericPassword({ service })
  if (!creds) {
    return []
  }
  let value: unknown
  try {
    value = JSON.parse(creds.password)
  } catch {
    throw new Error(`${service} does not parse`)
  }
  if (!Array.isArray(value) || !value.every(valid)) {
    throw new Error(`${service} does not parse`)
  }
  return value
}

async function writeList(service: string, entries: unknown[]): Promise<void> {
  if (entries.length === 0) {
    await Keychain.resetGenericPassword({ service })
    return
  }
  await Keychain.setGenericPassword('sparkwatch', JSON.stringify(entries), {
    service,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
}

const isPubkey = (value: unknown): value is string => typeof value === 'string' && PUBKEY.test(value)

/** Whether a turn-off of this key has not yet been seen to finish. Throws when the record cannot be read. */
export function turningOff(pubkey: string): Promise<boolean> {
  return inTurn(async () => (await readList(OFF_SERVICE, isPubkey)).includes(pubkey))
}

function markTurningOff(pubkey: string): Promise<void> {
  return inTurn(async () => {
    const held = await readList(OFF_SERVICE, isPubkey)
    if (!held.includes(pubkey)) {
      await writeList(OFF_SERVICE, [...held, pubkey])
    }
  })
}

function clearTurningOff(pubkey: string): Promise<void> {
  return inTurn(async () => {
    const held = await readList(OFF_SERVICE, isPubkey)
    if (held.includes(pubkey)) {
      await writeList(
        OFF_SERVICE,
        held.filter(key => key !== pubkey),
      )
    }
  })
}

// A forget signed when the notice was turned off. It removes only rows signed at or before its own time,
// so one sent days later never takes away a turn-on that came after it.
export type WatchForget = { pubkey: string; domain: string; signature: string; timestamp: number }

function isForget(value: unknown): value is WatchForget {
  const e = (value ?? {}) as Record<string, unknown>
  return (
    isPubkey(e.pubkey) &&
    typeof e.domain === 'string' &&
    e.domain.length > 0 &&
    typeof e.signature === 'string' &&
    /^[0-9a-f]+$/i.test(e.signature) &&
    typeof e.timestamp === 'number' &&
    Number.isInteger(e.timestamp)
  )
}

const sameForget = (a: WatchForget, b: WatchForget): boolean =>
  a.pubkey === b.pubkey && a.domain === b.domain && a.timestamp === b.timestamp

export function loadWatchForgets(): Promise<WatchForget[]> {
  return inTurn(() => readList(FORGET_SERVICE, isForget))
}

function queueWatchForget(entry: WatchForget): Promise<void> {
  return inTurn(async () => {
    const held = await readList(FORGET_SERVICE, isForget)
    await writeList(FORGET_SERVICE, [...held.filter(other => !sameForget(other, entry)), entry])
  })
}

function settleWatchForget(entry: WatchForget): Promise<void> {
  return inTurn(async () => {
    const held = await readList(FORGET_SERVICE, isForget)
    if (held.some(other => sameForget(other, entry))) {
      await writeList(
        FORGET_SERVICE,
        held.filter(other => !sameForget(other, entry)),
      )
    }
  })
}

// How long one run of the forget queue may hold it, as the device forgets do (deviceForget.ts).
export const WATCH_FORGET_WAIT_MS = 30_000

let sending: Promise<void> | null = null

async function sendForgets(request: typeof fetch): Promise<void> {
  for (const entry of await loadWatchForgets()) {
    try {
      const response = await request(`https://${entry.domain}/api/spark/watch/forget`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pubkey: entry.pubkey, signature: entry.signature, timestamp: entry.timestamp }),
      })
      // Only a 200 ends a forget; a 404 from a gateway without the route, a refusal and a server error
      // keep it for the next run, with no time limit.
      if (response.status === 200) {
        await settleWatchForget(entry)
      }
    } catch {
      // Kept for the next run.
    }
  }
}

/**
 * Sends every forget the gateway is still owed. Called right after one is queued, and on every start,
 * connect and return to the foreground. A call made while a run is under way joins it.
 */
export function sendSparkWatchForgets(request: typeof fetch = fetch): Promise<void> {
  if (sending) {
    return sending
  }
  const run = answerWithin(
    sendForgets(request).then(
      () => null,
      () => null,
    ),
    WATCH_FORGET_WAIT_MS,
  ).then(() => undefined)
  sending = run
  run.finally(() => {
    if (sending === run) {
      sending = null
    }
  })
  return run
}

// --- The row's state -----------------------------------------------------------------------------------

// What the Notificações row says. `unread` when the operators gave no answer, or a write gave none and the
// read after it still shows what was there before, since that write may yet land. An exit under way holds
// every change of the reader until it ends: `exitHeld` is a turn-on it refused, and `turningOffExit` a
// turn-off that finishes once the exit does, never on the next open.
export type SparkNoticeState =
  | 'absent'
  | 'off'
  | 'on'
  | 'turningOff'
  | 'turningOffExit'
  | 'other'
  | 'unread'
  | 'exitHeld'

const isVoltz = (reader: SparkReaderState): boolean => reader === 'voltz' || reader === 'retired'

// The row for a reader read, given whether a turn-off of the key is still owed. A turn-off ends only on a
// read that shows no Voltz reader, and only then is the marker dropped; the row never says off before.
async function stateFor(pubkey: string, reader: SparkReaderState, off: boolean): Promise<SparkNoticeState> {
  if (off) {
    if (isVoltz(reader)) {
      return 'turningOff'
    }
    await clearTurningOff(pubkey)
  }
  if (reader === 'other') {
    return 'other'
  }
  return isVoltz(reader) ? 'on' : 'off'
}

async function readOrNull(pubkey: string): Promise<SparkReaderState | null> {
  try {
    return await sparkReadReader(pubkey)
  } catch {
    return null
  }
}

// A turn-off still owed, worded for what ends it: the exit under way, or else the next open.
async function owedOff(pubkey: string): Promise<SparkNoticeState> {
  return (await sparkReaderHeldByExit(pubkey).catch(() => false)) ? 'turningOffExit' : 'turningOff'
}

/** The state of the connected wallet's notice, as the operators say it now. */
export async function readSparkNotice(signer: IdentitySigner): Promise<SparkNoticeState> {
  if (!sparkNoticeAvailable()) {
    return 'absent'
  }
  const off = await turningOff(signer.pubkey).catch(() => null)
  const reader = await readOrNull(signer.pubkey)
  if (off === null) {
    return 'unread'
  }
  const state = reader === null ? (off ? 'turningOff' : 'unread') : await stateFor(signer.pubkey, reader, off)
  return state === 'turningOff' ? owedOff(signer.pubkey) : state
}

/**
 * Names the Voltz reader on the connected wallet, after its owner agreed in the sheet. Never over another
 * reader (ReaderTaken answers `other`). The row then says what a read after the write shows. Registering
 * this phone with the gateway is the caller's next step (ensurePushRegistered), once this answers `on`.
 */
export async function turnSparkNoticeOn(signer: IdentitySigner): Promise<SparkNoticeState> {
  if (!sparkNoticeAvailable()) {
    return 'absent'
  }
  let wrote: 'answered' | 'noAnswer' | 'failed' | 'exitHeld'
  try {
    wrote = await sparkSetVoltzReader(signer.pubkey, true)
  } catch (error) {
    if (error instanceof ReaderTaken) {
      return 'other'
    }
    // Trying again cannot help while the exit lives; a plan that could not be read may be no exit.
    wrote = error instanceof ReaderHeldByExit && error.hold === 'exit' ? 'exitHeld' : 'failed'
  }
  const reader = await readOrNull(signer.pubkey)
  if (reader === null) {
    return 'unread'
  }
  if (isVoltz(reader)) {
    // A turn-off still owed for this key would take the reader away again on the next connect.
    await clearTurningOff(signer.pubkey)
    return 'on'
  }
  if (reader === 'other') {
    return 'other'
  }
  if (wrote === 'exitHeld') {
    return 'exitHeld'
  }
  return wrote === 'noAnswer' ? 'unread' : 'off'
}

/**
 * Removes the Voltz reader from the connected wallet and asks the gateway to forget its rows. The marker is
 * written first, so a write that never answers, an exit that holds it, or a process killed midway is
 * finished by the next connect of the key. The forget is signed now and queued until the gateway answers.
 */
export async function turnSparkNoticeOff(signer: IdentitySigner, now: () => number = Date.now): Promise<SparkNoticeState> {
  if (!sparkNoticeAvailable()) {
    return 'absent'
  }
  await markTurningOff(signer.pubkey)
  await queueForgetOf(signer, now)
  return finishOff(signer.pubkey)
}

async function queueForgetOf(signer: IdentitySigner, now: () => number): Promise<void> {
  const domain = getBreezLnurlDomain()
  if (!domain) {
    return
  }
  try {
    // Past the last second the process signed, so the forget also takes a watch registration signed in
    // the same wall-clock second just before it (pushTurn.ts).
    const timestamp = signedSecond(Math.floor(now() / 1000))
    const signature = await signer.sign(forgetStatement(domain, signer.pubkey, timestamp))
    await queueWatchForget({ pubkey: signer.pubkey, domain, signature, timestamp })
  } catch (error) {
    // The operators end the watching on their own once the reader is removed, and the watcher then marks
    // the rows withdrawn; the forget only tidies the gateway sooner.
    console.warn(`spark watch forget not queued: ${(error as Error)?.message ?? String(error)}`)
  }
  sendSparkWatchForgets().catch(() => undefined)
}

// Removes the reader and reads it back. During an exit the removal waits; the marker stays.
async function finishOff(pubkey: string): Promise<SparkNoticeState> {
  try {
    await sparkSetVoltzReader(pubkey, false)
  } catch (error) {
    if (error instanceof ReaderHeldByExit) {
      return error.hold === 'exit' ? 'turningOffExit' : 'turningOff'
    }
    if (error instanceof ReaderTaken) {
      // Someone else's reader replaced the Voltz one: nothing of the Voltz is left to remove.
      return stateFor(pubkey, 'other', true)
    }
  }
  const reader = await readOrNull(pubkey)
  return reader === null ? 'turningOff' : stateFor(pubkey, reader, true)
}

/**
 * Run on every connect, whatever notifications say: finishes a turn-off this key still owes. Nothing to do
 * for a key with no marker.
 */
export async function settleSparkNotice(signer: IdentitySigner): Promise<void> {
  if (!sparkNoticeAvailable()) {
    return
  }
  if (!(await turningOff(signer.pubkey))) {
    return
  }
  await finishOff(signer.pubkey)
}

/**
 * Run on every registration of this phone (connect, a decoy PIN that came or went, a language change):
 * registers the wallet's watch when the operators say it names the Voltz reader, with the wording of now.
 * A wallet that names a retired Voltz key is moved to the current one first, which its owner agreed to.
 * Nothing for a wallet with the notice off, or one whose turn-off is still owed. A gateway that did not
 * take the watch throws, so a decoy change stays owed; a reader setting that could not be read does not.
 */
export async function keepSparkWatch(deps: WatchDeps): Promise<boolean> {
  if (!sparkNoticeAvailable()) {
    return false
  }
  if (await turningOff(deps.signer.pubkey)) {
    return false
  }
  if (!(await namesVoltzReader(deps.signer.pubkey))) {
    return false
  }
  return registerSparkWatch(deps)
}

// Whether the wallet names the current Voltz reader, moved off a retired one first. False, never a throw,
// when the operators gave no answer in time or the connection is another wallet's: the device
// registration this rides on has already landed, and the next connect reads again. Bounded as every step
// of the registration turn is (pushTurn.ts).
async function namesVoltzReader(pubkey: string): Promise<boolean> {
  const read = async (): Promise<SparkReaderState> => {
    const reader = await sparkReadReader(pubkey)
    if (reader !== 'retired') {
      return reader
    }
    await sparkSetVoltzReader(pubkey, true)
    return sparkReadReader(pubkey)
  }
  try {
    return (await withinStep(read(), 'the reader read')) === 'voltz'
  } catch (error) {
    console.warn(`spark reader not read: ${(error as Error)?.name ?? 'Error'}`)
    return false
  }
}

/**
 * Before a wallet's data is deleted at Voltz, the reader goes too, or the Voltz could still read a wallet
 * whose data it erased. The gateway erases the watch rows itself. The marker makes a removal that does not
 * finish now finish on the next connect of the key.
 */
export async function retireSparkNoticeForDeletion(pubkey: string): Promise<void> {
  if (!sparkNoticeAvailable()) {
    return
  }
  const reader = await readOrNull(pubkey)
  if (reader !== null && !isVoltz(reader)) {
    return
  }
  await markTurningOff(pubkey)
  await finishOff(pubkey)
}

// --- Receive's card ------------------------------------------------------------------------------------

// The wallets whose Receive already showed the card, a plain file since it holds nothing secret.
const CARD_FILE = `${RNFS.DocumentDirectoryPath}/spark-notice-card.json`

async function cardShownTo(): Promise<string[]> {
  try {
    if (!(await RNFS.exists(CARD_FILE))) {
      return []
    }
    const value: unknown = JSON.parse(await RNFS.readFile(CARD_FILE, 'utf8'))
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Whether Receive shows the card to this wallet: once, and only while its notice is off and can be turned on. */
export async function sparkNoticeCardDue(walletId: string, signer: IdentitySigner): Promise<boolean> {
  if (!sparkNoticeAvailable() || (await cardShownTo()).includes(walletId)) {
    return false
  }
  return (await readSparkNotice(signer)) === 'off'
}

export async function noteSparkNoticeCardShown(walletId: string): Promise<void> {
  const shown = await cardShownTo()
  if (!shown.includes(walletId)) {
    await RNFS.writeFile(CARD_FILE, JSON.stringify([...shown, walletId]), 'utf8').catch(() => undefined)
  }
}
