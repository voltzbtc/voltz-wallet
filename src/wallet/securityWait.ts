import * as Keychain from 'react-native-keychain'
import { readBootClock } from './relock'

// Two records that hold the words and biometric unlock once biometric unlock has been on in this
// install: the mark that says it was, and the start of the security wait that stands in for the
// biometric when it is off or cannot be read. Both are per install, as the PIN and the biometric entry
// are, and live in the Keychain on this device only, so they go with the seeds and never travel in a
// backup. This module is their one reader and writer.
const MARK = 'com.voltz.wallet.guard.biometricOn'
const WAIT = 'com.voltz.wallet.guard.wait'

// How long the wait runs, and how long it stays open once it has run. A wait that stayed open for good
// would be found open by anyone who took the phone months later.
export const WAIT_MS = 60 * 60_000
export const WINDOW_MS = 60 * 60_000

// The boot clock could not be read, so nothing about the wait can be decided.
export class ClockUnreadable extends Error {
  constructor() {
    super('boot clock unreadable')
    this.name = 'ClockUnreadable'
  }
}

export type WaitPhase =
  // No wait runs. `expired` when the last one ran and its window closed.
  | { phase: 'none'; expired: boolean }
  // `restarted` when the phone restarted (or its clock ran back) since the wait began, which begins it
  // again.
  | { phase: 'running'; leftMs: number; restarted: boolean }
  | { phase: 'open'; closesInMs: number }

type Record = { boot: string; at: number; restarted: boolean }

// Every read and write of both records, one at a time, because the read that restarts a wait writes.
let turns: Promise<unknown> = Promise.resolve()

function inTurn<T>(step: () => Promise<T>): Promise<T> {
  const turn = turns.then(step)
  turns = turn.catch(() => undefined)
  return turn
}

const STORE = { accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

// Whether biometric unlock has been on in this install. Absent answers false; a read that fails rejects,
// and every caller takes that as the mark being there.
export function hasMark(): Promise<boolean> {
  return inTurn(async () => (await Keychain.getGenericPassword({ service: MARK })) !== false)
}

// Written before anything writes the biometric entry, and before anything removes one, so the entry
// never existed without it. A write that fails rejects, and the caller then writes or removes nothing.
export function noteBiometricsOn(): Promise<void> {
  return inTurn(async () => {
    await Keychain.setGenericPassword('mark', '1', { service: MARK, ...STORE })
  })
}

function parse(text: string): Record | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) {
      return null
    }
    const { v, boot, at, r } = value as { v?: unknown; boot?: unknown; at?: unknown; r?: unknown }
    if (v !== 1 || typeof boot !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || at <= 0) {
      return null
    }
    return { boot, at, restarted: r === 1 }
  } catch {
    return null
  }
}

async function write(record: Record): Promise<void> {
  const text = JSON.stringify({ v: 1, boot: record.boot, at: record.at, ...(record.restarted ? { r: 1 } : {}) })
  await Keychain.setGenericPassword('wait', text, { service: WAIT, ...STORE })
}

// Decided on the boot clock alone, which counts sleep and which nothing can set; the wall clock decides
// nothing. A record from another boot, or one ahead of the clock, begins again from now, so a restart
// never shortens a wait: with no identity on either side, a clock that restarts near zero reads behind
// the record or runs the whole hour from wherever the record sits.
async function phaseNow(): Promise<WaitPhase> {
  const stored = await Keychain.getGenericPassword({ service: WAIT })
  const record = stored === false ? null : parse(stored.password)
  if (record === null) {
    return { phase: 'none', expired: false }
  }
  const clock = readBootClock()
  if (clock === null) {
    throw new ClockUnreadable()
  }
  if (record.boot !== clock.boot || clock.ms < record.at) {
    await write({ boot: clock.boot, at: clock.ms, restarted: true })
    return { phase: 'running', leftMs: WAIT_MS, restarted: true }
  }
  const ran = clock.ms - record.at
  if (ran < WAIT_MS) {
    return { phase: 'running', leftMs: WAIT_MS - ran, restarted: record.restarted }
  }
  if (ran < WAIT_MS + WINDOW_MS) {
    return { phase: 'open', closesInMs: WAIT_MS + WINDOW_MS - ran }
  }
  return { phase: 'none', expired: true }
}

export function readWait(): Promise<WaitPhase> {
  return inTurn(phaseNow)
}

// Begins a wait only when none runs or is open, so a tap never begins one again or shortens one.
export function startWait(): Promise<WaitPhase> {
  return inTurn(async () => {
    const now = await phaseNow()
    if (now.phase !== 'none') {
      return now
    }
    const clock = readBootClock()
    if (clock === null) {
      throw new ClockUnreadable()
    }
    await write({ boot: clock.boot, at: clock.ms, restarted: false })
    return { phase: 'running', leftMs: WAIT_MS, restarted: false }
  })
}

// The person's own cancel, and the close once biometric unlock is back on under an open window.
export function cancelWait(): Promise<void> {
  return inTurn(async () => {
    await Keychain.resetGenericPassword({ service: WAIT })
  })
}

export const endWait = cancelWait

// Only for the erase, once no seed is left: the wait, then the mark.
export function forgetGuard(): Promise<void> {
  return inTurn(async () => {
    await Keychain.resetGenericPassword({ service: WAIT })
    await Keychain.resetGenericPassword({ service: MARK })
  })
}
