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
  afterMove,
  afterReread,
  afterTopUp,
  balanceCovers,
  createdBy,
  doneBodyKey,
  expiryFor,
  formState,
  moveKey,
  moveNeedsReread,
  moveOutcomeOf,
  moveSheet,
  moveSourceOf,
  readAllowanceForm,
  reviewKey,
  startAuthorize,
  startMove,
  topUpOffer,
  type Account2Answer,
  type AllowanceBalance,
  type AllowanceForm,
  type AllowanceView,
  type CreateAnswer,
  type ListedAllowances,
  type MoveRun,
  type MoveSheetInput,
  type MoveSource,
  type OwnAddressRead,
  type ReviewRun,
  type TransferAnswer,
} from '../src/wallet/allowance'
import {
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  ReceiveHeldByExit,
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

  test('an unread registry holds Revisar with its own words, never the connection ones (I15)', () => {
    expect(formState(form(), 'walletUnread', NOW_MS)).toEqual({
      errors: { who: { key: 'allowance.err.walletUnread' } },
      checking: false,
      notice: null,
      draft: null,
    })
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
  // The main account's dollars, enough for any gap below unless a test says otherwise.
  const MAIN: MoveSource = { units: USDB(1000), sync: 'synced' }

  test('a synced balance short of the total offers the gap', () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), MAIN)).toEqual({ kind: 'offer', amount: USDB(70), balance: USDB(30) })
  })

  test('the balance in flight shows the row loading', () => {
    expect(topUpOffer('inFlight', USDB(100), MAIN)).toEqual({ kind: 'loading' })
  })

  test("a gap waits for the main account's figure", () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), 'inFlight')).toEqual({ kind: 'loading' })
  })

  test('a main account that holds the gap exactly offers it (Figma B4)', () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), { units: USDB(70), sync: 'synced' })).toEqual({
      kind: 'offer',
      amount: USDB(70),
      balance: USDB(30),
    })
  })

  test.each([
    ['short of the gap', { units: USDB(70) - 1n, sync: 'synced' }],
    ['holding one base unit', { units: 1n, sync: 'synced' }],
    ['unread', 'failed'],
    ['waiting for its first sync', { units: USDB(1000), sync: 'waiting' }],
    ['stale', { units: USDB(1000), sync: 'stale' }],
    // Zero only on a synced read says the wallet has no dollars; a figure before the sync proves nothing.
    ['waiting for its first sync at zero', { units: 0n, sync: 'waiting' }],
    ['stale at zero', { units: 0n, sync: 'stale' }],
  ] as [string, MoveSource][])('a main account %s hides the toggle and its note, and claims no dollars (Figma B4c)', (_name, main) => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), main)).toEqual({ kind: 'hidden' })
  })

  test('a synced main account at zero says the wallet has no dollars to add (Figma B4d, I1)', () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), { units: 0n, sync: 'synced' })).toEqual({ kind: 'noDollars' })
    expect(topUpOffer(read(0n, 'synced'), USDB(100), { units: 0n, sync: 'synced' })).toEqual({ kind: 'noDollars' })
  })

  test('the main account in flight waits before saying it has no dollars', () => {
    expect(topUpOffer(read(USDB(30), 'synced'), USDB(100), 'inFlight')).toEqual({ kind: 'loading' })
  })

  test.each([
    ['covers the total', read(USDB(100), 'synced')],
    ['is stale', read(USDB(30), 'stale')],
    ['waits for its first sync', read(0n, 'waiting')],
    ['failed', { kind: 'failed', cause: new Error('network') }],
    ['never answered', { kind: 'unanswered' }],
  ] as [string, Account2Answer<AllowanceBalance>][])('a balance that %s says nothing of a main account at zero (I1)', (_name, answer) => {
    expect(topUpOffer(answer, USDB(100), { units: 0n, sync: 'synced' })).toEqual({ kind: 'hidden' })
  })

  test("a balance that covers the total needs no main account figure", () => {
    expect(topUpOffer(read(USDB(100), 'synced'), USDB(100), 'inFlight')).toEqual({ kind: 'hidden' })
  })

  test.each([
    ['stale (M12 of T4)', read(USDB(30), 'stale')],
    ['waiting', read(0n, 'waiting')],
    ['failed', { kind: 'failed', cause: new Error('network') }],
    ['unanswered', { kind: 'unanswered' }],
    ['discarded', { kind: 'discarded' }],
  ] as [string, Account2Answer<AllowanceBalance>][])('a balance %s hides the toggle', (_name, answer) => {
    expect(topUpOffer(answer, USDB(100), MAIN)).toEqual({ kind: 'hidden' })
  })

  test('a synced balance that covers the total offers nothing', () => {
    expect(topUpOffer(read(USDB(100), 'synced'), USDB(100), MAIN)).toEqual({ kind: 'hidden' })
    expect(topUpOffer(read(USDB(150), 'synced'), USDB(100), MAIN)).toEqual({ kind: 'hidden' })
  })
})

describe("the done line's claim (T4, I4)", () => {
  const read = (usdb: bigint, state: 'synced' | 'waiting' | 'stale'): Account2Answer<AllowanceBalance> => ({
    kind: 'read',
    sync: { state, lastSyncedAt: state === 'waiting' ? null : NOW_MS },
    usdb,
    sats: 0n,
  })

  test('only a synced balance at or above the total covers it', () => {
    expect(balanceCovers(read(USDB(100), 'synced'), USDB(100))).toBe(true)
    expect(balanceCovers(read(USDB(150), 'synced'), USDB(100))).toBe(true)
    expect(balanceCovers(read(USDB(100) - 1n, 'synced'), USDB(100))).toBe(false)
    expect(balanceCovers(read(USDB(150), 'stale'), USDB(100))).toBe(false)
    expect(balanceCovers(read(USDB(150), 'waiting'), USDB(100))).toBe(false)
    expect(balanceCovers({ kind: 'failed', cause: new Error('network') }, USDB(100))).toBe(false)
    expect(balanceCovers({ kind: 'unanswered' }, USDB(100))).toBe(false)
    expect(balanceCovers({ kind: 'discarded' }, USDB(100))).toBe(false)
    expect(balanceCovers('inFlight', USDB(100))).toBe(false)
  })

  test('the payee can charge now only on a covered balance or a confirmed add', () => {
    expect(doneBodyKey('none', true)).toBe('allowance.review.doneBody')
    expect(doneBodyKey('added', false)).toBe('allowance.review.doneBody')
    expect(doneBodyKey('added', true)).toBe('allowance.review.doneBody')
  })

  test.each(['none', 'failed', 'unknown'] as const)('a %s add on a balance not proven to cover says charges wait for it', topUp => {
    expect(doneBodyKey(topUp, false)).toBe('allowance.review.doneNoBalance')
  })
})

describe('the review and authorize run (T4)', () => {
  const idle: ReviewRun = { step: 'idle' }
  const made = view('new')
  const creating = (topUp: bigint | null = null): ReviewRun => startAuthorize(idle, true, topUp)

  test('a connection that has not synced calls nothing and says the balance is still updating', () => {
    const run = startAuthorize(idle, false, USDB(70))
    expect(run).toEqual({ step: 'refused', key: 'errors.balanceSettling' })
    expect(reviewKey(run)).toBe('errors.balanceSettling')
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

// --- The move between the two accounts (T6) ---

describe('the move sheet (T6, D-d)', () => {
  const input = (over: Partial<MoveSheetInput> = {}): MoveSheetInput => ({
    walletId: 'w1',
    connectedWalletId: 'w1',
    online: true,
    source: { units: USDB(30), sync: 'synced' },
    amount: USDB(10),
    run: { step: 'idle' },
    ...over,
  })

  test('a synced source shows its figure, offers "Tudo" with all of it, and lets the button go', () => {
    expect(moveSheet(input())).toEqual({
      loading: false,
      available: USDB(30),
      stale: false,
      over: false,
      all: USDB(30),
      enabled: true,
      notice: null,
      history: false,
    })
  })

  test('a stale source shows its figure as stale and hides "Tudo" (M12)', () => {
    const sheet = moveSheet(input({ source: { units: USDB(30), sync: 'stale' } }))
    expect(sheet).toMatchObject({ available: USDB(30), stale: true, all: null, enabled: true })
  })

  test.each([
    ['in flight', 'inFlight'],
    ['waiting for its first sync', { units: 0n, sync: 'waiting' }],
  ] as [string, MoveSheetInput['source']][])('a source %s loads, and the button waits', (_name, source) => {
    expect(moveSheet(input({ source }))).toMatchObject({ loading: true, available: null, all: null, enabled: false })
  })

  test('a source that did not read shows no figure and no "Tudo", and the move can still go', () => {
    expect(moveSheet(input({ source: 'failed' }))).toMatchObject({ loading: false, available: null, all: null, enabled: true })
  })

  test('an empty synced source offers no "Tudo"', () => {
    expect(moveSheet(input({ source: { units: 0n, sync: 'synced' } })).all).toBeNull()
  })

  test('a connection that has not synced turns the button off and says the balance is still updating', () => {
    expect(moveSheet(input({ online: false }))).toMatchObject({ enabled: false, notice: 'errors.balanceSettling' })
  })

  test('the notice takes the place of the stale line, so one of them shows and never both', () => {
    const source = { units: USDB(30), sync: 'stale' } as const
    expect(moveSheet(input({ source, online: false }))).toMatchObject({ available: USDB(30), all: null, stale: false })
    expect(moveSheet(input({ source, online: true }))).toMatchObject({ notice: null, stale: true })
  })

  test('the notice asks for another try only while a move can still be started', () => {
    const run = (over: MoveRun) => moveSheet(input({ online: false, run: over })).notice
    expect(run({ step: 'moving', walletId: 'w1' })).toBeNull()
    for (const outcome of ['done', 'pending', 'unknown', 'exitHeld', 'exitUnread'] as const) {
      expect(run({ step: 'answered', outcome })).toBeNull()
    }
    expect(run({ step: 'answered', outcome: 'refused' })).toBe('errors.balanceSettling')
  })

  test('a wallet switch turns the button off (M13, I22)', () => {
    expect(moveSheet(input({ connectedWalletId: 'w2' })).enabled).toBe(false)
    expect(moveSheet(input({ connectedWalletId: null })).enabled).toBe(false)
  })

  test('an amount past the figure is over it and keeps the button off (Figma C7i)', () => {
    expect(moveSheet(input({ amount: USDB(30) + 1n }))).toMatchObject({ over: true, enabled: false })
    expect(moveSheet(input({ amount: USDB(30) }))).toMatchObject({ over: false, enabled: true })
  })

  test('a stale figure, which can sit below what the account holds, never holds an amount past it', () => {
    expect(moveSheet(input({ source: { units: USDB(30), sync: 'stale' }, amount: USDB(31) }))).toMatchObject({
      stale: true,
      over: false,
      all: null,
      enabled: true,
    })
  })

  test('without a figure no amount is over it, and the move still goes', () => {
    expect(moveSheet(input({ source: 'failed', amount: USDB(1_000_000) }))).toMatchObject({ over: false, enabled: true })
    expect(moveSheet(input({ source: 'inFlight', amount: USDB(1_000_000) })).over).toBe(false)
  })

  test('an amount that does not read, or zero, keeps the button off', () => {
    expect(moveSheet(input({ amount: null })).enabled).toBe(false)
    expect(moveSheet(input({ amount: 0n })).enabled).toBe(false)
  })

  test('the button is off while a move is out and after any answer but a refusal (M11)', () => {
    const answered = (outcome: 'done' | 'pending' | 'unknown' | 'exitHeld' | 'exitUnread' | 'refused'): MoveRun => ({
      step: 'answered',
      outcome,
    })
    expect(moveSheet(input({ run: { step: 'moving', walletId: 'w1' } })).enabled).toBe(false)
    for (const outcome of ['done', 'pending', 'unknown', 'exitHeld', 'exitUnread'] as const) {
      expect(moveSheet(input({ run: answered(outcome) })).enabled).toBe(false)
    }
    expect(moveSheet(input({ run: { step: 'discarded' } })).enabled).toBe(false)
    expect(moveSheet(input({ run: answered('refused') })).enabled).toBe(true)
  })

  test('History is offered after an unknown move only', () => {
    expect(moveSheet(input({ run: { step: 'answered', outcome: 'unknown' } })).history).toBe(true)
    expect(moveSheet(input({ run: { step: 'answered', outcome: 'pending' } })).history).toBe(false)
    expect(moveSheet(input({ run: { step: 'answered', outcome: 'refused' } })).history).toBe(false)
  })

  test('a tap starts the move for the sheet\'s wallet only when the sheet lets it go', () => {
    expect(startMove(input())).toEqual({ step: 'moving', walletId: 'w1' })
    const unknown: MoveRun = { step: 'answered', outcome: 'unknown' }
    expect(startMove(input({ run: unknown }))).toBe(unknown)
    const idle: MoveRun = { step: 'idle' }
    expect(startMove(input({ online: false, run: idle }))).toBe(idle)
    expect(startMove(input({ connectedWalletId: 'w2', run: idle }))).toBe(idle)
  })

  test("account 2's balance read becomes the source of a move back", () => {
    const sync = { state: 'stale' as const, lastSyncedAt: NOW_MS }
    expect(moveSourceOf({ kind: 'read', sync, usdb: USDB(5), sats: 21n })).toEqual({ units: USDB(5), sync: 'stale' })
    expect(moveSourceOf('inFlight')).toBe('inFlight')
    for (const answer of [{ kind: 'failed', cause: new Error('x') }, { kind: 'unanswered' }, { kind: 'discarded' }] as const) {
      expect(moveSourceOf(answer)).toBe('failed')
    }
  })
})

describe('the move answer (T6)', () => {
  const moving: MoveRun = { step: 'moving', walletId: 'w1' }
  const end = (answer: TransferAnswer) => afterMove(moving, answer, 'w1')

  test('"Pronto" only on Completed, worded by the direction', () => {
    const run = end({ status: 'complete' })
    expect(run).toEqual({ step: 'answered', outcome: 'done' })
    expect(moveKey('add', run)).toBe('allowance.move.addedDone')
    expect(moveKey('back', run)).toBe('allowance.move.backDone')
    expect(moveNeedsReread(run)).toBe(false)
  })

  test('Pending is on its way, never "Pronto" (M10), and re-reads the balances', () => {
    const run = end({ status: 'pending' })
    expect(run).toEqual({ step: 'answered', outcome: 'pending' })
    expect(moveKey('add', run)).toBe('allowance.move.pending')
    expect(moveNeedsReread(run)).toBe(true)
  })

  test.each([
    ['a send with no answer', { error: new AllowanceTransferUnknown('move', new Error('timeout')) }],
    ['a payment the SDK returned as Failed', { status: 'failed' }],
  ] as [string, TransferAnswer][])('%s is unknown: History, one re-read, never a repeat (M11)', (_name, answer) => {
    const run = end(answer)
    expect(run).toEqual({ step: 'answered', outcome: 'unknown' })
    expect(moveKey('back', run)).toBe('allowance.move.unknown')
    expect(moveNeedsReread(run)).toBe(true)
    expect(afterMove(run, { status: 'complete' }, 'w1')).toBe(run)
  })

  test.each([
    ['a balance short of the amount', tupleError('InsufficientFunds', 'not enough')],
    ['invalid input', tupleError('InvalidInput', 'bad amount')],
    ['account 2 not ready', new AllowanceNotReady('settings')],
    ['a transfer prepared as another payment', new Error('allowance transfer prepared another payment')],
  ])('a refusal before the send, %s, says nothing left', (_name, error) => {
    const run = end({ error })
    expect(run).toEqual({ step: 'answered', outcome: 'refused' })
    expect(moveKey('add', run)).toBe('allowance.move.refused')
    expect(moveNeedsReread(run)).toBe(false)
  })

  test('an exit holds both directions before the SDK', () => {
    expect(moveKey('add', end({ error: new SpendHeldByExit('exit') }))).toBe('allowance.move.exitHeld')
    expect(moveKey('back', end({ error: new ReceiveHeldByExit('exit') }))).toBe('allowance.move.exitHeld')
    expect(moveKey('add', end({ error: new SpendHeldByExit('unread') }))).toBe('emergencyExit.spendHeldUnread')
    expect(moveKey('back', end({ error: new ReceiveHeldByExit('unread') }))).toBe('emergencyExit.spendHeldUnread')
  })

  test("another wallet's answer is discarded and says nothing (I22)", () => {
    const run = afterMove(moving, { status: 'complete' }, 'w2')
    expect(run).toEqual({ step: 'discarded' })
    expect(moveKey('add', run)).toBeNull()
    expect(afterMove(moving, { status: 'complete' }, null)).toEqual({ step: 'discarded' })
  })

  test('an answer with no move out changes nothing', () => {
    const idle: MoveRun = { step: 'idle' }
    expect(afterMove(idle, { status: 'complete' }, 'w1')).toBe(idle)
    expect(moveKey('add', idle)).toBeNull()
    expect(moveKey('add', moving)).toBeNull()
  })

  test('the outcome of each answer, read alone', () => {
    expect(moveOutcomeOf({ status: 'complete' })).toBe('done')
    expect(moveOutcomeOf({ status: 'pending' })).toBe('pending')
    expect(moveOutcomeOf({ status: 'failed' })).toBe('unknown')
  })
})
