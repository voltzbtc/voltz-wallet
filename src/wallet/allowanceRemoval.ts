import { allowancesLive } from './allowance'
import { allowanceStoreState } from './allowanceStore'
import { currentSession } from './session'
import { sparkAllowanceRemovalCheck, sparkConnectedWalletId } from './spark'

/**
 * What the warning before a removal says. `warn` carries an active authorization, a balance for charges
 * in USDB base units (null when there is none), or both; `unchecked` stands for both when either could
 * not be proven.
 */
export type AllowanceRemovalNote = { kind: 'warn'; active: boolean; balance: bigint | null } | { kind: 'unchecked' }

const UNCHECKED: AllowanceRemovalNote = { kind: 'unchecked' }

/**
 * Whether removing `walletId` reads account 2 at all, so a screen opens the warning only then: the
 * feature on, the full session, and a record of the feature opened for the wallet on this device, or one
 * that cannot be read. Opens nothing and never rejects.
 */
export async function allowanceRemovalAsks(walletId: string): Promise<boolean> {
  return gateOpen() && (await allowanceStoreState(walletId)) !== 'absent'
}

function gateOpen(): boolean {
  return allowancesLive() && currentSession().kind === 'full'
}

/**
 * The warning to show before removing `walletId`, or null for today's question alone: the feature off,
 * the decoy session, whose removal refuses first, no record of the feature opened for the wallet on this
 * device, or account 2 read with no active authorization and nothing in it. A record that cannot be read
 * counts as one. A wallet other than the connected one answers unchecked without opening account 2.
 * Never rejects, and answers within ALLOWANCE_SYNC_WAIT_MS of the read starting. `asked` is true when
 * allowanceRemovalAsks has just answered true for the same removal, so the record is not read again; the
 * switch and the session are still checked, since either can change while the warning opens.
 */
export async function allowanceRemovalNote(walletId: string, asked = false): Promise<AllowanceRemovalNote | null> {
  if (!(asked ? gateOpen() : await allowanceRemovalAsks(walletId))) {
    return null
  }
  if (sparkConnectedWalletId() !== walletId) {
    return UNCHECKED
  }
  const read = await sparkAllowanceRemovalCheck(walletId).catch(() => null)
  if (read === null) {
    return UNCHECKED
  }
  if (!read.active && read.balance === 0n) {
    return null
  }
  return { kind: 'warn', active: read.active, balance: read.balance > 0n ? read.balance : null }
}
