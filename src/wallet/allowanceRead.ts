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
 * What becomes of a read of the charges screens refused with `err` (R-c). `wait` keeps its skeleton
 * until `onWalletReady` calls: the wallet is not the connected one yet, or its connection has not had
 * its first sync while the wait for it still runs. `now` reads again at once, since what refused it
 * changed while the read was out. `no` is any other refusal, shown as one or discarded as before.
 */
export function waitsForWallet(err: unknown, walletId: string): 'wait' | 'now' | 'no' {
  const notConnected = err instanceof WalletNotConnected
  const notSynced = err instanceof AllowanceNotReady && err.reason === 'mainNotSynced'
  if (!notConnected && !notSynced) {
    return 'no'
  }
  if (sparkConnectedWalletId() !== walletId) {
    return 'wait'
  }
  if (notConnected || sparkSyncState() === 'synced') {
    return 'now'
  }
  // Past the wait the main account is not syncing, and the refusal stands.
  return sparkSyncWaitLeftMs() > 0 ? 'wait' : 'no'
}

/**
 * The same for an answer of account 2's reads, which carry no cause when discarded: a discarded answer
 * waits only while another wallet, or none, is connected, so one discarded for a closed instance of the
 * connected wallet stays discarded (I22).
 */
export function answerWaitsForWallet(answer: Account2Answer<object>, walletId: string): 'wait' | 'now' | 'no' {
  if (answer.kind === 'discarded') {
    return sparkConnectedWalletId() !== walletId ? 'wait' : 'no'
  }
  return answer.kind === 'failed' ? waitsForWallet(answer.cause, walletId) : 'no'
}

/**
 * Calls `cb` each time a read that waits for the wallet can be made again: a wallet connects, the live
 * connection hears its first sync, or its wait for that sync runs out, after which the read is refused
 * for good and shows as failed. Never at once on subscribing. Returns the unsubscribe.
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
