import * as Keychain from 'react-native-keychain'
import { readBootClock } from './relock'
import { readStreetSetting } from './streetSetting'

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

// How long the wait runs while street protection is on or its setting cannot be read. The wait is what
// stands in for the biometric, so under the protection it lasts as long as loosening the protection
// does; a shorter one would hand over the words, and with them every limit, sooner than the limit can
// be raised. The length is read at every phase, so a wait already running lengthens when the protection
// turns on, and the window it opens into stays WINDOW_MS.
export const STREET_WAIT_MS = 24 * 60 * 60_000

// The length a wait runs for now, which the screens show.
export async function securityWaitMs(): Promise<number> {
  return (await readStreetSetting()).state === 'off' ? WAIT_MS : STREET_WAIT_MS
}

// The boot clock could not be read, so nothing about the wait can be decided.
export class ClockUnreadable extends Error {
  constructor() {
    super('boot clock unreadable')
    this.name = 'ClockUnreadable'
  }
}

export type WaitPhase =
  // No wait runs. `expired` when the last one ran and its window closed on the boot clock.
  | { phase: 'none'; expired: boolean }
  // A record from another boot that the wall clock dates past its window, thrown away. The phone may have
  // stayed off past it or the wall clock moved, so nothing is known of how that wait ended.
  | { phase: 'none'; expired: false; discarded: true }
  // `restarted` when the phone restarted (or its clock ran back) since the wait began, which begins it
  // again.
  | { phase: 'running'; leftMs: number; restarted: boolean }
  | { phase: 'open'; closesInMs: number }

// `at` is on the boot clock and decides when a wait opens. `wall` is Date.now() at the start. Where the
// platform names its boots, `wall` only lets a record from another boot be thrown away. Where it names
// none, `wall` also tells the boot (sameBoot), so it can keep a record from another boot as this one's.
type Record = { boot: string; at: number; wall: number; restarted: boolean }

// How far apart two readings of the boot instant (wall clock minus boot clock) may be and still name the
// same boot, where the platform gives no boot identity. The two clocks are read back to back on the JS
// thread, the boot clock drifts from the wall by tens of parts per million (well under a second over the
// two hours a record matters), and a network time correction moves the wall by a few seconds. A larger
// move only makes the boot read as another one, which never opens a window.
const SAME_BOOT_MS = 10_000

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
    const { v, boot, at, wall, r } = value as { v?: unknown; boot?: unknown; at?: unknown; wall?: unknown; r?: unknown }
    if (v !== 1 || typeof boot !== 'string' || typeof at !== 'number' || !Number.isFinite(at) || at <= 0) {
      return null
    }
    if (typeof wall !== 'number' || !Number.isFinite(wall)) {
      return null
    }
    return { boot, at, wall, restarted: r === 1 }
  } catch {
    return null
  }
}

async function write(record: Record): Promise<void> {
  const text = JSON.stringify({
    v: 1,
    boot: record.boot,
    at: record.at,
    wall: record.wall,
    ...(record.restarted ? { r: 1 } : {}),
  })
  await Keychain.setGenericPassword('wait', text, { service: WAIT, ...STORE })
}

// Whether `record` was written in the boot the clock reads now. Where the platform names its boots the
// names decide. Where it names neither, the boot is told by its instant, the wall clock minus the boot
// clock, so a moved wall clock makes this boot read as another one, or, set to within SAME_BOOT_MS of an
// earlier boot's instant, as that boot. A record from that boot is then read on this boot's clock against
// its old `at`: it opens once this clock passes `at + WAIT_MS`, never sooner than an hour after this boot
// began, so never sooner than a wait begun at the restart. That is the residual: it can open with less
// than an hour left from the read, and a window that closed unread in the earlier boot can open again.
function sameBoot(record: Record, clock: { ms: number; boot: string }, wall: number): boolean {
  if (record.boot !== '' || clock.boot !== '') {
    return record.boot === clock.boot
  }
  return Math.abs(record.wall - record.at - (wall - clock.ms)) <= SAME_BOOT_MS
}

// Decided on the boot clock alone, which counts sleep and which nothing can set. A record from another
// boot, or one ahead of the clock, begins again from now, so a restart never shortens a wait; one the
// wall clock dates past its window is thrown away instead, so a restart never brings back a wait nobody
// still asks for, and answers as discarded, never expired, since the wall clock cannot say it ran. Where
// the platform names its boots, the wall clock can only choose between those two, neither of which
// opens; where it names none, it can also keep the record (sameBoot). A record read past its window is
// removed, so no later boot finds it.
async function phaseNow(waitMs?: number): Promise<WaitPhase> {
  waitMs ??= await securityWaitMs()
  const stored = await Keychain.getGenericPassword({ service: WAIT })
  const record = stored === false ? null : parse(stored.password)
  if (record === null) {
    return { phase: 'none', expired: false }
  }
  const clock = readBootClock()
  if (clock === null) {
    throw new ClockUnreadable()
  }
  const wall = Date.now()
  if (!sameBoot(record, clock, wall) || clock.ms < record.at) {
    if (wall - record.wall >= waitMs + WINDOW_MS) {
      await Keychain.resetGenericPassword({ service: WAIT })
      return { phase: 'none', expired: false, discarded: true }
    }
    await write({ boot: clock.boot, at: clock.ms, wall, restarted: true })
    return { phase: 'running', leftMs: waitMs, restarted: true }
  }
  const ran = clock.ms - record.at
  if (ran < waitMs) {
    return { phase: 'running', leftMs: waitMs - ran, restarted: record.restarted }
  }
  if (ran < waitMs + WINDOW_MS) {
    return { phase: 'open', closesInMs: waitMs + WINDOW_MS - ran }
  }
  await Keychain.resetGenericPassword({ service: WAIT })
  return { phase: 'none', expired: true }
}

export function readWait(): Promise<WaitPhase> {
  return inTurn(() => phaseNow())
}

// Begins a wait only when none runs or is open, so a tap never begins one again or shortens one. The
// setting is read once, so the length shown is the one the phase was decided with.
export function startWait(): Promise<WaitPhase> {
  return inTurn(async () => {
    const waitMs = await securityWaitMs()
    const now = await phaseNow(waitMs)
    if (now.phase !== 'none') {
      return now
    }
    const clock = readBootClock()
    if (clock === null) {
      throw new ClockUnreadable()
    }
    await write({ boot: clock.boot, at: clock.ms, wall: Date.now(), restarted: false })
    return { phase: 'running', leftMs: waitMs, restarted: false }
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
