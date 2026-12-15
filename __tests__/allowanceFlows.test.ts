import { bech32m } from '@scure/base'
import {
  ALLOWANCE_REASON,
  ALLOWANCE_TOKEN,
  CLOCK_TOO_OLD,
  CREATE_REREADS,
  CREATE_REREAD_SPACING_MS,
  DEFAULT_VALIDITY,
  VOLTZ_SPARK_ADDRESSES,
  afterCreate,
  afterReread,
  afterTopUp,
  createdBy,
  expiryFor,
  formState,
  readAllowanceForm,
  reviewKey,
  startAuthorize,
  topUpOffer,
  type Account2Answer,
  type AllowanceBalance,
  type AllowanceForm,
  type AllowanceView,
  type CreateAnswer,
  type ListedAllowances,
  type OwnAddressRead,
  type ReviewRun,
} from '../src/wallet/allowance'
import {
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  SpendHeldByExit,
  SpendNotNoted,
  StreetCheckNeeded,
} from '../src/wallet/errors'

// The payer's new authorization as pure steps: the form's Revisar (T3), the review and authorize run with
// its top-up (T4), how an unknown create is found again, and the move between the two accounts (T6).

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
const NOW_MS = Date.UTC(2026, 11, 14, 12, 0, 0)

const form = (over: Partial<AllowanceForm> = {}): AllowanceForm => ({
  who: OTHER,
  name: 'Aluguel',
  total: '100',
  perCharge: null,
  chip: DEFAULT_VALIDITY,
  ...over,
})

const ownRead: OwnAddressRead = { kind: 'read', addresses: OWN }

describe('the form: what lets Revisar go (T3)', () => {
  test('every field read and the own addresses answered make the draft', () => {
    const state = formState(form(), ownRead, NOW_MS)
    expect(state).toEqual({ errors: {}, checking: false, notice: null, draft: expect.any(Object) })
    expect(state.draft).toEqual((readAllowanceForm(form(), OWN, NOW_MS) as { draft: unknown }).draft)
  })

  test('while the own addresses are out, Revisar waits with no error under the address (M2)', () => {
    expect(formState(form(), 'inFlight', NOW_MS)).toEqual({ errors: {}, checking: true, notice: null, draft: null })
  })

  test.each([
    ['failed', { kind: 'failed', cause: new Error('network') }],
    ['unanswered', { kind: 'unanswered' }],
    ['discarded', { kind: 'discarded' }],
  ] as [string, OwnAddressRead][])('a read %s speaks of the connection, never of a wrong address (M1, trap 26)', (_name, read) => {
    const state = formState(form(), read, NOW_MS)
    expect(state.errors).toEqual({ who: { key: 'allowance.err.offline' } })
    expect(state.draft).toBeNull()
    expect(state.checking).toBe(false)
  })

  test("the wallet's own address, either account's, is refused once the read answered", () => {
    for (const mine of OWN) {
      const state = formState(form({ who: mine }), ownRead, NOW_MS)
      expect(state.errors).toEqual({ who: { key: 'allowance.form.err.own' } })
      expect(state.draft).toBeNull()
    }
  })

  test("in the decoy session only the session wallet's addresses are its own", () => {
    const decoy: OwnAddressRead = { kind: 'read', addresses: [addressOf(OTHER_KEY)] }
    expect(formState(form({ who: OWN[0] }), decoy, NOW_MS).draft).not.toBeNull()
    expect(formState(form({ who: OTHER }), decoy, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.own' })
  })

  test('an address refused by its shape says so at once, whatever the read', () => {
    const invoice = addressOf(OTHER_KEY, 'spark', [0x12, 0x00])
    for (const read of ['inFlight', { kind: 'unanswered' }, ownRead] as OwnAddressRead[]) {
      expect(formState(form({ who: 'bc1qnotspark' }), read, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.notSpark' })
      expect(formState(form({ who: invoice }), read, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.invoice' })
      expect(formState(form({ who: VOLTZ_SPARK_ADDRESSES[0] }), read, NOW_MS).errors.who).toEqual({
        key: 'allowance.form.err.voltz',
      })
    }
    expect(formState(form({ who: 'bc1qnotspark' }), 'inFlight', NOW_MS).checking).toBe(false)
  })

  test('an amount error keeps Revisar off even with the address answered', () => {
    const state = formState(form({ total: '0' }), ownRead, NOW_MS)
    expect(state.errors).toEqual({ total: { key: 'allowance.form.err.zero' } })
    expect(state.draft).toBeNull()
    expect(formState(form({ perCharge: '101' }), ownRead, NOW_MS).errors).toEqual({
      perCharge: { key: 'allowance.form.err.perAboveTotal' },
    })
  })

  test('an amount error shows while the address is still out, and Revisar stays off', () => {
    const state = formState(form({ total: '1.1234567' }), 'inFlight', NOW_MS)
    expect(state.errors).toEqual({ total: { key: 'allowance.form.err.decimals', count: 6 } })
    expect(state.checking).toBe(true)
    expect(state.draft).toBeNull()
  })

  test('an exit begun with the form open holds Revisar with its line', () => {
    expect(formState(form(), ownRead, NOW_MS, true)).toEqual({
      errors: {},
      checking: false,
      notice: 'allowance.err.exitHeld',
      draft: null,
    })
  })
})

// --- The unknown create found again, and the review's run (T4) ---

const USDB = (units: number) => BigInt(units) * 1_000_000n
const EXPIRY = expiryFor(DEFAULT_VALIDITY, NOW_MS)

const DRAFT = {
  spenderAddress: OTHER,
  tokenIdentifier: ALLOWANCE_TOKEN.identifier,
  maxTotal: USDB(100),
  maxPerPayment: USDB(100),
  expiryTime: EXPIRY,
}

const view = (id: string, over: Partial<AllowanceView> = {}): AllowanceView => ({
  id,
  ownerAddress: OWN[1],
  spenderAddress: OTHER,
  tokenIdentifier: ALLOWANCE_TOKEN.identifier,
  maxPerPayment: USDB(100),
  maxTotal: USDB(100),
  spentAmount: 0n,
  expiryTime: EXPIRY,
  status: 'active',
  ...over,
})

const list = (allowances: AllowanceView[], complete = true): ListedAllowances => ({ allowances, complete })

// Errors as the binding builds them: the allowance refusal with its reason, and a tuple variant.
const allowanceError = (reason: number, details = 'refused') => ({
  tag: 'TokenAllowance',
  inner: { reason, details, docsUrl: '' },
  message: `Token allowance error: ${details}`,
})
const tupleError = (tag: string, sentence: string) => ({ tag, inner: [sentence], message: sentence })

describe('the create the list shows after no answer', () => {
  test('the one the list before did not hold, to the same spender with the same terms, is it', () => {
    const made = view('new')
    expect(createdBy(DRAFT, list([view('old', { expiryTime: EXPIRY - 86_400n })]), list([made]))).toBe(made)
  })

  test('another spelling of the same spender still matches', () => {
    const made = view('new', { spenderAddress: ` ${OTHER} ` })
    expect(createdBy(DRAFT, list([]), list([made]))).toBe(made)
  })

  test.each([
    ['other limits (M7)', { maxPerPayment: USDB(50) }],
    ['another total', { maxTotal: USDB(99) }],
    ['an unlimited total', { maxTotal: null }],
    ['another expiry', { expiryTime: EXPIRY + 1n }],
    ['another token', { tokenIdentifier: 'btkn1other' }],
    ['another spender', { spenderAddress: addressOf(`02${'44'.repeat(32)}`) }],
  ] as [string, Partial<AllowanceView>][])('a near miss with %s does not count', (_name, over) => {
    expect(createdBy(DRAFT, list([]), list([view('new', over)]))).toBeNull()
  })

  test('one the list before already held does not count, however well it matches', () => {
    const old = view('old')
    expect(createdBy(DRAFT, list([old]), list([old]))).toBeNull()
  })

  test('without a complete list from before nothing counts', () => {
    expect(createdBy(DRAFT, null, list([view('new')]))).toBeNull()
    expect(createdBy(DRAFT, list([], false), list([view('new')]))).toBeNull()
  })

  test('a re-read that failed finds nothing', () => {
    expect(createdBy(DRAFT, list([]), null)).toBeNull()
  })

  test('two matches prove neither', () => {
    expect(createdBy(DRAFT, list([]), list([view('a'), view('b')]))).toBeNull()
  })

  test('found in a list cut short still counts', () => {
    const made = view('new')
    expect(createdBy(DRAFT, list([]), list([made], false))).toBe(made)
  })
})

describe('the top-up toggle (T4, D-c)', () => {
  const read = (usdb: bigint, state: 'synced' | 'waiting' | 'stale'): Account2Answer<AllowanceBalance> => ({
    kind: 'read',
    sync: { state, lastSyncedAt: state === 'waiting' ? null : NOW_MS },
    usdb,
    sats: 0n,
  })

  test('a synced balance short of the total offers the gap', () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100))).toEqual({ kind: 'offer', amount: USDB(70), balance: USDB(30) })
  })

  test('the balance in flight shows the row loading', () => {
    expect(topUpOffer('inFlight', USDB(100))).toEqual({ kind: 'loading' })
  })

  test.each([
    ['stale (M12 of T4)', read(USDB(30), 'stale')],
    ['waiting', read(0n, 'waiting')],
    ['failed', { kind: 'failed', cause: new Error('network') }],
    ['unanswered', { kind: 'unanswered' }],
    ['discarded', { kind: 'discarded' }],
  ] as [string, Account2Answer<AllowanceBalance>][])('a balance %s hides the toggle', (_name, answer) => {
    expect(topUpOffer(answer, USDB(100))).toEqual({ kind: 'hidden' })
  })

  test('a synced balance that covers the total offers nothing', () => {
    expect(topUpOffer(read(USDB(100), 'synced'), USDB(100))).toEqual({ kind: 'hidden' })
    expect(topUpOffer(read(USDB(150), 'synced'), USDB(100))).toEqual({ kind: 'hidden' })
  })
})

describe('the review and authorize run (T4)', () => {
  const idle: ReviewRun = { step: 'idle' }
  const made = view('new')
  const creating = (topUp: bigint | null = null): ReviewRun => startAuthorize(idle, true, topUp)

  test('offline calls nothing and says so', () => {
    const run = startAuthorize(idle, false, USDB(70))
    expect(run).toEqual({ step: 'refused', key: 'allowance.err.offline' })
    expect(reviewKey(run)).toBe('allowance.err.offline')
  })

  test('online starts the create, carrying the top-up only when there is one', () => {
    expect(creating(USDB(70))).toEqual({ step: 'creating', topUp: USDB(70) })
    expect(creating(null)).toEqual({ step: 'creating', topUp: null })
    expect(creating(0n)).toEqual({ step: 'creating', topUp: null })
  })

  test('a tap while a run is out starts nothing new', () => {
    const run = creating()
    expect(startAuthorize(run, true, null)).toBe(run)
    const checking: ReviewRun = { step: 'checking', rereads: 0 }
    expect(startAuthorize(checking, true, null)).toBe(checking)
    const unconfirmed: ReviewRun = { step: 'unconfirmed' }
    expect(startAuthorize(unconfirmed, true, null)).toBe(unconfirmed)
  })

  test('after a refusal Autorizar can go again', () => {
    expect(startAuthorize({ step: 'refused', key: 'allowance.review.quota' }, true, null)).toEqual({
      step: 'creating',
      topUp: null,
    })
  })

  test('a create that resolved with no top-up is done', () => {
    const run = afterCreate(creating(), { outcome: 'resolved', view: made })
    expect(run).toEqual({ step: 'done', created: made, topUp: 'none' })
    expect(reviewKey(run)).toBe('allowance.review.done')
  })

  test('a create that resolved with the toggle on sends the Add next', () => {
    expect(afterCreate(creating(USDB(70)), { outcome: 'resolved', view: made })).toEqual({
      step: 'toppingUp',
      created: made,
      amount: USDB(70),
    })
  })

  test.each([
    ['already active', allowanceError(ALLOWANCE_REASON.AlreadyActive), 'allowance.review.alreadyActive'],
    ['over the quota', allowanceError(ALLOWANCE_REASON.QuotaExceeded), 'allowance.review.quota'],
    ['not enabled', allowanceError(ALLOWANCE_REASON.NotEnabled), 'allowance.err.notEnabled'],
    ['the clock', new Error(`timestamp ${CLOCK_TOO_OLD}`), 'allowance.err.clock'],
    ['invalid input', tupleError('InvalidInput', 'bad spender'), 'allowance.review.refused'],
    ['public mode not confirmed (I20)', new AllowanceNotReady('settings'), 'allowance.err.notReady'],
    ['an exit', new SpendHeldByExit('exit'), 'allowance.review.exitHeld'],
    ['a ledger that did not write', new SpendNotNoted(new Error('disk')), 'allowance.review.notNoted'],
    ['the street check', new StreetCheckNeeded('over'), 'errors.streetCheck'],
    ["the wallet's own address", new AllowanceRefused('allowance.form.err.own'), 'allowance.form.err.own'],
  ])('a create refused by %s says so and starts no Add (M8)', (_name, cause, key) => {
    const run = afterCreate(creating(USDB(70)), { outcome: 'rejected', cause })
    expect(run).toEqual({ step: 'refused', key })
    expect(reviewKey(run)).toBe(key)
    expect(afterTopUp(run, { status: 'complete' })).toBe(run)
  })

  test.each([
    ['a network error', { outcome: 'rejected', cause: tupleError('NetworkError', 'connection reset') }],
    ['a Spark error', { outcome: 'rejected', cause: tupleError('SparkError', 'internal') }],
    ['a timeout', { outcome: 'rejected', cause: new Error('timed out') }],
    ['no answer', { outcome: 'unanswered' }],
  ] as [string, CreateAnswer][])('a create with %s is checked in the list, never sent again (M5)', (_name, answer) => {
    const run = afterCreate(creating(USDB(70)), answer)
    expect(run).toEqual({ step: 'checking', rereads: 0 })
    expect(reviewKey(run)).toBe('allowance.review.checking')
    expect(startAuthorize(run, true, null)).toBe(run)
  })

  test('the list is re-read twice, ten seconds apart', () => {
    expect(CREATE_REREADS).toBe(2)
    expect(CREATE_REREAD_SPACING_MS).toBe(10_000)
  })

  test('found in the first re-read is done, and the Add never starts (D-b, M8)', () => {
    const checking = afterCreate(creating(USDB(70)), { outcome: 'unanswered' })
    const run = afterReread(checking, made)
    expect(run).toEqual({ step: 'done', created: made, topUp: 'none' })
    expect(reviewKey(run)).toBe('allowance.review.done')
    expect(afterTopUp(run, { status: 'complete' })).toBe(run)
  })

  test('found only in the second re-read is done', () => {
    const first = afterReread({ step: 'checking', rereads: 0 }, null)
    expect(first).toEqual({ step: 'checking', rereads: 1 })
    expect(afterReread(first, made)).toEqual({ step: 'done', created: made, topUp: 'none' })
  })

  test('not found in either re-read is unconfirmed, never done (M6)', () => {
    const run = afterReread(afterReread({ step: 'checking', rereads: 0 }, null), null)
    expect(run).toEqual({ step: 'unconfirmed' })
    expect(reviewKey(run)).toBe('allowance.review.unconfirmed')
    expect(afterReread(run, made)).toBe(run)
  })

  test('a late create answer after the run moved on changes nothing', () => {
    const checking: ReviewRun = { step: 'checking', rereads: 1 }
    expect(afterCreate(checking, { outcome: 'resolved', view: made })).toBe(checking)
    const unconfirmed: ReviewRun = { step: 'unconfirmed' }
    expect(afterCreate(unconfirmed, { outcome: 'resolved', view: made })).toBe(unconfirmed)
    const done: ReviewRun = { step: 'done', created: made, topUp: 'none' }
    expect(afterCreate(done, { outcome: 'rejected', cause: new Error('late') })).toBe(done)
  })

  describe('the Add after the create', () => {
    const toppingUp: ReviewRun = { step: 'toppingUp', created: made, amount: USDB(70) }

    test('completed is done', () => {
      const run = afterTopUp(toppingUp, { status: 'complete' })
      expect(run).toEqual({ step: 'done', created: made, topUp: 'added' })
      expect(reviewKey(run)).toBe('allowance.review.done')
    })

    test.each([
      ['a refusal before the send', new AllowanceNotReady('settings')],
      ['an exit', new SpendHeldByExit('exit')],
      ['a prepare that failed', tupleError('InsufficientFunds', 'not enough')],
    ])('%s says the dollars were not added', (_name, error) => {
      const run = afterTopUp(toppingUp, { error })
      expect(run).toEqual({ step: 'done', created: made, topUp: 'failed' })
      expect(reviewKey(run)).toBe('allowance.review.doneTopUpFailed')
    })

    test.each([
      ['a send with no answer', { error: new AllowanceTransferUnknown('add', new Error('timeout')) }],
      ['Pending', { status: 'pending' }],
      ['Failed after the send', { status: 'failed' }],
    ] as [string, { status: 'pending' | 'failed' } | { error: unknown }][])('%s is unknown, never said added', (_name, answer) => {
      const run = afterTopUp(toppingUp, answer)
      expect(run).toEqual({ step: 'done', created: made, topUp: 'unknown' })
      expect(reviewKey(run)).toBe('allowance.review.doneTopUpUnknown')
    })

    test('the run says nothing while the create or the Add is out', () => {
      expect(reviewKey(creating())).toBeNull()
      expect(reviewKey(toppingUp)).toBeNull()
      expect(reviewKey(idle)).toBeNull()
    })
  })
})
