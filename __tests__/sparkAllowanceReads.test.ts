import { SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  onAllowanceSync,
  sparkAllowanceActivity,
  sparkAllowanceBalance,
  sparkNoteResumed,
  sparkOpenAllowanceAccount,
  sparkOwnAllowanceAddresses,
  sparkRevokeAllowance,
} from '../src/wallet/spark'
import { AllowanceNotReady } from '../src/wallet/errors'
import { setSession } from '../src/wallet/session'
import { installKeychainStore } from './support/keychainStore'
import {
  ACCOUNT2_ADDRESS,
  ID2,
  MAIN_ADDRESS,
  account,
  allowanceCalls,
  builtInstances,
  connectMain,
  main,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// The reads of account 2 the charges screens make, and the capped revoke: each answers in one of a few
// shapes and never rejects, nothing of a wallet no longer connected comes back (I22), the decoy session
// reaches no account 2 of the real wallet (I15), and the switch off builds none (I21).

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const USDB_21 = 21_000_000n

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

const instance = (): AccountInstance => builtInstances().at(-1)!

async function accountHears(tag: SdkEvent_Tags): Promise<void> {
  const [listener] = instance().addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag })
}

function infoOf(balance: bigint, lastSyncError?: unknown) {
  return {
    identityPubkey: ID2,
    balanceSats: 2_100n,
    recoverableFundsSats: 0n,
    tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance }]]),
    lastSyncError,
    lastSyncedAt: undefined,
  }
}

// A USDB payment as listPayments answers it.
function tokenPayment(id: string, direction: 'send' | 'receive', txHash: string, amount = 1_000_000n) {
  return {
    id,
    paymentType: direction === 'send' ? 0 : 1,
    status: 0,
    amount,
    fees: 0n,
    timestamp: 1_765_000_000n,
    method: 2,
    details: { tag: 'Token', inner: { metadata: { identifier: ALLOWANCE_TOKEN.identifier }, txHash, conversionInfo: undefined } },
  }
}

// Account 2 as each case shapes it: its info and its payments.
function account2(shape: { balance?: bigint; payments?: unknown[] } = {}): void {
  account.onBuild = built => {
    built.getInfo.mockResolvedValue(infoOf(shape.balance ?? 0n))
    built.listPayments.mockResolvedValue({ payments: shape.payments ?? [] })
  }
}

async function openedAndSynced(): Promise<void> {
  await sparkOpenAllowanceAccount('primary', 'read')
  await accountHears(SdkEvent_Tags.Synced)
}

// Timers and the clock faked, with the turns the suite waits on left real.
function fakeClock(): void {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
}

async function settled<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>(resolve => setImmediate(() => resolve('pending')))])
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
  expect(check()).toBe(true)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
})

afterEach(async () => {
  jest.useRealTimers()
  await stopAllowances()
})

describe('the revoke answers within its cap (D-b)', () => {
  test('no answer from the SDK is unanswered at the cap, and not a moment before', async () => {
    account2()
    await openedAndSynced()
    instance().revokeTokenAllowance.mockReturnValue(new Promise(() => undefined))
    fakeClock()

    const revoking = sparkRevokeAllowance('primary', 'a1')
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(await settled(revoking)).toBe('pending')
    await jest.advanceTimersByTimeAsync(1)
    expect(await settled(revoking)).toEqual({ outcome: 'unanswered' })
  })

  test('a second call while one is out shares its answer and sends nothing more', async () => {
    account2()
    await openedAndSynced()
    const answer = deferred<undefined>()
    instance().revokeTokenAllowance.mockReturnValueOnce(answer.promise)

    const first = sparkRevokeAllowance('primary', 'a1')
    await until(() => allowanceCalls('revokeTokenAllowance').length === 1)
    const second = sparkRevokeAllowance('primary', 'a1')
    await new Promise(resolve => setImmediate(resolve))
    expect(allowanceCalls('revokeTokenAllowance')).toHaveLength(1)

    answer.resolve(undefined)
    expect(await first).toEqual({ outcome: 'resolved' })
    expect(await second).toEqual({ outcome: 'resolved' })
    expect(await sparkRevokeAllowance('primary', 'a1')).toEqual({ outcome: 'resolved' })
    expect(allowanceCalls('revokeTokenAllowance')).toHaveLength(2)
  })

  test('another allowance is its own revoke', async () => {
    account2()
    await openedAndSynced()
    instance().revokeTokenAllowance.mockReturnValueOnce(new Promise(() => undefined))
    fakeClock()

    const hung = sparkRevokeAllowance('primary', 'a1')
    await until(() => allowanceCalls('revokeTokenAllowance').length === 1)
    expect(await sparkRevokeAllowance('primary', 'a2')).toEqual({ outcome: 'resolved' })
    expect(allowanceCalls('revokeTokenAllowance')).toEqual([[{ allowanceId: 'a1' }], [{ allowanceId: 'a2' }]])
    // The hung one answers at its cap, so no later case meets it in flight.
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
    expect(await hung).toEqual({ outcome: 'unanswered' })
  })

  test('after an unanswered revoke, cancelling again calls the SDK again', async () => {
    account2()
    await openedAndSynced()
    instance().revokeTokenAllowance.mockReturnValueOnce(new Promise(() => undefined))
    fakeClock()

    const revoking = sparkRevokeAllowance('primary', 'a1')
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
    expect(await revoking).toEqual({ outcome: 'unanswered' })

    expect(await sparkRevokeAllowance('primary', 'a1')).toEqual({ outcome: 'resolved' })
    expect(allowanceCalls('revokeTokenAllowance')).toHaveLength(2)
  })

  test('the switch off answers rejected with the refusal, and builds no account 2 (I21)', async () => {
    __setAllowancesLiveForTests(false)
    const answer = await sparkRevokeAllowance('primary', 'a1')
    expect(answer.outcome === 'rejected' && answer.cause).toBeInstanceOf(AllowanceNotReady)
    expect(account.builders).toEqual([])
  })
})

describe('the balance of account 2 (T2 card)', () => {
  test('synced answers the figure with the sync it was read under', async () => {
    account2({ balance: USDB_21 })
    await openedAndSynced()

    const answer = await sparkAllowanceBalance('primary')
    expect(answer).toEqual({
      kind: 'read',
      sync: { state: 'synced', lastSyncedAt: expect.any(Number) },
      usdb: USDB_21,
      sats: 2_100n,
    })
  })

  test('opens account 2 for reading when it is not open, and says waiting before its first sync', async () => {
    account2({ balance: 0n })

    const answer = await sparkAllowanceBalance('primary')
    expect(account.builders).toHaveLength(1)
    expect(answer).toMatchObject({ kind: 'read', sync: { state: 'waiting', lastSyncedAt: null } })
    expect(instance().updateUserSettings).not.toHaveBeenCalled()
  })

  test('stale once the wait runs out with no sync, with no last sync to show', async () => {
    account2({ balance: 0n })
    await sparkOpenAllowanceAccount('primary', 'read')
    fakeClock()
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)

    expect(await sparkAllowanceBalance('primary')).toMatchObject({
      kind: 'read',
      sync: { state: 'stale', lastSyncedAt: null },
    })
  })

  test('a sync error the SDK keeps makes a synced figure stale', async () => {
    account2({ balance: USDB_21 })
    await openedAndSynced()
    instance().getInfo.mockResolvedValueOnce(infoOf(USDB_21, { tag: 'Generic', inner: { message: 'x' } }))

    expect(await sparkAllowanceBalance('primary')).toMatchObject({ kind: 'read', sync: { state: 'stale' } })
  })

  test('a failed read is failed, with its cause', async () => {
    account2()
    await openedAndSynced()
    const failure = new Error('operator unreachable')
    instance().getInfo.mockRejectedValueOnce(failure)

    expect(await sparkAllowanceBalance('primary')).toEqual({ kind: 'failed', cause: failure })
  })

  test('a read with no answer is unanswered at the cap', async () => {
    account2()
    await openedAndSynced()
    instance().getInfo.mockReturnValueOnce(new Promise(() => undefined))
    fakeClock()

    const reading = sparkAllowanceBalance('primary')
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(await settled(reading)).toBe('pending')
    await jest.advanceTimersByTimeAsync(1)
    expect(await settled(reading)).toEqual({ kind: 'unanswered' })
  })

  test("a wallet connected while the read is out discards it, never showing the other wallet's figure (I22)", async () => {
    account2({ balance: 0n })
    await openedAndSynced()
    const answer = deferred<ReturnType<typeof infoOf>>()
    instance().getInfo.mockReturnValueOnce(answer.promise)

    const reading = sparkAllowanceBalance('primary')
    await until(() => instance().getInfo.mock.calls.length >= 3)
    await connectMain('second')
    answer.resolve(infoOf(USDB_21))

    expect(await reading).toEqual({ kind: 'discarded' })
  })

  test('a read that fails after another wallet connected is discarded too, never a failure of the shown one (I22)', async () => {
    account2({ balance: 0n })
    await openedAndSynced()
    const answer = deferred<ReturnType<typeof infoOf>>()
    instance().getInfo.mockReturnValueOnce(answer.promise)

    const reading = sparkAllowanceBalance('primary')
    await until(() => instance().getInfo.mock.calls.length >= 3)
    await connectMain('second')
    answer.reject(new Error('network'))

    expect(await reading).toEqual({ kind: 'discarded' })
  })

  test('the decoy session reads no account 2 of the real wallet, even with the SDK left on it (I15)', async () => {
    account2({ balance: USDB_21 })
    await openedAndSynced()
    const built = account.builders.length
    setSession({ kind: 'decoy', wallet: 'w_decoy' })
    jest.mocked(getActiveWalletId).mockResolvedValue('w_decoy')

    expect(await sparkAllowanceBalance('primary')).toEqual({ kind: 'discarded' })
    expect(await sparkAllowanceActivity('primary')).toEqual({ kind: 'discarded' })
    expect(account.builders).toHaveLength(built)
  })

  test('a wallet that is not the connected one is discarded before account 2 opens', async () => {
    expect(await sparkAllowanceBalance('second')).toEqual({ kind: 'discarded' })
    expect(account.builders).toEqual([])
  })

  test('the switch off answers failed with the refusal, and builds no account 2 (I21)', async () => {
    __setAllowancesLiveForTests(false)

    const balance = await sparkAllowanceBalance('primary')
    const activity = await sparkAllowanceActivity('primary')
    expect(balance.kind === 'failed' && balance.cause).toBeInstanceOf(AllowanceNotReady)
    expect(activity.kind === 'failed' && activity.cause).toBeInstanceOf(AllowanceNotReady)
    expect(account.builders).toEqual([])
  })
})

describe("the wallet's own addresses (T3)", () => {
  test("answers both accounts' addresses, opening account 2 for reading", async () => {
    const answer = await sparkOwnAllowanceAddresses('primary')
    expect(answer).toEqual({ kind: 'read', addresses: [MAIN_ADDRESS, ACCOUNT2_ADDRESS] })
    expect(account.builders).toHaveLength(1)
    expect(instance().updateUserSettings).not.toHaveBeenCalled()
  })

  test('a wallet connected while the read is out discards it (I22)', async () => {
    await openedAndSynced()
    const answer = deferred<{ paymentRequest: string; fee: bigint }>()
    instance().receivePayment.mockReturnValueOnce(answer.promise)

    const reading = sparkOwnAllowanceAddresses('primary')
    await until(() => instance().receivePayment.mock.calls.length >= 1)
    await connectMain('second')
    answer.resolve({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })

    expect(await reading).toEqual({ kind: 'discarded' })
  })

  test('a wallet that is not the connected one is discarded before account 2 opens', async () => {
    expect(await sparkOwnAllowanceAddresses('second')).toEqual({ kind: 'discarded' })
    expect(account.builders).toEqual([])
  })

  test('a read with no answer is unanswered at the cap', async () => {
    await openedAndSynced()
    instance().receivePayment.mockReturnValueOnce(new Promise(() => undefined))
    fakeClock()

    const reading = sparkOwnAllowanceAddresses('primary')
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(await settled(reading)).toBe('pending')
    await jest.advanceTimersByTimeAsync(1)
    expect(await settled(reading)).toEqual({ kind: 'unanswered' })
  })
})

describe('the activity of account 2 (T7)', () => {
  test("each row is named against the main account's token payments, USDB only", async () => {
    account2({
      payments: [
        tokenPayment('p_add', 'receive', 'h_add'),
        tokenPayment('p_back', 'send', 'h_back'),
        tokenPayment('p_out', 'send', 'h_out'),
        tokenPayment('p_in', 'receive', 'h_in'),
      ],
    })
    main.listPayments.mockResolvedValue({
      payments: [tokenPayment('m_add', 'send', 'h_add'), tokenPayment('m_back', 'receive', 'h_back')],
    })
    await openedAndSynced()

    const answer = await sparkAllowanceActivity('primary')
    expect(answer.kind).toBe('read')
    if (answer.kind !== 'read') {
      return
    }
    expect(answer.rows.map(row => [row.id, row.label])).toEqual([
      ['p_add', 'added'],
      ['p_back', 'movedBack'],
      ['p_out', 'out'],
      ['p_in', 'received'],
    ])
    expect(answer.rows[0]).toMatchObject({ amount: 1_000_000n, fees: 0n, atSec: 1_765_000_000, status: 'completed' })
    expect(answer.mayMiss).toBe(false)
    const [request] = instance().listPayments.mock.calls[0] as [{ assetFilter: { inner: { tokenIdentifier: string } } }]
    expect(request.assetFilter.inner.tokenIdentifier).toBe(ALLOWANCE_TOKEN.identifier)
  })

  test('an empty list is proven only on a synced read of both lists', async () => {
    account2()
    await openedAndSynced()

    expect(await sparkAllowanceActivity('primary')).toMatchObject({ kind: 'read', rows: [], mayMiss: false })
  })

  test('account 2 not synced yet may miss rows', async () => {
    account2()
    await sparkOpenAllowanceAccount('primary', 'read')

    expect(await sparkAllowanceActivity('primary')).toMatchObject({
      kind: 'read',
      sync: { state: 'waiting' },
      mayMiss: true,
    })
  })

  test('a list cut short at its last page may miss rows', async () => {
    const page = Array.from({ length: 100 }, (_, i) => tokenPayment(`p${i}`, 'receive', `h${i}`))
    account2({ payments: page })
    await openedAndSynced()

    const answer = await sparkAllowanceActivity('primary')
    expect(answer).toMatchObject({ kind: 'read', mayMiss: true })
    expect(instance().listPayments).toHaveBeenCalledTimes(10)
  })

  test("a failed read of the main account's payments may miss rows, and names none as the wallet's own", async () => {
    account2({ payments: [tokenPayment('p_add', 'receive', 'h_add')] })
    await openedAndSynced()
    main.listPayments.mockRejectedValue(new Error('database busy'))

    const answer = await sparkAllowanceActivity('primary')
    expect(answer).toMatchObject({ kind: 'read', mayMiss: true })
    expect(answer.kind === 'read' && answer.rows.map(row => row.label)).toEqual(['received'])
  })

  test('a failed read of account 2 is failed, with its cause', async () => {
    account2()
    await openedAndSynced()
    const failure = new Error('storage error')
    instance().listPayments.mockRejectedValueOnce(failure)

    expect(await sparkAllowanceActivity('primary')).toEqual({ kind: 'failed', cause: failure })
  })

  test('a wallet connected while the list is out discards it (I22)', async () => {
    account2()
    await openedAndSynced()
    const answer = deferred<{ payments: unknown[] }>()
    instance().listPayments.mockReturnValueOnce(answer.promise)

    const reading = sparkAllowanceActivity('primary')
    await until(() => instance().listPayments.mock.calls.length === 1)
    await connectMain('second')
    answer.resolve({ payments: [tokenPayment('p_in', 'receive', 'h_in')] })

    expect(await reading).toEqual({ kind: 'discarded' })
  })
})

describe('a screen learns when account 2 synced', () => {
  test('a Synced tells the listener synced, after the state is set, and the unsubscribe stops it', async () => {
    account2()
    await sparkOpenAllowanceAccount('primary', 'read')
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })
    const other = jest.fn()
    const stopOther = onAllowanceSync('second', other)

    await accountHears(SdkEvent_Tags.Synced)
    expect(heard).toEqual(['synced'])

    stop()
    await accountHears(SdkEvent_Tags.Synced)
    expect(heard).toEqual(['synced'])
    expect(other).not.toHaveBeenCalled()
    stopOther()
  })

  test('a Synced that follows a failure tells stale at once', async () => {
    account2()
    await sparkOpenAllowanceAccount('primary', 'read')
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })
    instance().getInfo.mockResolvedValueOnce(infoOf(0n, { tag: 'Generic', inner: { message: 'x' } }))

    await accountHears(SdkEvent_Tags.Synced)
    expect(heard).toEqual(['stale'])
    stop()
  })

  test('a return from the background tells waiting', async () => {
    account2()
    await openedAndSynced()
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })

    sparkNoteResumed()
    expect(heard).toEqual(['waiting'])
    stop()
  })

  test('the wait running out with no Synced tells stale, once, and not a moment before', async () => {
    account2()
    fakeClock()
    await sparkOpenAllowanceAccount('primary', 'read')
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })

    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(heard).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    expect(heard).toEqual(['stale'])
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS * 2)
    expect(heard).toEqual(['stale'])
    stop()
  })

  test('a Synced inside the wait leaves no stale behind it', async () => {
    account2()
    fakeClock()
    await sparkOpenAllowanceAccount('primary', 'read')
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })

    await accountHears(SdkEvent_Tags.Synced)
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS * 2)
    expect(heard).toEqual(['synced'])
    stop()
  })

  test('a return from the background starts a wait of its own, which tells stale when it runs out', async () => {
    account2()
    fakeClock()
    await openedAndSynced()
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })

    sparkNoteResumed()
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(heard).toEqual(['waiting'])
    await jest.advanceTimersByTimeAsync(1)
    expect(heard).toEqual(['waiting', 'stale'])
    stop()
  })

  test('a timer that runs before the wall clock reaches the wait waits on, never telling waiting as stale', async () => {
    account2()
    fakeClock()
    await sparkOpenAllowanceAccount('primary', 'read')
    const heard: string[] = []
    const stop = onAllowanceSync('primary', sync => {
      heard.push(sync.state)
    })

    // The wall clock held back 5 ms behind the timers.
    jest.setSystemTime(Date.now() - 5)
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
    expect(heard).toEqual([])
    await jest.advanceTimersByTimeAsync(5)
    expect(heard).toEqual(['stale'])
    stop()
  })

  test('a listener that throws stops no other', async () => {
    account2()
    await sparkOpenAllowanceAccount('primary', 'read')
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stopBad = onAllowanceSync('primary', () => {
      throw new Error('screen gone')
    })
    const good = jest.fn()
    const stopGood = onAllowanceSync('primary', good)

    await accountHears(SdkEvent_Tags.Synced)
    expect(good).toHaveBeenCalledWith({ state: 'synced', lastSyncedAt: expect.any(Number) })
    stopBad()
    stopGood()
    warn.mockRestore()
  })
})
