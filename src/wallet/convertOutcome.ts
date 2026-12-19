import { SpendHeldByExit, sdkWords } from './errors'

// What a throw out of a Convert says about its deposit. The SDK pays the provider first and then waits
// for it to deliver, so a throw can come with the value already gone, and only a refusal known to come
// before the deposit may be called a failure or offered again.
export type ConvertThrow = 'refused' | 'unknown'

// The SDK's errors that a conversion to the wallet's own address throws only before its deposit, at
// 0.32.0: the route, the limits, the price, the balance and the quote (token_conversion/orchestra,
// `convert`). Past the deposit it throws a Generic, a StorageError or a SparkError, and those three can
// also come before it, so they prove nothing. An entry is added only with that read again.
const REFUSED_TAGS: ReadonlySet<string> = new Set([
  'InvalidInput',
  'InsufficientFunds',
  'ConversionAmountOutOfRange',
  'NetworkError',
])

// The one Generic among them, when the quote falls under the output asked for. The words open with it,
// since a Generic from after the deposit can carry the provider's own words behind a prefix.
const PRICE_MOVED = 'the price moved'

// What spark.ts throws before it reaches the SDK: a handle used or dropped, and no connection to sign on.
const APP_REFUSALS: ReadonlySet<string> = new Set(['spark conversion not prepared', 'spark not connected'])

export function convertThrow(cause: unknown): ConvertThrow {
  if (cause instanceof SpendHeldByExit) {
    return 'refused'
  }
  const tag = typeof cause === 'object' && cause !== null ? (cause as { tag?: unknown }).tag : undefined
  if (typeof tag === 'string') {
    const refused = REFUSED_TAGS.has(tag) || (tag === 'Generic' && sdkWords(cause).startsWith(PRICE_MOVED))
    return refused ? 'refused' : 'unknown'
  }
  return cause instanceof Error && APP_REFUSALS.has(cause.message) ? 'refused' : 'unknown'
}
