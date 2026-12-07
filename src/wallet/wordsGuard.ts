import { hasPin, verifyPinForSession } from './pin'
import { currentSession } from './session'
import { ensureMarkFromEntry, isBiometricUnlockEnabled, unlockWithBiometrics } from './biometrics'
import { hasMark, readWait, type WaitPhase } from './securityWait'
import { loadPassphraseFor, loadSeedFor } from './seed'

// The one way a screen reads a wallet's words. Once biometric unlock has been on in this install, the
// typed PIN alone does not show them: whoever watched the PIN may hold the phone and know its passcode,
// so the words also need the biometric the entry was written under, or a security wait that has run.
// An install where biometric unlock was never on keeps the typed PIN alone.

// The words were asked for and this guard refused them. `wait` is the read of the wait that refused,
// when one did: a window that closed between the PIN and the read answers expired there, and that read
// removed the record, so the guard read after it no longer says the wait closed.
export class WordsGuarded extends Error {
  readonly wait: WaitPhase | undefined

  constructor(wait?: WaitPhase) {
    super('words guarded')
    this.name = 'WordsGuarded'
    this.wait = wait
  }
}

// What stands between the person and the words now.
export type Guard =
  // Biometric unlock was never on: the typed PIN.
  | { kind: 'pin' }
  // It is on: the typed PIN and the biometric, or the typed PIN alone while a wait is open.
  | { kind: 'biometric'; wait: WaitPhase }
  // It was on and is off or gone: the typed PIN once a wait has run.
  | { kind: 'wait'; wait: WaitPhase }

// Rejects when any of the reads does, and the screen then shows nothing.
export async function readGuard(): Promise<Guard> {
  await ensureMarkFromEntry()
  if (!(await hasMark())) {
    return { kind: 'pin' }
  }
  const entry = await isBiometricUnlockEnabled()
  const wait = await readWait()
  return entry ? { kind: 'biometric', wait } : { kind: 'wait', wait }
}

// What the screen holding a pass has proved. Only this module makes one, and only these fields grant.
export type WordsPass = { readonly words: 'pass' }

type Proof = {
  typedPin: boolean
  biometric: boolean
  // The one wallet this process created, whose words were never shown before.
  created?: string
  // The first run, before any PIN was set.
  noPin: boolean
}

const proofs = new WeakMap<WordsPass, Proof>()

function issue(proof: Proof): WordsPass {
  const pass: WordsPass = Object.freeze({ words: 'pass' as const })
  proofs.set(pass, proof)
  return pass
}

// Wallets this process created from a passkey, whose words it may show once without the guard. A sign
// in that lands on a wallet already here is not one of them, and takes back an entry left for it. The
// first read that hands the words over removes the entry, so no later pass reaches them.
const created = new Set<string>()

export function noteCreatedWallet(id: string): void {
  created.add(id)
}

export function forgetCreatedWallet(id: string): void {
  created.delete(id)
}

// A PIN the keypad has just checked and counted, the PIN of the session in front. The empty PIN a
// biometric unlock hands back is none.
export async function passFromTypedPin(pin: string): Promise<WordsPass | null> {
  if (!pin || !(await verifyPinForSession(pin))) {
    return null
  }
  return issue({ typedPin: true, biometric: false, noPin: false })
}

// The biometric on top of a typed PIN: the entry releases its copy of the PIN only for the biometric it
// was written under. False for a cancel, a failure, or an entry that cannot be read.
export async function addBiometric(pass: WordsPass, prompt: string, cancel: string): Promise<boolean> {
  const proof = proofs.get(pass)
  if (!proof?.typedPin) {
    return false
  }
  if (!(await unlockWithBiometrics(prompt, cancel))) {
    return false
  }
  proof.biometric = true
  return true
}

export function passForCreated(id: string): WordsPass | null {
  return created.has(id) ? issue({ typedPin: false, biometric: false, created: id, noPin: false }) : null
}

// Only a first run cut before its PIN, which the read below checks again.
export function passWithoutPin(): WordsPass {
  return issue({ typedPin: false, biometric: false, noPin: true })
}

// False when the pass does not reach; a wait that is not open throws WordsGuarded with its read instead.
async function allows(id: string, proof: Proof): Promise<boolean> {
  await ensureMarkFromEntry()
  const marked = await hasMark()
  if (proof.noPin) {
    return !marked && !(await hasPin())
  }
  if (!proof.typedPin) {
    return false
  }
  if (!marked || proof.biometric) {
    return true
  }
  const wait = await readWait()
  if (wait.phase !== 'open') {
    throw new WordsGuarded(wait)
  }
  return true
}

// The words and passphrase of `id`, decided again at the read with the mark, the entry and the wait read
// afresh, except for a wallet this process created, whose words go out once. Throws WordsGuarded before
// any seed is read when the pass does not reach, and rejects when any read does. In the decoy session only
// the decoy wallet's words are read, whatever the pass.
export async function readWordsFor(
  id: string,
  pass: WordsPass,
): Promise<{ words: string | null; passphrase: string | undefined }> {
  const session = currentSession()
  if (session.kind === 'decoy' && session.wallet !== id) {
    throw new WordsGuarded()
  }
  const proof = proofs.get(pass)
  if (!proof) {
    throw new WordsGuarded()
  }
  if (proof.created !== undefined) {
    return readCreated(id, proof.created)
  }
  if (!(await allows(id, proof))) {
    throw new WordsGuarded()
  }
  return readSeed(id)
}

async function readSeed(id: string): Promise<{ words: string | null; passphrase: string | undefined }> {
  const [words, passphrase] = await Promise.all([loadSeedFor(id), loadPassphraseFor(id)])
  return { words, passphrase }
}

// The entry is taken before the read, in the same turn as the check, so two reads never both pass; a read
// that fails or finds no words has shown nothing and gives it back.
async function readCreated(
  id: string,
  createdId: string,
): Promise<{ words: string | null; passphrase: string | undefined }> {
  if (createdId !== id || !created.delete(id)) {
    throw new WordsGuarded()
  }
  let shown = false
  try {
    const read = await readSeed(id)
    shown = read.words !== null
    return read
  } finally {
    if (!shown) {
      created.add(id)
    }
  }
}
