import type * as StorePurchaseModule from '../src/wallet/storePurchase'
import type { NativeBuyResult, NativePurchase } from '../specs/NativeVoltzStore'

type Double = typeof import('../specs/__mocks__/NativeVoltzStore')
type Spark = { connected: string | null; listeners: Set<() => void> }

// The SDK's connection, as far as the store flow sees it, which is the wallet that signs and who is
// told when one connects.
const mockSpark: Spark = { connected: null, listeners: new Set() }
jest.mock('../src/wallet/spark', () => ({
  sparkConnectedWalletId: () => mockSpark.connected,
  onSparkConnected: (cb: () => void) => {
    mockSpark.listeners.add(cb)
    if (mockSpark.connected !== null) {
      cb()
    }
    return () => mockSpark.listeners.delete(cb)
  },
}))
const spark = mockSpark

const DOMAIN = 'usevoltz.app'
const PUBKEY = `02${'b'.repeat(64)}`
const REF = 'e621e1f8-c36c-495a-93fc-0c247a3e6e5f'
const REF_B = '7d444840-9dc0-11d1-b245-5ffdce74fad2'
const HMAC = 'c'.repeat(64)
const BOOK = '/mock/Documents/store-orders.json'
const HTML = '<!DOCTYPE html><html><title>Attention Required! | Cloudflare</title></html>'

type Answer = { status: number; text: string } | 'network' | Promise<{ status: number; text: string }>
type Call = { path: string; body: Record<string, unknown> }

const json = (status: number, body: unknown) => ({ status, text: JSON.stringify(body) })
const deliveredFor = (reference: string) =>
  json(200, { state: 'delivered', reference, kind: 'name', credit: { domain: DOMAIN, tier: 'standard' } })

let sp: typeof StorePurchaseModule
let double: Double
let clock = 1_800_000_000_000
let log: string[]
let answers: Record<string, Answer[]>
let calls: Call[]
let warn: jest.SpyInstance
const originalOs = require('react-native').Platform.OS

function context(wallets = ['w_a', 'w_b']): StorePurchaseModule.StoreContext {
  return {
    walletId: () => spark.connected,
    wallets: async () => wallets,
    now: () => clock,
    gateway: async () => ({
      gatewayUrl: `https://${DOMAIN}`,
      domain: DOMAIN,
      pubkey: PUBKEY,
      sign: async () => 'sig',
      now: () => clock,
      sleep: async ms => {
        log.push(`sleep ${ms}`)
      },
      request: (async (url: string, init: { body: string }) => {
        const path = new URL(url).pathname
        const body = JSON.parse(init.body)
        calls.push({ path, body })
        log.push(`${path} ${body.reference ?? body.subject ?? ''}`)
        const next = (answers[path] ?? []).shift()
        if (!next) {
          throw new Error(`no answer left for ${path}`)
        }
        if (next === 'network') {
          throw new TypeError('Network request failed')
        }
        const { status, text } = await next
        return { status, ok: status < 300, text: async () => text } as unknown as Response
      }) as unknown as typeof fetch,
    }),
  }
}

// Starts a JS context with fresh modules and a fresh double, keeping what was on disk, as after the
// app is killed and opened again.
async function boot(os: 'ios' | 'android', files: Record<string, string> = {}): Promise<void> {
  jest.resetModules()
  Object.defineProperty(require('react-native').Platform, 'OS', { value: os, configurable: true })
  const RNFS = require('react-native-fs').default
  for (const [path, content] of Object.entries(files)) {
    await RNFS.writeFile(path, content, 'utf8')
  }
  double = jest.requireMock('../specs/NativeVoltzStore')
  double.control.reset()
  const finishOf = double.default.finish
  jest.spyOn(double.default, 'finish').mockImplementation(async id => {
    log.push(`finish ${id}`)
    return finishOf(id)
  })
  sp = require('../src/wallet/storePurchase')
}

async function disk(): Promise<Record<string, string>> {
  const RNFS = require('react-native-fs').default
  return (await RNFS.exists(BOOK)) ? { [BOOK]: await RNFS.readFile(BOOK, 'utf8') } : {}
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

function applePurchase(over: Partial<NativePurchase> = {}): NativePurchase {
  return { productIds: ['name_standard'], key: 'tx-1', reference: REF.toUpperCase(), state: 'purchased', purchasedAt: clock, verified: true, revoked: false, ...over }
}

function googlePurchase(over: Partial<NativePurchase> = {}): NativePurchase {
  return { productIds: ['name_standard'], key: 'token-1', reference: REF, state: '1', purchasedAt: clock, verified: true, revoked: false, ...over }
}

const appleOrder = (reference = REF) =>
  json(200, { reference, productId: 'name_standard', state: 'held', kind: 'name', subject: 'alice', appAccountToken: reference })
const googleOrder = (reference = REF) =>
  json(200, {
    reference,
    productId: 'name_standard',
    state: 'held',
    kind: 'name',
    subject: 'alice',
    obfuscatedProfileId: reference,
    obfuscatedAccountId: HMAC,
  })

const bought = (purchase: NativePurchase): NativeBuyResult => ({ status: 'purchased', code: null, subCode: null, message: null, purchase })
const launched: NativeBuyResult = { status: 'launched', code: null, subCode: null, message: null, purchase: null }

const confirms = () => calls.filter(c => c.path === '/api/store/confirm')
const finished = () => log.filter(line => line.startsWith('finish'))

beforeEach(() => {
  spark.connected = 'w_a'
  spark.listeners.clear()
  clock = 1_800_000_000_000
  log = []
  answers = {}
  calls = []
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  warn.mockRestore()
  Object.defineProperty(require('react-native').Platform, 'OS', { value: originalOs, configurable: true })
})

describe('buying', () => {
  test('a cancelled sheet confirms nothing and finishes nothing', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(() => ({ status: 'cancelled', code: null, subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(confirms()).toEqual([])
    expect(finished()).toEqual([])
  })

  // A store age signal under 18 stops the purchase before any order holds the name or a sheet opens.
  test('a minor by the store age signal opens no order and no sheet', async () => {
    await boot('ios')
    jest.requireMock('../specs/NativeVoltzAge').ageStore.shares(13, 15)
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'adultsOnly' })
    expect(calls).toEqual([])
    expect(double.control.state.calls.buy).toEqual([])
  })

  test('an adult by the store age signal buys as anyone else does', async () => {
    await boot('ios')
    jest.requireMock('../specs/NativeVoltzAge').ageStore.shares(18, -1)
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(() => ({ status: 'cancelled', code: null, subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(calls.map(c => c.path)).toEqual(['/api/store/order'])
  })

  test('a paid Apple purchase is confirmed with the reference from the transaction and finished', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.scriptBuy(() => bought(applePurchase()))
    const outcome = await sp.buyInStore('name', 'alice', context())
    expect(outcome).toMatchObject({ kind: 'settled', result: { kind: 'delivered' } })
    // StoreKit writes the UUID in capitals; the confirmation carries the form the gateway issued.
    expect(confirms()[0]!.body).toMatchObject({ store: 'apple', reference: REF, transactionId: 'tx-1' })
    expect(double.control.state.calls.buy).toEqual([{ productId: 'name_standard', reference: REF, accountId: null }])
    expect(finished()).toEqual(['finish tx-1'])
  })

  test("Google is handed the order's own identifiers and nothing is finished on the device", async () => {
    await boot('android')
    answers['/api/store/order'] = [googleOrder()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase()], '0'))
    expect(await outcome).toMatchObject({ kind: 'settled', result: { kind: 'delivered' } })
    expect(double.control.state.calls.buy).toEqual([{ productId: 'name_standard', reference: REF, accountId: HMAC }])
    expect(confirms()[0]!.body).toMatchObject({ store: 'google', reference: REF, purchaseToken: 'token-1' })
    expect(finished()).toEqual([])
  })

  test('an order the gateway refuses never opens the store', async () => {
    await boot('ios')
    answers['/api/store/order'] = [json(409, { error: 'name_pending' })]
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'orderRefused', status: 409, code: 'name_pending' })
    expect(double.control.state.calls.buy).toEqual([])
  })

  test('an order the store was already paid for is looked for among open purchases, not bought again', async () => {
    await boot('ios')
    answers['/api/store/order'] = [
      json(200, { reference: REF, productId: 'name_standard', state: 'paid', kind: 'name', subject: 'alice', appAccountToken: REF }),
    ]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.state.open = [applePurchase()]
    expect(await sp.buyInStore('name', 'alice', context())).toMatchObject({ kind: 'settled', result: { kind: 'delivered' } })
    expect(double.control.state.calls.buy).toEqual([])
    expect(finished()).toEqual(['finish tx-1'])
  })

  test('a paid order with nothing open here buys nothing', async () => {
    await boot('ios')
    answers['/api/store/order'] = [
      json(200, { reference: REF, productId: 'name_standard', state: 'paid', kind: 'name', subject: 'alice', appAccountToken: REF }),
    ]
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'paidElsewhere', reference: REF })
    expect(double.control.state.calls.buy).toEqual([])
  })
})

// Within its ten minute hold the gateway hands back the order it already opened, still held when no
// confirmation reached it, and the store is never opened twice for one reference.
describe('an order handed back', () => {
  test('with its purchase open here confirms that purchase and opens no store', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(), appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network', deliveredFor(REF)]
    let made = 0
    double.control.scriptBuy(() => {
      made += 1
      const purchase = applePurchase({ key: `tx-${made}` })
      // A paid Apple transaction stays among the unfinished ones until it is finished.
      double.control.state.open.push(purchase)
      return bought(purchase)
    })
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'settled', reference: REF, result: { kind: 'retry' } })
    expect(await sp.buyInStore('name', 'alice', context())).toMatchObject({ kind: 'settled', result: { kind: 'delivered' } })
    expect(double.control.state.calls.buy).toHaveLength(1)
    expect(finished()).toEqual(['finish tx-1'])
  })

  test('while Ask to Buy waits shows the wait again, after a restart too', async () => {
    await boot('ios')
    const pending = () => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }) as NativeBuyResult
    answers['/api/store/order'] = [appleOrder(), appleOrder(), appleOrder()]
    double.control.scriptBuy(pending)
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'pending', reference: REF })
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'pending', reference: REF })
    expect(double.control.state.calls.buy).toHaveLength(1)
    await boot('ios', await disk())
    double.control.scriptBuy(pending)
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'pending', reference: REF })
    expect(double.control.state.calls.buy).toEqual([])
    expect(confirms()).toEqual([])
  })

  test('an Ask to Buy note whose read the platform refuses opens no store and answers a retry', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(), appleOrder()]
    double.control.scriptBuy(() => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'pending', reference: REF })
    expect(JSON.parse((await disk())[BOOK]).bought).toEqual({ [REF]: 'pending' })
    const RNFS = require('react-native-fs').default
    const read = RNFS.readFile.bind(RNFS)
    const refused = jest.spyOn(RNFS, 'readFile').mockImplementation((async (path: string, ...rest: unknown[]) => {
      if (path === BOOK) {
        throw new Error('EACCES: permission denied')
      }
      return read(path, ...rest)
    }) as never)
    let outcome: StorePurchaseModule.StoreBuyOutcome
    try {
      outcome = await sp.buyInStore('name', 'alice', context())
    } finally {
      refused.mockRestore()
    }
    expect(outcome).toEqual({ kind: 'orderRetry' })
    expect(double.control.state.calls.buy).toHaveLength(1)
    expect(JSON.parse((await disk())[BOOK]).bought).toEqual({ [REF]: 'pending' })
  })

  test('after a purchase seen paid that is no longer open here opens no store', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(), appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network']
    double.control.scriptBuy(() => bought(applePurchase()))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'settled', reference: REF, result: { kind: 'retry' } })
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'paidElsewhere', reference: REF })
    expect(double.control.state.calls.buy).toHaveLength(1)
  })

  test('after a cancelled sheet opens the store again', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(), appleOrder()]
    double.control.scriptBuy(() => ({ status: 'cancelled', code: null, subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'cancelled' })
    expect(double.control.state.calls.buy).toHaveLength(2)
  })

  // The root's sync can settle the order the gateway has just handed back, after which the store no
  // longer lists its purchase and would take a second payment for an order already delivered.
  test('settled by the sync while the gateway hands it back opens no store', async () => {
    await boot('ios')
    let answer!: () => void
    answers['/api/store/order'] = [new Promise(resolve => (answer = () => resolve(appleOrder())))]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.state.open = [applePurchase()]
    const buying = sp.buyInStore('name', 'alice', context())
    await flush()
    await sp.syncStorePurchases(context())
    expect(finished()).toEqual(['finish tx-1'])
    answer()
    expect(await buying).toEqual({ kind: 'settledMeanwhile', reference: REF })
    expect(double.control.state.calls.buy).toEqual([])
  })

  test('opens no store when the open purchases cannot be read', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(() => bought(applePurchase()))
    double.control.failNext('openPurchases', 'systemError')
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'storeUnavailable' })
    expect(double.control.state.calls.buy).toEqual([])
  })
})

describe('pending purchases', () => {
  test('Ask to Buy waits, and the approval arriving later is confirmed and finished', async () => {
    await boot('ios')
    const stop = sp.startStoreSync(context())
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(() => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }))
    // The sync that runs on start finds nothing open.
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'pending', reference: REF })
    expect(confirms()).toEqual([])
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.emit(double.update([applePurchase()]))
    await flush()
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })

  test('a slow Play payment approved later is confirmed when the store reports it', async () => {
    await boot('android')
    const stop = sp.startStoreSync(context())
    answers['/api/store/order'] = [googleOrder()]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase({ state: '2' })], '0'))
    expect(await outcome).toEqual({ kind: 'pending', reference: REF })
    expect(confirms()).toEqual([])
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.emit(double.update([googlePurchase({ state: '1' })], '0'))
    await flush()
    expect(confirms()).toHaveLength(1)
    stop()
  })

  test('a pending Play purchase that is declined is gone from the list on the next open', async () => {
    await boot('android')
    double.control.state.open = [googlePurchase({ state: '2' })]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'pending' }])
    double.control.state.open = []
    expect(await sp.syncStorePurchases(context())).toEqual([])
    expect(confirms()).toEqual([])
  })
})

describe('recovery', () => {
  test('a product Google says is owned has its unconsumed purchase confirmed', async () => {
    await boot('android', { [BOOK]: JSON.stringify({ orders: { [REF_B]: 'w_a' }, waits: {}, unknown: {} }) })
    answers['/api/store/order'] = [googleOrder()]
    answers['/api/store/confirm'] = [deliveredFor(REF_B)]
    double.control.state.open = [googlePurchase({ reference: REF_B, key: 'old-token' })]
    double.control.scriptBuy(() => ({ status: 'failed', code: '7', subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'alreadyOwned' })
    expect(confirms().map(c => c.body.purchaseToken)).toEqual(['old-token'])
    expect(finished()).toEqual([])
  })

  test('a network that drops mid purchase finishes nothing, and the recovery confirms what went through', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(() => ({ status: 'failed', code: 'networkError', subCode: null, message: null, purchase: null }))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'failed', code: 'network' })
    expect(finished()).toEqual([])
    double.control.state.open = [applePurchase()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    await sp.syncStorePurchases(context())
    expect(finished()).toEqual(['finish tx-1'])
  })

  test('a purchase paid before the app was killed is confirmed when it opens again', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network']
    double.control.scriptBuy(() => bought(applePurchase()))
    expect(await sp.buyInStore('name', 'alice', context())).toEqual({ kind: 'settled', reference: REF, result: { kind: 'retry' } })
    expect(finished()).toEqual([])
    const kept = await disk()
    // After the kill nothing in memory survives, the file does, and the store still holds the
    // transaction.
    await boot('ios', kept)
    double.control.state.open = [applePurchase()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    const stop = sp.startStoreSync(context())
    await flush()
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })

  test('returning to the foreground confirms what is open', async () => {
    await boot('ios')
    spark.connected = null
    const stop = sp.startStoreSync(context())
    spark.connected = 'w_a'
    double.control.state.open = [applePurchase()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    const { AppState } = require('react-native')
    const handler = jest.mocked(AppState.addEventListener).mock.calls.at(-1)![1] as (state: string) => void
    handler('active')
    await flush()
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })
})

describe('the gateway answers', () => {
  test('a 503 three times then a 200 finishes once, after the 200', async () => {
    await boot('ios')
    const busy = json(503, { error: 'store_unavailable' })
    answers['/api/store/confirm'] = [busy, busy, busy, deliveredFor(REF)]
    double.control.state.open = [applePurchase()]
    await sp.syncStorePurchases(context())
    expect(log).toEqual([
      `/api/store/confirm ${REF}`,
      'sleep 2000',
      `/api/store/confirm ${REF}`,
      'sleep 4000',
      `/api/store/confirm ${REF}`,
      'sleep 8000',
      `/api/store/confirm ${REF}`,
      'finish tx-1',
    ])
  })

  test.each([
    [409, 'refunded'],
    [409, 'order_already_delivered'],
    [409, 'domain_held_by_another_wallet'],
    [409, 'product_mismatch'],
    [409, 'refused'],
    [403, 'environment_not_allowed'],
    [403, 'xcode_environment'],
  ])('a final %p %p finishes on Apple', async (status, code) => {
    await boot('ios')
    answers['/api/store/confirm'] = [json(status, { error: code })]
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'refused', status, code }])
    expect(finished()).toEqual(['finish tx-1'])
  })

  test('a final refusal on Google is left for Google to refund', async () => {
    await boot('android')
    answers['/api/store/confirm'] = [json(409, { error: 'domain_held_by_another_wallet' })]
    double.control.state.open = [googlePurchase()]
    expect(await sp.syncStorePurchases(context())).toMatchObject([{ kind: 'refused' }])
    expect(double.control.state.calls.finish).toEqual([])
  })

  test.each<[string, { status: number; text: string }]>([
    ['an edge 403 page', { status: 403, text: HTML }],
    ['a 429', json(429, { error: 'too many requests' })],
    ['an edge 502 page', { status: 502, text: HTML }],
    ['a 409 code this build does not know', json(409, { error: 'purchase_on_fire' })],
    ['a defect refusal', json(409, { error: 'wrong_app_account_token' })],
    ['another defect refusal', json(409, { error: 'purchase_of_another_order' })],
    ['a purchase the store has not confirmed', json(402, { error: 'not_paid' })],
    ['a pending answer', json(402, { error: 'purchase_pending' })],
    ['a 200 for another reference', deliveredFor(REF_B)],
  ])('%s never finishes on Apple', async (_label, answer) => {
    await boot('ios')
    answers['/api/store/confirm'] = [answer]
    double.control.state.open = [applePurchase()]
    await sp.syncStorePurchases(context())
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual([])
  })

  test('an answer that decided nothing waits a minute, then two, before asking again', async () => {
    await boot('ios')
    const busy = json(429, { error: 'too many requests' })
    answers['/api/store/confirm'] = [busy, busy, deliveredFor(REF)]
    double.control.state.open = [applePurchase()]
    await sp.syncStorePurchases(context())
    clock += 59_000
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'waiting', why: 'backoff' }])
    clock += 1_000
    await sp.syncStorePurchases(context())
    clock += 119_000
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'waiting', why: 'backoff' }])
    clock += 1_000
    await sp.syncStorePurchases(context())
    expect(confirms()).toHaveLength(3)
    expect(finished()).toEqual(['finish tx-1'])
  })

  test.each([
    [1, 60_000],
    [2, 120_000],
    [3, 240_000],
    [9, 256 * 60_000],
    [10, 6 * 60 * 60_000],
    [40, 6 * 60 * 60_000],
  ])('after %p undecided answers the wait is %p ms', (attempts, ms) => {
    expect(sp.laterWait(attempts)).toBe(ms)
  })
})

describe('whose purchase', () => {
  test('a purchase with no reference is never confirmed', async () => {
    await boot('ios')
    double.control.state.open = [applePurchase({ reference: null })]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'noReference' }])
    expect(confirms()).toEqual([])
    expect(finished()).toEqual([])
  })

  test("another wallet's purchase waits until that wallet connects", async () => {
    await boot('ios', { [BOOK]: JSON.stringify({ orders: { [REF]: 'w_b' }, waits: {}, unknown: {} }) })
    const stop = sp.startStoreSync(context())
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'waiting', why: 'otherWallet' }])
    expect(confirms()).toEqual([])
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    spark.connected = 'w_b'
    spark.listeners.forEach(cb => cb())
    await flush()
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })

  test('a purchase whose wallet was removed from this device is asked about by the connected wallet', async () => {
    // Adding the same words back gives the wallet a new id, and the removed id never connects again.
    await boot('ios', { [BOOK]: JSON.stringify({ orders: { [REF]: 'w_gone' }, waits: {}, unknown: {} }) })
    spark.connected = 'w_new'
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context(['w_new']))).toMatchObject([{ kind: 'delivered' }])
    expect(finished()).toEqual(['finish tx-1'])
  })

  test('a purchase opened by one wallet is not confirmed by the wallet the app switches to', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network']
    double.control.scriptBuy(() => bought(applePurchase()))
    await sp.buyInStore('name', 'alice', context())
    spark.connected = 'w_b'
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'waiting', why: 'otherWallet' }])
    expect(confirms()).toHaveLength(4)
  })

  test('a purchase from another device is tried with the connected wallet and not finished', async () => {
    await boot('ios')
    answers['/api/store/confirm'] = [json(409, { error: 'unknown_order' })]
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'unknownOrder' }])
    expect(finished()).toEqual([])
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'waiting', why: 'backoff' }])
  })

  test('no store notice delivers yet, so an unknown order is never finished', async () => {
    // Opened here, and every wallet on the device told the gateway does not know it.
    await boot('ios', { [BOOK]: JSON.stringify({ orders: { [REF]: 'w_a' }, waits: {}, unknown: { [REF]: ['w_a'] } }) })
    expect(sp.STORE_NOTICE_DELIVERY).toBe(false)
    spark.connected = 'w_b'
    answers['/api/store/confirm'] = [json(409, { error: 'unknown_order' })]
    double.control.state.open = [applePurchase()]
    expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'unknownOrder' }])
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual([])
  })

  test.each<[boolean, boolean, string[], string[], boolean]>([
    [true, true, ['w_a', 'w_b'], ['w_a', 'w_b'], true],
    [false, true, ['w_a', 'w_b'], ['w_a', 'w_b'], false],
    [true, false, ['w_a', 'w_b'], ['w_a', 'w_b'], false],
    [true, true, ['w_a'], ['w_a', 'w_b'], false],
    [true, true, [], [], false],
  ])('with notices %p, opened here %p, refused by %p of %p, an unknown order finishes: %p', (notices, here, by, all, finishes) => {
    jest.isolateModules(() => {
      const { unknownOrderFinishes } = require('../src/wallet/storePurchase')
      expect(unknownOrderFinishes(notices, here, by, all)).toBe(finishes)
    })
  })
})

describe('the same purchase more than once', () => {
  test('an update that arrived before the app listened is confirmed once', async () => {
    await boot('ios')
    double.control.emit(double.update([applePurchase()]))
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    const stop = sp.startStoreSync(context())
    await flush()
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })

  test('the purchase, its update and the open list together send one confirmation', async () => {
    await boot('ios')
    let answer: (reply: { status: number; text: string }) => void = () => undefined
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [new Promise(resolve => (answer = resolve))]
    double.control.scriptBuy(() => {
      double.control.state.open = [applePurchase()]
      return bought(applePurchase())
    })
    const stop = sp.startStoreSync(context())
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([applePurchase()]))
    await sp.syncStorePurchases(context())
    await flush()
    answer(deliveredFor(REF))
    await outcome
    await flush()
    expect(double.control.state.calls.buy).toHaveLength(1)
    expect(confirms()).toHaveLength(1)
    expect(finished()).toEqual(['finish tx-1'])
    stop()
  })

  test('another purchase during a Play purchase in flight is confirmed with its own reference', async () => {
    await boot('android', { [BOOK]: JSON.stringify({ orders: { [REF_B]: 'w_a' }, waits: {}, unknown: {} }) })
    const stop = sp.startStoreSync(context())
    answers['/api/store/order'] = [googleOrder()]
    answers['/api/store/confirm'] = [deliveredFor(REF_B), deliveredFor(REF)]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase({ reference: REF_B, key: 'other-token' })], '0'))
    await flush()
    double.control.emit(double.update([googlePurchase()], '0'))
    expect(await outcome).toMatchObject({ kind: 'settled', result: { kind: 'delivered' } })
    expect(confirms().map(c => [c.body.reference, c.body.purchaseToken])).toEqual([
      [REF_B, 'other-token'],
      [REF, 'token-1'],
    ])
    stop()
  })
})

// A screen opened again, or after a restart, finds the purchase it was waiting on in the book and
// shows the wait, so the store is never opened for a second charge while the first one is out.
describe('a purchase a screen waits on', () => {
  const askToBuy = () => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }) as NativeBuyResult
  const waitingOn = (subject: string) => ({ reference: REF, subject, renewal: false, outcome: { kind: 'waiting' } })

  test('an Ask to Buy on Apple is held for its domain, after a restart too', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(askToBuy)
    await sp.buyInStore('name', 'alice', context())
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
    await boot('ios', await disk())
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
    expect(await sp.storeOrderViews('name', null, context())).toEqual([waitingOn('alice')])
  })

  test('is nothing for another domain, another kind or another wallet', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(askToBuy)
    await sp.buyInStore('name', 'alice', context())
    expect(await sp.storeOrderViews('name', 'pay.bakery.com', context())).toEqual([])
    expect(await sp.storeOrderViews('tier', null, context())).toEqual([])
    spark.connected = 'w_b'
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  test('leaving the wait lets the store open again for the order', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(), appleOrder()]
    double.control.scriptBuy(askToBuy)
    await sp.buyInStore('name', 'alice', context())
    await sp.dropStoreWait(REF)
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
    await sp.buyInStore('name', 'alice', context())
    expect(double.control.state.calls.buy).toHaveLength(2)
  })

  test('a slow Play payment is held while Google lists it and not once it is gone', async () => {
    await boot('android')
    answers['/api/store/order'] = [googleOrder()]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase({ state: '2' })], '0'))
    await outcome
    double.control.state.open = [googlePurchase({ state: '2' })]
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
    // Declined or lapsed, Google drops the purchase from its list.
    double.control.state.open = []
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  test('a paid purchase the gateway has not confirmed is held while the store keeps it open', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network']
    double.control.scriptBuy(() => {
      double.control.state.open.push(applePurchase())
      return bought(applePurchase())
    })
    await sp.buyInStore('name', 'alice', context())
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    await sp.syncStorePurchases(context())
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  test('an open list that cannot be read keeps the wait', async () => {
    await boot('android')
    answers['/api/store/order'] = [googleOrder()]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase({ state: '2' })], '0'))
    await outcome
    double.control.failNext('openPurchases', '2')
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
  })

  test('a final refusal on Google is the refusal, never a wait', async () => {
    await boot('android')
    answers['/api/store/order'] = [googleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'refunded' })]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase()], '0'))
    expect(await outcome).toMatchObject({ kind: 'settled', result: { kind: 'refused' } })
    double.control.state.open = [googlePurchase()]
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([
      { reference: REF, subject: 'alice', renewal: false, outcome: { kind: 'refused', refusal: '409 refunded' } },
    ])
  })

  test('a year is held for its host', async () => {
    await boot('ios')
    answers['/api/store/order'] = [
      json(200, { reference: REF, productId: 'domain_year', state: 'held', kind: 'tier', subject: 'pay.bakery.com', appAccountToken: REF }),
    ]
    double.control.scriptBuy(askToBuy)
    await sp.buyInStore('tier', 'pay.bakery.com', context())
    expect(await sp.storeOrderViews('tier', 'pay.bakery.com', context())).toEqual([waitingOn('pay.bakery.com')])
    expect(await sp.storeOrderViews('tier', 'shop.example', context())).toEqual([])
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  // The gateway keys a year by its host, so the first-year form can be handed the renewal's order.
  test('an order handed back keeps what the book holds for it', async () => {
    await boot('ios')
    const year = json(200, { reference: REF, productId: 'domain_year', state: 'held', kind: 'tier', subject: 'pay.bakery.com', appAccountToken: REF })
    answers['/api/store/order'] = [year, year]
    double.control.scriptBuy(askToBuy)
    await sp.buyInStore('tier', 'pay.bakery.com', context(), true)
    expect(await sp.buyInStore('tier', 'pay.bakery.com', context(), false)).toEqual({ kind: 'pending', reference: REF })
    expect(double.control.state.calls.buy).toHaveLength(1)
    expect(await sp.storeOrderViews('tier', 'pay.bakery.com', context())).toEqual([{ ...waitingOn('pay.bakery.com'), renewal: true }])
  })

  // The book is on the device, and a screen shows what it keeps before the store's list answers.
  test('the book alone holds every purchase the store list would decide, and never asks the list', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = ['network', 'network', 'network', 'network']
    double.control.scriptBuy(() => bought(applePurchase()))
    await sp.buyInStore('name', 'alice', context())
    const asked = double.control.state.calls.openPurchases
    expect(await sp.keptOrderViews('name', DOMAIN, context())).toEqual([waitingOn('alice')])
    expect(double.control.state.calls.openPurchases).toBe(asked)
    // The store no longer lists it, which only its list says.
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  test('a screen hears the answer the sync settles, by its reference', async () => {
    await boot('ios')
    const heard: Array<[string, string]> = []
    const off = sp.onStoreSettled((reference, result) => heard.push([reference, result.kind]))
    double.control.state.open = [applePurchase()]
    answers['/api/store/confirm'] = [deliveredFor(REF)]
    await sp.syncStorePurchases(context())
    off()
    double.control.state.open = [applePurchase({ key: 'tx-2', reference: REF_B.toUpperCase() })]
    answers['/api/store/confirm'] = [deliveredFor(REF_B)]
    await sp.syncStorePurchases(context())
    expect(heard).toEqual([[REF, 'delivered']])
  })
})

// What a screen showed when an order's answer arrived is kept beside the order (docs/store-bridge.md).
describe('what an order showed, kept for its screen', () => {
  const yearOrder = (reference = REF) =>
    json(200, { reference, productId: 'domain_year', state: 'held', kind: 'tier', subject: 'pay.bakery.com', appAccountToken: reference })
  const yearDelivered = (expiresAt: unknown) =>
    json(200, { state: 'delivered', reference: REF, kind: 'tier', host: 'pay.bakery.com', days: 365, expiresAt, frozen: false })
  const paidOnApple = (over: Partial<NativePurchase> = {}) => () => {
    double.control.state.open.push(applePurchase(over))
    return bought(applePurchase(over))
  }

  test('a refusal that needs support is kept while the store lists the purchase, and not once it is gone', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'wrong_bundle' })]
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    const support = { reference: REF, subject: 'alice', renewal: false, outcome: { kind: 'support', code: 'wrong_bundle' } }
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([support])
    await boot('ios', await disk())
    double.control.state.open = [applePurchase()]
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([support])
    // Once it is delivered from another device or refunded, the store stops listing it, and the case
    // and the note of the purchase leave the book, while what the order sells stays for a hand back.
    double.control.state.open = []
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
    const book = JSON.parse((await disk())[BOOK]!) as { orders: object; about: object; bought: object; outcomes: object }
    expect([book.outcomes, book.bought]).toEqual([{}, {}])
    expect(Object.keys(book.about)).toEqual([REF])
  })

  // A list that cannot be read is no list, and says nothing about the purchase being gone.
  test('a support case stays in the book while the store list cannot be read', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'wrong_bundle' })]
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    double.control.failNext('openPurchases', 'systemError')
    const support = { reference: REF, subject: 'alice', renewal: false, outcome: { kind: 'support', code: 'wrong_bundle' } }
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([support])
    double.control.state.open = [applePurchase()]
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([support])
  })

  test('a purchase that needs support comes before a wait', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder(REF_B), appleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'wrong_bundle' })]
    double.control.scriptBuy(() => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }))
    await sp.buyInStore('name', 'alice', context())
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    expect((await sp.storeOrderViews('name', DOMAIN, context())).map(v => [v.reference, v.outcome.kind])).toEqual([
      [REF, 'support'],
      [REF_B, 'waiting'],
    ])
  })

  // Only told, a refusal and a delivered year come after the wait, and the refusal, which may still
  // mean money to get back, comes before the year.
  test('a wait comes before a refusal, and a refusal before a delivered year', async () => {
    const REF_C = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'
    await boot('ios')
    answers['/api/store/order'] = [yearOrder(REF), yearOrder(REF_B), yearOrder(REF_C)]
    answers['/api/store/confirm'] = [yearDelivered(1_900_000_000), json(409, { error: 'refused' })]
    double.control.scriptBuy(paidOnApple({ productIds: ['domain_year'] }))
    await sp.buyInStore('tier', 'pay.bakery.com', context(), true)
    double.control.scriptBuy(paidOnApple({ productIds: ['domain_year'], reference: REF_B.toUpperCase(), key: 'tx-2' }))
    await sp.buyInStore('tier', 'pay.bakery.com', context(), true)
    double.control.scriptBuy(() => ({ status: 'pending', code: null, subCode: null, message: null, purchase: null }))
    await sp.buyInStore('tier', 'pay.bakery.com', context(), true)
    expect((await sp.storeOrderViews('tier', 'pay.bakery.com', context())).map(v => [v.reference, v.outcome.kind])).toEqual([
      [REF_C, 'waiting'],
      [REF_B, 'refused'],
      [REF, 'delivered'],
    ])
  })

  test('a purchase with no reference is kept under its order by the store id', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    double.control.scriptBuy(paidOnApple({ reference: null, key: 'tx-9' }))
    expect(await sp.buyInStore('name', 'alice', context())).toMatchObject({ result: { kind: 'noReference' } })
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([
      { reference: REF, subject: 'alice', renewal: false, outcome: { kind: 'support', code: 'no_reference', key: 'tx-9' } },
    ])
  })

  test('an unknown order is kept as one that needs support', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'unknown_order' })]
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    expect((await sp.storeOrderViews('name', DOMAIN, context()))[0]?.outcome).toEqual({ kind: 'support', code: 'unknown_order' })
  })

  test('an Apple refusal is kept after the purchase is finished, until it is closed', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [json(403, { error: 'environment_not_allowed' })]
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    expect(finished()).toEqual(['finish tx-1'])
    double.control.state.open = []
    await boot('ios', await disk())
    const [kept] = await sp.storeOrderViews('name', DOMAIN, context())
    expect(kept?.outcome).toEqual({ kind: 'refused', refusal: '403 environment_not_allowed' })
    await sp.dismissStoreOutcome(REF)
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  // Google lists a purchase refused for good until it refunds it, and the sync keeps asking about it.
  test('a Play refusal closed by the person is not written back when Google is asked again', async () => {
    await boot('android')
    answers['/api/store/order'] = [googleOrder()]
    answers['/api/store/confirm'] = [json(409, { error: 'refused' })]
    double.control.scriptBuy(() => launched)
    const outcome = sp.buyInStore('name', 'alice', context())
    await flush()
    double.control.emit(double.update([googlePurchase()], '0'))
    await outcome
    await sp.dismissStoreOutcome(REF)
    clock += 24 * 60 * 60_000
    double.control.state.open = [googlePurchase()]
    answers['/api/store/confirm'] = [json(409, { error: 'refused' })]
    await sp.syncStorePurchases(context())
    expect(confirms()).toHaveLength(2)
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
    // Nothing is written for an order no screen shows, so the book does not grow with it.
    expect(JSON.parse((await disk())[BOOK]!).outcomes).toEqual({})
  })

  test('a delivered year is kept with its end date, and a delivered name is not', async () => {
    await boot('ios')
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = [yearDelivered(1_900_000_000)]
    double.control.scriptBuy(paidOnApple({ productIds: ['domain_year'] }))
    await sp.buyInStore('tier', 'pay.bakery.com', context(), true)
    expect(await sp.storeOrderViews('tier', 'pay.bakery.com', context())).toEqual([
      {
        reference: REF,
        subject: 'pay.bakery.com',
        renewal: true,
        outcome: { kind: 'delivered', host: 'pay.bakery.com', expiresAt: 1_900_000_000, frozen: false },
      },
    ])
    answers['/api/store/order'] = [appleOrder(REF_B)]
    answers['/api/store/confirm'] = [deliveredFor(REF_B)]
    double.control.scriptBuy(paidOnApple({ reference: REF_B.toUpperCase(), key: 'tx-2' }))
    await sp.buyInStore('name', 'alice', context())
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })

  test('a year delivered without an end date is not kept', async () => {
    await boot('ios')
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = [yearDelivered(null)]
    double.control.scriptBuy(paidOnApple({ productIds: ['domain_year'] }))
    await sp.buyInStore('tier', 'pay.bakery.com', context())
    expect(await sp.storeOrderViews('tier', 'pay.bakery.com', context())).toEqual([])
  })

  test('Stop waiting leaves a paid purchase the gateway has not confirmed out of the wait', async () => {
    await boot('ios')
    answers['/api/store/order'] = [appleOrder()]
    answers['/api/store/confirm'] = [json(429, { error: 'too many requests' })]
    double.control.scriptBuy(paidOnApple())
    await sp.buyInStore('name', 'alice', context())
    expect((await sp.storeOrderViews('name', DOMAIN, context()))[0]?.outcome).toEqual({ kind: 'waiting' })
    await sp.dropStoreWait(REF)
    expect(await sp.storeOrderViews('name', DOMAIN, context())).toEqual([])
  })
})

// StoreKit can answer a purchase with the transaction of an earlier order it still holds, which carries
// that order's reference (docs/store-bridge.md, "The store opens once per order"). REF is the earlier
// order and REF_B the one the press opens. Google's answer always carries the order's own reference.
describe('an earlier order the store hands back', () => {
  const HERE = 'pay.bakery.com'
  const ELSEWHERE = 'shop.example'
  const LINE = { kind: 'failed', code: 'alreadyOwned' }

  const yearOrder = () =>
    json(200, { reference: REF_B, productId: 'domain_year', state: 'held', kind: 'tier', subject: HERE, appAccountToken: REF_B })
  const yearDelivered = (reference: string, host: string) =>
    json(200, { state: 'delivered', reference, kind: 'tier', host, days: 365, expiresAt: 1_900_000_000, frozen: false })
  const refusal = (status: number, error: string) => json(status, { error })
  const year = (over: Partial<NativePurchase> = {}) => applePurchase({ productIds: ['domain_year'], ...over })

  const sheets = () => double.control.state.calls.buy.length
  const bookNow = async (): Promise<Record<string, Record<string, unknown>>> => JSON.parse((await disk())[BOOK] ?? '{}')

  // What the book keeps of the earlier order once its wait was left with Stop waiting.
  const left = (kind: 'name' | 'tier', place: string, subject: string, opener = 'w_a', over: object = {}) => ({
    [BOOK]: JSON.stringify({
      orders: { [REF]: opener },
      about: { [REF]: { kind, place, subject, ...(kind === 'tier' ? { renewal: true } : {}) } },
      ...over,
    }),
  })

  // The store hands the earlier transaction back for as long as it holds one, and sells once it is
  // finished.
  function storeHolds(earlier: NativePurchase): void {
    double.control.state.open = [earlier]
    double.control.scriptBuy((productId, reference) => {
      const [held] = double.control.state.open
      return bought(held ?? applePurchase({ productIds: [productId], key: 'tx-2', reference: reference.toUpperCase() }))
    })
  }

  const buyYear = (ctx = context()) => sp.buyInStore('tier', HERE, ctx, true)
  const buyName = () => sp.buyInStore('name', 'bobby1', context())

  type Told =
    | 'the year'
    | 'its credit'
    | 'the line'
    | 'its wait'
    | 'its refusal'
    | 'support'
    | 'a sale'

  function told(outcome: StorePurchaseModule.StoreBuyOutcome, subject: string): Told | object {
    const views: Array<[Told, object]> = [
      ['the year', { kind: 'settled', reference: REF, result: { kind: 'delivered' } }],
      ['its credit', { kind: 'settledMeanwhile', reference: REF }],
      ['the line', LINE],
      ['its wait', { kind: 'earlier', order: { reference: REF, subject, outcome: { kind: 'waiting' } } }],
      ['its refusal', { kind: 'earlier', order: { reference: REF, subject, outcome: { kind: 'refused', refusal: '409 refused' } } }],
      ['support', { kind: 'earlier', order: { reference: REF, subject, outcome: { kind: 'support' } } }],
      ['a sale', { kind: 'settled', reference: REF_B, result: { kind: 'delivered' } }],
    ]
    return views.find(([, shape]) => {
      try {
        expect(outcome).toMatchObject(shape)
        return true
      } catch {
        return false
      }
    })?.[0] ?? outcome
  }

  const ANSWERS: Record<string, () => Answer[]> = {
    retry: () => ['network', 'network', 'network', 'network'],
    later: () => [refusal(500, 'boom')],
    notVerified: () => [refusal(402, 'not_paid')],
    pending: () => [refusal(402, 'purchase_pending')],
    refused: () => [refusal(409, 'refused')],
    support: () => [refusal(409, 'wrong_product')],
    unknownOrder: () => [refusal(409, 'unknown_order')],
  }

  // Each verdict of the earlier order, whether the book knows it, the place it was for, what this press
  // and the next one answer, and what the book then keeps under the earlier reference.
  type Row = [verdict: string, known: boolean, place: string, first: Told, next: Told, kept: { bought?: string; outcome?: string }]
  const YEARS: Row[] = [
    ['delivered', true, HERE, 'the year', 'a sale', { outcome: 'delivered' }],
    ['delivered', true, ELSEWHERE, 'the line', 'a sale', { outcome: 'delivered' }],
    ['delivered', false, HERE, 'the year', 'a sale', {}],
    ['delivered', false, ELSEWHERE, 'the line', 'a sale', {}],
    ...['retry', 'later', 'notVerified', 'pending'].flatMap((verdict): Row[] => [
      [verdict, true, HERE, 'its wait', 'its wait', { bought: 'purchased' }],
      [verdict, true, ELSEWHERE, 'the line', 'the line', { bought: 'purchased' }],
    ]),
    // The wait before asking again tells nothing about an order the book does not know.
    ...(
      [
        ['retry', 'the line'],
        ['pending', 'the line'],
        ['later', 'support'],
        ['notVerified', 'support'],
      ] as Array<[string, Told]>
    ).flatMap(([verdict, next]): Row[] => [
      [verdict, false, HERE, 'the line', next, {}],
      [verdict, false, ELSEWHERE, 'the line', next, {}],
    ]),
    ...[HERE, ELSEWHERE].flatMap((place): Row[] => [
      ['refused', true, place, 'its refusal', 'a sale', { outcome: 'refused' }],
      ['refused', false, place, 'its refusal', 'a sale', {}],
      ['support', true, place, 'support', 'support', { outcome: 'support' }],
      ['support', false, place, 'support', 'support', {}],
      ['unknownOrder', true, place, 'support', 'support', { outcome: 'support' }],
      ['unknownOrder', false, place, 'support', 'support', {}],
    ]),
  ]

  test.each(YEARS)('a year %s, known %s, for %s, answers %s and then %s', async (verdict, known, place, first, next, kept) => {
    await boot('ios', known ? left('tier', place, place) : {})
    storeHolds(year())
    const ask = (): Answer[] => (verdict === 'delivered' ? [yearDelivered(REF, place)] : ANSWERS[verdict]!())

    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = ask()
    expect(told(await buyYear(), known ? place : '')).toBe(first)
    expect(sheets()).toBe(1)
    // Only the reference and the transaction the store handed back are ever sent.
    expect(confirms().length).toBeGreaterThan(0)
    expect(confirms().map(c => [c.body.reference, c.body.transactionId])).toEqual(confirms().map(() => [REF, 'tx-1']))
    const book = await bookNow()
    expect({ bought: book.bought, outcomes: Object.keys(book.outcomes!) }).toEqual({
      bought: kept.bought ? { [REF]: kept.bought } : {},
      outcomes: kept.outcome ? [REF] : [],
    })
    expect(book.outcomes![REF]).toEqual(kept.outcome ? expect.objectContaining({ kind: kept.outcome }) : undefined)

    calls = []
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = next === 'a sale' ? [yearDelivered(REF_B, HERE)] : ask()
    expect(told(await buyYear(), known ? place : '')).toBe(next)
    expect(sheets()).toBe(2)
    expect(confirms().map(c => c.body.reference)).toEqual(confirms().map(() => (next === 'a sale' ? REF_B : REF)))
    if (next !== 'a sale') {
      const after = await bookNow()
      expect(after.bought![REF_B]).toBeUndefined()
      expect(after.outcomes![REF_B]).toBeUndefined()
    }
  })

  // A delivered name is a credit of its tier and domain, which pays for any name of both, so its
  // delivery answers for the name being bought.
  test.each<[string, boolean, Told, Told]>([
    ['delivered', true, 'its credit', 'a sale'],
    ['delivered', false, 'its credit', 'a sale'],
    ['notVerified', true, 'its wait', 'its wait'],
    ['notVerified', false, 'the line', 'support'],
    ['refused', true, 'its refusal', 'a sale'],
    ['refused', false, 'its refusal', 'a sale'],
    ['support', true, 'support', 'support'],
    ['support', false, 'support', 'support'],
    ['unknownOrder', true, 'support', 'support'],
    ['unknownOrder', false, 'support', 'support'],
  ])('a name %s, known %s, answers %s and then %s', async (verdict, known, first, next) => {
    await boot('ios', known ? left('name', DOMAIN, 'alice') : {})
    storeHolds(applePurchase())
    for (const [press, answer] of [first, next].entries()) {
      answers['/api/store/order'] = [appleOrder(REF_B)]
      answers['/api/store/confirm'] =
        answer === 'a sale' ? [deliveredFor(REF_B)] : verdict === 'delivered' ? [deliveredFor(REF)] : ANSWERS[verdict]!()
      expect(told(await buyName(), known ? 'alice' : '')).toBe(answer)
      expect(sheets()).toBe(press + 1)
      if (answer !== 'a sale') {
        const book = await bookNow()
        expect([book.bought![REF_B], book.outcomes![REF_B]]).toEqual([undefined, undefined])
      }
    }
  })

  // The wallet that opened it signs for it once it connects. Nothing of it is told or written here.
  test.each([
    ['the same host', HERE],
    ['another host', ELSEWHERE],
  ])("another wallet's order for %s names nothing and asks nothing", async (_label, place) => {
    const before = left('tier', place, place, 'w_b', { bought: { [REF]: 'pending' } })
    await boot('ios', before)
    storeHolds(year())
    for (let press = 0; press < 2; press += 1) {
      answers['/api/store/order'] = [yearOrder()]
      expect(await buyYear()).toEqual(LINE)
    }
    expect(confirms()).toEqual([])
    const book = await bookNow()
    expect(book.bought).toEqual({ [REF]: 'pending' })
    expect(book.outcomes).toEqual({})
    expect(book.about![REF]).toEqual(JSON.parse(before[BOOK]!).about[REF])
  })

  // A removed wallet's note says nothing about who signs, so the connected wallet asks, and what that
  // wallet bought stays unnamed.
  test("a removed wallet's order is asked about and named to nobody", async () => {
    await boot('ios', left('tier', HERE, HERE, 'w_gone'))
    storeHolds(year())
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = [refusal(409, 'refused')]
    expect(await buyYear()).toEqual({
      kind: 'earlier',
      order: { reference: REF, subject: '', renewal: false, outcome: { kind: 'refused', refusal: '409 refused' } },
    })
    expect(confirms()).toHaveLength(1)
  })

  test.each([
    ['none connected', null],
    ['another connected', 'w_b'],
  ])('its wait shows with %s once the sheet closes', async (_label, connected) => {
    await boot('ios', left('tier', HERE, HERE))
    storeHolds(year())
    const hold = double.control.state.buy!
    double.control.scriptBuy((...args) => {
      spark.connected = connected
      return hold(...args)
    })
    answers['/api/store/order'] = [yearOrder()]
    expect(told(await buyYear(), HERE)).toBe('its wait')
    expect(confirms()).toEqual([])
    expect((await bookNow()).bought).toEqual({ [REF]: 'purchased' })
  })

  // The store has just handed the purchase back as paid, so its own screen shows the wait again, even
  // when the press that met it was for something else.
  test.each([
    ['the same host', HERE],
    ['another host', ELSEWHERE],
  ])('a wait left for %s is back after a restart', async (_label, place) => {
    await boot('ios', left('tier', place, place))
    storeHolds(year())
    expect(await sp.storeOrderViews('tier', place, context())).toEqual([])
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = [refusal(402, 'not_paid')]
    await buyYear()
    await boot('ios', await disk())
    double.control.state.open = [year()]
    expect(await sp.storeOrderViews('tier', place, context())).toEqual([
      { reference: REF, subject: place, renewal: true, outcome: { kind: 'waiting' } },
    ])
  })

  // An outcome the book already keeps for the order is what its screen shows, and a confirmation that
  // does not answer takes nothing from it.
  test('an outcome kept for it stays when the gateway does not answer', async () => {
    const kept = { kind: 'delivered', host: HERE, expiresAt: 1_900_000_000, frozen: false }
    await boot('ios', left('tier', HERE, HERE, 'w_a', { outcomes: { [REF]: kept } }))
    storeHolds(year())
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = ANSWERS.retry!()
    expect(await buyYear()).toEqual(LINE)
    const book = await bookNow()
    expect(book.bought).toEqual({})
    expect(book.outcomes).toEqual({ [REF]: kept })
  })

  test.each<[string, { status: number; text: string }, Told]>([
    ['delivered', yearDelivered(REF, HERE), 'the year'],
    ['refused', refusal(409, 'refused'), 'its refusal'],
  ])('one the sync is confirming is confirmed once and answered %s', async (_verdict, answer, answered) => {
    await boot('ios')
    storeHolds(year())
    let settle!: (reply: { status: number; text: string }) => void
    answers['/api/store/confirm'] = [new Promise(resolve => (settle = resolve))]
    const off = sp.startStoreSync(context())
    await flush()
    answers['/api/store/order'] = [yearOrder()]
    const press = buyYear()
    await flush()
    expect(sheets()).toBe(1)
    settle(answer)
    expect(told(await press, '')).toBe(answered)
    expect(confirms()).toHaveLength(1)
    off()
  })

  // Reports of StoreKit replaying a finished transaction exist, and its answer is then no news. A
  // person sent to support has a way out that a line repeated for ever does not give.
  test.each<[string, { status: number; text: string }, Told]>([
    ['delivered', yearDelivered(REF, HERE), 'the year'],
    ['refused', refusal(409, 'refused'), 'its refusal'],
  ])('one %s and handed back for ever needs support from the second press', async (_verdict, answer, first) => {
    await boot('ios')
    double.control.scriptBuy(() => bought(year()))
    for (const answered of [first, 'support', 'support'] as Told[]) {
      answers['/api/store/order'] = [yearOrder()]
      answers['/api/store/confirm'] = [answer]
      expect(told(await buyYear(), '')).toBe(answered)
    }
    expect(sheets()).toBe(3)
    expect(finished()).toHaveLength(3)
    expect((await bookNow()).bought).toEqual({})
  })

  test('one the sync concluded before the press needs support', async () => {
    await boot('ios')
    double.control.state.open = [year()]
    answers['/api/store/confirm'] = [yearDelivered(REF, HERE), yearDelivered(REF, HERE)]
    await sp.syncStorePurchases(context())
    double.control.scriptBuy(() => bought(year()))
    answers['/api/store/order'] = [yearOrder()]
    expect(told(await buyYear(), '')).toBe('support')
  })

  describe('with the book out of reach once the store answered', () => {
    let restore: Array<() => void> = []
    afterEach(() => {
      restore.splice(0).forEach(undo => undo())
    })

    // The platform refuses every read or every write of the book from the moment the store answers.
    function refuseBook(method: 'readFile' | 'writeFile'): void {
      const RNFS = require('react-native-fs').default
      const real = RNFS[method].bind(RNFS)
      let refusing = false
      const spy = jest.spyOn(RNFS, method).mockImplementation(async (...args: unknown[]) => {
        if (refusing && String(args[0]).startsWith(BOOK)) {
          throw new Error('EACCES: permission denied')
        }
        return real(...args)
      })
      restore.push(() => spy.mockRestore())
      const hold = double.control.state.buy!
      double.control.scriptBuy((...args) => {
        refusing = true
        return hold(...args)
      })
    }

    test.each<['readFile' | 'writeFile', string, Told]>([
      ['readFile', 'notVerified', 'the line'],
      ['readFile', 'refused', 'its refusal'],
      ['writeFile', 'notVerified', 'its wait'],
    ])('%s failing, a year %s answers %s', async (method, verdict, answered) => {
      await boot('ios', left('tier', HERE, HERE))
      storeHolds(year())
      refuseBook(method)
      answers['/api/store/order'] = [yearOrder()]
      answers['/api/store/confirm'] = ANSWERS[verdict]!()
      expect(told(await buyYear(), method === 'readFile' ? '' : HERE)).toBe(answered)
    })
  })

  // A purchase the store hands back with no reference names no order, so nothing tells the gateway
  // whose it is.
  describe('with no reference', () => {
    const nameless = () => year({ reference: null, key: 'tx-9' })

    test('is not put on the new order when the store listed it before the sheet', async () => {
      await boot('ios')
      storeHolds(nameless())
      for (let press = 0; press < 2; press += 1) {
        answers['/api/store/order'] = [yearOrder()]
        expect(await buyYear()).toMatchObject({
          kind: 'earlier',
          order: { reference: 'tx-9', subject: '', outcome: { kind: 'support', key: 'tx-9' } },
        })
      }
      expect(sheets()).toBe(2)
      expect(confirms()).toEqual([])
      const book = await bookNow()
      expect([book.bought, book.outcomes]).toEqual([{}, {}])
    })

    test('is kept as a support case of the order when only the sheet brought it, and never as paid', async () => {
      await boot('ios')
      double.control.scriptBuy(() => {
        double.control.state.open = [nameless()]
        return bought(nameless())
      })
      // The note made before the store opens is lost, and the case still needs what the order sells.
      const RNFS = require('react-native-fs').default
      const failing = jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC: no space left on device'))
      answers['/api/store/order'] = [yearOrder()]
      expect(await buyYear()).toEqual({ kind: 'settled', reference: REF_B, result: { kind: 'noReference' } })
      failing.mockRestore()
      expect(confirms()).toEqual([])
      expect((await bookNow()).bought).toEqual({})
      expect(await sp.storeOrderViews('tier', HERE, context())).toEqual([
        { reference: REF_B, subject: HERE, renewal: true, outcome: { kind: 'support', code: 'no_reference', key: 'tx-9' } },
      ])
    })
  })

  // The root's sync can bring the earlier purchase while a press is still on its way to the store, which
  // no longer holds it by then and would sell the same year or the same credit again.
  describe('delivered while the press is on its way to the store', () => {
    type On = 'apple' | 'google'
    type Reply = { status: number; text: string }
    // What a press waits on before it opens the store, in its order, from the screen's own reads on.
    const STEPS = [
      "the screen's own reads",
      'the age signal',
      'the identity',
      'the order',
      'the note of the order',
      "the store's list",
      'the read of the book',
    ] as const
    type Step = (typeof STEPS)[number]
    const REF_C = '9f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f'

    const PRODUCT = { tier: 'domain_year', name: 'name_standard' }
    const orderOf = (kind: 'name' | 'tier') =>
      json(200, {
        reference: REF_B,
        productId: PRODUCT[kind],
        state: 'held',
        kind,
        subject: kind === 'tier' ? HERE : 'bobby1',
        appAccountToken: REF_B,
        obfuscatedProfileId: REF_B,
        obfuscatedAccountId: HMAC,
      })
    const creditOn = (domain: string) =>
      json(200, { state: 'delivered', reference: REF, kind: 'name', credit: { domain, tier: 'standard' } })

    let restore: Array<() => void> = []
    afterEach(() => {
      restore.splice(0).forEach(undo => undo())
    })

    // Google refuses the product while it is owned, and opens its sheet once the gateway consumed it.
    function googleHolds(purchase: NativePurchase): void {
      double.control.state.open = [purchase]
      double.control.scriptBuy(() => {
        const code = double.control.state.open.length > 0 ? '7' : '1'
        return { status: 'failed', code, subCode: null, message: null, purchase: null }
      })
    }

    // The root's sync asking about what the store lists, its answer held until the call it returns.
    async function asking(answer: Reply, on: On = 'apple', ctx = context()): Promise<() => Promise<void>> {
      let reply!: (value: Reply) => void
      const asked = confirms().length
      answers['/api/store/confirm'] = [new Promise<Reply>(resolve => (reply = resolve))]
      sp.syncStorePurchases(ctx).catch(() => undefined)
      await flush()
      expect(confirms()).toHaveLength(asked + 1)
      return async () => {
        if (on === 'google') {
          double.control.state.open = []
        }
        reply(answer)
        await flush()
      }
    }

    // Runs `once` inside the next call of `method`, before it answers.
    function during(target: Record<string, (...args: never[]) => Promise<unknown>>, method: string, once: () => Promise<void>, when = () => true): void {
      const real = target[method]!.bind(target)
      let done = false
      const spy = jest.spyOn(target, method).mockImplementation(async (...args) => {
        if (!done && when()) {
          done = true
          await once()
        }
        return real(...args)
      })
      restore.push(() => spy.mockRestore())
    }

    // One press, with `land` run while it waits on `step`.
    async function pressWith(kind: 'name' | 'tier', step: Step, land: () => Promise<void>): Promise<StorePurchaseModule.StoreBuyOutcome> {
      const RNFS = require('react-native-fs').default
      const since = sp.storePressStart()
      let ctx = context()
      let order: Answer = orderOf(kind)
      let landed = false
      const once = async (): Promise<void> => {
        expect(sheets()).toBe(0)
        await land()
        landed = true
      }
      if (step === "the screen's own reads") {
        await once()
      } else if (step === 'the age signal') {
        during(jest.requireMock('../specs/NativeVoltzAge').default, 'regulated', once)
      } else if (step === 'the identity') {
        ctx = { ...ctx, gateway: () => once().then(() => context().gateway()) }
      } else if (step === 'the order') {
        order = flush().then(once).then(() => orderOf(kind))
      } else if (step === 'the note of the order') {
        during(RNFS, 'writeFile', once)
      } else {
        const listed = double.control.state.calls.openPurchases
        if (step === "the store's list") {
          during(double.default as never, 'openPurchases', once)
        } else {
          during(RNFS, 'readFile', once, () => double.control.state.calls.openPurchases > listed)
        }
      }
      answers['/api/store/order'] = [order]
      const outcome = await sp.buyInStore(kind, kind === 'tier' ? HERE : 'bobby1', ctx, kind === 'tier', undefined, since)
      expect(landed).toBe(true)
      return outcome
    }

    const everyStep = (['apple', 'google'] as const).flatMap(on =>
      (['tier', 'name'] as const).flatMap(kind => STEPS.map((step): [On, 'tier' | 'name', Step] => [on, kind, step])),
    )
    test.each(everyStep)('on %s, a %s delivered during %s is what the press answers, and the store never opens', async (on, kind, step) => {
      await boot(on === 'apple' ? 'ios' : 'android')
      if (on === 'apple') {
        storeHolds(applePurchase({ productIds: [PRODUCT[kind]] }))
      } else {
        googleHolds(googlePurchase({ productIds: [PRODUCT[kind]] }))
      }
      const land = await asking(kind === 'tier' ? yearDelivered(REF, HERE) : deliveredFor(REF), on)
      expect(told(await pressWith(kind, step, land), '')).toBe(kind === 'tier' ? 'the year' : 'its credit')
      expect(sheets()).toBe(0)
      expect(confirms().map(c => c.body.reference)).toEqual([REF])
      expect((await bookNow()).bought ?? {}).toEqual({})
    })

    // The screen reads the book right after, and Pay must not be back while the purchase is still open.
    test('the press answers only once the delivery is finished and in the book', async () => {
      await boot('ios', left('tier', HERE, HERE))
      storeHolds(year())
      let finish!: () => void
      during(double.default as never, 'finish', () => new Promise<void>(resolve => (finish = resolve)))
      const land = await asking(yearDelivered(REF, HERE))
      let answered = false
      const press = pressWith('tier', 'the order', land).then(outcome => {
        answered = true
        return outcome
      })
      await flush()
      await flush()
      await flush()
      expect([answered, sheets()]).toEqual([false, 0])
      finish()
      expect(told(await press, '')).toBe('the year')
      expect((await bookNow()).outcomes![REF]).toMatchObject({ kind: 'delivered', host: HERE })
    })

    // The gateway answered, and the settle is still finishing the purchase or writing the book, so no
    // screen has heard of the year and its price can still be pressed.
    test.each<[On, string]>([
      ['apple', 'finish'],
      ['google', 'writeFile'],
    ])('on %s, a year delivered just before the press and not heard of yet is what it answers, with %s still out', async (on, method) => {
      await boot(on === 'apple' ? 'ios' : 'android', left('tier', HERE, HERE))
      if (on === 'apple') {
        storeHolds(year())
      } else {
        googleHolds(googlePurchase({ productIds: ['domain_year'] }))
      }
      const land = await asking(yearDelivered(REF, HERE), on)
      let release!: () => void
      during(on === 'apple' ? (double.default as never) : require('react-native-fs').default, method, () => new Promise<void>(resolve => (release = resolve)))
      const heard: string[] = []
      restore.push(sp.onStoreSettled(reference => heard.push(reference)))
      await land()
      expect(heard).toEqual([])
      answers['/api/store/order'] = [orderOf('tier')]
      const press = buyYear()
      await flush()
      release()
      expect(told(await press, '')).toBe('the year')
      expect(heard).toEqual([REF])
      expect(sheets()).toBe(0)
    })

    // What came does not cover this press, so the store sells.
    test.each<[string, 'name' | 'tier', NativePurchase, Reply]>([
      ['a year of another host', 'tier', year(), yearDelivered(REF, ELSEWHERE)],
      ['a refusal for good', 'tier', year(), refusal(409, 'refused')],
      ['a name of another product', 'name', applePurchase({ productIds: ['name_four'] }), deliveredFor(REF)],
      ['a name on another domain', 'name', applePurchase(), creditOn(ELSEWHERE)],
    ])('%s leaves the press to the store', async (_label, kind, earlier, answer) => {
      await boot('ios')
      storeHolds(earlier)
      const land = await asking(answer)
      answers['/api/store/confirm']!.push(kind === 'tier' ? yearDelivered(REF_B, HERE) : deliveredFor(REF_B))
      expect(told(await pressWith(kind, 'the order', land), '')).toBe('a sale')
      expect(sheets()).toBe(1)
    })

    // A delivery confirmed again, as when the store kept the purchase open, gives nothing new.
    test('one delivered before the press and confirmed again during it leaves the press to the store', async () => {
      await boot('ios')
      storeHolds(applePurchase())
      double.control.failNext('finish', 'unknown')
      const first = await asking(deliveredFor(REF))
      await first()
      expect(double.control.state.open).toHaveLength(1)
      const again = await asking(deliveredFor(REF))
      answers['/api/store/confirm']!.push(deliveredFor(REF_B))
      expect(told(await pressWith('name', 'the order', again), '')).toBe('a sale')
      expect(sheets()).toBe(1)
    })

    test('of two years delivered to the host, the press answers the later one', async () => {
      await boot('ios')
      storeHolds(year())
      double.control.state.open.push(year({ key: 'tx-3', reference: REF_C.toUpperCase() }))
      const land = await asking(yearDelivered(REF, HERE))
      const later = json(200, { state: 'delivered', reference: REF_C, kind: 'tier', host: HERE, days: 365, expiresAt: 1_931_536_000, frozen: false })
      answers['/api/store/confirm']!.push(later)
      expect(await pressWith('tier', 'the order', land)).toMatchObject({
        kind: 'settled',
        reference: REF_C,
        result: { kind: 'delivered', body: { expiresAt: 1_931_536_000 } },
      })
      expect(sheets()).toBe(0)
    })

    describe('with two wallets on the phone', () => {
      // Each wallet signs with a key of its own, which is what the gateway delivers to.
      const keyed = (): StorePurchaseModule.StoreContext => {
        const ctx = context()
        return { ...ctx, gateway: async () => ({ ...(await ctx.gateway()), pubkey: `03${spark.connected!.slice(-1).repeat(64)}` }) }
      }

      async function pressedByA(kind: 'name' | 'tier', answer: Reply, meanwhile: () => void = () => undefined): Promise<StorePurchaseModule.StoreBuyOutcome> {
        const land = await asking(answer, 'apple', keyed())
        meanwhile()
        const since = sp.storePressStart()
        answers['/api/store/order'] = [flush().then(land).then(() => orderOf(kind))]
        answers['/api/store/confirm']!.push(kind === 'tier' ? yearDelivered(REF_B, HERE) : deliveredFor(REF_B))
        return sp.buyInStore(kind, kind === 'tier' ? HERE : 'bobby1', keyed(), kind === 'tier', undefined, since)
      }

      test("another wallet's credit pays for nothing here, so the store sells", async () => {
        await boot('ios')
        storeHolds(applePurchase())
        spark.connected = 'w_b'
        const outcome = await pressedByA('name', deliveredFor(REF), () => (spark.connected = 'w_a'))
        expect(told(outcome, '')).toBe('a sale')
        expect(sheets()).toBe(1)
      })

      // The host is that wallet's from then on, so a sale here would buy a year of a domain this one
      // cannot have, and showing that year would tell of the other wallet.
      test("a year of the host delivered to another wallet opens no store and names nothing, and the gateway answers the next press", async () => {
        await boot('ios')
        storeHolds(year())
        spark.connected = 'w_b'
        expect(await pressedByA('tier', yearDelivered(REF, HERE), () => (spark.connected = 'w_a'))).toEqual(LINE)
        answers['/api/store/order'] = [refusal(409, 'domain_belongs_to_another_wallet')]
        expect(await sp.buyInStore('tier', HERE, keyed(), true)).toEqual({ kind: 'orderRefused', status: 409, code: 'domain_belongs_to_another_wallet' })
        expect(sheets()).toBe(0)
      })

      test.each<['name' | 'tier', Reply, Told]>([
        ['name', deliveredFor(REF), 'its credit'],
        ['tier', yearDelivered(REF, HERE), 'the year'],
      ])('a wallet switched to during the press leaves it the %s it was brought', async (kind, answer, answered) => {
        await boot('ios')
        storeHolds(applePurchase({ productIds: [PRODUCT[kind]] }))
        during(double.default as never, 'openPurchases', async () => {
          spark.connected = 'w_b'
        }, () => calls.some(c => c.path === '/api/store/order'))
        expect(told(await pressedByA(kind, answer), '')).toBe(answered)
        expect(spark.connected).toBe('w_b')
        expect(sheets()).toBe(0)
      })
    })
  })

  // The order's own purchase and an Ask to Buy are the only answers that write under the order.
  test.each<[string, NativeBuyResult, object]>([
    ['its own purchase', bought(year({ key: 'tx-2', reference: REF_B.toUpperCase() })), { [REF_B]: 'purchased' }],
    ['an Ask to Buy', { status: 'pending', code: null, subCode: null, message: null, purchase: null }, { [REF_B]: 'pending' }],
  ])('%s is noted under the order', async (_label, answer, noted) => {
    await boot('ios')
    double.control.scriptBuy(() => answer)
    answers['/api/store/order'] = [yearOrder()]
    answers['/api/store/confirm'] = [refusal(402, 'not_paid')]
    await buyYear()
    expect((await bookNow()).bought).toEqual(noted)
  })
})

// A name whose fate a failed read left open is kept beside the orders, so its sheet shows the check
// again after a reopen or a restart (docs/store-bridge.md).
describe('a name kept as a check', () => {
  const check = (over: Partial<StorePurchaseModule.NameCheck> = {}): StorePurchaseModule.NameCheck => ({
    domain: DOMAIN,
    name: 'alice1',
    after: 'register',
    attempt: ['c1'],
    ...over,
  })

  test('is kept per wallet and domain, after a restart too, and a later one replaces it', async () => {
    await boot('ios')
    await sp.keepNameCheck(check(), context())
    await sp.keepNameCheck(check({ name: 'ALICE1', after: 'delivered', attempt: [] }), context())
    await boot('ios', await disk())
    expect(await sp.nameChecks('UseVoltz.app', context())).toEqual([check({ name: 'ALICE1', after: 'delivered', attempt: [] })])
    expect(await sp.nameChecks('pay.bakery.com', context())).toEqual([])
    spark.connected = 'w_b'
    expect(await sp.nameChecks(DOMAIN, context())).toEqual([])
  })

  test('ends for its domain only, and an end with nothing to end writes nothing', async () => {
    await boot('ios')
    await sp.endNameChecks(DOMAIN, context())
    expect(await disk()).toEqual({})
    await sp.keepNameCheck(check(), context())
    await sp.keepNameCheck(check({ domain: 'pay.bakery.com', name: 'bob123' }), context())
    await sp.endNameChecks(DOMAIN, context())
    expect(await sp.nameChecks(DOMAIN, context())).toEqual([])
    expect(await sp.nameChecks('pay.bakery.com', context())).toEqual([check({ domain: 'pay.bakery.com', name: 'bob123' })])
  })

  // A record without a domain, which no build writes, does not stop the others of the domain ending.
  test('ends beside a record this build cannot read', async () => {
    const book = {
      checks: {
        a: { wallet: 'w_a', name: 'alice1', after: 'register', attempt: [] },
        b: { wallet: 'w_a', domain: DOMAIN, name: 'bob123', after: 'pending', attempt: [] },
      },
    }
    await boot('ios', { [BOOK]: JSON.stringify(book) })
    await sp.endNameChecks(DOMAIN, context())
    expect(Object.keys((JSON.parse((await disk())[BOOK]!) as { checks: object }).checks)).toEqual(['a'])
  })

  test('a record this build cannot read is left out', async () => {
    const book = {
      checks: {
        a: { wallet: 'w_a', domain: DOMAIN, name: 'alice1', after: 'register', attempt: 'x' },
        b: { wallet: 'w_a', domain: DOMAIN, name: 'bob123', after: 'later', attempt: [] },
        c: { wallet: 'w_a', domain: DOMAIN, name: 7, after: 'register', attempt: [] },
        d: { wallet: 'w_a', domain: DOMAIN, name: 'carol1', after: 'pending', attempt: [] },
      },
    }
    await boot('ios', { [BOOK]: JSON.stringify(book) })
    expect(await sp.nameChecks(DOMAIN, context())).toEqual([check({ name: 'carol1', after: 'pending', attempt: [] })])
  })
})

// The gateway's verdict is what the screens hear. A book the platform refuses to read once the
// gateway answered loses only the note of that answer, and Apple's purchase is already finished on it,
// so a retry in its place would leave a delivered purchase waiting on a confirmation nothing lists.
test('a verdict whose note the book cannot take still reaches the screens', async () => {
  await boot('ios')
  const RNFS = require('react-native-fs').default
  answers['/api/store/order'] = [appleOrder()]
  answers['/api/store/confirm'] = [deliveredFor(REF)]
  const read = RNFS.readFile.bind(RNFS)
  let refusing = false
  jest.spyOn(RNFS, 'readFile').mockImplementation(async (...args: unknown[]) => {
    if (refusing && args[0] === BOOK) {
      throw new Error('EACCES: permission denied')
    }
    return read(...args)
  })
  double.control.scriptBuy(() => {
    refusing = true
    return bought(applePurchase())
  })
  const heard: string[] = []
  const off = sp.onStoreSettled((_reference, result) => heard.push(result.kind))
  try {
    expect(await sp.buyInStore('name', 'alice', context())).toMatchObject({
      kind: 'settled',
      reference: REF,
      result: { kind: 'delivered' },
    })
  } finally {
    off()
    jest.mocked(RNFS.readFile).mockRestore()
  }
  expect(heard).toEqual(['delivered'])
  expect(finished()).toEqual(['finish tx-1'])
})

// Every other verdict the gateway gives is noted the same way, so a book refused once the gateway
// answered loses the note and never turns the answer into a retry. The unknown order that finishes is
// not reachable while STORE_NOTICE_DELIVERY is false.
test.each<[string, 'ios' | 'android', { status: number; text: string }, Record<string, unknown>, string[]]>([
  ['an unknown order', 'ios', json(409, { error: 'unknown_order' }), { kind: 'unknownOrder' }, []],
  ['a final refusal on Apple', 'ios', json(409, { error: 'refunded' }), { kind: 'refused', status: 409, code: 'refunded' }, ['finish tx-1']],
  ['a refusal that needs support', 'ios', json(409, { error: 'wrong_bundle' }), { kind: 'support', code: 'wrong_bundle' }, []],
  ['a final refusal on Google', 'android', json(409, { error: 'refunded' }), { kind: 'refused', status: 409, code: 'refunded' }, []],
])('%s whose note the book cannot take still reaches the screens', async (_label, os, answer, verdict, finishes) => {
  // The book is on disk, as the opener note leaves it, so the note after the answer has a file to read.
  await boot(os, { [BOOK]: JSON.stringify({ orders: { [REF]: 'w_a' }, waits: {}, unknown: {} }) })
  const RNFS = require('react-native-fs').default
  answers['/api/store/confirm'] = [answer]
  double.control.state.open = [os === 'ios' ? applePurchase() : googlePurchase()]
  const read = RNFS.readFile.bind(RNFS)
  let refusing = false
  jest.spyOn(RNFS, 'readFile').mockImplementation(async (...args: unknown[]) => {
    if (refusing && args[0] === BOOK) {
      throw new Error('EACCES: permission denied')
    }
    return read(...args)
  })
  const ctx = context()
  const gateway = ctx.gateway
  ctx.gateway = async () => {
    const deps = await gateway()
    return {
      ...deps,
      request: (async (...args: Parameters<typeof fetch>) => {
        const response = await deps.request!(...args)
        refusing = true
        return response
      }) as typeof fetch,
    }
  }
  const heard: string[] = []
  const off = sp.onStoreSettled((_reference, result) => heard.push(result.kind))
  try {
    expect(await sp.syncStorePurchases(ctx)).toEqual([verdict])
  } finally {
    off()
    jest.mocked(RNFS.readFile).mockRestore()
  }
  expect(heard).toEqual([verdict.kind])
  expect(finished()).toEqual(finishes)
})

// A book a later build wrote reads field by field, and one this build cannot read at all is set aside
// by the opener note, so neither keeps a press on "try again".
test.each([
  ['fields of another shape', JSON.stringify({ version: 2, orders: [REF], bought: 'purchased', about: null })],
  ['a top level that is not a map', JSON.stringify([{ orders: {} }])],
])('a book with %s does not hold the press on a retry', async (_label, book) => {
  await boot('ios', { [BOOK]: book })
  answers['/api/store/order'] = [appleOrder()]
  answers['/api/store/confirm'] = [deliveredFor(REF)]
  double.control.scriptBuy(() => bought(applePurchase()))
  expect(await sp.buyInStore('name', 'alice', context())).toMatchObject({
    kind: 'settled',
    reference: REF,
    result: { kind: 'delivered' },
  })
  expect(double.control.state.calls.buy).toHaveLength(1)
})

// The gateway delivers a Play purchase, consumes it and only then answers, so the list Google keeps can
// be empty, and its sheet open again, while the phone has not heard (docs/store-bridge.md).
describe('a Google purchase whose answer has not come', () => {
  const HERE = 'pay.bakery.com'
  type Kind = 'name' | 'tier'
  const PRODUCT = { tier: 'domain_year', name: 'name_standard' }
  const LINE = { kind: 'failed', code: 'alreadyOwned' }

  const orderOf = (kind: Kind, reference: string, place = HERE) =>
    json(200, {
      reference,
      productId: PRODUCT[kind],
      state: 'held',
      kind,
      subject: kind === 'tier' ? place : 'alice',
      appAccountToken: reference,
      obfuscatedProfileId: reference,
      obfuscatedAccountId: HMAC,
    })
  const deliveredOf = (kind: Kind, reference: string, place = HERE) =>
    kind === 'name'
      ? deliveredFor(reference)
      : json(200, { state: 'delivered', reference, kind: 'tier', host: place, days: 365, expiresAt: 1_900_000_000, frozen: false })

  const sheets = () => double.control.state.calls.buy.length
  const sent = () => confirms().map(c => [c.body.reference, c.body.purchaseToken ?? c.body.transactionId])

  // Google lists a purchase and refuses its product until it is consumed. Consumption empties the list
  // and makes the product buyable, and nothing else does.
  function googleSells(): void {
    let sold = 0
    double.control.scriptBuy((productId, reference) => {
      if (double.control.state.open.some(p => p.productIds.includes(productId))) {
        return { status: 'failed', code: '7', subCode: null, message: null, purchase: null }
      }
      sold += 1
      const purchase = googlePurchase({ productIds: [productId], key: `token-${sold}`, reference })
      double.control.state.open.push(purchase)
      setImmediate(() => double.control.emit(double.update([purchase], '0')))
      return launched
    })
  }
  const consumed = (): void => {
    double.control.state.open = []
  }

  const buyOf = (kind: Kind, place = HERE, ctx = context()) => sp.buyInStore(kind, kind === 'tier' ? place : 'alice', ctx, kind === 'tier')

  // The sync asking about a purchase the store lists, its answer held until the call this returns. The
  // gateway has delivered it by then, and Google holds nothing of what it consumed.
  async function asking(kind: Kind, answer: { status: number; text: string }, ctx = context()): Promise<() => Promise<unknown>> {
    let land!: () => void
    answers['/api/store/confirm'] = [new Promise(resolve => (land = () => resolve(answer)))]
    const syncing = sp.syncStorePurchases(ctx)
    await flush()
    expect(sent()).toHaveLength(1)
    if (require('react-native').Platform.OS === 'android') {
      consumed()
    }
    return () => {
      land()
      return syncing
    }
  }

  test.each<Kind>(['tier', 'name'])('a %s being confirmed opens no sheet, and its answer is heard', async kind => {
    await boot('android')
    googleSells()
    double.control.state.open = [googlePurchase({ productIds: [PRODUCT[kind]] })]
    const land = await asking(kind, deliveredOf(kind, REF))
    const heard: Array<[string, string]> = []
    const off = sp.onStoreSettled((reference, result) => heard.push([reference, result.kind]))
    answers['/api/store/order'] = [orderOf(kind, REF_B)]
    expect(await buyOf(kind)).toEqual(LINE)
    expect(sheets()).toBe(0)
    expect(sent()).toEqual([[REF, 'token-1']])
    await land()
    off()
    expect(heard).toEqual([[REF, 'delivered']])
    expect(sheets()).toBe(0)
  })

  // Google sells one of a product at a time to an account, whoever in the app it is for.
  test.each([
    ['another host', 'pay.other.com', 'w_a'],
    ['another wallet', HERE, 'w_b'],
  ])('a year being confirmed for %s opens no sheet for its product either', async (_label, place, buyer) => {
    await boot('android')
    googleSells()
    spark.connected = buyer
    double.control.state.open = [googlePurchase({ productIds: [PRODUCT.tier] })]
    const land = await asking('tier', deliveredOf('tier', REF, place))
    spark.connected = 'w_a'
    answers['/api/store/order'] = [orderOf('tier', REF_B)]
    expect(await buyOf('tier')).toEqual(LINE)
    expect(sheets()).toBe(0)
    await land()
  })

  test('a purchase of another product being confirmed leaves the press to the store', async () => {
    await boot('android')
    googleSells()
    double.control.state.open = [googlePurchase({ productIds: [PRODUCT.name], key: 'token-0' })]
    const land = await asking('name', deliveredOf('name', REF))
    answers['/api/store/order'] = [orderOf('tier', REF_B)]
    answers['/api/store/confirm']!.push(deliveredOf('tier', REF_B))
    expect(await buyOf('tier')).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
    expect(sheets()).toBe(1)
    await land()
  })

  // Apple keeps a purchase until the phone finishes it and hands it back in place of a sale.
  test('on Apple the sheet opens while a purchase is being confirmed, and hands it back', async () => {
    await boot('ios')
    const held = applePurchase({ productIds: [PRODUCT.tier] })
    double.control.state.open = [held]
    double.control.scriptBuy(() => bought(held))
    const land = await asking('tier', deliveredOf('tier', REF))
    answers['/api/store/order'] = [orderOf('tier', REF_B)]
    const press = buyOf('tier')
    await flush()
    expect(sheets()).toBe(1)
    await land()
    expect(await press).toMatchObject({ kind: 'settled', reference: REF, result: { kind: 'delivered' } })
    expect(sent()).toEqual([[REF, 'tx-1']])
  })

  describe('with a gateway that never answers', () => {
    afterEach(() => {
      jest.useRealTimers()
    })

    test('each try is cut at its limit, and the product sells again once the gateway answers', async () => {
      await boot('android')
      googleSells()
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
      double.control.state.open = [googlePurchase({ productIds: [PRODUCT.tier] })]
      const silent = new Promise<never>(() => undefined)
      answers['/api/store/confirm'] = [silent, silent, silent, silent]
      const signals: Array<[string, AbortSignal | undefined]> = []
      const ctx = context()
      const gateway = ctx.gateway
      ctx.gateway = async () => {
        const deps = await gateway()
        return {
          ...deps,
          request: (async (url: string, init: RequestInit) => {
            signals.push([new URL(url).pathname, init.signal ?? undefined])
            return deps.request!(url, init)
          }) as typeof fetch,
        }
      }
      let results: unknown
      const syncing = sp.syncStorePurchases(ctx).then(r => (results = r))
      await flush()
      answers['/api/store/order'] = [orderOf('tier', REF_B), orderOf('tier', REF_B)]
      expect(await buyOf('tier', HERE, ctx)).toEqual(LINE)
      for (let tried = 1; tried <= 4; tried += 1) {
        expect(sent()).toHaveLength(tried)
        await jest.advanceTimersByTimeAsync(sp.CONFIRM_LIMIT_MS - 1)
        await flush()
        expect(sent()).toHaveLength(tried)
        expect(results).toBeUndefined()
        await jest.advanceTimersByTimeAsync(1)
        await flush()
      }
      await syncing
      expect(results).toEqual([{ kind: 'retry' }])
      expect(jest.getTimerCount()).toBe(0)
      // The order has a person looking at a busy button, and keeps the limit of the connection.
      expect(signals.map(([path, signal]) => [path, signal?.aborted])).toEqual([
        ['/api/store/confirm', true],
        ['/api/store/order', undefined],
        ['/api/store/confirm', true],
        ['/api/store/confirm', true],
        ['/api/store/confirm', true],
      ])
      expect(sheets()).toBe(0)

      answers['/api/store/confirm'] = [deliveredOf('tier', REF), deliveredOf('tier', REF_B)]
      await sp.syncStorePurchases(ctx)
      consumed()
      expect(await buyOf('tier', HERE, ctx)).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sheets()).toBe(1)
    })
  })

  const LOST: Answer[] = ['network', 'network', 'network', 'network']
  const refusal = (status: number, error: string) => json(status, { error })
  const bookNow = async (): Promise<Record<string, Record<string, unknown>>> => JSON.parse((await disk())[BOOK] ?? '{}')
  const told = (kind: Kind, reference: string) =>
    kind === 'name' ? { kind: 'settledMeanwhile', reference } : { kind: 'settled', reference, result: { kind: 'delivered' } }
  const noted = (kind: Kind, wallet = 'w_a') => ({ [`${wallet}:${REF}`]: { key: 'token-1', productId: PRODUCT[kind] } })
  const waitingFor = (subject: string) => ({ reference: REF, subject, renewal: true, outcome: { kind: 'waiting' } })

  // A purchase paid here that the gateway delivered and consumed, and no try to confirm it heard of.
  async function lost(kind: Kind): Promise<void> {
    await boot('android')
    googleSells()
    answers['/api/store/order'] = [orderOf(kind, REF)]
    answers['/api/store/confirm'] = [...LOST]
    expect(await buyOf(kind)).toEqual({ kind: 'settled', reference: REF, result: { kind: 'retry' } })
    expect(sheets()).toBe(1)
    expect((await bookNow()).asked).toEqual(noted(kind))
    consumed()
    calls = []
  }

  // The app killed and opened again, with what `change` leaves of the book.
  async function reopened(change: (book: Record<string, Record<string, unknown>>) => void = () => undefined): Promise<void> {
    const book = await bookNow()
    change(book)
    await boot('android', { [BOOK]: JSON.stringify(book) })
    googleSells()
  }

  describe('whose answer never came', () => {
    test.each<[Kind, string]>([
      ['tier', 'in the same session'],
      ['tier', 'after a restart'],
      ['name', 'in the same session'],
      ['name', 'after a restart'],
    ])('a %s is asked about before the store opens again, %s', async (kind, when) => {
      await lost(kind)
      const before = sheets()
      if (when === 'after a restart') {
        await reopened()
      }
      answers['/api/store/order'] = [orderOf(kind, REF_B)]
      answers['/api/store/confirm'] = [deliveredOf(kind, REF)]
      expect(await buyOf(kind)).toMatchObject(told(kind, REF))
      expect(sheets()).toBe(when === 'after a restart' ? 0 : before)
      expect(sent()).toEqual([[REF, 'token-1']])
      // Only the answer ends the note, and the phone finishes nothing on Google.
      expect((await bookNow()).asked).toEqual({})
      expect(double.control.state.calls.finish).toEqual([])

      answers['/api/store/order'] = [orderOf(kind, REF_B)]
      answers['/api/store/confirm'] = [deliveredOf(kind, REF_B)]
      expect(await buyOf(kind)).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
    })

    // Nothing after the request runs on this phone, so only what was noted before it can say it was made.
    test.each<Kind>(['tier', 'name'])('a %s the app was closed on with the request out is asked about before a sale', async kind => {
      await boot('android')
      googleSells()
      let land!: () => void
      answers['/api/store/order'] = [orderOf(kind, REF)]
      answers['/api/store/confirm'] = [new Promise(resolve => (land = () => resolve(deliveredOf(kind, REF))))]
      const cut = buyOf(kind)
      await flush()
      expect(sheets()).toBe(1)
      expect(sent()).toEqual([[REF, 'token-1']])
      await reopened()
      calls = []
      answers['/api/store/order'] = [orderOf(kind, REF_B)]
      answers['/api/store/confirm'] = [deliveredOf(kind, REF)]
      expect(await buyOf(kind)).toMatchObject(told(kind, REF))
      expect(sheets()).toBe(0)
      expect(sent()).toEqual([[REF, 'token-1']])
      land()
      await cut
    })

    test('is asked about before the store opens when the gateway hands the same order back', async () => {
      await lost('tier')
      await sp.dropStoreWait(REF)
      answers['/api/store/order'] = [orderOf('tier', REF)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      expect(await buyOf('tier')).toMatchObject(told('tier', REF))
      expect(sheets()).toBe(1)
    })

    test('is never asked about for a screen left while the order was out', async () => {
      await lost('tier')
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      let asks = 0
      const outcome = await sp.buyInStore('tier', HERE, context(), true, () => (asks += 1) < 3)
      expect(outcome).toEqual({ kind: 'failed', code: 'cancelled' })
      expect(sent()).toEqual([])
      expect(sheets()).toBe(1)
    })

    test('keeps its wait while nobody answers, and becomes its year once somebody does', async () => {
      await lost('tier')
      answers['/api/store/confirm'] = [...LOST]
      expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'retry' }])
      expect(sent()).toHaveLength(4)
      expect(await sp.storeOrderViews('tier', HERE, context())).toEqual([waitingFor(HERE)])
      expect((await bookNow()).bought).toEqual({ [REF]: 'purchased' })
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      await sp.syncStorePurchases(context())
      expect(await sp.storeOrderViews('tier', HERE, context())).toEqual([
        { reference: REF, subject: HERE, renewal: true, outcome: { kind: 'delivered', host: HERE, expiresAt: 1_900_000_000, frozen: false } },
      ])
    })

    // The screen reads the book, and the purchase is asked about and let go before Google's list comes.
    test('keeps its wait when it is asked about while the list is read', async () => {
      await lost('tier')
      await reopened(book => (book.asked = {}))
      let list!: () => void
      jest.spyOn(double.default, 'openPurchases').mockImplementationOnce(async () => {
        await new Promise<void>(resolve => (list = resolve))
        return []
      })
      const views = sp.storeOrderViews('tier', HERE, context())
      await flush()
      double.control.state.open = [googlePurchase({ productIds: [PRODUCT.tier] })]
      answers['/api/store/confirm'] = [...LOST]
      await sp.syncStorePurchases(context())
      consumed()
      list()
      expect(await views).toEqual([waitingFor(HERE)])
      expect((await bookNow()).bought).toEqual({ [REF]: 'purchased' })
    })

    // The book is read once more after Google's list, and a read that fails there says nothing new.
    test('keeps its wait when the book cannot be read again after the list', async () => {
      await lost('tier')
      const RNFS = require('react-native-fs').default
      const read = RNFS.readFile.bind(RNFS)
      let refusing = false
      const reading = jest.spyOn(RNFS, 'readFile').mockImplementation(async (...args: unknown[]) => {
        if (refusing && args[0] === BOOK) {
          // The platform is asked for the bytes too before a read counts as refused.
          refusing = args[1] !== 'base64'
          throw new Error('EACCES: permission denied')
        }
        return read(...args)
      })
      jest.spyOn(double.default, 'openPurchases').mockImplementationOnce(async () => {
        refusing = true
        return []
      })
      const views = await sp.storeOrderViews('tier', HERE, context())
      reading.mockRestore()
      expect(refusing).toBe(false)
      expect(views).toEqual([waitingFor(HERE)])
      expect((await bookNow()).bought).toEqual({ [REF]: 'purchased' })
    })

    test('is confirmed all the same when the book takes no note of it', async () => {
      await boot('android')
      const RNFS = require('react-native-fs').default
      const writing = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('ENOSPC: no space left on device'))
      double.control.state.open = [googlePurchase({ productIds: [PRODUCT.tier] })]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      try {
        expect(await sp.syncStorePurchases(context())).toMatchObject([{ kind: 'delivered' }])
      } finally {
        writing.mockRestore()
      }
      expect(sent()).toEqual([[REF, 'token-1']])
    })

    describe('and whose note the book could not take', () => {
      let refusals: jest.SpyInstance[]
      const refuse = (method: 'writeFile' | 'readFile', message: string): void => {
        refusals.push(jest.spyOn(require('react-native-fs').default, method).mockRejectedValue(new Error(message)))
      }
      const allow = (): void => refusals.splice(0).forEach(spy => spy.mockRestore())
      beforeEach(() => {
        refusals = []
      })
      afterEach(allow)

      // Asked about with the book out of reach, delivered and consumed at the gateway, and nothing heard.
      async function unnoted(method: 'writeFile' | 'readFile', message: string): Promise<void> {
        await boot('android', { [BOOK]: '{}' })
        googleSells()
        double.control.state.open = [googlePurchase({ productIds: [PRODUCT.tier] })]
        answers['/api/store/confirm'] = [...LOST]
        refuse(method, message)
        expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'retry' }])
        consumed()
        calls = []
      }

      test.each([
        ['no room to write it', 'writeFile' as const, 'ENOSPC: no space left on device'],
        ['the book refused by the platform', 'readFile' as const, 'EACCES: permission denied'],
      ])('is asked about before a sale for the rest of the session, with %s', async (_label, method, message) => {
        await unnoted(method, message)
        allow()
        answers['/api/store/order'] = [orderOf('tier', REF_B)]
        answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
        expect(await buyOf('tier')).toMatchObject(told('tier', REF))
        expect(sheets()).toBe(0)
        expect(sent()).toEqual([[REF, 'token-1']])
        expect((await bookNow()).asked).toEqual({})
      })

      test('goes into the book once it can be written, and outlives a restart from then on', async () => {
        await unnoted('writeFile', 'ENOSPC: no space left on device')
        allow()
        answers['/api/store/confirm'] = [...LOST]
        expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'retry' }])
        expect((await bookNow()).asked).toEqual(noted('tier'))
        await reopened()
        calls = []
        answers['/api/store/order'] = [orderOf('tier', REF_B)]
        answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
        expect(await buyOf('tier')).toMatchObject(told('tier', REF))
        expect(sheets()).toBe(0)
      })

      test('ends on an answer the book cannot note either, and the next press reaches the store', async () => {
        await unnoted('writeFile', 'ENOSPC: no space left on device')
        answers['/api/store/order'] = [orderOf('tier', REF_B), orderOf('tier', REF_B)]
        answers['/api/store/confirm'] = [refusal(402, 'not_paid')]
        expect(await buyOf('tier')).toEqual(LINE)
        expect(sheets()).toBe(0)
        answers['/api/store/confirm'] = [deliveredOf('tier', REF_B)]
        expect(await buyOf('tier')).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
        expect(sheets()).toBe(1)
      })

      test('goes with its wallet, whose id the next first wallet can take', async () => {
        await unnoted('writeFile', 'ENOSPC: no space left on device')
        await expect(sp.forgetWalletQuestions('w_a')).rejects.toThrow('ENOSPC')
        allow()
        expect(await sp.syncStorePurchases(context())).toEqual([])
        expect(sent()).toEqual([])
      })
    })

    // The screens heard the year, so a note the book could not let go of stops no press.
    test('and then came, with the book unable to note it, leaves the next press to the store', async () => {
      await lost('tier')
      const RNFS = require('react-native-fs').default
      const writing = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('ENOSPC: no space left on device'))
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      await sp.syncStorePurchases(context())
      writing.mockRestore()
      expect((await bookNow()).asked).toEqual(noted('tier'))
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF_B)]
      expect(await buyOf('tier')).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sheets()).toBe(2)
    })

    // What the gateway says of the purchase ends the question, whatever it says.
    test.each<[string, Answer, object]>([
      ['a token Google cannot read', refusal(400, 'invalid_purchase_token'), LINE],
      ['a purchase Google does not find', refusal(402, 'purchase_not_found'), LINE],
      ['a purchase not paid', refusal(402, 'not_paid'), LINE],
      ['a purchase cancelled', refusal(402, 'purchase_cancelled'), LINE],
      ['a purchase still pending', refusal(402, 'purchase_pending'), LINE],
      ['a purchase refunded', refusal(409, 'refunded'), { kind: 'earlier', order: { outcome: { kind: 'refused' } } }],
      ['a refusal that needs support', refusal(409, 'wrong_product'), { kind: 'earlier', order: { outcome: { kind: 'support' } } }],
      ['an unknown order', refusal(409, 'unknown_order'), { kind: 'earlier', order: { outcome: { kind: 'support' } } }],
      ['a refusal of a later gateway', refusal(409, 'something_new'), LINE],
    ])('%s ends the question, and the next press reaches the store', async (_label, answer, shown) => {
      await lost('tier')
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [answer]
      expect(await buyOf('tier')).toMatchObject(shown)
      expect(sheets()).toBe(1)
      expect((await bookNow()).asked).toEqual({})
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF_B)]
      expect(await buyOf('tier')).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sheets()).toBe(2)
    })

    test.each<[string, () => Answer[]]>([
      ['no reply', () => [...LOST]],
      ['a store the gateway cannot ask', () => LOST.map(() => refusal(503, 'store_unavailable'))],
      ['a failure of the gateway', () => [refusal(500, 'boom')]],
      ['a page of the edge', () => [{ status: 403, text: HTML }]],
      ['a rate refused', () => [refusal(429, 'too many requests')]],
      ['a signature refused twice', () => [refusal(401, 'invalid_signature'), refusal(401, 'invalid_signature')]],
      ['a 200 that names no delivery', () => [json(200, { state: 'held' })]],
      ['a host the gateway does not serve', () => [refusal(404, 'unknown domain')]],
      ['a host it cannot read as a domain', () => [refusal(400, 'not_a_domain')]],
    ])('%s says nothing of the purchase, so no press opens the store until it is answered', async (_label, silence) => {
      await lost('tier')
      for (let press = 0; press < 2; press += 1) {
        answers['/api/store/order'] = [orderOf('tier', REF_B)]
        answers['/api/store/confirm'] = silence()
        expect(await buyOf('tier')).toMatchObject({ kind: 'earlier', order: waitingFor(HERE) })
        expect(answers['/api/store/confirm']).toEqual([])
        expect((await bookNow()).asked).toEqual(noted('tier'))
        clock += sp.LATER_CEILING_MS
      }
      expect(sheets()).toBe(1)
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      expect(await buyOf('tier')).toMatchObject(told('tier', REF))
      expect(sheets()).toBe(1)
    })

    test.each<[string, string, string]>([
      ['a year of another host', 'pay.other.com', 'w_a'],
      ['another wallet', HERE, 'w_b'],
    ])('leaves %s to the store', async (_label, place, buyer) => {
      await lost('tier')
      spark.connected = buyer
      answers['/api/store/order'] = [orderOf('tier', REF_B, place)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF_B, place)]
      expect(await buyOf('tier', place)).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sheets()).toBe(2)
      expect(sent()).toEqual([[REF_B, 'token-2']])
      expect((await bookNow()).asked).toEqual(noted('tier'))
    })

    test('leaves another product to the store', async () => {
      await lost('name')
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF_B)]
      await buyOf('tier')
      expect(sheets()).toBe(2)
      expect(sent()).toEqual([[REF_B, 'token-2']])
    })

    // Bought on another phone or before a reinstall, so this book never held whose or for what it was.
    test('is asked about for any host when the book does not say what it was for', async () => {
      await lost('tier')
      await reopened(book => Object.assign(book, { orders: {}, about: {}, bought: {} }))
      answers['/api/store/order'] = [orderOf('tier', REF_B, 'pay.other.com')]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      expect(await buyOf('tier', 'pay.other.com')).toEqual(LINE)
      expect(sheets()).toBe(0)
      expect(sent()).toEqual([[REF, 'token-1']])
      expect((await bookNow()).asked).toEqual({})
    })

    // The gateway tells a wallet only that the order is not its own, which answers nothing for another.
    test('stays unanswered for the wallet that asked when another hears it does not know the order', async () => {
      await lost('tier')
      await reopened(book => Object.assign(book, { orders: {}, about: {}, bought: {} }))
      spark.connected = 'w_b'
      answers['/api/store/confirm'] = [refusal(409, 'unknown_order')]
      expect(await sp.syncStorePurchases(context())).toEqual([{ kind: 'unknownOrder' }])
      expect((await bookNow()).asked).toEqual(noted('tier'))
      spark.connected = 'w_a'
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF)]
      expect(await buyOf('tier')).toMatchObject(told('tier', REF))
      expect(sheets()).toBe(0)
    })

    // Another wallet's signature about it would tie the two at the gateway and hear nothing of the purchase.
    test('is asked about by nobody once the wallet that asked is off the device', async () => {
      await lost('tier')
      spark.connected = 'w_b'
      const left = () => context(['w_b'])
      expect(await sp.syncStorePurchases(left())).toEqual([{ kind: 'waiting', why: 'otherWallet' }])
      answers['/api/store/order'] = [orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [deliveredOf('tier', REF_B)]
      expect(await buyOf('tier', HERE, left())).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sent()).toEqual([[REF_B, 'token-2']])
    })

    // Apple lists a purchase until the phone finishes it, so a list without it says it is gone.
    test('is not kept on Apple, whose list alone says what is asked and what is sold', async () => {
      await boot('ios')
      double.control.scriptBuy((productId, reference) =>
        bought(applePurchase({ productIds: [productId], key: `tx-${sheets()}`, reference: reference.toUpperCase() })),
      )
      answers['/api/store/order'] = [orderOf('tier', REF), orderOf('tier', REF_B)]
      answers['/api/store/confirm'] = [...LOST, deliveredOf('tier', REF_B)]
      expect(await buyOf('tier')).toEqual({ kind: 'settled', reference: REF, result: { kind: 'retry' } })
      expect((await bookNow()).asked).toEqual({})
      expect(await sp.syncStorePurchases(context())).toEqual([])
      expect(await buyOf('tier')).toMatchObject({ kind: 'settled', reference: REF_B, result: { kind: 'delivered' } })
      expect(sheets()).toBe(2)
      expect(sent()).toEqual([...LOST.map(() => [REF, 'tx-1']), [REF_B, 'tx-2']])
    })
  })
})

// A build reads the maps it knows and writes them alone, so one it does not know is all a book loses to
// an older build.
test('a map this build does not know leaves the book, and every other map stays as it was', async () => {
  const book = {
    orders: { [REF]: 'w_a', [REF_B]: 'w_a' },
    bought: { [REF]: 'purchased', [REF_B]: 'pending' },
    waits: { [`w_a:${REF}`]: { attempts: 1, nextAt: 1 } },
    asked: { [`w_a:${REF}`]: { key: 'token-1', productId: 'domain_year' } },
    unknown: { [REF_B]: ['w_b'] },
    about: { [REF]: { kind: 'tier', place: 'pay.bakery.com', subject: 'pay.bakery.com', renewal: true } },
    outcomes: { [REF_B]: { kind: 'refused', refusal: '409 refused' } },
    checks: { a: { wallet: 'w_a', domain: DOMAIN, name: 'alice1', after: 'register', attempt: [] } },
  }
  await boot('android', { [BOOK]: JSON.stringify({ ...book, later: { [REF]: 1 } }) })
  await sp.dropStoreWait(REF_B)
  expect(JSON.parse((await disk())[BOOK]!)).toEqual({ ...book, bought: { [REF]: 'purchased' } })
})
