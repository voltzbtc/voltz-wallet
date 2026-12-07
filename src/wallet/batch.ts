import { bech32m } from '@scure/base'

/**
 * A list of people paid in one token transaction: the parse of a pasted list, the check of each line,
 * and the match of what the SDK resolved against the list. Pure, with no SDK and no storage, so every
 * rule is tested here; spark.ts calls the same checks again before it prepares.
 *
 * One line per payment, the Spark address and then the amount, as Electrum's "pay to many" reads it.
 */

/** The most people one batch pays. The SDK's own cap (500 outputs) is far above it. */
export const BATCH_MAX_LINES = 100

/** What a line is checked against: the token paid and how many places its base unit has. */
export type BatchToken = { identifier: string; decimals: number }

export type LineIssue =
  | 'notSpark'
  | 'otherNetwork'
  | 'noAmount'
  | 'badAmount'
  | 'tooManyPlaces'
  | 'zero'
  // What a Spark address can be and a batch cannot pay: an invoice, refused here by its shape or by the
  // SDK's prepare.
  | 'refused'

export type BatchLine = {
  /** Trimmed and lowercased, which is the string the SDK receives and resolves. */
  address: string
  /** As typed, trimmed. */
  amountText: string
  /** Base units of the token, set only when the amount is valid. */
  amount: bigint | null
  issue: LineIssue | null
}

export type BatchList = {
  lines: BatchLine[]
  /** How many lines share each address; a count above 1 is a warning, never an error. */
  repeats: Map<string, number>
  /** The sum of the valid amounts, in base units. */
  total: bigint
  /** Lines with an issue. */
  invalid: number
  /** Lines past BATCH_MAX_LINES, 0 within it. */
  over: number
  /** 1 to BATCH_MAX_LINES lines, none with an issue. */
  ready: boolean
}

const U128_LIMIT = 2n ** 128n

const MAINNET_HRPS = new Set(['spark', 'sp'])
// Testnet, regtest and signet, current and legacy (addr_mod.rs, HRP_* constants).
const OTHER_NETWORK_HRPS = new Set(['sparkt', 'spt', 'sparkrt', 'sprt', 'sparks', 'sps'])

// A plain Spark address is the protobuf SparkAddress with only its identity key: field 1, 33 bytes,
// a compressed secp256k1 key (addr_mod.rs, to_address_string). Anything after it is invoice fields or a
// signature, which makes it an invoice.
const KEY_FIELD = 0x0a
const KEY_LENGTH = 33
const PLAIN_LENGTH = 2 + KEY_LENGTH

/** Why an address cannot take a line, or null for a mainnet Spark address with no invoice in it. */
export function addressIssue(address: string): LineIssue | null {
  let decoded: { prefix: string; words: number[] }
  try {
    // Spark addresses outgrow bech32's 90 character limit once they carry invoice fields.
    decoded = bech32m.decode(address, false)
  } catch {
    return 'notSpark'
  }
  if (OTHER_NETWORK_HRPS.has(decoded.prefix)) {
    return 'otherNetwork'
  }
  if (!MAINNET_HRPS.has(decoded.prefix)) {
    return 'notSpark'
  }
  let bytes: Uint8Array
  try {
    bytes = bech32m.fromWords(decoded.words)
  } catch {
    return 'notSpark'
  }
  const keyed =
    bytes.length >= PLAIN_LENGTH &&
    bytes[0] === KEY_FIELD &&
    bytes[1] === KEY_LENGTH &&
    (bytes[2] === 0x02 || bytes[2] === 0x03)
  if (!keyed) {
    return 'notSpark'
  }
  return bytes.length === PLAIN_LENGTH ? null : 'refused'
}

export type AmountRead =
  | { amount: bigint }
  | { issue: 'noAmount' | 'badAmount' | 'tooManyPlaces' | 'zero' }

/**
 * An amount typed in the token's unit to its base units, exactly. One decimal mark at most, '.' or ',';
 * both marks, or one mark twice, are refused, so a grouping mark read as a decimal mark only ever
 * shrinks an amount, never grows it. A place past the token's decimals is refused rather than rounded,
 * though zeros at the end of the fraction are no place. `separatedByComma` is set when a comma stood
 * between the address and the amount: a comma in the amount is then a column of a CSV as likely as a
 * decimal mark, so it is refused.
 */
export function readAmount(text: string, decimals: number, separatedByComma = false): AmountRead {
  if (text === '') {
    return { issue: 'noAmount' }
  }
  const match = /^([0-9]*)(?:([.,])([0-9]*))?$/.exec(text)
  if (!match || (match[1] === '' && (match[3] ?? '') === '')) {
    return { issue: 'badAmount' }
  }
  if (separatedByComma && match[2] === ',') {
    return { issue: 'badAmount' }
  }
  const whole = match[1]
  const fraction = (match[3] ?? '').replace(/0+$/, '')
  if (fraction.length > decimals) {
    return { issue: 'tooManyPlaces' }
  }
  const base = BigInt((whole || '0') + fraction.padEnd(decimals, '0'))
  if (base >= U128_LIMIT) {
    return { issue: 'badAmount' }
  }
  return base === 0n ? { issue: 'zero' } : { amount: base }
}

const unquote = (text: string): string => {
  const trimmed = text.trim()
  const quoted = /^(["'])(.*)\1$/.exec(trimmed)
  return (quoted ? quoted[2] : trimmed).trim()
}

function checked(
  address: string,
  amountText: string,
  decimals: number,
  separatedByComma: boolean,
): BatchLine {
  const addressFault = addressIssue(address)
  const read = readAmount(amountText, decimals, separatedByComma)
  const amount = 'amount' in read ? read.amount : null
  return {
    address,
    amountText,
    amount,
    issue: addressFault ?? ('issue' in read ? read.issue : null),
  }
}

/** One line as the add sheet gives it: an address and an amount, each in its own field. */
export function checkLine(address: string, amountText: string, token: BatchToken): BatchLine {
  return checked(unquote(address).toLowerCase(), unquote(amountText), token.decimals, false)
}

/**
 * A pasted list, one line per payment. A line splits at its first run of tabs, semicolons, commas or
 * spaces: the address before it, the amount after it, each without the quotes around it. Blank lines
 * are skipped.
 */
export function parseBatchText(text: string, token: BatchToken): BatchLine[] {
  const lines: BatchLine[] = []
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim()
    if (line === '') {
      continue
    }
    const split = /[\t;,\s]+/.exec(line)
    const address = split ? line.slice(0, split.index) : line
    const amountText = split ? line.slice(split.index + split[0].length) : ''
    const separatedByComma =
      split !== null && split[0].includes(',') && !/^\s*["']/.test(amountText)
    lines.push(
      checked(
        unquote(address).toLowerCase(),
        unquote(amountText),
        token.decimals,
        separatedByComma,
      ),
    )
  }
  return lines
}

/** The list as a whole: repeats, the total of the valid lines, and whether it may be reviewed. */
export function checkList(lines: readonly BatchLine[]): BatchList {
  const repeats = new Map<string, number>()
  let total = 0n
  let invalid = 0
  for (const line of lines) {
    repeats.set(line.address, (repeats.get(line.address) ?? 0) + 1)
    if (line.issue !== null) {
      invalid += 1
    } else if (line.amount !== null) {
      total += line.amount
    }
  }
  const over = Math.max(0, lines.length - BATCH_MAX_LINES)
  return {
    lines: [...lines],
    repeats,
    total,
    invalid,
    over,
    ready: lines.length > 0 && over === 0 && invalid === 0,
  }
}

/** A line as spark.ts prepares it, once the list checked. */
export type BatchOrder = { address: string; amount: bigint }

/** Why what the SDK resolved does not match the list, with the lines it names when it names any. */
export type BatchMismatchKind = 'count' | 'invoice' | 'destination' | 'amount' | 'token' | 'total'

/** The shape of the SDK's prepare answer that the match reads, so this stays free of the binding. */
export type ResolvedBatch = {
  recipients: readonly {
    destination: { tag: string; inner: unknown }
    amount: bigint
    tokenIdentifier: string | undefined
  }[]
  totals: readonly { tokenIdentifier: string | undefined; amount: bigint }[]
}

/**
 * Whether the SDK resolved exactly the list: the same count in the same order, each destination a plain
 * Spark address equal to the line's, each amount and token the line's, and one total, of this token,
 * equal to the list's sum. Null when it did; otherwise the first kind of difference and every line it
 * names.
 */
export function matchResolved(
  resolved: ResolvedBatch,
  tokenIdentifier: string,
  orders: readonly BatchOrder[],
): { kind: BatchMismatchKind; lines: number[] } | null {
  if (resolved.recipients.length !== orders.length) {
    return { kind: 'count', lines: [] }
  }
  const named = (test: (i: number) => boolean): number[] => orders.map((_, i) => i).filter(test)
  const recipient = (i: number) => resolved.recipients[i]
  const invoices = named(i => recipient(i).destination.tag !== 'SparkAddress')
  if (invoices.length > 0) {
    return { kind: 'invoice', lines: invoices }
  }
  const destinations = named(i => {
    const inner = recipient(i).destination.inner as { address?: unknown } | null
    return inner?.address !== orders[i].address
  })
  if (destinations.length > 0) {
    return { kind: 'destination', lines: destinations }
  }
  const tokens = named(i => recipient(i).tokenIdentifier !== tokenIdentifier)
  if (tokens.length > 0) {
    return { kind: 'token', lines: tokens }
  }
  const amounts = named(i => recipient(i).amount !== orders[i].amount)
  if (amounts.length > 0) {
    return { kind: 'amount', lines: amounts }
  }
  const sum = orders.reduce((acc, order) => acc + order.amount, 0n)
  const totals = resolved.totals
  if (
    totals.length !== 1 ||
    totals[0].tokenIdentifier !== tokenIdentifier ||
    totals[0].amount !== sum
  ) {
    return { kind: 'total', lines: [] }
  }
  return null
}

export type PayGate = 'ok' | 'notSynced' | 'over'

/**
 * Whether a reviewed batch may be paid now: only on a balance from a synced read that covers the total.
 * A balance not read yet counts as not synced.
 */
export function batchPayGate(
  total: bigint,
  balance: bigint | null,
  sync: 'synced' | 'waiting' | 'stale',
): PayGate {
  if (sync !== 'synced' || balance === null) {
    return 'notSynced'
  }
  return total <= balance ? 'ok' : 'over'
}
