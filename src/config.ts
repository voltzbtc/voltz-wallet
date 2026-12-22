import {
  BREEZ_API_KEY,
  BREEZ_SPARK_API_KEY,
  BREEZ_LNURL_DOMAIN,
  SATSFACTION_PARTNER_ID_DEV,
  SPARK_READER_PUBKEY,
  VOLTZ_DISTRIBUTION,
} from '@env'
import { PARTNER_ID } from './wallet/satsfactionWidget'

// The react-native-dotenv babel plugin resolves '@env' at build time, so importing
// '@env' directly bakes the value into the bundle and makes it impossible to
// override in tests. This module isolates that coupling so the rest of the code
// depends on a function that tests can mock.
export function getBreezApiKey(): string | undefined {
  return BREEZ_API_KEY || undefined
}

// Falls back to the older BREEZ_API_KEY when unset, so a single-key .env still connects.
export function getBreezSparkApiKey(): string | undefined {
  return BREEZ_SPARK_API_KEY || BREEZ_API_KEY || undefined
}

// Custom LNURL domain for the Spark Lightning address (e.g. 'usevoltz.app'); unset falls back to the
// SDK default (breez.tips). Set it only once an LNURL server answers on the domain and accepts it,
// either breez.tips with the domain CNAME'd to it and allowlisted by Breez, or a self-hosted server,
// because until then address registration fails.
export function getBreezLnurlDomain(): string | undefined {
  return BREEZ_LNURL_DOMAIN || undefined
}


// How this build sells names and domain years, through the App Store or Google Play ('store') or in
// sats ('direct'). The .env is compiled into every build, release builds included, so a release made
// from a .env that says direct would sell around the store; direct therefore holds only in a
// development build, and anything else, unset included, is store.
export type Distribution = 'store' | 'direct'

export function distributionFor(value: string | undefined, dev: boolean): Distribution {
  return dev && value === 'direct' ? 'direct' : 'store'
}

export function getDistribution(): Distribution {
  return distributionFor(VOLTZ_DISTRIBUTION, __DEV__)
}

// The public id Satsfaction gives the Voltz for its purchase page (docs/satsfaction-widget.md). Null
// keeps Satsfaction off Buy, since the page opens nothing without it.
const SATSFACTION_PARTNER_ID: string | null = 'wp_igs4y6apbk994yb0'

// A development build may name a stand-in id in .env (SATSFACTION_PARTNER_ID_DEV), to walk the flow on a
// device before the real id exists. A release build never uses it, as with VOLTZ_DISTRIBUTION, and the
// release workflow refuses a .env that sets it. A stand-in out of the partner id's shape is none.
export function satsfactionPartnerIdFor(
  shipped: string | null,
  devValue: string | undefined,
  dev: boolean,
): string | null {
  return dev && devValue !== undefined && PARTNER_ID.test(devValue) ? devValue : shipped
}

export function getSatsfactionPartnerId(): string | null {
  return satsfactionPartnerIdFor(SATSFACTION_PARTNER_ID, SATSFACTION_PARTNER_ID_DEV, __DEV__)
}

// A compressed secp256k1 public key in lower-case hex, the only shape the operators and the gateway take.
const READER_KEY = /^0[23][0-9a-f]{64}$/

// The Voltz reader a wallet names, by its owner's choice, so the notice for Spark payments can reach a
// phone while the app is closed (docs/spark-notice.md). A build value and never a server's answer, since
// a reader named from an answer would let whoever wrote the answer read the wallet. Null, unset or out of
// shape, leaves the notice out of the build.
export function sparkReaderFor(value: string | undefined): string | null {
  const key = value?.trim().toLowerCase() ?? ''
  return READER_KEY.test(key) ? key : null
}

export function getSparkReaderPubkey(): string | null {
  return sparkReaderFor(SPARK_READER_PUBKEY)
}

// Voltz reader keys a wallet may still name from an earlier build, which the current one may replace or
// remove. Any other key a wallet names is someone else's reader and is never written over.
const RETIRED_SPARK_READERS: readonly string[] = []

export function getRetiredSparkReaders(): readonly string[] {
  return RETIRED_SPARK_READERS
}
