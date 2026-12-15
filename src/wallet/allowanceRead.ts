import { WalletNotActive, WalletNotConnected } from './errors'
import { SparkConnectSuperseded } from './spark'

/**
 * Whether a failed read of the charges screens belongs to a wallet that is no longer the session's
 * connected one. Such an answer changes nothing on screen (I22), as a `discarded` answer of account 2's
 * own reads does.
 */
export function isDiscardedRead(err: unknown): boolean {
  return err instanceof WalletNotConnected || err instanceof WalletNotActive || err instanceof SparkConnectSuperseded
}
