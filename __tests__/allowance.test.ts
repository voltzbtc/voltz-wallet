import { bech32m } from '@scure/base'
import {
  ALLOWANCES_LIVE,
  CANCEL_REREADS,
  ALLOWANCE_TOKEN,
  DEFAULT_VALIDITY,
  VOLTZ_SPARK_ADDRESSES,
  __setAllowancesLiveForTests,
  allowancesLive,
  cancelState,
  expiryFor,
  maxThisCharge,
  parseAllowanceAmount,
  readAllowanceForm,
  refuseSpender,
  remainingOf,
  reviewLineKey,
  statusKey,
  streetSpendOf,
  type AllowanceForm,
  type ListRead,
} from '../src/wallet/allowance'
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

  test('a place past the token’s decimals is refused, never rounded', () => {
    expect(parseAllowanceAmount('0,0000001')).toEqual({ error: 'allowance.form.err.decimals', count: 6 })
    expect(parseAllowanceAmount('1.1234567')).toEqual({ error: 'allowance.form.err.decimals', count: 6 })
  })

  test.each([
    ['zero', '0'],
    ['zero with places', '0,000000'],
    ['negative', '-5'],
    ['scientific notation', '1e3'],
    ['scientific notation with a mark', '1.5e2'],
    ['a sign', '+5'],
    ['both marks', '1.000,5'],
    ['one mark twice', '1,000,5'],
    ['a space inside', '1 000'],
    ['letters', 'abc'],
    ['nothing', ''],
    ['a mark alone', ','],
    ['infinity', 'Infinity'],
  ])('%s is refused', (_name, text) => {
    expect(parseAllowanceAmount(text)).toEqual({ error: 'allowance.form.err.zero' })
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

describe('the review always says the total can go at any time', () => {
  test('in one charge when the per-charge limit is the total', () => {
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 100n })).toBe('allowance.review.noIntervalOne')
  })

  test('in charges up to the per-charge limit otherwise', () => {
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 99n })).toBe('allowance.review.noInterval')
    expect(reviewLineKey({ maxTotal: 100n, maxPerPayment: 1n })).toBe('allowance.review.noInterval')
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
})
