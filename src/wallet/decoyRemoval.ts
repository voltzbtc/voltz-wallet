import { decoyWalletId } from './pin'
import { currentSession } from './session'

export type DecoyRemovalNote = 'decoy.removeDecoyWallet' | 'decoy.removeLeavesOne'

// What removing a wallet does to the decoy PIN, for the question asked before it, which says so in place
// of the usual warning. The decoy goes with its own wallet, and with the last wallet beside it, since a
// decoy needs another wallet to hide. Null when the decoy stays, in the decoy session, whose list holds
// one wallet, and when the decoy cannot be read: the removal refuses then and says so, so the question
// keeps the usual warning rather than claim what happens to a decoy it never read.
export async function decoyRemovalNote(walletId: string, walletCount: number): Promise<DecoyRemovalNote | null> {
  if (currentSession().kind !== 'full') {
    return null
  }
  const decoy = await decoyWalletId().catch(() => null)
  if (decoy === null) {
    return null
  }
  if (decoy === walletId) {
    return 'decoy.removeDecoyWallet'
  }
  return walletCount - 1 < 2 ? 'decoy.removeLeavesOne' : null
}
