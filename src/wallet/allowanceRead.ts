import { AllowanceNotReady, WalletNotActive, WalletNotConnected } from './errors'
import {
  SparkConnectSuperseded,
  onSparkConnected,
  onSparkSynced,
  sparkConnectedWalletId,
  sparkSyncState,
  sparkSyncWaitLeftMs,
} from './spark'
import type { Account2Answer } from './allowance'

/**
 * Whether a failed read of the charges screens belongs to a wallet that is no longer the session's
 * connected one. Such an answer changes nothing on screen (I22), as a `discarded` answer of account 2's
 * own reads does.
 */
export function isDiscardedRead(err: unknown): boolean {
  return err instanceof WalletNotConnected || err instanceof WalletNotActive || err instanceof SparkConnectSuperseded
}

/**
 * What becomes of a read of the charges screens (R-c). `wait` keeps its skeleton until `onWalletReady`
 * calls: the wallet is not the connected one yet, or its connection has not had its first sync while the
 * wait for it still runs. `now` reads again at once, since what refused it changed while the read was
 * out. `later` shows the read as it came, as failed or not current, and reads again the next time
 * `onWalletReady` calls. `no` is any other refusal, shown as one or discarded as before.
 */
export type ReadWait = 'wait' | 'now' | 'later' | 'no'

/**
 * How many times in a row a read is made again at once. Past it a refusal that keeps answering the same
 * shows, and waits for the next connect or sync, rather than spin.
 */
export const NOW_RETRIES = 2

const again = (retried: number): ReadWait => (retried < NOW_RETRIES ? 'now' : 'later')

// A read the main account's first sync was missing for. The sync landing while the read was out reads
// again at once. Past the wait the read shows and the first Synced reads again, so the skeleton never
// stays for good (R-I4) and a sync that comes late still brings the list.
function untilSynced(retried: number, keepsSkeleton: boolean): ReadWait {
  if (sparkSyncState() === 'synced') {
    return again(retried)
  }
  return keepsSkeleton && sparkSyncWaitLeftMs() > 0 ? 'wait' : 'later'
}

/**
 * What becomes of a read refused with `err`, made again at once `retried` times in a row so far.
 */
export function waitsForWallet(err: unknown, walletId: string, retried: number): ReadWait {
  const notConnected = err instanceof WalletNotConnected
  const notSynced = err instanceof AllowanceNotReady && err.reason === 'mainNotSynced'
  if (!notConnected && !notSynced) {
    return 'no'
  }
  if (sparkConnectedWalletId() !== walletId) {
    return 'wait'
  }
  return notConnected ? again(retried) : untilSynced(retried, true)
}

/**
 * What becomes of a list that answered while the main account had not synced, which may still miss
 * what that sync brings. An empty one proves nothing, so it keeps its skeleton while the wait runs; any
 * other shows as not current. Either reads again on the first Synced.
 */
export function answeredBeforeSync(empty: boolean, retried: number): ReadWait {
  return untilSynced(retried, empty)
}

/**
 * The same for an answer of account 2's reads, which carry no cause when discarded: a discarded answer
 * waits only while another wallet, or none, is connected, so one discarded for a closed instance of the
 * connected wallet stays discarded (I22).
 */
export function answerWaitsForWallet(answer: Account2Answer<object>, walletId: string, retried: number): ReadWait {
  if (answer.kind === 'discarded') {
    return sparkConnectedWalletId() !== walletId ? 'wait' : 'no'
  }
  return answer.kind === 'failed' ? waitsForWallet(answer.cause, walletId, retried) : 'no'
}

/**
 * Calls `cb` each time a read that waits for the wallet can be made again: a wallet connects, the live
 * connection hears its first sync, or its wait for that sync runs out, after which the read shows as
 * failed until that sync comes. Never at once on subscribing. Returns the unsubscribe.
 */
export function onWalletReady(cb: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
  const arm = () => {
    clear()
    const left = sparkSyncWaitLeftMs()
    if (left <= 0) {
      return
    }
    timer = setTimeout(() => {
      timer = null
      // A timer can land a hair before the clock it was set from says the wait is over.
      if (sparkSyncWaitLeftMs() > 0) {
        arm()
      } else {
        cb()
      }
    }, left)
  }
  // onSparkConnected calls back at once when a wallet is connected; that call only arms the wait.
  let registering = true
  const offConnected = onSparkConnected(() => {
    arm()
    if (!registering) {
      cb()
    }
  })
  registering = false
  const offSynced = onSparkSynced(() => {
    clear()
    cb()
  })
  return () => {
    offConnected()
    offSynced()
    clear()
  }
}
