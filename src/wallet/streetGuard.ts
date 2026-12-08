import * as Keychain from 'react-native-keychain'
import { isBiometricUnlockEnabled, unlockWithBiometrics } from './biometrics'
import { readBootClock } from './relock'
import { inDecoy } from './session'
import { SETTING, isStamp, readStreetSetting, type Pending, type Street } from './streetSetting'
import {
  blindInWindow,
  decide,
  historyInWindow,
  ledgerInWindow,
  sentInWindow,
  spendValue,
  tightens,
  totalValue,
  waitPhase,
  type AskReason,
  type BootStamp,
  type Decision,
  type HistoryRead,
  type LedgerEntry,
  type Limit,
  type Rates,
  type Spend,
  type WaitPhase,
} from './streetLimit'

export type { Pending, Street } from './streetSetting'

// Street protection's state and the one writer of it. The setting and the ledger of this phone's sends
// live in the Keychain on this device only, as the PIN and the biometric entry do, so they never travel
// in a backup and nothing but the app reads them. The protection belongs to the phone, not to a wallet:
// the PIN and the biometric it stands on are the phone's.
//
// The biometric here is the app's own entry (biometrics.ts), which only the face or finger it was written
// under opens, never the device passcode and never the app PIN, so nothing above the limit has a PIN
// fallback. Every way to loosen the protection waits LOOSEN_WAIT_MS on the boot clock and asks the
// biometric again; tightening applies at once.

const LEDGER = 'com.voltz.wallet.street.ledger'
const STORE = { accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

// How long a biometric approval of one send stays good.
export const APPROVAL_MS = 60_000

export type Prompt = { title: string; cancel: string }

export class StreetUnreadable extends Error {
  constructor() {
    super('street protection setting unreadable')
    this.name = 'StreetUnreadable'
  }
}

// The boot clock could not be read, so no wait and no ledger entry can be dated.
export class StreetClockUnreadable extends Error {
  constructor() {
    super('boot clock unreadable')
    this.name = 'StreetClockUnreadable'
  }
}

// The protection stands on the app's biometric entry, so it cannot be turned on without one: the PIN is
// what it guards against.
export class StreetBiometricNeeded extends Error {
  constructor() {
    super('biometric unlock is off')
    this.name = 'StreetBiometricNeeded'
  }
}

// The biometric was cancelled or failed, and nothing changed.
export class StreetNotConfirmed extends Error {
  constructor() {
    super('biometric not confirmed')
    this.name = 'StreetNotConfirmed'
  }
}

// The request asked of the state does not hold: off when it must be on, a raise that does not raise, a
// change applied before its wait ran or with none pending.
export class StreetRefused extends Error {
  constructor(readonly why: 'off' | 'on' | 'notLower' | 'notHigher' | 'noPending' | 'waiting') {
    super(`street protection refused: ${why}`)
    this.name = 'StreetRefused'
  }
}

// Every read and write of both entries, one at a time, so a change and a send's note never interleave.
let turns: Promise<unknown> = Promise.resolve()

function inTurn<T>(step: () => Promise<T>): Promise<T> {
  const turn = turns.then(step)
  turns = turn.catch(() => undefined)
  return turn
}

const readSetting = readStreetSetting

async function writeSetting(limit: Limit, pending?: Pending): Promise<void> {
  const p =
    pending === undefined
      ? {}
      : {
          p: {
            k: pending.kind,
            s: { b: pending.requested.boot, t: pending.requested.at },
            ...(pending.kind === 'raise' ? { l: { c: pending.limit.currency, a: pending.limit.amount } } : {}),
          },
        }
  const text = JSON.stringify({ v: 1, l: { c: limit.currency, a: limit.amount }, ...p })
  await Keychain.setGenericPassword('street', text, { service: SETTING, ...STORE })
}

function stampNow(): BootStamp {
  const clock = readBootClock()
  if (clock === null) {
    throw new StreetClockUnreadable()
  }
  return { boot: clock.boot, at: clock.ms }
}

async function confirmBiometric(prompt: Prompt): Promise<void> {
  if (!(await unlockWithBiometrics(prompt.title, prompt.cancel))) {
    throw new StreetNotConfirmed()
  }
}

async function requireOn(): Promise<Extract<Street, { state: 'on' }>> {
  const street = await readSetting()
  if (street.state === 'unreadable') {
    throw new StreetUnreadable()
  }
  if (street.state === 'off') {
    throw new StreetRefused('off')
  }
  return street
}

export function readStreet(): Promise<Street> {
  return inTurn(readSetting)
}

// Where a pending change stands on the boot clock.
export function pendingPhase(pending: Pending): WaitPhase {
  const clock = readBootClock()
  if (clock === null) {
    throw new StreetClockUnreadable()
  }
  return waitPhase(pending.requested, clock)
}

// Turning on is tightening, so it applies at once, after the biometric it will ask from then on.
export async function turnOn(limit: Limit, prompt: Prompt): Promise<void> {
  if ((await readStreet()).state !== 'off') {
    throw new StreetRefused('on')
  }
  if (!(await isBiometricUnlockEnabled())) {
    throw new StreetBiometricNeeded()
  }
  await confirmBiometric(prompt)
  await inTurn(async () => {
    if ((await readSetting()).state !== 'off') {
      throw new StreetRefused('on')
    }
    await writeSetting(limit)
  })
}

// A lower limit in the same currency applies at once and drops any change still waiting, since the
// person has just asked for less.
export function lowerLimit(limit: Limit): Promise<void> {
  return inTurn(async () => {
    const street = await requireOn()
    if (!tightens(street.limit, limit)) {
      throw new StreetRefused('notLower')
    }
    await writeSetting(limit)
  })
}

// A raise or turning off: the biometric now, and the change waits on the boot clock. A new request
// replaces the one waiting and starts its wait again.
async function requestLoosen(prompt: Prompt, pendingFor: (requested: BootStamp) => Pending): Promise<void> {
  await inTurn(requireOn)
  await confirmBiometric(prompt)
  await inTurn(async () => {
    const street = await requireOn()
    await writeSetting(street.limit, pendingFor(stampNow()))
  })
}

export async function requestRaise(limit: Limit, prompt: Prompt): Promise<void> {
  const street = await inTurn(requireOn)
  if (tightens(street.limit, limit)) {
    throw new StreetRefused('notHigher')
  }
  await requestLoosen(prompt, requested => ({ kind: 'raise', limit, requested }))
}

export function requestOff(prompt: Prompt): Promise<void> {
  return requestLoosen(prompt, requested => ({ kind: 'off', requested }))
}

export function cancelPending(): Promise<void> {
  return inTurn(async () => {
    const street = await requireOn()
    await writeSetting(street.limit)
  })
}

// A change whose wait has run, applied after the biometric again. The phase is read before the prompt
// and again at the write, so a prompt held open never stands for time on the clock it did not pass.
export async function applyPending(prompt: Prompt): Promise<void> {
  const ready = async (): Promise<Pending> => {
    const street = await requireOn()
    if (street.pending === undefined) {
      throw new StreetRefused('noPending')
    }
    if (pendingPhase(street.pending).phase !== 'ready') {
      throw new StreetRefused('waiting')
    }
    return street.pending
  }
  const asked = await inTurn(ready)
  await confirmBiometric(prompt)
  await inTurn(async () => {
    const pending = await ready()
    if (pending.kind !== asked.kind || pending.requested.at !== asked.requested.at) {
      throw new StreetRefused('waiting')
    }
    if (pending.kind === 'off') {
      await Keychain.resetGenericPassword({ service: SETTING })
    } else {
      await writeSetting(pending.limit)
    }
  })
}

// The ledger of this phone's sends while the protection is on. `blind` marks a ledger found torn and
// started again: the sends before it are unknown until it is out of the window.
type Ledger = { entries: LedgerEntry[]; blind?: BootStamp }

function isSpend(value: unknown): value is Spend {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const spend = value as { kind?: unknown; sats?: unknown; tokenIdentifier?: unknown; baseUnits?: unknown }
  if (spend.kind === 'sats') {
    return typeof spend.sats === 'number' && Number.isSafeInteger(spend.sats) && spend.sats >= 0
  }
  return (
    spend.kind === 'token' &&
    typeof spend.tokenIdentifier === 'string' &&
    typeof spend.baseUnits === 'number' &&
    Number.isSafeInteger(spend.baseUnits) &&
    spend.baseUnits >= 0
  )
}

function parseLedger(text: string): Ledger | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const { v, e, blind } = value as { v?: unknown; e?: unknown; blind?: unknown }
  if (v !== 1 || !Array.isArray(e) || (blind !== undefined && !isStamp(blind))) {
    return null
  }
  const entries: LedgerEntry[] = []
  for (const item of e) {
    const { s, x } = (item ?? {}) as { s?: unknown; x?: unknown }
    if (!isStamp(s) || !isSpend(x)) {
      return null
    }
    entries.push({ boot: s.b, at: s.t, spend: x })
  }
  return { entries, ...(blind === undefined ? {} : { blind: { boot: blind.b, at: blind.t } }) }
}

// Rejects when the Keychain refuses the read, which says nothing about what the ledger holds; answers
// null for a ledger that was read and is torn.
async function readLedger(): Promise<Ledger | null> {
  const stored = await Keychain.getGenericPassword({ service: LEDGER })
  return stored === false ? { entries: [] } : parseLedger(stored.password)
}

async function writeLedger(ledger: Ledger): Promise<void> {
  const text = JSON.stringify({
    v: 1,
    e: ledger.entries.map(entry => ({ s: { b: entry.boot, t: entry.at }, x: entry.spend })),
    ...(ledger.blind === undefined ? {} : { blind: { b: ledger.blind.boot, t: ledger.blind.at } }),
  })
  await Keychain.setGenericPassword('street', text, { service: LEDGER, ...STORE })
}

// The ledger entry of a send, written inside a turn. A known spend is added to the window; a spend whose
// value no unit here can state (null) turns the ledger blind from now, so every send of the window after
// it asks. A torn ledger starts again blind, so the window it may have held still asks. Rejects when the
// entry cannot be written, and the caller then sends nothing: a send left out of the ledger would let
// the next ones through under the limit.
async function writeNote(spend: Spend | null): Promise<void> {
  const clock = readBootClock()
  if (clock === null) {
    throw new StreetClockUnreadable()
  }
  const now = { boot: clock.boot, at: clock.ms }
  const read = await readLedger()
  if (spend === null) {
    await writeLedger({ entries: read === null ? [] : ledgerInWindow(read.entries, clock), blind: now })
    return
  }
  const ledger: Ledger = read ?? { entries: [], blind: now }
  const blind = ledger.blind !== undefined && blindInWindow(ledger.blind, clock) ? ledger.blind : undefined
  await writeLedger({
    entries: [...ledgerInWindow(ledger.entries, clock), { ...now, spend }],
    ...(blind === undefined ? {} : { blind }),
  })
}

// Notes a send while the protection is on or cannot be read, apart from any decision. A send that goes
// out goes through admitSend, which decides and notes in one turn.
export function noteSpend(spend: Spend): Promise<void> {
  return inTurn(async () => {
    if ((await readSetting()).state !== 'off') {
      await writeNote(spend)
    }
  })
}

// noteSpend for a send whose value no unit here can state.
export function noteUnknownSpend(): Promise<void> {
  return inTurn(async () => {
    if ((await readSetting()).state !== 'off') {
      await writeNote(null)
    }
  })
}

// This phone's sends inside the window, or null when the ledger or the clock cannot say.
async function ledgerSpends(): Promise<Spend[] | null> {
  const clock = readBootClock()
  if (clock === null) {
    return null
  }
  let ledger: Ledger | null
  try {
    ledger = await readLedger()
  } catch {
    return null
  }
  if (ledger === null || blindInWindow(ledger.blind, clock)) {
    return null
  }
  return ledgerInWindow(ledger.entries, clock).map(entry => entry.spend)
}

// What a decision values a send with. `spend` is null when no unit here can state it, and `everything`
// is the emergency exit. The rates and the history are read by the caller, before the turn, so the
// queue never waits on the network.
type SendInput = {
  spend: Spend | 'everything' | null
  rates: Rates | null
  history: () => Promise<HistoryRead>
}

// The decision on a send, inside a turn. The exit always asks while the protection is on; an unknown
// value, missing rates, a history that fails or cannot reach past the window, and a ledger that cannot
// be read all ask, never let a send through.
async function decideSend(street: Street, input: SendInput): Promise<Decision> {
  if (street.state === 'off') {
    return { ask: false }
  }
  if (street.state === 'unreadable') {
    return { ask: true, reason: 'unreadable' }
  }
  if (input.spend === 'everything') {
    return { ask: true, reason: 'everything' }
  }
  if (input.spend === null) {
    return { ask: true, reason: 'unknown' }
  }
  const rates = input.rates ?? {}
  const value = spendValue(input.spend, street.limit.currency, rates)
  return decide({ limit: street.limit, value, sent: await windowSent(street.limit.currency, rates, input.history) })
}

// Whether a send would ask for the biometric now, for a screen's precheck. It notes nothing, so it
// guarantees nothing: the send itself goes through admitSend.
export function checkSend(input: SendInput): Promise<Decision> {
  return inTurn(async () => decideSend(await readSetting(), input))
}

export type Admission = { admitted: true } | { admitted: false; reason: AskReason }

// One send's whole pass through the protection, in one turn: the decision on the window's sum, the
// approval it may need, and the ledger entry. No other send's decision can fall between this one's
// and its note, so sends that each fit under the limit never pass together past it. A refusal notes
// nothing and leaves the approval unspent. `key` names what the approval must be for, and is asked
// only when the send asks. `claim` runs once the send may go and before the note, and a throw from it
// stops the send with nothing noted. `note` is what the ledger keeps, the spend unless given.
// `noteFailed`, given, takes a note that could not be written and lets the send go; without it the
// rejection stops the send. A throw from `claim` and a note that fails without `noteFailed` both come
// after the approval was taken, so it is spent, and a send that asks needs a new one to go again.
export function admitSend(
  input: SendInput & {
    key: () => string
    approval: StreetApproval | undefined
    note?: Spend
    claim?: () => void
    noteFailed?: (cause: unknown) => void
  },
): Promise<Admission> {
  return inTurn(async (): Promise<Admission> => {
    const street = await readSetting()
    const decision = await decideSend(street, input)
    if (decision.ask && !takeApproval(input.approval, input.key())) {
      return { admitted: false, reason: decision.reason }
    }
    input.claim?.()
    if (street.state === 'off') {
      return { admitted: true }
    }
    const note = input.note ?? (input.spend === 'everything' ? null : input.spend)
    try {
      await writeNote(note)
    } catch (cause) {
      if (input.noteFailed === undefined) {
        throw cause
      }
      input.noteFailed(cause)
    }
    return { admitted: true }
  })
}

// What left in the window in `currency`, from the ledger and the history, or null when either cannot say.
async function windowSent(
  currency: string,
  rates: Rates,
  readHistory: () => Promise<HistoryRead>,
): Promise<number | null> {
  const ledger = await ledgerSpends()
  let history: Spend[] | null
  try {
    history = historyInWindow(await readHistory(), Date.now())
  } catch {
    history = null
  }
  return sentInWindow(ledger, history, currency, rates)
}

// What the connected wallet's own history lists as sent in the window, or null when it cannot say.
async function historySent(
  currency: string,
  rates: Rates,
  readHistory: () => Promise<HistoryRead>,
): Promise<number | null> {
  let history: Spend[] | null
  try {
    history = historyInWindow(await readHistory(), Date.now())
  } catch {
    return null
  }
  return history === null ? null : totalValue(history, currency, rates)
}

// What left in the window, in the limit's currency, summed as checkSend sums it. Null while the
// protection is not on, or when the sum cannot be known, which a screen leaves unsaid rather than show
// as nothing sent. The decoy session is shown its own wallet's history alone, since the ledger counts
// every wallet on this phone and would tell it that others spent; the gate still sums the ledger.
export function readSent(input: { rates: Rates | null; history: () => Promise<HistoryRead> }): Promise<number | null> {
  return inTurn(async () => {
    const street = await readSetting()
    if (street.state !== 'on') {
      return null
    }
    const rates = input.rates ?? {}
    return inDecoy()
      ? historySent(street.limit.currency, rates, input.history)
      : windowSent(street.limit.currency, rates, input.history)
  })
}

// One send's approval, which only this module makes and only after the biometric. It is good once, for
// the key it was made for, within APPROVAL_MS on the boot clock. It lives in memory, so it dies with the
// process and never outlives the boot it was made in.
export type StreetApproval = { readonly street: 'approval' }

const approvals = new WeakMap<StreetApproval, { key: string; at: number; used: boolean }>()

// What an approval is bound to: the prepared send and exactly what it takes out.
export function approvalKey(handle: string, spend: Spend | 'everything'): string {
  if (spend === 'everything') {
    return `${handle}|everything`
  }
  return spend.kind === 'sats'
    ? `${handle}|sats:${spend.sats}`
    : `${handle}|token:${spend.tokenIdentifier}:${spend.baseUnits}`
}

// Null for a cancel, a failure, or a clock that cannot date the approval. There is no PIN path.
export async function approveSend(key: string, prompt: Prompt): Promise<StreetApproval | null> {
  if (!(await unlockWithBiometrics(prompt.title, prompt.cancel))) {
    return null
  }
  const clock = readBootClock()
  if (clock === null) {
    return null
  }
  const approval: StreetApproval = Object.freeze({ street: 'approval' as const })
  approvals.set(approval, { key, at: clock.ms, used: false })
  return approval
}

// Spends the approval when it is good for `key` now, and answers whether it was.
export function takeApproval(approval: StreetApproval | undefined, key: string): boolean {
  const record = approval === undefined ? undefined : approvals.get(approval)
  if (record === undefined || record.used || record.key !== key) {
    return false
  }
  const clock = readBootClock()
  if (clock === null || clock.ms < record.at || clock.ms - record.at > APPROVAL_MS) {
    return false
  }
  record.used = true
  return true
}

// Only for the erase, once no seed is left.
export function forgetStreet(): Promise<void> {
  return inTurn(async () => {
    await Keychain.resetGenericPassword({ service: SETTING })
    await Keychain.resetGenericPassword({ service: LEDGER })
  })
}
