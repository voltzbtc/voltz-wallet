import NativeVoltzDnssec from '../../specs/NativeVoltzDnssec'

// The one reader of the DNSSEC bridge (specs/NativeVoltzDnssec.ts). It carries DNS wire answers from
// one DNS-over-HTTPS resolver to native/dnssec and back, and nothing it fetches is trusted on its own:
// the record comes only from the crate's verdict, which proves the chain from the root anchors on the
// device (BIP-353 asks the client not to rely on a remote resolver). Whatever goes wrong answers null,
// and the caller then reads the name as the SDK does, so a fault here can only send a name down the
// path every build had before this one.

// On, a name's record is proved on the device before the SDK reads the name. Off, every name goes
// straight to the SDK's parse.
export const BIP353_DNS_FIRST = true

// What the suite forced, or null for the shipped value.
let forced: boolean | null = null

export function bip353DnsFirst(): boolean {
  return forced ?? BIP353_DNS_FIRST
}

// For the suite alone: forces the switch either way, and null hands it back. Outside Jest the switch
// stays what it ships as, whatever is asked.
export function __setBip353DnsFirstForTests(on: boolean | null): void {
  forced = __DEV__ && process.env.NODE_ENV === 'test' ? on : null
}

// Wire format (RFC 8484), so the answer is the bytes the crate parses; Cloudflare's JSON form joins a
// TXT record's strings with a space, which is not the record.
export const DOH_URL = 'https://cloudflare-dns.com/dns-query'
// The whole proof, every query and both bridge calls. A read past it is dropped, never kept.
export const NAME_DNS_LIMIT_MS = 4_000
// dnssec-prover asks at most 20 queries for one proof, and the crate takes at most 20 answers.
const MAX_QUERIES = 20
// A DNS message is at most 65535 bytes, and the crate refuses a longer answer.
const MAX_ANSWER_BYTES = 65_535

// The SDK's rule for a BIP-353 name (parse_bip_353, input/parser/mod.rs at 0.29.0): labels of ASCII
// letters, digits, hyphens and underscores, none empty, the user part at most 63 bytes and each label
// of the domain at most 63.
const LABEL = /^[A-Za-z0-9_-]+$/
const MAX_PART = 63

export type NameParts = { user: string; domain: string }

// The user and domain of a name, or null for text outside the SDK's rule. Checked before any bridge
// call: iOS ends a string at its first NUL on the way to a native module, so text the rule would
// refuse could reach the crate as a different, valid name.
export function bip353Parts(text: string): NameParts | null {
  const bare = text.startsWith('₿') ? text.slice(1) : text
  const at = bare.indexOf('@')
  if (at < 0) {
    return null
  }
  const user = bare.slice(0, at)
  const domain = bare.slice(at + 1)
  const domainLabels = domain.split('.')
  const ruled =
    [...user.split('.'), ...domainLabels].every(label => LABEL.test(label)) &&
    user.length <= MAX_PART &&
    domainLabels.every(label => label.length <= MAX_PART)
  return ruled ? { user, domain } : null
}

// A record the crate proved, as it answered it. The window and the cache limit are in seconds.
export type ProvedRecord = {
  uri: string
  validFrom: number
  expires: number
  maxCacheTtl: number
}

const HEX = /^(?:[0-9a-f]{2})+$/

function bytesOf(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

function hexOf(bytes: Uint8Array): string {
  let hex = ''
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Base64url with no padding, as RFC 8484 asks of the dns parameter.
function base64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes[i] * 65_536 + (bytes[i + 1] ?? 0) * 256 + (bytes[i + 2] ?? 0)
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6))
    for (let c = 0; c < chars; c++) {
      out += B64URL[Math.floor(n / 64 ** (3 - c)) % 64]
    }
  }
  return out
}

type Step = { queries: string[]; proof: string | null }

function readJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function readStep(text: string): Step | null {
  const step = readJson(text)
  if (!step || !Array.isArray(step.queries)) {
    return null
  }
  const queries = step.queries
  if (!queries.every(query => typeof query === 'string' && HEX.test(query))) {
    return null
  }
  const proof = step.proof
  if (proof !== null && (typeof proof !== 'string' || !HEX.test(proof))) {
    return null
  }
  return { queries: queries as string[], proof }
}

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function readRecord(text: string): ProvedRecord | null {
  const verdict = readJson(text)
  if (!verdict) {
    return null
  }
  const { record, validFrom, expires, maxCacheTtl } = verdict
  if (
    typeof record !== 'string' ||
    !/^bitcoin:/i.test(record) ||
    !count(validFrom) ||
    !count(expires) ||
    !count(maxCacheTtl)
  ) {
    return null
  }
  return { uri: record, validFrom, expires, maxCacheTtl }
}

// One query, as the crate built it, and the resolver's answer in hex. A failure answers inside an HTTP
// 200 as a DNS rcode, which the crate reads; any other status, or a body that is no DNS message, throws.
async function ask(query: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${DOH_URL}?dns=${base64Url(bytesOf(query))}`, {
    headers: { accept: 'application/dns-message' },
    signal,
  })
  if (response.status !== 200) {
    throw new Error(`resolver answered ${response.status}`)
  }
  const body = new Uint8Array(await response.arrayBuffer())
  if (body.length === 0 || body.length > MAX_ANSWER_BYTES) {
    throw new Error('resolver answer out of bounds')
  }
  return hexOf(body)
}

type Bridge = NonNullable<typeof NativeVoltzDnssec>

// The crate rebuilds its proof builder from every answer so far on each step, and names every query
// asked so far, so the ones past those already sent are the next round, fetched together. Once the read
// is over, no answer, step or query in flight leads to another call to the bridge or the resolver.
async function prove(bridge: Bridge, { user, domain }: NameParts, signal: AbortSignal): Promise<ProvedRecord | null> {
  const answers: string[] = []
  for (;;) {
    if (signal.aborted) {
      return null
    }
    const step = readStep(await bridge.step(user, domain, answers.join(',')))
    if (!step || signal.aborted) {
      return null
    }
    if (step.proof !== null) {
      return readRecord(await bridge.verify(user, domain, step.proof))
    }
    const round = step.queries.slice(answers.length)
    if (round.length === 0 || step.queries.length > MAX_QUERIES) {
      return null
    }
    answers.push(...(await Promise.all(round.map(query => ask(query, signal)))))
  }
}

// The record the crate proves for this name within NAME_DNS_LIMIT_MS, or null: text outside the SDK's
// rule, a build without the crate, a resolver out of reach or answering anything but a proof, a proof
// that fails, or the limit.
export async function proveName(text: string): Promise<ProvedRecord | null> {
  const parts = bip353Parts(text)
  const bridge = NativeVoltzDnssec
  if (!parts || !bridge) {
    return null
  }
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), NAME_DNS_LIMIT_MS)
  })
  try {
    return await Promise.race([prove(bridge, parts, abort.signal).catch(() => null), limit])
  } finally {
    clearTimeout(timer)
    // Whatever is still out after an answer, a failure or the limit is of no use.
    abort.abort()
  }
}
