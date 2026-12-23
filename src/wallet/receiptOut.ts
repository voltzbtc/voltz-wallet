import NativeVoltzReceipt from '../../specs/NativeVoltzReceipt'
import { answerWithin } from './answerWithin'
import type { LockState } from './merchant'

// How a receipt leaves the counter of charge mode, and the one reader of specs/NativeVoltzReceipt.ts.
// What Paid may offer from the lock state read here is counterOffers' to say (merchant.ts).

// The platform answers from memory. A read still out after this is no answer, so a press that waits on
// it settles, and an answer that comes later is dropped.
export const LOCK_READ_MS = 2_000

const KNOWN: readonly string[] = ['none', 'pinned', 'locked', 'guided'] satisfies LockState[]

// Whether this binary can hand over a receipt at the counter at all. Without the native side every lock
// read is `unknown`, so the owner's settings for the receipt would govern nothing and are not offered.
export const counterHasReceipts = (): boolean => Boolean(NativeVoltzReceipt)

// Never rejects, and never answers `none` unless the platform just said so: a binary without the module, a
// failed read, one that does not answer and a word this build does not know are all `unknown`, which
// closes the phone's screens as a lock does.
export async function lockState(): Promise<LockState> {
  if (!NativeVoltzReceipt) {
    return 'unknown'
  }
  try {
    const state = await answerWithin(NativeVoltzReceipt.lockState(), LOCK_READ_MS)
    return state !== null && KNOWN.includes(state) ? (state as LockState) : 'unknown'
  } catch {
    return 'unknown'
  }
}
