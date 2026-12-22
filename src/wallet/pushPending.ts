import { deletionHolds } from './deletionMark'
import { epochOnFile } from './pushEpoch'
import { inDecoy } from './session'
import { loadWalletMeta } from './walletMeta'
import { loadRegistry } from './walletRegistry'
import { formatFingerprint } from './walletIdentity'
import { loadWebhookState } from './webhookSecret'

// Which wallets of this phone the gateway does not notify yet, for the line under Notifications
// (docs/push-notifications.md, Every wallet). Display only: it reads the epoch on file, never drawing
// one, and each wallet's kept epoch, and writes nothing. A registration can land between this read and
// the line drawn, so the line can be one registration behind until the screen reads again.

/**
 * The names of the listed wallets, other than the open one, whose last registration did not sign the
 * install's current epoch, in list order. A wallet the person never named goes by its fingerprint, as
 * the in-app notice card names it, since every unnamed wallet shares the default label. The line
 * tells the person to open them once so they notify too, which holds only while the phone notifies
 * every wallet that registered in this epoch, so the answer is empty unless the open wallet's own last
 * registration signed it: an epoch absent or unparseable, a v5 (which keeps no epoch), or no
 * registration at all (notifications off, no token, no gateway domain) leave nothing that opening
 * another wallet would change. A wallet held by a deletion registers nothing, so it is never named.
 * Empty in the decoy session, which must look like a phone with one wallet and no decoy. A read that
 * throws propagates, since a guessed list is worse than none.
 */
export async function walletsStillToOpen(): Promise<string[]> {
  if (inDecoy()) {
    return []
  }
  const epoch = await epochOnFile()
  if (!epoch) {
    return []
  }
  const { wallets, active } = await loadRegistry()
  if (!active || (await loadWebhookState(active))?.epoch !== epoch) {
    return []
  }
  const names: string[] = []
  for (const wallet of wallets) {
    if (wallet.id === active || (await loadWebhookState(wallet.id))?.epoch === epoch) {
      continue
    }
    if (await deletionHolds({ walletId: wallet.id })) {
      continue
    }
    const name = (await loadWalletMeta(wallet.fingerprint))?.name?.trim()
    names.push(name || formatFingerprint(wallet.fingerprint))
  }
  return names
}
