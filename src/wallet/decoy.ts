import { replacePin } from './biometrics'
import {
  InvalidPin,
  NoDecoyPin,
  PinsMustDiffer,
  changePinInDecoySession,
  checkDecoyPin,
  decoyWalletId,
  deleteDecoyPin,
  isDecoyPin,
  moveDecoyPin,
  saveDecoyPin,
  validatePinFormat,
  verifyPin,
} from './pin'
import { hasSeedFor } from './seed'
import { saveDecoyAfterRegistering } from './pushToken'
import { DecoySessionRefuses, currentSession } from './session'
import { loadAllWallets } from './walletRegistry'

// The decoy PIN's rules. A second PIN opens a session that sees one wallet, chosen among the wallets
// already here. It is set, changed and turned off only in the full session, each time after the real PIN
// is typed again, so nobody holding the decoy session can learn of it or undo it.

// The real PIN given to a decoy setting did not match.
export class RealPinNeeded extends Error {
  constructor() {
    super('the real PIN did not match')
    this.name = 'RealPinNeeded'
  }
}

// A decoy needs another wallet to hide, or the decoy session would show everything there is.
export class DecoyNeedsTwoWallets extends Error {
  constructor() {
    super('a decoy needs at least two wallets')
    this.name = 'DecoyNeedsTwoWallets'
  }
}

// The chosen wallet is not listed or its seed is not on this device, so the decoy PIN would open nothing.
export class DecoyWalletUnavailable extends Error {
  constructor(readonly walletId: string) {
    super(`wallet ${walletId} cannot be the decoy`)
    this.name = 'DecoyWalletUnavailable'
  }
}

const listeners = new Set<() => void>()

// Called after a decoy is turned on or off, or its wallet or PIN changes, including when removing its
// wallet takes it away (noteDecoyChanged).
export function onDecoyChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function noteDecoyChanged(): void {
  listeners.forEach(fn => fn())
}

// Full session and the real PIN, before anything else is read.
async function fullWithRealPin(realPin: string, what: string): Promise<void> {
  if (currentSession().kind !== 'full') {
    throw new DecoySessionRefuses(what)
  }
  if (!(await verifyPin(realPin))) {
    throw new RealPinNeeded()
  }
}

async function requireDecoyWallet(walletId: string): Promise<void> {
  const { wallets } = await loadAllWallets()
  if (wallets.length < 2) {
    throw new DecoyNeedsTwoWallets()
  }
  if (!wallets.some(w => w.id === walletId) || !(await hasSeedFor(walletId))) {
    throw new DecoyWalletUnavailable(walletId)
  }
}

// Turning the decoy on and moving it write the PIN only after this phone's registration was proven to
// notify no wallet but the open one, in plain wording, or else write nothing and throw
// DecoyNeedsConnection or DecoyNeedsNotificationService (pushToken.ts, saveDecoyAfterRegistering).
// Otherwise a hidden wallet's payment could reach the lock screen of a phone opened with the decoy PIN.
// The announcement that follows still registers again, as after every change.
export async function turnOnDecoy(walletId: string, realPin: string, decoyPin: string): Promise<void> {
  await fullWithRealPin(realPin, 'turning the decoy on')
  await requireDecoyWallet(walletId)
  await checkDecoyPin(walletId, decoyPin)
  await saveDecoyAfterRegistering(() => saveDecoyPin(walletId, decoyPin))
  noteDecoyChanged()
}

export async function changeDecoyWallet(walletId: string, realPin: string): Promise<void> {
  await fullWithRealPin(realPin, 'changing the decoy wallet')
  await requireDecoyWallet(walletId)
  await saveDecoyAfterRegistering(() => moveDecoyPin(walletId))
  noteDecoyChanged()
}

// Changing the decoy PIN on the same wallet, and turning it off, change no wallet the decoy opens, so
// they register only through the announcement, as before.
export async function changeDecoyPin(decoyPin: string, realPin: string): Promise<void> {
  await fullWithRealPin(realPin, 'changing the decoy PIN')
  const walletId = await decoyWalletId()
  if (walletId === null) {
    throw new NoDecoyPin()
  }
  await saveDecoyPin(walletId, decoyPin)
  noteDecoyChanged()
}

export async function turnOffDecoy(realPin: string): Promise<void> {
  await fullWithRealPin(realPin, 'turning the decoy off')
  await deleteDecoyPin()
  noteDecoyChanged()
}

// Change PIN, in whichever session is in front. The full session changes the real PIN as before
// (replacePin, which turns biometric unlock off), refusing the decoy PIN. The decoy session rewrites the
// decoy entry alone and never touches the real PIN or the biometric entry. There each change is one
// counted attempt under the keypad's wait, and a new PIN equal to the real one answers as a success and
// writes nothing (pin.ts, changePinInDecoySession), so the change tells no guess at the real PIN apart
// and tries guesses no faster than the lock. The change is announced whether or not it wrote, so nothing
// it sets off tells the two apart either.
export async function changeSessionPin(newPin: string): Promise<void> {
  if (!validatePinFormat(newPin)) {
    throw new InvalidPin()
  }
  if (currentSession().kind === 'full') {
    // Asked before replacePin, which turns biometric unlock off first and would do so for a PIN refused.
    if (await isDecoyPin(newPin)) {
      throw new PinsMustDiffer()
    }
    await replacePin(newPin)
    return
  }
  await changePinInDecoySession(newPin)
  noteDecoyChanged()
}

// The decoy goes with its wallet, before anything else of the wallet is touched but the payment webhook's
// retire (wallet.ts, removeWallet). A decoy PIN whose wallet is gone opens nothing, and the same words
// added again may take the same id back, which must not bring the decoy back with them. Rejects when the
// read or the delete fails, and the removal then removes nothing more; the retired webhook draws a fresh
// secret at the wallet's next connect.
export async function forgetDecoyOf(walletId: string): Promise<void> {
  if ((await decoyWalletId()) !== walletId) {
    return
  }
  await deleteDecoyPin()
  noteDecoyChanged()
}
