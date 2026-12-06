import * as Keychain from 'react-native-keychain'
import type { BootStamp, Limit } from './streetLimit'

// The read of street protection's setting, apart from its writer so that a module the protection
// lengthens (securityWait.ts) can read it without importing the biometric entry it stands on.
// streetGuard.ts is the one writer of the entry, and the only other reader.

export const SETTING = 'com.voltz.wallet.street'

export type Pending = { kind: 'raise'; limit: Limit; requested: BootStamp } | { kind: 'off'; requested: BootStamp }

export type Street =
  | { state: 'off' }
  | { state: 'on'; limit: Limit; pending?: Pending }
  // A setting that cannot be read counts as on with every send asking, never as off.
  | { state: 'unreadable' }

export function isLimit(value: unknown): value is { c: string; a: number } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { c, a } = value as { c?: unknown; a?: unknown }
  return typeof c === 'string' && c !== '' && typeof a === 'number' && Number.isFinite(a) && a >= 0
}

export function isStamp(value: unknown): value is { b: string; t: number } {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { b, t } = value as { b?: unknown; t?: unknown }
  return typeof b === 'string' && typeof t === 'number' && Number.isFinite(t) && t > 0
}

function parseSetting(text: string): Street | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const { v, l, p } = value as { v?: unknown; l?: unknown; p?: unknown }
  if (v !== 1 || !isLimit(l)) {
    return null
  }
  const limit = { currency: l.c, amount: l.a }
  if (p === undefined) {
    return { state: 'on', limit }
  }
  if (typeof p !== 'object' || p === null) {
    return null
  }
  const { k, s, l: next } = p as { k?: unknown; s?: unknown; l?: unknown }
  if (!isStamp(s)) {
    return null
  }
  const requested = { boot: s.b, at: s.t }
  if (k === 'off') {
    return { state: 'on', limit, pending: { kind: 'off', requested } }
  }
  if (k === 'raise' && isLimit(next)) {
    return { state: 'on', limit, pending: { kind: 'raise', limit: { currency: next.c, amount: next.a }, requested } }
  }
  return null
}

// A Keychain that refuses the read and an entry that does not parse both answer `unreadable`, never a
// rejection, and every reader takes that as on.
export async function readStreetSetting(): Promise<Street> {
  let stored: false | { password: string }
  try {
    stored = await Keychain.getGenericPassword({ service: SETTING })
  } catch {
    return { state: 'unreadable' }
  }
  if (stored === false) {
    return { state: 'off' }
  }
  return parseSetting(stored.password) ?? { state: 'unreadable' }
}
