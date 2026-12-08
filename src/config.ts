import {
  BREEZ_API_KEY,
  BREEZ_SPARK_API_KEY,
  BREEZ_LNURL_DOMAIN,
  SATSFACTION_PARTNER_ID_DEV,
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
// keeps Satsfaction off Buy, since the page opens nothing without it, and turning it on is this line.
const SATSFACTION_PARTNER_ID: string | null = null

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
