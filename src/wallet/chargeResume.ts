import { allowancesLive } from './allowance'
import { onSparkSynced, sparkConnectedWalletId, sparkResumeCharge, type SparkPullResume } from './spark'

/**
 * The resume of charges in doubt, run on each Synced of the connected wallet, and the note of the charges
 * a resume settled since the app opened. A resume that ends a charge clears its record, so without the
 * note a charge settled while no screen was open would leave the received tab with nothing to say about it.
 * The note lives in memory only: after a restart the records still on disk are what a resume reads.
 */

export type SettledCharge = {
  payerAddress: string
  tokenIdentifier: string
  allowanceId: string
  amount: bigint
  outcome: 'received' | 'notCharged'
}

// By wallet id, then by pair, so a later outcome of the same pair replaces the earlier one.
const settled = new Map<string, Map<string, SettledCharge>>()

const pairKey = (payerAddress: string, tokenIdentifier: string): string => `${payerAddress}\n${tokenIdentifier}`

/**
 * Resumes the wallet's charges in doubt through sparkResumeCharge and notes each one it settled, received
 * or not charged. Answers the resume as it came and rejects as sparkResumeCharge does, so a screen that
 * resumes on focus reads the same answer and refusals; a charge still checking or lapsed is not noted,
 * since its record stays.
 */
export async function resumeCharges(walletId: string): Promise<SparkPullResume> {
  const answer = await sparkResumeCharge(walletId)
  if (answer.kind === 'read') {
    for (const { record, outcome } of answer.charges) {
      if (outcome.kind !== 'received' && outcome.kind !== 'notCharged') {
        continue
      }
      const { payerAddress, tokenIdentifier, allowanceId, amount } = record.response
      const notes = settled.get(walletId) ?? new Map<string, SettledCharge>()
      notes.set(pairKey(payerAddress, tokenIdentifier), {
        payerAddress,
        tokenIdentifier,
        allowanceId,
        amount,
        outcome: outcome.kind,
      })
      settled.set(walletId, notes)
    }
  }
  return answer
}

/**
 * The charges of this wallet a resume settled since the last take, each once: the note is cleared as it is
 * read, so the received tab shows an outcome on one visit and the next visit reads the list alone.
 */
export function takeSettledCharges(walletId: string): SettledCharge[] {
  const notes = settled.get(walletId)
  settled.delete(walletId)
  return notes === undefined ? [] : [...notes.values()]
}

/**
 * Resumes the connected wallet's charges in doubt on each Synced, for as long as the app is up. The switch
 * and the connected wallet are read at each Synced, never once at the start, and a Synced with the switch
 * off or no wallet connected calls nothing. Every rejection is swallowed: the hook has no screen to tell,
 * the records stay on disk, and the next Synced or a screen's own resume reads them again. Answers the
 * unsubscribe.
 */
export function startChargeResume(): () => void {
  return onSparkSynced(() => {
    if (!allowancesLive()) {
      return
    }
    const walletId = sparkConnectedWalletId()
    if (walletId === null) {
      return
    }
    resumeCharges(walletId).catch(() => undefined)
  })
}
