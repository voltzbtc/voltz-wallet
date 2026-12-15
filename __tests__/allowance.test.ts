import * as fs from 'fs'
import * as path from 'path'
import { bech32m } from '@scure/base'
import {
  ALLOWANCES_LIVE,
  ALLOWANCE_REASON,
  CLOCK_STALE_REVOKE,
  CLOCK_TOO_FAR_AHEAD,
  CLOCK_TOO_OLD,
  PULL_CLOCK_MARGIN_SEC,
  PULL_RETRY_SAFE_SEC,
  CANCEL_REREADS,
  ALLOWANCE_TOKEN,
  canonicalAddress,
  partyOf,
  DEFAULT_VALIDITY,
  VOLTZ_SPARK_ADDRESSES,
  __setAllowancesLiveForTests,
  activeFirst,
  activityLabel,
  allowanceErrorKey,
  allowancesLive,
  balanceCard,
  cancelKey,
  chargeVerdict,
  cancelState,
  classifyPullOutcome,
  expiryFor,
  isClockError,
  maxThisCharge,
  parseAllowanceAmount,
  pullDeadlinePassed,
  pullDeadlineSec,
  pullOutcomeKey,
  readAllowanceForm,
  receivedRowState,
  refuseSpender,
  remainingOf,
  revokeRunOf,
  shortAddress,
  reviewLineKey,
  detailLineKey,
  statusKey,
  streetSpendOf,
  updatedNotices,
  usageNotices,
  type Account2Answer,
  type AllowanceBalance,
  type AllowanceForm,
  type ChargeVerdict,
  type ListRead,
  type PullAnswer,
  type PullCall,
  type ReceivedRow,
  type UsageNotice,
} from '../src/wallet/allowance'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  ChargeInDoubt,
  ChargeNotPrepared,
  ReceiveHeldByExit,
  SpendHeldByExit,
  SpendNotNoted,
  StreetCheckNeeded,
  WalletNotActive,
  WalletNotConnected,
} from '../src/wallet/errors'
import { sparkAddressKey } from '../src/wallet/satsfactionWidget'
import { USDB } from '../src/wallet/tokens'

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)))

// A plain Spark address for a key, or an invoice when fields follow the key.
function addressOf(key: string, prefix = 'spark', extra: number[] = []): string {
  return bech32m.encode(prefix, bech32m.toWords(Uint8Array.from([0x0a, 0x21, ...hex(key), ...extra])), false)
}

const OWN_KEY = `02${'11'.repeat(32)}`
const ACCOUNT2_KEY = `03${'22'.repeat(32)}`
const OTHER_KEY = `02${'33'.repeat(32)}`
const OWN = [addressOf(OWN_KEY), addressOf(ACCOUNT2_KEY)]
const OTHER = addressOf(OTHER_KEY)
// The treasury's identity key, VOLTZGW_OPERATOR_PUBKEY in k8s-apps apps/voltzapp/gateway-deployment.yaml.
const TREASURY_KEY = '02e582b633d49726dde353caad949a7a8b797c4a11a739840e456402cc241fae4e'
const NOW_MS = Date.UTC(2026, 11, 14, 12, 0, 0)

describe('the switch', () => {
  afterEach(() => __setAllowancesLiveForTests(null))

  test('ships off', () => {
    expect(ALLOWANCES_LIVE).toBe(false)
    expect(allowancesLive()).toBe(false)
  })

  test('under Jest the seam forces it either way, and null hands it back', () => {
    __setAllowancesLiveForTests(true)
    expect(allowancesLive()).toBe(true)
    __setAllowancesLiveForTests(false)
    expect(allowancesLive()).toBe(false)
    __setAllowancesLiveForTests(true)
    __setAllowancesLiveForTests(null)
    expect(allowancesLive()).toBe(ALLOWANCES_LIVE)
  })

  // A release bundle has __DEV__ false. NODE_ENV is inlined when the file is built, so only __DEV__
  // can be changed at run time.
  test('in a bundle without __DEV__ the seam changes nothing', () => {
    const global = globalThis as { __DEV__?: boolean }
    const wasDev = global.__DEV__
    global.__DEV__ = false
    try {
      __setAllowancesLiveForTests(true)
      expect(allowancesLive()).toBe(ALLOWANCES_LIVE)
    } finally {
      global.__DEV__ = wasDev
    }
  })
})

describe('who can be the spender', () => {
  test('the Voltz list holds the treasury, built from its identity key', () => {
    expect(VOLTZ_SPARK_ADDRESSES.length).toBeGreaterThan(0)
    expect(VOLTZ_SPARK_ADDRESSES.map(sparkAddressKey)).toContain(TREASURY_KEY)
  })

  test.each(VOLTZ_SPARK_ADDRESSES.map(address => [address]))('refuses the Voltz address %s', address => {
    expect(refuseSpender(address, OWN)).toBe('allowance.form.err.voltz')
    expect(refuseSpender(address.toUpperCase(), OWN)).toBe('allowance.form.err.voltz')
    expect(refuseSpender(` ${address} `, OWN)).toBe('allowance.form.err.voltz')
    expect(refuseSpender(addressOf(sparkAddressKey(address), 'sp'), OWN)).toBe('allowance.form.err.voltz')
  })

  test.each(OWN.map(address => [address]))('refuses the wallet’s own address %s, however spelled', address => {
    expect(refuseSpender(address, OWN)).toBe('allowance.form.err.own')
    expect(refuseSpender(address.toUpperCase(), OWN)).toBe('allowance.form.err.own')
    expect(refuseSpender(addressOf(sparkAddressKey(address), 'sp'), OWN)).toBe('allowance.form.err.own')
  })

  test('takes any other plain mainnet address', () => {
    expect(refuseSpender(OTHER, OWN)).toBeNull()
    expect(refuseSpender(addressOf(OTHER_KEY, 'sp'), OWN)).toBeNull()
  })

  test('an invoice is a payment request, not an address', () => {
    expect(refuseSpender(addressOf(OTHER_KEY, 'spark', [0x12, 0x02, 0x01, 0x02]), OWN)).toBe('allowance.form.err.invoice')
  })

  test.each([
    ['a lightning address', 'ana@usevoltz.app'],
    ['a bitcoin address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['a testnet address', addressOf(OTHER_KEY, 'sparkt')],
    ['a broken checksum', `${OTHER.slice(0, -1)}${OTHER.endsWith('q') ? 'p' : 'q'}`],
    ['a key of the wrong length', bech32m.encode('spark', bech32m.toWords(Uint8Array.from([0x0a, 0x20, ...hex(OTHER_KEY).slice(1)])), false)],
    ['an empty field', ''],
  ])('%s is not a Spark address', (_name, address) => {
    expect(refuseSpender(address, OWN)).toBe('allowance.form.err.notSpark')
  })
})

describe('amounts are exact base units', () => {
  test.each([
    ['10,5', 10_500_000n],
    ['10.5', 10_500_000n],
    ['0,000001', 1n],
    ['1,500000000', 1_500_000n],
    [',5', 500_000n],
    ['7,', 7_000_000n],
    [' 25 ', 25_000_000n],
    ['9007199254,740991', 9_007_199_254_740_991n],
  ])('%s is %p', (text, units) => {
    expect(parseAllowanceAmount(text)).toEqual({ units })
  })

  // What a keyboard in Arabic, Persian or Urdu types: Eastern Arabic digits, their Persian forms, and the
  // Arabic decimal separator U+066B.
  test.each([
    ['Arabic digits', '\u0661\u0660', 10_000_000n],
    ['Arabic digits with the Arabic decimal separator', '\u0661\u0660\u066B\u0665', 10_500_000n],
    ['Arabic digits with a comma', '\u0667,', 7_000_000n],
    ['Persian digits', '\u06F2\u06F5', 25_000_000n],
    ['Persian digits with the Arabic decimal separator', '\u06F0\u066B\u06F0\u06F0\u06F0\u06F0\u06F0\u06F1', 1n],
    ['digits of both scripts', '1\u0662\u06F3', 123_000_000n],
  ])('%s read as the same amount', (_name, text, units) => {
    expect(parseAllowanceAmount(text)).toEqual({ units })
  })

  test('a place past the decimals in Arabic digits is refused, never rounded', () => {
    expect(parseAllowanceAmount('\u0660\u066B\u0660\u0660\u0660\u0660\u0660\u0660\u0661')).toEqual({
      error: 'allowance.form.err.decimals',
      count: 6,
    })
  })

  test('a place past the token’s decimals is refused, never rounded', () => {
    expect(parseAllowanceAmount('0,0000001')).toEqual({ error: 'allowance.form.err.decimals', count: 6 })
    expect(parseAllowanceAmount('1.1234567')).toEqual({ error: 'allowance.form.err.decimals', count: 6 })
  })

  test.each([
    ['nothing', ''],
    ['spaces alone', '  '],
    ['a mark alone', ','],
    ['the Arabic decimal separator alone', '\u066B'],
    ['zero', '0'],
    ['zero with places', '0,000000'],
    ['Arabic zero', '\u0660'],
  ])('%s asks for an amount above zero', (_name, text) => {
    expect(parseAllowanceAmount(text)).toEqual({ error: 'allowance.form.err.zero' })
  })

  test.each([
    ['negative', '-5'],
    ['scientific notation', '1e3'],
    ['scientific notation with a mark', '1.5e2'],
    ['a sign', '+5'],
    ['both marks', '1.000,5'],
    ['one mark twice', '1,000,5'],
    ['one mark twice in Arabic digits', '\u0660.\u0660\u0661\u0660.\u0660\u0665'],
    ['a space inside', '1 000'],
    ['letters', 'abc'],
    ['infinity', 'Infinity'],
    ['the Arabic thousands separator', '\u0661\u066C\u0660\u0660\u0660'],
    ['the Arabic decimal separator with a comma', '\u0661\u066B\u0660,\u0665'],
    ['the Arabic decimal separator twice', '\u0661\u066B\u0660\u066B\u0665'],
  ])('%s is refused as not valid, never as zero', (_name, text) => {
    expect(parseAllowanceAmount(text)).toEqual({ error: 'allowance.form.err.invalid' })
  })

  test('the token is USDB, 6 decimals', () => {
    expect(ALLOWANCE_TOKEN).toBe(USDB)
    expect(ALLOWANCE_TOKEN.decimals).toBe(6)
  })
})

describe('the street protection counts the whole total', () => {
  const MAX = BigInt(Number.MAX_SAFE_INTEGER)

  test('exact up to the largest safe integer', () => {
    expect(streetSpendOf(MAX)).toEqual({
      spend: { kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: Number.MAX_SAFE_INTEGER },
    })
    expect(streetSpendOf(10_500_000n)).toEqual({
      spend: { kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: 10_500_000 },
    })
  })

  test('refused one unit past it', () => {
    expect(streetSpendOf(MAX + 1n)).toEqual({ error: 'allowance.form.err.tooLarge' })
    expect(streetSpendOf(2n ** 127n)).toEqual({ error: 'allowance.form.err.tooLarge' })
  })
})

describe('the form', () => {
  const form = (over: Partial<AllowanceForm> = {}): AllowanceForm => ({
    who: OTHER,
    name: ' Aluguel ',
    total: '100',
    perCharge: null,
    chip: DEFAULT_VALIDITY,
    ...over,
  })

  test('the per-charge limit is the total until changed, and the default lasts 30 days', () => {
    expect(readAllowanceForm(form(), OWN, NOW_MS)).toEqual({
      draft: {
        spenderAddress: OTHER,
        name: 'Aluguel',
        tokenIdentifier: USDB.identifier,
        maxTotal: 100_000_000n,
        maxPerPayment: 100_000_000n,
        expiryTime: BigInt(NOW_MS / 1000 + 30 * 86_400),
        spend: { kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: 100_000_000 },
      },
    })
  })

  test('a per-charge limit up to the total is kept', () => {
    const read = readAllowanceForm(form({ perCharge: '25,5' }), OWN, NOW_MS)
    expect('draft' in read && read.draft.maxPerPayment).toBe(25_500_000n)
    const equal = readAllowanceForm(form({ perCharge: '100' }), OWN, NOW_MS)
    expect('draft' in equal && equal.draft.maxPerPayment).toBe(100_000_000n)
  })

  test('a per-charge limit above the total is refused', () => {
    expect(readAllowanceForm(form({ perCharge: '100,000001' }), OWN, NOW_MS)).toEqual({
      errors: { perCharge: { key: 'allowance.form.err.perAboveTotal' } },
    })
  })

  test('every field reports its own error', () => {
    expect(readAllowanceForm(form({ who: OWN[1], total: '0', perCharge: '1,1234567' }), OWN, NOW_MS)).toEqual({
      errors: {
        who: { key: 'allowance.form.err.own' },
        total: { key: 'allowance.form.err.zero', count: undefined },
        perCharge: { key: 'allowance.form.err.decimals', count: 6 },
      },
    })
  })

  test('a total past what the street protection holds exactly is too large', () => {
    expect(readAllowanceForm(form({ total: '9007199254,740992' }), OWN, NOW_MS)).toEqual({
      errors: { total: { key: 'allowance.form.err.tooLarge' } },
    })
  })

  test.each([
    ['days30', 30],
    ['days90', 90],
    ['year1', 365],
  ] as const)('%s ends %p days from now, in Unix seconds', (chip, days) => {
    expect(expiryFor(chip, NOW_MS + 999)).toBe(BigInt(NOW_MS / 1000 + days * 86_400))
  })
})

describe('the spender goes out in the spelling the SDK returns (item 35)', () => {
  // Measured on 0.29.0 (15/12): create and list answer every spelling below with the lowercase spark1 form.
  const SPELLINGS = [
    ['upper case', OTHER.toUpperCase()],
    ['the legacy prefix', addressOf(OTHER_KEY, 'sp')],
    ['the legacy prefix in upper case', addressOf(OTHER_KEY, 'sp').toUpperCase()],
    ['spaces around it', `  ${OTHER}\n`],
  ] as const

  test.each(SPELLINGS)('%s becomes the lowercase spark1 address of the same key', (_, spelling) => {
    expect(canonicalAddress(spelling)).toBe(OTHER)
    expect(partyOf(canonicalAddress(spelling))).toBe(OTHER_KEY)
  })

  test.each(SPELLINGS)('a draft typed with %s carries the canonical spelling', (_, spelling) => {
    const read = readAllowanceForm(
      { who: spelling, name: '', total: '1', perCharge: null, chip: DEFAULT_VALIDITY },
      OWN,
      NOW_MS,
    )
    expect((read as { draft: { spenderAddress: string } }).draft.spenderAddress).toBe(OTHER)
  })

  test('the canonical spelling stays as it is', () => {
    expect(canonicalAddress(OTHER)).toBe(OTHER)
    expect(OTHER.startsWith('spark1')).toBe(true)
  })

  test('an invoice and text that is no Spark address come back trimmed and unchanged', () => {
    const invoice = addressOf(OTHER_KEY, 'SP', [0x12, 0x00])
    expect(canonicalAddress(` ${invoice} `)).toBe(invoice)
    expect(canonicalAddress(' bc1qnotspark ')).toBe('bc1qnotspark')
  })
})

describe('the review always says the total can go at any time', () => {
  test('in one charge when the per-charge limit is the total', () => {
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 100n })).toBe('allowance.review.noIntervalOne')
  })

  test('in charges up to the per-charge limit otherwise', () => {
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 99n })).toBe('allowance.review.noInterval')
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 1n })).toBe('allowance.review.noInterval')
  })
})

describe("T5 repeats the review's line only while the authorization is active", () => {
  const active = { status: 'active' as const, maxTotal: 100n, maxPerPayment: 10n, spentAmount: 0n }

  test('an active one takes the line the review drew', () => {
    expect(detailLineKey(active)).toBe('allowance.review.noInterval')
    expect(detailLineKey({ ...active, maxPerPayment: 100n })).toBe('allowance.review.noIntervalOne')
  })

  test('a per-charge limit that is unlimited or above the total lets the whole of it go in one charge', () => {
    expect(detailLineKey({ ...active, maxPerPayment: null })).toBe('allowance.review.noIntervalOne')
    expect(detailLineKey({ ...active, maxPerPayment: 101n })).toBe('allowance.review.noIntervalOne')
  })

  test('cancelled, expired and used up take no line', () => {
    expect(detailLineKey({ ...active, status: 'revoked' })).toBeNull()
    expect(detailLineKey({ ...active, status: 'expired' })).toBeNull()
    expect(detailLineKey({ ...active, status: 'exhausted' })).toBeNull()
  })

  test('an unlimited total has no figure for the line to name, so it takes none', () => {
    expect(detailLineKey({ ...active, maxTotal: null })).toBeNull()
  })

  test('a partial spend that still leaves room for more than one charge keeps the line of several', () => {
    expect(detailLineKey({ ...active, maxPerPayment: 30n, spentAmount: 50n })).toBe('allowance.review.noInterval')
  })

  test('what is left fitting in one charge takes the line of one, though the terms as created did not', () => {
    expect(detailLineKey({ ...active, maxPerPayment: 30n, spentAmount: 80n })).toBe('allowance.review.noIntervalOne')
    expect(detailLineKey({ ...active, maxPerPayment: 30n, spentAmount: 70n })).toBe('allowance.review.noIntervalOne')
    expect(detailLineKey({ ...active, maxPerPayment: 30n, spentAmount: 69n })).toBe('allowance.review.noInterval')
  })

  test('nothing left takes no line, even while the operator still says active', () => {
    expect(detailLineKey({ ...active, spentAmount: 100n })).toBeNull()
    expect(detailLineKey({ ...active, spentAmount: 130n })).toBeNull()
    expect(detailLineKey({ ...active, maxPerPayment: null, spentAmount: 100n })).toBeNull()
  })

  test('an unlimited per-charge limit after a spend lets the whole of what is left go in one charge', () => {
    expect(detailLineKey({ ...active, maxPerPayment: null, spentAmount: 40n })).toBe('allowance.review.noIntervalOne')
  })
})

describe('an allowance in the list', () => {
  const view = { maxPerPayment: 30n, maxTotal: 100n, spentAmount: 0n, status: 'active' as const }

  test('names its status, and Cancelling only while a revoke of an active one is in flight', () => {
    expect(statusKey('active', false)).toBe('allowance.status.active')
    expect(statusKey('exhausted', false)).toBe('allowance.status.exhausted')
    expect(statusKey('expired', false)).toBe('allowance.status.expired')
    expect(statusKey('revoked', false)).toBe('allowance.status.revoked')
    expect(statusKey('active', true)).toBe('allowance.status.revoking')
    expect(statusKey('revoked', true)).toBe('allowance.status.revoked')
  })

  test('what is left is the total less the operator’s count, never below zero', () => {
    expect(remainingOf(view)).toBe(100n)
    expect(remainingOf({ ...view, spentAmount: 99n })).toBe(1n)
    expect(remainingOf({ ...view, spentAmount: 100n })).toBe(0n)
    expect(remainingOf({ ...view, spentAmount: 130n })).toBe(0n)
    expect(remainingOf({ ...view, maxTotal: null })).toBeNull()
  })

  test('one charge takes the smaller of the per-charge limit and what is left', () => {
    expect(maxThisCharge(view)).toBe(30n)
    expect(maxThisCharge({ ...view, spentAmount: 80n })).toBe(20n)
    expect(maxThisCharge({ ...view, spentAmount: 70n })).toBe(30n)
    expect(maxThisCharge({ ...view, maxPerPayment: null, spentAmount: 40n })).toBe(60n)
    expect(maxThisCharge({ ...view, maxTotal: null })).toBe(30n)
    expect(maxThisCharge({ ...view, maxTotal: null, maxPerPayment: null })).toBeNull()
  })

  test('the active ones are drawn first, and each group keeps the order it was received in', () => {
    const received = [
      { id: 'r1', status: 'revoked' as const },
      { id: 'a1', status: 'active' as const },
      { id: 'x1', status: 'expired' as const },
      { id: 'a2', status: 'active' as const },
      { id: 'e1', status: 'exhausted' as const },
      { id: 'r2', status: 'revoked' as const },
      { id: 'a3', status: 'active' as const },
    ]
    const before = [...received]
    expect(activeFirst(received).map(row => row.id)).toEqual(['a1', 'a2', 'a3', 'r1', 'x1', 'e1', 'r2'])
    expect(received).toEqual(before)
    expect(activeFirst([])).toEqual([])
  })

  test.each(['exhausted', 'expired', 'revoked'] as const)('nothing can be charged on one %s', status => {
    expect(maxThisCharge({ ...view, status })).toBe(0n)
  })
})

describe('a cancel is cancelled only when a list read after the revoke says Revoked', () => {
  const AT = 1_000
  const read = (startedAt: number, status: ListRead['status']): ListRead => ({ startedAt, status })

  test('before and during the revoke', () => {
    expect(cancelState({ phase: 'idle' }, [read(AT + 1, 'revoked')])).toBe('none')
    expect(cancelState({ phase: 'inFlight' }, [read(AT + 1, 'revoked')])).toBe('revoking')
  })

  test('a revoke that rejected failed, whatever the list says', () => {
    expect(cancelState({ phase: 'rejected' }, [])).toBe('failed')
    expect(cancelState({ phase: 'rejected' }, [read(AT + 1, 'revoked')])).toBe('failed')
  })

  test('resolved with the list still Active waits', () => {
    expect(cancelState({ phase: 'resolved', at: AT }, [])).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'active')])).toBe('waiting')
  })

  test('resolved and a list read after it says Revoked is cancelled', () => {
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'active'), read(AT + 2, 'revoked')])).toBe('cancelled')
  })

  test('a list read that started before the revoke resolved does not count', () => {
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT - 1, 'revoked')])).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT, 'revoked')])).toBe('waiting')
  })

  test('an absent or any other status is not a confirmation', () => {
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'absent'), read(AT + 2, 'expired')])).toBe('waiting')
  })

  test(`still Active after the first read and ${CANCEL_REREADS} more is not confirmed`, () => {
    const reads = Array.from({ length: CANCEL_REREADS + 1 }, (_, i) => read(AT + 1 + i, 'active'))
    expect(cancelState({ phase: 'resolved', at: AT }, reads.slice(0, CANCEL_REREADS))).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, reads)).toBe('notConfirmed')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT - 5, 'active'), ...reads.slice(0, CANCEL_REREADS)])).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, [...reads, read(AT + 9, 'revoked')])).toBe('cancelled')
  })
  test('a read that failed after the revoke counts toward the re-reads and confirms nothing', () => {
    const failed = Array.from({ length: CANCEL_REREADS + 1 }, (_, i) => read(AT + 1 + i, 'unread'))
    expect(cancelState({ phase: 'resolved', at: AT }, failed.slice(0, CANCEL_REREADS))).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, failed)).toBe('notConfirmed')
  })

  test('a revoke with no answer is not confirmed, whatever a list says (I2)', () => {
    expect(cancelState({ phase: 'unanswered' }, [])).toBe('notConfirmed')
    expect(cancelState({ phase: 'unanswered' }, [read(AT + 1, 'revoked'), read(AT + 2, 'revoked')])).toBe('notConfirmed')
  })
})

describe('the notices after a reread', () => {
  const notice = (id: string, amount: bigint): UsageNotice => ({ id, name: id, amount })

  // R-I5. A notice moves only up, so the amount saved after it is one it showed.
  test('each keeps what it showed unless the reread saw more, and a new one joins the end', () => {
    expect(updatedNotices([], [notice('a', 2n)])).toEqual([notice('a', 2n)])
    expect(updatedNotices([notice('a', 2n)], [notice('a', 3n)])).toEqual([notice('a', 3n)])
    expect(updatedNotices([notice('a', 2n)], [notice('a', 2n)])).toEqual([notice('a', 2n)])
    expect(updatedNotices([notice('a', 2n)], [notice('a', 1n)])).toEqual([notice('a', 2n)])
    expect(updatedNotices([notice('a', 2n)], [])).toEqual([notice('a', 2n)])
    expect(updatedNotices([notice('a', 2n), notice('b', 1n)], [notice('c', 5n), notice('b', 4n)])).toEqual([
      notice('a', 2n),
      notice('b', 4n),
      notice('c', 5n),
    ])
  })
})

describe('the window after a resolved revoke', () => {
  const AT = 1_000
  const read = (startedAt: number, status: ListRead['status']): ListRead => ({ startedAt, status })

  // R-I3. When the window ends with no read saying Revoked, the cancel is not confirmed, however few
  // reads answered; a Revoked read still makes it cancelled.
  test('ends not confirmed with fewer reads than the re-reads, and cancelled only from a Revoked read', () => {
    expect(cancelState({ phase: 'resolved', at: AT }, [], true)).toBe('notConfirmed')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'unread')], true)).toBe('notConfirmed')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'active')], false)).toBe('waiting')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT + 1, 'revoked')], true)).toBe('cancelled')
    expect(cancelState({ phase: 'resolved', at: AT }, [read(AT - 1, 'revoked')], true)).toBe('notConfirmed')
    expect(cancelKey({ phase: 'resolved', at: AT }, [], true)).toBe('allowance.cancel.notConfirmed')
  })

  test('the window says nothing of a revoke that did not resolve', () => {
    expect(cancelState({ phase: 'inFlight' }, [], true)).toBe('revoking')
    expect(cancelState({ phase: 'rejected' }, [], true)).toBe('failed')
    expect(cancelState({ phase: 'idle' }, [], true)).toBe('none')
  })
})

describe('the run a revoke answer ends', () => {
  test('resolved at the moment it answered, rejected with its cause, unanswered as such', () => {
    const cause = new Error('spark error')
    expect(revokeRunOf({ outcome: 'resolved' }, 1_000)).toEqual({ phase: 'resolved', at: 1_000 })
    expect(revokeRunOf({ outcome: 'rejected', cause }, 1_000)).toEqual({ phase: 'rejected', cause })
    expect(revokeRunOf({ outcome: 'unanswered' }, 1_000)).toEqual({ phase: 'unanswered' })
  })
})

describe('the words for where a cancel stands', () => {
  const AT = 1_000
  const read = (startedAt: number, status: ListRead['status']): ListRead => ({ startedAt, status })

  test('one key per state, and none before a cancel', () => {
    expect(cancelKey({ phase: 'idle' }, [])).toBeNull()
    expect(cancelKey({ phase: 'inFlight' }, [])).toBe('allowance.status.revoking')
    expect(cancelKey({ phase: 'resolved', at: AT }, [read(AT + 1, 'active')])).toBe('allowance.cancel.waiting')
    expect(cancelKey({ phase: 'resolved', at: AT }, [read(AT + 1, 'revoked')])).toBe('allowance.cancel.done')
    expect(cancelKey({ phase: 'unanswered' }, [read(AT + 1, 'revoked')])).toBe('allowance.cancel.notConfirmed')
  })

  test('a failure takes the words of its cause', () => {
    expect(cancelKey({ phase: 'rejected', cause: tupleError('NetworkError', 'connection reset') }, [])).toBe(
      'allowance.cancel.failed',
    )
    expect(cancelKey({ phase: 'rejected' }, [])).toBe('allowance.cancel.failed')
    expect(cancelKey({ phase: 'rejected', cause: tupleError('SparkError', CLOCK_STALE_REVOKE) }, [])).toBe(
      'allowance.cancel.clockAhead',
    )
  })

  // R-I1. The general error words say nothing was authorized, or that charges are off, which is false of
  // a cancel; a cancel's refusal reads only as not cancelled, or as the clock.
  test.each([
    ['the main account not synced yet', new AllowanceNotReady('mainNotSynced')],
    ['account 2 busy', new AllowanceNotReady('busy')],
    ['the switch off', new AllowanceNotReady('off')],
    ['account 2 settings unread', new AllowanceNotReady('settings')],
    ['an identity that does not match', new AllowanceIdentityMismatch()],
    ['a refusal before the SDK', new AllowanceRefused('allowance.review.ownAddress')],
    ['an exit alive', new SpendHeldByExit('exit')],
    ['an exit plan unread', new SpendHeldByExit('unread')],
    ['another wallet connected', new WalletNotConnected('wallet-a')],
    ['charges off on the network', { tag: 'TokenAllowance', inner: { reason: ALLOWANCE_REASON.NotEnabled } }],
    ['a network error', { tag: 'NetworkError', inner: ['connection reset'], message: 'connection reset' }],
    ['anything else', new Error('boom')],
  ])('a refusal for %s reads as not cancelled', (_name, cause) => {
    expect(cancelKey({ phase: 'rejected', cause }, [])).toBe('allowance.cancel.failed')
  })

  // Only a stale revoke means the phone was ahead when it created (T5); any other clock refusal of the
  // revoke names the clock as it stands now.
  test.each([
    [CLOCK_STALE_REVOKE, 'allowance.cancel.clockAhead'],
    [CLOCK_TOO_OLD, 'allowance.err.clock'],
    [CLOCK_TOO_FAR_AHEAD, 'allowance.err.clock'],
  ])('a clock refusal (%s) takes the clock words', (text, key) => {
    const cause = { tag: 'SparkError', inner: [text], message: text }
    expect(cancelKey({ phase: 'rejected', cause }, [])).toBe(key)
  })
})

describe('the balance card shows a figure only when its sync allows (D-c, trap 20)', () => {
  const read = (state: 'synced' | 'waiting' | 'stale', lastSyncedAt: number | null = null): Account2Answer<AllowanceBalance> => ({
    kind: 'read',
    sync: { state, lastSyncedAt },
    usdb: 21_000_000n,
    sats: 0n,
  })

  test('in flight and waiting keep the skeleton', () => {
    expect(balanceCard('inFlight', 5)).toEqual({ show: 'loading' })
    expect(balanceCard(read('waiting'), 5)).toEqual({ show: 'loading' })
  })

  test('synced shows the figure, current', () => {
    expect(balanceCard(read('synced'), null)).toEqual({ show: 'figure', usdb: 21_000_000n, sats: 0n, stale: false })
  })

  test('stale shows the figure marked only after a sync on this device, never the zero of a folder that never synced', () => {
    expect(balanceCard(read('stale'), 5)).toEqual({ show: 'figure', usdb: 21_000_000n, sats: 0n, stale: true })
    expect(balanceCard(read('stale', 7), null)).toEqual({ show: 'figure', usdb: 21_000_000n, sats: 0n, stale: true })
    expect(balanceCard(read('stale'), null)).toEqual({ show: 'notRead' })
  })

  test('a failure or no answer shows no figure; a discarded answer changes nothing', () => {
    expect(balanceCard({ kind: 'failed', cause: new Error('x') }, 5)).toEqual({ show: 'notRead' })
    expect(balanceCard({ kind: 'unanswered' }, 5)).toEqual({ show: 'notRead' })
    expect(balanceCard({ kind: 'discarded' }, 5)).toEqual({ show: 'keep' })
  })
})

// Errors in the shapes the binding throws: a TokenAllowance variant with its reason, and tuple variants
// that carry their sentence first.
const allowanceError = (reason: number, details = 'refused') => ({
  tag: 'TokenAllowance',
  inner: { reason, details, docsUrl: '' },
  message: `Token allowance error: ${details}`,
})
const tupleError = (tag: string, sentence: string) => ({ tag, inner: [sentence], message: sentence })

describe('the binding’s allowance reasons', () => {
  test('match TokenAllowanceErrorReason in the installed binding', () => {
    const typings = fs.readFileSync(
      path.join(
        __dirname,
        '../node_modules/@breeztech/breez-sdk-spark-react-native/lib/typescript/module/src/generated/breez_sdk_spark.d.ts',
      ),
      'utf8',
    )
    const block = /export declare enum TokenAllowanceErrorReason \{([^}]*)\}/.exec(typings)
    expect(block).not.toBeNull()
    const declared = Object.fromEntries(
      [...block![1].matchAll(/(\w+) = (\d+)/g)].map(([, name, value]) => [name, Number(value)]),
    )
    expect(declared).toEqual(ALLOWANCE_REASON)
  })
})

// The clock refusals F0 measured, word for word as the Node binding delivers them in Error.message, with
// the numbers of one run. Which SdkError variant the React Native binding carries them in is not measured,
// so each is also read as a SparkError tuple with the same sentence.
const F0_STATUS = 'SparkSdkError: Service error: service connection error: Connection error: status: '
const F0_CLOCK = {
  createBehind: `${F0_STATUS}InvalidArgument, message: "timestamp 1797273467678 is too old (oldest allowed: 1797273528202)"`,
  createAhead: `${F0_STATUS}InvalidArgument, message: "timestamp 1797273957806 is too far in the future (max allowed: 1797273657971)"`,
  pullAhead: `${F0_STATUS}InvalidArgument, message: "client created timestamp too far in the future: 2026-12-14T18:47:13Z, latest allowed: 2026-12-14T18:42:13Z"`,
  revokeStale: `${F0_STATUS}FailedPrecondition, message: "stale revoke request: revoke timestamp 1797273762590 predates grant timestamp 1797273820313"`,
  revokeBehind: `${F0_STATUS}InvalidArgument, message: "timestamp 1797273701525 is too old (oldest allowed: 1797273761629)"`,
}
const f0Shapes = (text: string) => [new Error(text), tupleError('SparkError', text)]

describe('the clock', () => {
  test.each(Object.entries(F0_CLOCK))('is recognised in what F0 measured (%s)', (_name, text) => {
    for (const cause of f0Shapes(text)) {
      expect(isClockError(cause)).toBe(true)
    }
  })

  test('is recognised in the details of an allowance refusal', () => {
    const details = 'timestamp 1797273467678 is too old (oldest allowed: 1797273528202)'
    expect(isClockError(allowanceError(ALLOWANCE_REASON.NotSpendable, details))).toBe(true)
  })

  test.each([
    ['a network error', tupleError('NetworkError', 'connection refused')],
    ['another refusal', tupleError('SparkError', 'request too large')],
    ['the word old alone', tupleError('SparkError', 'old leaves')],
    ['the future alone', tupleError('SparkError', 'in the future')],
    ['a stale pull', allowanceError(ALLOWANCE_REASON.PreparedPullStale, 'prepared pull is stale')],
    ['a revoke refusal', tupleError('SparkError', 'revoke request refused')],
    ['nothing', undefined],
  ])('is nothing more: %s', (_name, cause) => {
    expect(isClockError(cause)).toBe(false)
  })

  test('the texts are the operator’s three', () => {
    expect([CLOCK_TOO_OLD, CLOCK_TOO_FAR_AHEAD, CLOCK_STALE_REVOKE]).toEqual([
      'too old',
      'too far in the future',
      'stale revoke request',
    ])
  })

  test('on create, either way F0 measured says the clock is off', () => {
    for (const cause of [...f0Shapes(F0_CLOCK.createBehind), ...f0Shapes(F0_CLOCK.createAhead)]) {
      expect(allowanceErrorKey('create', cause)).toBe('allowance.err.clock')
    }
  })

  test('on a pull, the refusal F0 measured says the clock is off and keeps the charge open', () => {
    for (const cause of f0Shapes(F0_CLOCK.pullAhead)) {
      expect(allowanceErrorKey('prepare', cause)).toBe('allowance.err.clock')
      expect(classifyPullOutcome({ error: cause }, 'first', false)).toEqual({
        kind: 'checking',
        reasonKey: 'allowance.err.clock',
      })
    }
  })

  test('on revoke, a stale revoke says the phone was ahead when it created, any other the clock', () => {
    for (const cause of f0Shapes(F0_CLOCK.revokeStale)) {
      expect(allowanceErrorKey('revoke', cause)).toBe('allowance.cancel.clockAhead')
    }
    for (const cause of f0Shapes(F0_CLOCK.revokeBehind)) {
      expect(allowanceErrorKey('revoke', cause)).toBe('allowance.err.clock')
    }
  })
})

describe('the words for an error', () => {
  test('creating: the operator’s refusals say nothing was authorized', () => {
    expect(allowanceErrorKey('create', allowanceError(ALLOWANCE_REASON.AlreadyActive))).toBe('allowance.review.alreadyActive')
    expect(allowanceErrorKey('create', allowanceError(ALLOWANCE_REASON.QuotaExceeded))).toBe('allowance.review.quota')
    expect(allowanceErrorKey('create', allowanceError(ALLOWANCE_REASON.NotEnabled))).toBe('allowance.err.notEnabled')
    expect(allowanceErrorKey('create', allowanceError(ALLOWANCE_REASON.NotSpendable))).toBe('allowance.review.refused')
    expect(allowanceErrorKey('create', tupleError('InvalidInput', 'bad spender'))).toBe('allowance.review.refused')
  })

  test.each([
    ['a network error', tupleError('NetworkError', 'connection reset')],
    ['a Spark error', tupleError('SparkError', 'internal')],
    ['a reason this build does not know', allowanceError(99)],
    ['a timeout', new Error('timed out')],
  ])('creating: %s is unknown, so the list is checked', (_name, cause) => {
    expect(allowanceErrorKey('create', cause)).toBe('allowance.review.checking')
  })

  test('creating: refusals made before the SDK', () => {
    expect(allowanceErrorKey('create', new SpendHeldByExit('exit'))).toBe('allowance.review.exitHeld')
    expect(allowanceErrorKey('create', new SpendHeldByExit('unread'))).toBe('emergencyExit.spendHeldUnread')
    expect(allowanceErrorKey('create', new SpendNotNoted(new Error('disk')))).toBe('allowance.review.notNoted')
    expect(allowanceErrorKey('create', new StreetCheckNeeded('over'))).toBe('errors.streetCheck')
  })

  // sparkCreateAllowance checks the wallet before the SDK is asked and again once account 2 opens, so
  // these say nothing was authorized rather than check the list for a create that never went out.
  test.each([
    ['another wallet connected', new WalletNotConnected('second')],
    ['another wallet active', new WalletNotActive('primary')],
    ['a replaced connection', Object.assign(new Error('spark connect superseded'), { name: 'SparkConnectSuperseded' })],
  ])('creating: %s is refused before the SDK, so nothing was authorized', (_name, cause) => {
    expect(allowanceErrorKey('create', cause)).toBe('allowance.err.notReady')
  })

  test('creating: an error that only shares the words of a replaced connection is still checked', () => {
    expect(allowanceErrorKey('create', new Error('spark connect superseded'))).toBe('allowance.review.checking')
  })

  // A transfer with no answer may still land, since a token transfer has no idempotency key (P17).
  test.each(['create', 'revoke', 'prepare'] as const)('a transfer with no answer says to check the balances (%s)', action => {
    expect(allowanceErrorKey(action, new AllowanceTransferUnknown('add', null))).toBe('allowance.move.unknown')
    expect(allowanceErrorKey(action, new AllowanceTransferUnknown('move', new Error('timed out')))).toBe(
      'allowance.move.unknown',
    )
  })

  test.each([
    ['a Spark error', tupleError('SparkError', 'internal')],
    ['a network error', tupleError('NetworkError', 'connection reset')],
    ['a permission refusal', allowanceError(ALLOWANCE_REASON.NotFound)],
    ['anything else', new Error('boom')],
  ])('revoking: %s is never a success', (_name, cause) => {
    expect(allowanceErrorKey('revoke', cause)).toBe('allowance.cancel.failed')
  })

  test('preparing: each refusal has its words, and the payer’s balance is never named', () => {
    const key = (reason: number) => allowanceErrorKey('prepare', allowanceError(reason))
    expect(
      allowanceErrorKey(
        'prepare',
        allowanceError(ALLOWANCE_REASON.PayerInsufficientFunds, "the payer's balance can't cover the pull"),
      ),
    ).toBe('allowance.charge.couldNotCover')
    expect(key(ALLOWANCE_REASON.OverPerPaymentLimit)).toBe('allowance.charge.overPer')
    expect(key(ALLOWANCE_REASON.OverTotalLimit)).toBe('allowance.charge.overTotal')
    expect(key(ALLOWANCE_REASON.Expired)).toBe('allowance.charge.invalid')
    expect(key(ALLOWANCE_REASON.Revoked)).toBe('allowance.charge.invalid')
    expect(key(ALLOWANCE_REASON.NotFound)).toBe('allowance.charge.invalid')
    expect(key(ALLOWANCE_REASON.NotSpendable)).toBe('allowance.charge.invalid')
    expect(key(ALLOWANCE_REASON.RecipientNotAllowed)).toBe('allowance.charge.recipient')
    expect(key(ALLOWANCE_REASON.NotEnabled)).toBe('allowance.charge.notEnabled')
  })

  // D-g. The receiver cannot turn allowances on for the payer, so its words differ from the payer's own.
  test('the switch off at the operator names the side that asked', () => {
    const off = allowanceError(ALLOWANCE_REASON.NotEnabled)
    expect(allowanceErrorKey('prepare', off)).toBe('allowance.charge.notEnabled')
    expect(allowanceErrorKey('create', off)).toBe('allowance.err.notEnabled')
    expect(allowanceErrorKey('read', off)).toBe('allowance.err.notEnabled')
  })

  // err.notEnabled says cancelling still works, so a refused cancel never shows it.
  test('a cancel refused with the switch off says it was not cancelled', () => {
    expect(allowanceErrorKey('revoke', allowanceError(ALLOWANCE_REASON.NotEnabled))).toBe('allowance.cancel.failed')
  })

  test('a list read refused for anything but the switch says the list could not be read', () => {
    const causes = [
      tupleError('NetworkError', 'connection reset'),
      allowanceError(ALLOWANCE_REASON.NotFound),
      new Error('boom'),
    ]
    for (const cause of causes) {
      expect(allowanceErrorKey('read', cause)).toBe('allowance.list.failed')
    }
  })

  // D-s. A prepare moves nothing, and the words say the charge could not be prepared rather than a bare
  // unknown error.
  test('preparing: offline, held by an exit, or anything else', () => {
    expect(allowanceErrorKey('prepare', tupleError('NetworkError', 'connection reset'))).toBe('allowance.charge.offline')
    expect(allowanceErrorKey('prepare', new SpendHeldByExit('exit'))).toBe('allowance.charge.exitHeld')
    expect(allowanceErrorKey('prepare', tupleError('SparkError', 'insufficient funds'))).toBe('allowance.charge.prepareFailed')
    expect(allowanceErrorKey('prepare', new Error('boom'))).toBe('allowance.charge.prepareFailed')
  })

  // D-f. The receiving side is held by its own exit through ReceiveHeldByExit, never SpendHeldByExit.
  test('preparing: a receive held by an exit names the exit, and an unread plan names the plan', () => {
    expect(allowanceErrorKey('prepare', new ReceiveHeldByExit('exit'))).toBe('allowance.charge.exitHeld')
    expect(allowanceErrorKey('prepare', new ReceiveHeldByExit('unread'))).toBe('emergencyExit.receiveHeldUnread')
  })

  test('a receive held by an exit is never the generic error, whatever the action', () => {
    for (const action of ['create', 'revoke'] as const) {
      expect(allowanceErrorKey(action, new ReceiveHeldByExit('exit'))).toBe('emergencyExit.receiveHeld')
      expect(allowanceErrorKey(action, new ReceiveHeldByExit('unread'))).toBe('emergencyExit.receiveHeldUnread')
    }
  })
})

describe('the deadline of a charge in doubt', () => {
  const EXPIRY = 2_000_000_000n
  const DEADLINE = EXPIRY + 720n
  const BOOT = 'boot-a'
  const WRITTEN_AT = 1_999_999_900
  const written = { writtenAtSec: WRITTEN_AT, writtenBoot: { boot: BOOT, ms: 50_000 } }
  // The boot clock moved on by exactly the deadline less the write.
  const fullBoot = 50_000 + Number(DEADLINE - BigInt(WRITTEN_AT)) * 1000

  test('is expiryTime plus 600 s plus the clock margin', () => {
    expect(PULL_RETRY_SAFE_SEC).toBe(600n)
    expect(PULL_CLOCK_MARGIN_SEC).toBe(120n)
    expect(pullDeadlineSec(EXPIRY)).toBe(DEADLINE)
  })

  // Both clocks end it on the same comparison, at the deadline itself.
  test('in the boot of the write it takes both clocks to it', () => {
    const wallAt = Number(DEADLINE) * 1000
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: wallAt, boot: { boot: BOOT, ms: fullBoot } })).toBe(true)
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: wallAt, boot: { boot: BOOT, ms: fullBoot - 1 } })).toBe(false)
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: wallAt - 1, boot: { boot: BOOT, ms: fullBoot } })).toBe(false)
  })

  test('a wall clock set forward does not shorten it in the same boot', () => {
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: Number(DEADLINE) * 1000 + 86_400_000, boot: { boot: BOOT, ms: 50_001 } })).toBe(false)
  })

  test('after a restart the wall clock decides', () => {
    const wallAt = Number(DEADLINE) * 1000
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: wallAt, boot: { boot: 'boot-b', ms: 10 } })).toBe(true)
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: wallAt - 1, boot: { boot: 'boot-b', ms: 10 } })).toBe(false)
  })

  // D3. Nothing tells the boots apart, so the wall clock decides as in another boot, rather than hold the
  // pair forever on a clock that never answers.
  test('with the boot clock unreadable now the wall clock decides', () => {
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: Number(DEADLINE) * 1000, boot: null })).toBe(true)
    expect(pullDeadlinePassed(EXPIRY, written, { wallMs: Number(DEADLINE) * 1000 - 1, boot: null })).toBe(false)
  })

  test('a record written without the boot clock goes by the wall clock', () => {
    const noBoot = { writtenAtSec: WRITTEN_AT, writtenBoot: null }
    expect(pullDeadlinePassed(EXPIRY, noBoot, { wallMs: Number(DEADLINE) * 1000, boot: { boot: BOOT, ms: 1 } })).toBe(true)
    expect(pullDeadlinePassed(EXPIRY, noBoot, { wallMs: Number(DEADLINE) * 1000 - 1, boot: { boot: BOOT, ms: 1 } })).toBe(false)
  })
})

describe('what a pull proves', () => {
  const both = (answer: PullAnswer, call: PullCall = 'resume') => [
    classifyPullOutcome(answer, call, false),
    classifyPullOutcome(answer, call, true),
  ]
  const everyCall = (answer: PullAnswer) => [...both(answer, 'first'), ...both(answer, 'resume')]

  test('Completed is received, before or after the deadline', () => {
    expect(everyCall({ status: 'completed' })).toEqual(Array(4).fill({ kind: 'received' }))
    expect(pullOutcomeKey({ kind: 'received' })).toBe('allowance.charge.received')
  })

  test('only PreparedPullStale is not charged', () => {
    expect(everyCall({ error: allowanceError(ALLOWANCE_REASON.PreparedPullStale) })).toEqual(
      Array(4).fill({ kind: 'notCharged' }),
    )
    expect(pullOutcomeKey({ kind: 'notCharged' })).toBe('allowance.charge.notCharged')
  })

  // A pull resent past its window is refused by the operator as too old, and the SDK reports that
  // refusal as PreparedPullStale carrying the operator's words, which also read as a clock refusal.
  test('a stale pull refused as too old is not charged, on any call', () => {
    const stale = allowanceError(ALLOWANCE_REASON.PreparedPullStale, 'client created timestamp too old: 1765000000')
    expect(isClockError(stale)).toBe(true)
    expect(everyCall({ error: stale })).toEqual(Array(4).fill({ kind: 'notCharged' }))
  })

  const refusals = Object.entries(ALLOWANCE_REASON).filter(([name]) => name !== 'PreparedPullStale')
  // D1. A grant's limits and recipients never change and a grant made again is a new id, so these hold
  // for good; every other refusal can still turn into the pull landing.
  const TERMINAL = ['NotEnabled', 'NotFound', 'Revoked', 'Expired', 'RecipientNotAllowed', 'OverPerPaymentLimit']
  const terminal = refusals.filter(([name]) => TERMINAL.includes(name))
  const open = refusals.filter(([name]) => !TERMINAL.includes(name))

  test('the reasons split into the six that end a first call and the five that keep it open', () => {
    expect(terminal.map(([name]) => name).sort()).toEqual([...TERMINAL].sort())
    expect(open.map(([name]) => name).sort()).toEqual(
      ['AlreadyActive', 'NotSpendable', 'OverTotalLimit', 'PayerInsufficientFunds', 'QuotaExceeded'],
    )
  })

  test.each(terminal)('on the first call, a refusal that nothing later changes (%s) ends with its reason', (_name, reason) => {
    const answer = { error: allowanceError(reason) }
    const outcome = { kind: 'refused', key: allowanceErrorKey('prepare', answer.error) }
    expect(both(answer, 'first')).toEqual([outcome, outcome])
  })

  // D1. The coordinator records the pull as signed before it hears its peers and retries the broadcast,
  // so a budget refusal can still land once a rival reservation is released.
  test.each(open)('on the first call, a refusal that can still turn (%s) keeps checking with its reason, then is final', (_name, reason) => {
    const answer = { error: allowanceError(reason) }
    const reasonKey = allowanceErrorKey('prepare', answer.error)
    expect(both(answer, 'first')).toEqual([
      { kind: 'checking', reasonKey },
      { kind: 'lapsed', reasonKey },
    ])
  })

  test.each([
    ['NotEnabled', ALLOWANCE_REASON.NotEnabled, 'refused', 'allowance.charge.notEnabled'],
    ['Expired', ALLOWANCE_REASON.Expired, 'refused', 'allowance.charge.invalid'],
    ['OverPerPaymentLimit', ALLOWANCE_REASON.OverPerPaymentLimit, 'refused', 'allowance.charge.overPer'],
    ['RecipientNotAllowed', ALLOWANCE_REASON.RecipientNotAllowed, 'refused', 'allowance.charge.recipient'],
    ['OverTotalLimit', ALLOWANCE_REASON.OverTotalLimit, 'checking', 'allowance.charge.overTotal'],
    ['PayerInsufficientFunds', ALLOWANCE_REASON.PayerInsufficientFunds, 'checking', 'allowance.charge.couldNotCover'],
  ])('the first call names the reason of %s', (_name, reason, kind, key) => {
    const outcome = classifyPullOutcome({ error: allowanceError(reason) }, 'first', false)
    expect(outcome).toEqual(kind === 'refused' ? { kind, key } : { kind, reasonKey: key })
  })

  // I25. An earlier call on the same record may have reached the operator, and no refusal on a resume
  // proves it did not.
  test.each(refusals)('on a resume, a permission refusal (%s) keeps checking, then is final', (_name, reason) => {
    expect(both({ error: allowanceError(reason) }, 'resume')).toEqual([{ kind: 'checking' }, { kind: 'lapsed' }])
  })

  // D2. A phone more than 60 s ahead passes the prepare and is refused at the pull, so the outcome names
  // the clock on any call, and past the deadline too, for the person to set it right.
  test.each([
    ['a permission refusal for the clock', allowanceError(ALLOWANCE_REASON.NotSpendable, 'request is too old')],
    ['a terminal refusal for the clock', allowanceError(ALLOWANCE_REASON.Revoked, 'timestamp too old')],
  ])('%s keeps checking with the clock, then is final with it', (_name, error) => {
    const reasonKey = 'allowance.err.clock'
    expect(everyCall({ error })).toEqual([
      { kind: 'checking', reasonKey },
      { kind: 'lapsed', reasonKey },
      { kind: 'checking', reasonKey },
      { kind: 'lapsed', reasonKey },
    ])
  })

  // D-p. Clock words under SparkError are not a classed answer, so they keep the pair checking past the
  // deadline too, still naming the clock.
  test.each([
    ['a clock refusal', tupleError('SparkError', 'timestamp too far in the future')],
    ['the operator refusing a timestamp without the stale reason', tupleError('SparkError', 'OutOfRange: client created timestamp too old: 1765000000')],
  ])('%s under SparkError keeps checking with the clock, on any call', (_name, error) => {
    expect(everyCall({ error })).toEqual(Array(4).fill({ kind: 'checking', reasonKey: 'allowance.err.clock' }))
  })

  test.each([
    ['Pending', { status: 'pending' }],
    ['a failed status', { status: 'failed' }],
    ['a reason this build does not know', { error: allowanceError(99) }],
  ] as [string, PullAnswer][])('%s, an answer of the operator, keeps checking before the deadline and is final after, never not charged', (_name, answer) => {
    // Nothing the operator said is worth naming, so no reason rides along.
    expect(everyCall(answer)).toStrictEqual([{ kind: 'checking' }, { kind: 'lapsed' }, { kind: 'checking' }, { kind: 'lapsed' }])
    expect(pullOutcomeKey({ kind: 'checking' })).toBe('allowance.charge.checking')
    expect(pullOutcomeKey({ kind: 'lapsed' })).toBe('allowance.charge.lapsed')
  })

  // D-p. The SDK reports a transport failure as SparkError, the tag it also gives an operator answer it
  // did not class, so none of these proves the call reached the operator. Past the deadline the first pull
  // may have landed where History cannot show it yet, and Start over would charge the payer twice.
  test.each([
    ['a Spark error', { error: tupleError('SparkError', 'internal') }],
    ['a network error', { error: tupleError('NetworkError', 'connection reset') }],
    ['no answer', { error: new Error('timed out') }],
  ] as [string, PullAnswer][])('%s keeps checking before and after the deadline, on any call', (_name, answer) => {
    expect(everyCall(answer)).toStrictEqual(Array(4).fill({ kind: 'checking' }))
  })

  test('the words of an open outcome stay checking or lapsed whatever reason it carries', () => {
    expect(pullOutcomeKey({ kind: 'checking', reasonKey: 'allowance.err.clock' })).toBe('allowance.charge.checking')
    expect(pullOutcomeKey({ kind: 'lapsed', reasonKey: 'allowance.charge.overTotal' })).toBe('allowance.charge.lapsed')
  })
})

describe('what the charge screen says after a charge (D-h, D-j)', () => {
  const say = (key: string, extra: Partial<Extract<ChargeVerdict, { kind: 'say' }>> = {}): ChargeVerdict => ({
    kind: 'say',
    key,
    history: false,
    startOver: false,
    ...extra,
  })
  const CLOCK = 'allowance.err.clock'

  test('an outcome that ends the charge says how it ended', () => {
    expect(chargeVerdict({ outcome: { kind: 'received' } })).toStrictEqual(say('allowance.charge.received'))
    expect(chargeVerdict({ outcome: { kind: 'notCharged' } })).toStrictEqual(say('allowance.charge.notCharged'))
    expect(chargeVerdict({ outcome: { kind: 'refused', key: 'allowance.charge.overPer' } })).toStrictEqual(
      say('allowance.charge.overPer'),
    )
  })

  // A reason such as couldNotCover says nothing was charged, which is false while the pull can still land.
  test.each(['allowance.charge.couldNotCover', 'allowance.charge.overTotal', 'allowance.charge.notEnabled'])(
    'an open outcome never shows its reason (%s), checking or lapsed',
    reasonKey => {
      expect(chargeVerdict({ outcome: { kind: 'checking', reasonKey } })).toStrictEqual(say('allowance.charge.checking'))
      expect(chargeVerdict({ outcome: { kind: 'lapsed', reasonKey } })).toStrictEqual(
        say('allowance.charge.lapsed', { history: true, startOver: true }),
      )
    },
  )

  test('an open outcome with no reason says checking, and lapsed offers History and Start over', () => {
    expect(chargeVerdict({ outcome: { kind: 'checking' } })).toStrictEqual(say('allowance.charge.checking'))
    expect(chargeVerdict({ outcome: { kind: 'lapsed' } })).toStrictEqual(
      say('allowance.charge.lapsed', { history: true, startOver: true }),
    )
  })

  // D-i. The clock is the one reason the person can act on, so it rides as a second line.
  test('the clock is a second line under checking or lapsed', () => {
    expect(chargeVerdict({ outcome: { kind: 'checking', reasonKey: CLOCK } })).toStrictEqual(
      say('allowance.charge.checking', { clockKey: CLOCK }),
    )
    expect(chargeVerdict({ outcome: { kind: 'lapsed', reasonKey: CLOCK } })).toStrictEqual(
      say('allowance.charge.lapsed', { clockKey: CLOCK, history: true, startOver: true }),
    )
  })

  // D-k. The call keeps running past the cap, so nothing is known yet.
  test('a charge with no answer by the cap is checking', () => {
    expect(chargeVerdict({ unanswered: true })).toStrictEqual(say('allowance.charge.checking'))
  })

  // A clear that failed after an unreached call leaves a record the resume sends, so the cause alone never
  // proves nothing was charged: the disk decides.
  test.each([
    ['an exit', new ReceiveHeldByExit('exit')],
    ['a charge under way', new ChargeInDoubt('busy')],
    ['a write that failed', new Error('disk full')],
    ['a replaced connection', new Error('spark connect superseded')],
  ])('a rejection with the record still on disk is checking, whatever the cause (%s)', (_name, cause) => {
    for (const record of ['present', 'failed'] as const) {
      expect(chargeVerdict({ rejected: cause, record })).toStrictEqual(say('allowance.charge.checking'))
    }
  })

  test('a rejection over a torn record shows the unreadable record with both actions', () => {
    expect(chargeVerdict({ rejected: new Error('disk'), record: 'torn' })).toStrictEqual(
      say('allowance.received.unreadable', { history: true, startOver: true }),
    )
  })

  test('with no record, an exit names the exit and an unread plan names the plan', () => {
    expect(chargeVerdict({ rejected: new ReceiveHeldByExit('exit'), record: 'absent' })).toStrictEqual(
      say('allowance.charge.exitHeld'),
    )
    expect(chargeVerdict({ rejected: new ReceiveHeldByExit('unread'), record: 'absent' })).toStrictEqual(
      say('emergencyExit.receiveHeldUnread'),
    )
  })

  test('with no record, a charge under way of the wallet asks for a fresh resume', () => {
    expect(chargeVerdict({ rejected: new ChargeInDoubt('busy'), record: 'absent' })).toStrictEqual({ kind: 'resume' })
  })

  // spark.ts rejects a record write that failed with the platform's own error, untyped.
  test.each([
    ['a write that failed', new Error('disk full')],
    ['a write that would not read back', new Error('pull record would not read back')],
  ])('with no record, an untyped cause (%s) says the record was not saved', (_name, cause) => {
    expect(chargeVerdict({ rejected: cause, record: 'absent' })).toStrictEqual(say('allowance.charge.notSaved'))
  })

  // Each is refused by its type before anything is sent, so the record was never the cause.
  test.each([
    ['a pair already in doubt', new ChargeInDoubt('pair')],
    ['a torn file at the note', new ChargeInDoubt('torn')],
    ['the switch off', new AllowanceNotReady('off')],
    ['another wallet', new WalletNotConnected('second')],
    ['an answer not prepared here', new ChargeNotPrepared()],
  ])('with no record, a typed refusal (%s) says the charge was not prepared, never not saved', (_name, cause) => {
    expect(chargeVerdict({ rejected: cause, record: 'absent' })).toStrictEqual(say('allowance.charge.prepareFailed'))
  })
})

describe('the state of a received row (D-d, D-e, D-p)', () => {
  const row = (over: Partial<ReceivedRow> = {}): ReceivedRow => ({
    record: 'none',
    deadlinePassed: false,
    answeredAfterDeadline: false,
    exitHold: 'none',
    ...over,
  })

  test('a pair with no record and no exit can be charged', () => {
    expect(receivedRowState(row())).toStrictEqual({ kind: 'active' })
  })

  test('a pair with a record is in doubt until a call after the deadline answers', () => {
    expect(receivedRowState(row({ record: 'present' }))).toStrictEqual({ kind: 'inDoubt' })
    // Offline past the deadline: no call answered, so nothing is final yet.
    expect(receivedRowState(row({ record: 'present', deadlinePassed: true }))).toStrictEqual({ kind: 'inDoubt' })
    expect(receivedRowState(row({ record: 'present', answeredAfterDeadline: true }))).toStrictEqual({ kind: 'inDoubt' })
  })

  test('a record whose deadline passed and whose call after it answered is lapsed', () => {
    expect(receivedRowState(row({ record: 'present', deadlinePassed: true, answeredAfterDeadline: true }))).toStrictEqual({
      kind: 'lapsed',
    })
  })

  test('a record kept under an exit stays in doubt, since the exit sends nothing', () => {
    expect(receivedRowState(row({ record: 'present', exitHold: 'exit' }))).toStrictEqual({ kind: 'inDoubt' })
    expect(
      receivedRowState(row({ record: 'present', exitHold: 'unread', deadlinePassed: true, answeredAfterDeadline: true })),
    ).toStrictEqual({ kind: 'lapsed' })
  })

  // Trap 19. A read the platform refused is not a torn file, so nothing is set aside.
  test('a record the platform would not read offers History only, a torn one offers Start over too', () => {
    expect(receivedRowState(row({ record: 'unread' }))).toStrictEqual({ kind: 'unreadable', startOver: false })
    expect(receivedRowState(row({ record: 'unread', deadlinePassed: true, answeredAfterDeadline: true }))).toStrictEqual({
      kind: 'unreadable',
      startOver: false,
    })
    expect(receivedRowState(row({ record: 'torn' }))).toStrictEqual({ kind: 'unreadable', startOver: true })
    expect(receivedRowState(row({ record: 'torn', exitHold: 'exit' }))).toStrictEqual({ kind: 'unreadable', startOver: true })
  })

  test('a pair with no record under an exit is held, with the hold it met', () => {
    expect(receivedRowState(row({ exitHold: 'exit' }))).toStrictEqual({ kind: 'held', hold: 'exit' })
    expect(receivedRowState(row({ exitHold: 'unread' }))).toStrictEqual({ kind: 'held', hold: 'unread' })
  })
})

describe('the activity of the balance for charges', () => {
  const main = { sent: new Set(['h-add']), received: new Set(['h-back']) }

  test('a receive the main wallet sent is an Add, any other receive is Received', () => {
    expect(activityLabel({ direction: 'receive', txHash: 'h-add' }, main)).toBe('added')
    expect(activityLabel({ direction: 'receive', txHash: 'h-elsewhere' }, main)).toBe('received')
    expect(activityLabel({ direction: 'receive', txHash: 'h-back' }, main)).toBe('received')
    expect(activityLabel({ direction: 'receive', txHash: null }, main)).toBe('received')
  })

  test('a send the main wallet received moved back, any other send is Out', () => {
    expect(activityLabel({ direction: 'send', txHash: 'h-back' }, main)).toBe('movedBack')
    expect(activityLabel({ direction: 'send', txHash: 'h-charge' }, main)).toBe('out')
    expect(activityLabel({ direction: 'send', txHash: 'h-add' }, main)).toBe('out')
    expect(activityLabel({ direction: 'send', txHash: null }, main)).toBe('out')
  })
})

describe('the usage notice', () => {
  const row = (id: string, spentAmount: bigint) => ({ id, spenderAddress: OTHER, spentAmount })

  test('names what each allowance used since the last list seen', () => {
    const notices = usageNotices(
      [row('a', 30n), row('b', 10n)],
      new Map([
        ['a', 10n],
        ['b', 10n],
      ]),
      new Map([['a', ' Aluguel ']]),
    )
    expect(notices).toEqual([{ id: 'a', name: 'Aluguel', amount: 20n }])
  })

  test('falls back to the short address without a name', () => {
    const notices = usageNotices([row('a', 5n)], new Map([['a', 0n]]), new Map([['a', '  ']]))
    expect(notices).toEqual([{ id: 'a', name: shortAddress(OTHER), amount: 5n }])
    expect(shortAddress(OTHER)).toBe(`${OTHER.slice(0, 6)}…${OTHER.slice(-8)}`)
  })

  test('says nothing for an allowance never seen, or one whose count did not grow', () => {
    expect(usageNotices([row('new', 50n), row('same', 7n), row('less', 1n)], new Map([['same', 7n], ['less', 2n]]), new Map())).toEqual([])
  })
})
