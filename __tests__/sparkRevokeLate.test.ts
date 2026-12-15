import { SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import { ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkAllowanceBalance,
  sparkOpenAllowanceAccount,
  sparkRevokeAllowance,
  sparkRevokesInFlight,
  sparkSpendInFlight,
} from '../src/wallet/spark'
import { reconnectActiveWallet } from '../src/wallet/wallet'
import { installKeychainStore } from './support/keychainStore'
import {
  ID2,
  account,
  allowanceCalls,
  builtInstances,
  main,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// A revoke whose native call answers only after its cap, once the background reconnect has dropped the
// account 2 it was sent on and a new one is open: the late answer reaches no one and writes nothing, so
// the new account 2, the send count and the revokes in flight stay as they were.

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
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
  setActiveWallet: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

const USDB_21 = 21_000_000n

async function hears(target: { addEventListener: jest.Mock }, tag: SdkEvent_Tags): Promise<void> {
  const [listener] = target.addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag })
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

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
  expect(check()).toBe(true)
}

// Every call an account 2 instance received, by method, so a late answer that touched it shows.
function callsOf(instance: AccountInstance): Record<string, number> {
  return Object.fromEntries(
    Object.entries(instance)
      .filter((entry): entry is [string, jest.Mock] => jest.isMockFunction(entry[1]))
      .map(([method, mock]) => [method, mock.mock.calls.length]),
  )
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  account.onBuild = built => {
    built.getInfo.mockResolvedValue({
      identityPubkey: ID2,
      balanceSats: 2_100n,
      recoverableFundsSats: 0n,
      tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance: USDB_21 }]]),
      lastSyncError: undefined,
      lastSyncedAt: undefined,
    })
    built.listPayments.mockResolvedValue({ payments: [] })
  }
})

afterEach(async () => {
  jest.useRealTimers()
  await stopAllowances()
})

describe('a revoke that answers after the background reconnect dropped its account 2', () => {
  test.each([
    ['confirms', (held: ReturnType<typeof deferred<undefined>>) => held.resolve(undefined)],
    ['refuses', (held: ReturnType<typeof deferred<undefined>>) => held.reject(new Error('operator refused'))],
  ])('and then %s, changes nothing beyond the revoked allowance', async (_, answer) => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const first = builtInstances()[0]
    await hears(first, SdkEvent_Tags.Synced)
    const held = deferred<undefined>()
    first.revokeTokenAllowance.mockReturnValueOnce(held.promise)
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })

    const revoking = sparkRevokeAllowance('primary', 'a1')
    await until(() => allowanceCalls('revokeTokenAllowance').length === 1)
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
    expect(await revoking).toEqual({ outcome: 'unanswered' })
    expect(sparkSpendInFlight()).toBe(false)

    // The reconnect nobody asked for goes through, since the capped revoke no longer counts as a send.
    await reconnectActiveWallet({ whenIdle: true })
    expect(first.disconnect).toHaveBeenCalled()
    await hears(main as unknown as AccountInstance, SdkEvent_Tags.Synced)
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(builtInstances()).toHaveLength(2)
    const second = builtInstances()[1]
    await hears(second, SdkEvent_Tags.Synced)
    const before = await sparkAllowanceBalance('primary')
    expect(before).toMatchObject({ kind: 'read', usdb: USDB_21, sync: { state: 'synced' } })
    const secondBefore = callsOf(second)
    const mainBefore = callsOf(main as unknown as AccountInstance)

    answer(held)
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setImmediate(resolve))
    }

    expect(callsOf(second)).toEqual(secondBefore)
    expect(callsOf(main as unknown as AccountInstance)).toEqual(mainBefore)
    expect(sparkSpendInFlight()).toBe(false)
    expect(sparkRevokesInFlight('primary').size).toBe(0)
    expect(await revoking).toEqual({ outcome: 'unanswered' })
    expect(await sparkAllowanceBalance('primary')).toEqual(before)
    // A new revoke goes to the account 2 open now, and only to it.
    expect(await sparkRevokeAllowance('primary', 'a1')).toEqual({ outcome: 'resolved' })
    expect(second.revokeTokenAllowance.mock.calls).toEqual([[{ allowanceId: 'a1' }]])
    expect(first.revokeTokenAllowance).toHaveBeenCalledTimes(1)
  })
})
