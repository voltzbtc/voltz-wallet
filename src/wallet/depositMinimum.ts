// The smallest on-chain payment Receive advises, an estimate from the recommended fee rate. No SDK call
// prices a payment that has not arrived (fetch_claim_deposit_quote needs an outpoint), so the figure is
// advice the copy never states as a threshold.

// The size of the claim transaction (CLAIM_TX_SIZE_VBYTES, sdk/mod.rs, 0.32.0).
export const CLAIM_VBYTES = 99
// The provider refuses a claim whose credit after its fee falls below this ("below dust limit",
// spark/src/ssp/graphql/error.rs); no API exposes it, and the SDK's own itest pins it at 330
// (breez-itest/tests/deposit_withdraw.rs, test_deposit_too_small_to_claim).
export const DUST_SAT = 330
// The rate leeway and proportional share of the claim ceiling set in spark.ts (maxDepositClaimFee).
const LEEWAY_SAT_PER_VBYTE = 1
const PROPORTIONAL_PER_MILLE = 1
// The rate can rise in the half hour or more before a payment matures and is claimed, so the fee is
// counted twice.
const FEE_MARGIN = 2
const ROUND_TO = 100

// Null for a rate that is not a non-negative finite number, so a malformed answer names no figure.
export function receiveMinimumSat(fastestSatPerVbyte: number): number | null {
  if (!Number.isFinite(fastestSatPerVbyte) || fastestSatPerVbyte < 0) {
    return null
  }
  const fee = (fastestSatPerVbyte + LEEWAY_SAT_PER_VBYTE) * CLAIM_VBYTES
  // The proportional part of the fee grows with the amount, so the amount is solved for rather than
  // summed: amount x (1 - 0.001) covers dust plus the fixed part.
  const amount = ((DUST_SAT + FEE_MARGIN * fee) * 1000) / (1000 - PROPORTIONAL_PER_MILLE)
  return Math.ceil(amount / ROUND_TO) * ROUND_TO
}
