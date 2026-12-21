import type { HistorySuccessAction } from './payment'
import type { OnchainSpeed, SparkDestinationInfo, SparkDestinationKind, SparkSendQuote } from './spark'

// Whether Send pays an invoice over Spark when the invoice names the receiver's Spark address, which
// it does only when its issuer asked for it (`preferSparkOverLightning` in a Breez SDK wallet's config,
// off by default, as in this app). The payment is then a plain transfer to that address at fee 0, and
// on SDK 0.29 both sides record it as a Spark payment, not as the invoice's. It carries no preimage, so
// nothing proves it was paid (guide/send_payment.html), and the receiver cannot link it back to the
// invoice it issued (guide/config.html, "Prefer Spark over Lightning").
//
// Off because nothing keeps an invoice paid this way from being paid again. Over Lightning the
// operators refuse a second payment of an invoice (`isUsedInvoiceRefusal` in errors.ts); a transfer to
// an address is never refused for that, and neither record keeps the invoice, so the app cannot tell
// that a send repeats an earlier one. An idempotency key derived from the invoice does not cover it:
// the SDK refuses a key on a send with a token leg, which every dollar-mode send has, and a key whose
// payment failed answers with that failed payment from then on (`orchestrate_send` in
// payments/send/mod.rs, SDK 0.29.0). Only Send reads this: a charge of ours is settled by its
// invoice's payment hash, so it never takes the route.
export const PREFER_SPARK_ROUTE = false

export function takesSparkRoute(quote: SparkSendQuote, prefer: boolean): boolean {
  return prefer && quote.sparkRouteFeeSat !== undefined
}

// The quote priced on the route the send will take, so the fee, the total and what arrives all read
// the same rail. A conversion the SDK sized for a sats figure (no `expectedOut`) was sized for the
// invoice plus the Lightning fee at prepare, and is sized again for the invoice plus the route's fee
// when the send runs (payments/send/bolt11.rs, convert_token), so on this route its figure is only
// near what converts. A conversion of an exact token amount converts that amount on either route.
export function routedQuote(quote: SparkSendQuote, prefer: boolean): SparkSendQuote {
  const fee = quote.sparkRouteFeeSat
  if (!takesSparkRoute(quote, prefer) || fee === undefined) {
    return quote
  }
  const { conversion } = quote
  return {
    ...quote,
    fee,
    ...(quote.feesIncluded ? { receives: quote.amount - fee } : {}),
    ...(conversion && conversion.expectedOut === undefined
      ? { conversion: { ...conversion, approximate: true } }
      : {}),
  }
}

// What a send takes from the wallet at this speed. With fees included `amount` already holds them.
export function sendTotal(quote: SparkSendQuote, speed: OnchainSpeed): number {
  if (quote.feesIncluded) {
    return quote.amount
  }
  return quote.amount + (quote.onchainFees?.[speed]?.totalSat ?? quote.fee ?? 0)
}

// What reaches the recipient of a send with fees included, or undefined on any other send, where it is
// `amount` and needs no line of its own. On-chain the fee follows the speed, so the figure does too.
export function sendReceives(quote: SparkSendQuote, speed: OnchainSpeed): number | undefined {
  if (!quote.feesIncluded) {
    return undefined
  }
  const tier = quote.onchainFees?.[speed]
  return tier ? quote.amount - tier.totalSat : quote.receives
}

// The SDK prepares a silent payment address as a BitcoinAddress method, with the same fee quotes and
// speeds, so the two are one rail on Send (sdk/payments/prepare/mod.rs).
export const isOnchainKind = (kind: SparkDestinationKind | null): boolean =>
  kind === 'bitcoinAddress' || kind === 'silentPaymentAddress'

// The destinations paid over Lightning in sats, which a sale of USDB can fund ahead of the payment.
export const isLightningKind = (kind: SparkDestinationKind | null): boolean =>
  kind === 'bolt11' || kind === 'lnurlPay' || kind === 'lightningAddress'

// The least an on-chain output can be at each address type, which the SDK checks only as it sends
// (`get_dust_limit_sats`), past a review that would have said what arrives.
export function dustLimitSat(address: string): number {
  const lower = address.toLowerCase()
  if (lower.startsWith('bc1q')) {
    return lower.length === 42 ? 294 : 330
  }
  // A silent payment pays a taproot output (utils/bitcoin_dust.rs).
  if (lower.startsWith('bc1p') || lower.startsWith('sp1')) {
    return 330
  }
  return address.startsWith('3') ? 540 : 546
}

// Whether a destination can be paid in this token. Only a Spark address carries a token, and a Spark
// invoice or a unified code that names a figure without a token names sats.
export function carriesToken(
  info: Pick<SparkDestinationInfo, 'kind' | 'tokenIdentifier' | 'amount' | 'requestedAmount'>,
  tokenId: string,
): boolean {
  if (info.kind !== 'sparkAddress') {
    return false
  }
  return info.tokenIdentifier !== undefined
    ? info.tokenIdentifier === tokenId
    : info.amount === undefined && info.requestedAmount === undefined
}

export function nothingArrives(quote: SparkSendQuote, speed: OnchainSpeed, address: string): boolean {
  const receives = sendReceives(quote, speed)
  return receives !== undefined && receives < (quote.onchainFees ? dustLimitSat(address) : 1)
}

// What the recipient's server said on a finished LNURL pay, as words only. Its link waits in the
// transaction's sheet, since opening or even drawing it here would hand a press on a success screen
// to whatever the server wrote.
export function payeeNote(action: HistorySuccessAction | undefined): string | undefined {
  return action?.kind === 'message' ? action.text : action?.description
}
