import * as Keychain from 'react-native-keychain'
import { currentSession, refuseInDecoy, type Session } from './session'
import { hasSeedFor } from './seed'
import { loadAllWallets } from './walletRegistry'

// App access PIN, a second barrier on top of device unlock, so an already-unlocked
// phone does not grant wallet access. Stored unhashed in the Keychain (already
// encrypted) under a dedicated service, since anyone able to read the Keychain would
// also hold the seed, which is the real fund protection.
const SERVICE = 'com.voltz.wallet.pin'
const PIN_LENGTH = 6

// The decoy PIN, stored as the PIN is and for the same reason, with the decoy wallet's id as the item's
// account, so the wallet and the PIN are one item and always change together.
const DECOY_SERVICE = 'com.voltz.wallet.pin.decoy'

export function validatePinFormat(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)
}

export class InvalidPin extends Error {
  constructor() {
    super('invalid pin')
    this.name = 'InvalidPin'
  }
}

// The real PIN and the decoy PIN are never the same, or the decoy PIN would open the full session.
export class PinsMustDiffer extends Error {
  constructor() {
    super('the real PIN and the decoy PIN must differ')
    this.name = 'PinsMustDiffer'
  }
}

type DecoyEntry = { wallet: string; pin: string }

// Rejects when the Keychain cannot be read, which no caller may take for no decoy.
async function readDecoy(): Promise<DecoyEntry | null> {
  const stored = await Keychain.getGenericPassword({ service: DECOY_SERVICE })
  return stored === false ? null : { wallet: stored.username, pin: stored.password }
}

// Refuses a PIN equal to the decoy PIN while one exists, and a decoy that cannot be read, since that
// read is what would tell the two apart. Refused in the decoy session, which never reaches the real PIN.
export async function savePin(pin: string): Promise<void> {
  refuseInDecoy('changing the PIN')
  if (!validatePinFormat(pin)) {
    throw new InvalidPin()
  }
  if ((await readDecoy())?.pin === pin) {
    throw new PinsMustDiffer()
  }
  await Keychain.setGenericPassword('pin', pin, {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
}

// Whether a decoy PIN is set. Rejects when the read fails; a caller deciding what to show or offer
// counts that as yes.
export async function hasDecoyPin(): Promise<boolean> {
  return (await readDecoy()) !== null
}

// The wallet the decoy PIN opens, or null with no decoy. Rejects when the read fails.
export async function decoyWalletId(): Promise<string | null> {
  return (await readDecoy())?.wallet ?? null
}

// The rules that need the wallet list and the session (full session, real PIN typed) are decoy.ts's,
// the only caller. This holds the ones that belong to the PINs alone. Refused in the decoy session before
// the real PIN is read, since its refusal of a PIN equal to the real one would name the real PIN there;
// that session changes its PIN through `changePinInDecoySession`, which counts the attempt.
export async function saveDecoyPin(walletId: string, pin: string): Promise<void> {
  await checkDecoyPin(walletId, pin)
  await writeDecoy(walletId, pin)
}

// The rules saveDecoyPin applies, writing nothing, so a PIN they refuse is refused before the decoy save
// asks the gateway anything (decoy.ts).
export async function checkDecoyPin(walletId: string, pin: string): Promise<void> {
  refuseInDecoy('setting the decoy PIN')
  if (!validatePinFormat(pin)) {
    throw new InvalidPin()
  }
  if (!walletId) {
    throw new Error('a decoy PIN needs a wallet')
  }
  if ((await readRealPin()) === pin) {
    throw new PinsMustDiffer()
  }
}

// The real PIN, for a rule that compares against it. Rejects with no PIN, which a decoy never stands
// without, and when the read fails.
async function readRealPin(): Promise<string> {
  const real = await Keychain.getGenericPassword({ service: SERVICE })
  if (real === false) {
    throw new Error('a decoy PIN needs a PIN beside it')
  }
  return real.password
}

async function writeDecoy(walletId: string, pin: string): Promise<void> {
  await Keychain.setGenericPassword(walletId, pin, {
    service: DECOY_SERVICE,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
}

// A change to a decoy that is not set.
export class NoDecoyPin extends Error {
  constructor() {
    super('no decoy PIN is set')
    this.name = 'NoDecoyPin'
  }
}

// The decoy PIN kept, now opening another wallet, so the PIN never leaves this module.
export async function moveDecoyPin(walletId: string): Promise<void> {
  const decoy = await readDecoy()
  if (decoy === null) {
    throw new NoDecoyPin()
  }
  await saveDecoyPin(walletId, decoy.pin)
}

// Whether this is the decoy PIN, for a new real PIN that must differ from it. False with no decoy, and
// rejects when the read fails.
export async function isDecoyPin(pin: string): Promise<boolean> {
  return (await readDecoy())?.pin === pin
}

export async function deleteDecoyPin(): Promise<void> {
  await Keychain.resetGenericPassword({ service: DECOY_SERVICE })
}

export async function hasPin(): Promise<boolean> {
  return (await Keychain.getGenericPassword({ service: SERVICE })) !== false
}

// The only way to take the PIN away, and only after no seed is left: a seed with no PIN opens at the
// PIN step, which would hand the wallet to whoever holds the phone (`eraseAllWallets`). The next PIN
// starts with no wrong attempts behind it.
export async function deletePin(): Promise<void> {
  await Keychain.resetGenericPassword({ service: SERVICE })
  // Not behind the check queue: an erase must not wait on a check whose read may never answer.
  await resetFailures()
}

// A comparison alone, for a PIN the app holds (the copy biometric unlock releases). A PIN typed on the
// keypad goes through `enterPin`, which counts it. The real PIN only, in either session. Uncounted, so
// every caller reached in the decoy session with a PIN a person gave refuses before it gets here; the
// callers are held by __tests__/decoyPin.test.ts.
export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await Keychain.getGenericPassword({ service: SERVICE })
  return stored !== false && stored.password === pin
}

// The PIN of the session in front, for a PIN the keypad has already checked and counted: the real one in
// the full session, the decoy one in the decoy session.
export async function verifyPinForSession(pin: string): Promise<boolean> {
  const session = currentSession()
  if (session.kind === 'full') {
    return verifyPin(pin)
  }
  const decoy = await readDecoy()
  return decoy !== null && decoy.wallet === session.wallet && decoy.pin === pin
}

// Wrong PINs typed in a row, kept beside the PIN so that closing the app forgets none of them. Six
// digits fall to automation in days at a few tries a second, so after FREE_ATTEMPTS each wrong PIN
// waits twice as long as the one before, up to an hour: about 24 tries a day once the wait tops out.
// Nothing is erased, since the words may be the only copy and a child with the phone would cost them.
// Phoenix waits the same way (CheckPinViewModel.kt, 10 s up to 30 min).
const FAILURES = 'com.voltz.wallet.pin.failures'
export const FREE_ATTEMPTS = 5
const FIRST_WAIT_MS = 30_000
const LONGEST_WAIT_MS = 60 * 60_000

// How long the keypad waits after this many wrong PINs in a row.
export function waitAfter(failures: number): number {
  if (failures < FREE_ATTEMPTS) {
    return 0
  }
  return Math.min(FIRST_WAIT_MS * 2 ** (failures - FREE_ATTEMPTS), LONGEST_WAIT_MS)
}

// The count as this process knows it, read once and then kept with every write, so a Keychain that
// fails to read or write the count never takes the wait away while the process lives. null until the
// first read.
let held: number | null = null

const reason = (err: unknown): string => (err as Error)?.message ?? String(err)

async function readFailures(): Promise<number> {
  if (held !== null) {
    return held
  }
  try {
    const stored = await Keychain.getGenericPassword({ service: FAILURES })
    const failures = stored === false ? 0 : Number(stored.password)
    // An unreadable count waits as the first wait does rather than as none.
    held = Number.isInteger(failures) && failures >= 0 ? failures : FREE_ATTEMPTS
  } catch (err) {
    console.warn(`pin failures not read: ${reason(err)}`)
    held = FREE_ATTEMPTS
  }
  return held
}

async function writeFailures(failures: number): Promise<void> {
  held = failures
  try {
    await Keychain.setGenericPassword('failures', String(failures), {
      service: FAILURES,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  } catch (err) {
    console.warn(`pin failures not written: ${reason(err)}`)
  }
}

async function resetFailures(): Promise<void> {
  held = 0
  waitEnds = null
  await Keychain.resetGenericPassword({ service: FAILURES })
}

// For an unlock that did not go through the keypad. Waits for any check under way, which would
// otherwise write its count over this clear. Only a biometric in the full session proves the owner, so
// the decoy session clears nothing.
export function clearPinFailures(): Promise<void> {
  return inTurn(async () => {
    if (currentSession().kind !== 'full') {
      return
    }
    await resetFailures()
  })
}

// The wait runs on the steady clock of this process, which Settings cannot move, never on the wall
// clock, which a person with the phone can set forward past it. A new process starts the whole wait for
// the count again, so closing the app never shortens one.
const steadyNow = (): number => performance.now()
// Whether this process has read the count, and when the wait it runs ends, if one runs.
let countRead = false
let waitEnds: number | null = null

function startWait(ms: number): void {
  waitEnds = ms > 0 ? steadyNow() + ms : null
}

// What is left of the wait before the keypad takes a PIN, in milliseconds.
export async function pinWaitLeft(): Promise<number> {
  if (!countRead) {
    startWait(waitAfter(await readFailures()))
    countRead = true
  }
  return waitEnds === null ? 0 : Math.max(0, waitEnds - steadyNow())
}

// `waiting` marks a PIN refused unread because a wait runs, which says nothing about the PIN. `opens` is
// the session the PIN opens.
export type PinEntry = { ok: true; opens: Session } | { ok: false; waitMs: number; waiting?: true }

// 'either' takes the real PIN and the decoy PIN, as the lock does. 'session' takes only the PIN of the
// session in front, and the other one counts as wrong, as any gate inside an open session does.
export type PinAccept = 'either' | 'session'

// The keypad's check. Refuses without comparing while a wait runs. Counts the attempt before it
// compares, so a process ended between the two has still counted it, and clears the count on a match.
// Checks run one at a time, each reading the wait and the count after the one before has written
// them: two run together would both read the same count and both be compared, and every PIN typed
// while one check runs would get past the wait it is about to start.
let checks: Promise<unknown> = Promise.resolve()

function inTurn<T>(step: () => Promise<T>): Promise<T> {
  const turn = checks.then(step)
  checks = turn.catch(() => undefined)
  return turn
}

export function enterPin(pin: string, accept: PinAccept = 'either'): Promise<PinEntry> {
  return inTurn(() => checkPin(pin, accept))
}

const sameSession = (a: Session, b: Session): boolean =>
  a.kind === 'full' ? b.kind === 'full' : b.kind === 'decoy' && a.wallet === b.wallet

// Only the real PIN proves the owner, so only it clears the count. The decoy PIN is known to whoever was
// made to give it, and clearing on it would let them guess the real PIN between decoy unlocks with no
// wait ever coming; it neither counts nor clears, the count going back to where it stood. A PIN the gate
// refuses counts, whichever entry it matches.
async function checkPin(pin: string, accept: PinAccept): Promise<PinEntry> {
  const left = await pinWaitLeft()
  if (left > 0) {
    return { ok: false, waitMs: left, waiting: true }
  }
  const before = await readFailures()
  const failures = before + 1
  await writeFailures(failures)
  const opens = await sessionOf(pin)
  if (opens !== null && (accept === 'either' || sameSession(opens, currentSession()))) {
    if (opens.kind === 'decoy') {
      await writeFailures(before)
    } else {
      // The process holds the cleared count whether or not the Keychain takes it.
      await resetFailures().catch((err: unknown) => console.warn(`pin failures not cleared: ${reason(err)}`))
    }
    return { ok: true, opens }
  }
  const wait = waitAfter(failures)
  startWait(wait)
  return { ok: false, waitMs: wait }
}

// An act refused unread because a wait runs, which says nothing about the PIN it was given. PinScreen
// reads it by name and draws the wait.
export class PinWaitRunning extends Error {
  constructor(readonly waitMs: number) {
    super('a wait after wrong PINs runs')
    this.name = 'PinWaitRunning'
  }
}

// Change PIN in the decoy session, which rewrites the decoy entry alone. A new PIN equal to the real one
// must not be told apart from any other, or each change would test one guess at the real PIN: it
// resolves false and writes nothing, any other is written and resolves true. Either way it is one
// attempt on the keypad's count, refused with PinWaitRunning while a wait runs, counted and its wait
// started before the real PIN is read, in the same turn as every keypad check.
export function changePinInDecoySession(pin: string): Promise<boolean> {
  return inTurn(async () => {
    const session = currentSession()
    if (session.kind !== 'decoy') {
      throw new Error('a change for the decoy session alone')
    }
    if (!validatePinFormat(pin)) {
      throw new InvalidPin()
    }
    const left = await pinWaitLeft()
    if (left > 0) {
      throw new PinWaitRunning(left)
    }
    const failures = (await readFailures()) + 1
    await writeFailures(failures)
    startWait(waitAfter(failures))
    if ((await readRealPin()) === pin) {
      return false
    }
    await writeDecoy(session.wallet, pin)
    return true
  })
}

// The session a typed PIN opens, or null. Whoever watches the phone must not tell the decoy PIN from the
// real one by what the check does, so every check reads both entries and compares both, and with a decoy
// set it also asks whether the decoy wallet is listed and has its seed, whichever PIN was typed. A decoy
// whose wallet is gone opens nothing. A real entry that cannot be read rejects, as before the decoy; a
// decoy read that fails never stops the real PIN, and leaves any other PIN wrong.
async function sessionOf(pin: string): Promise<Session | null> {
  const [real, decoy] = await Promise.allSettled([Keychain.getGenericPassword({ service: SERVICE }), readDecoy()])
  let decoyOpens: Session | null = null
  if (decoy.status === 'rejected') {
    console.warn(`decoy pin not read: ${reason(decoy.reason)}`)
  } else if (decoy.value !== null) {
    const typed = decoy.value.pin === pin
    const usable = await decoyWalletUsable(decoy.value.wallet)
    decoyOpens = typed && usable ? { kind: 'decoy', wallet: decoy.value.wallet } : null
  }
  if (real.status === 'rejected') {
    throw real.reason
  }
  return real.value !== false && real.value.password === pin ? { kind: 'full' } : decoyOpens
}

// Both reads run every time and a failure of either answers no.
async function decoyWalletUsable(wallet: string): Promise<boolean> {
  const [listed, seed] = await Promise.allSettled([
    loadAllWallets().then(reg => reg.wallets.some(w => w.id === wallet)),
    hasSeedFor(wallet),
  ])
  return listed.status === 'fulfilled' && listed.value && seed.status === 'fulfilled' && seed.value
}
