import { PermissionsAndroid, Platform } from 'react-native'
import { AuthorizationStatus, getToken, hasPermission } from '@react-native-firebase/messaging'
import * as Keychain from 'react-native-keychain'
import { ensurePushRegistered } from '../src/wallet/pushToken'
import { StepTimedOut, __resetRegistrationTurnForTests } from '../src/wallet/pushTurn'
import { __forgetV6MarkReadForTests } from '../src/wallet/pushEpoch'
import { sparkReadReader, sparkSignMessage } from '../src/wallet/spark'

// The registration turn (pushTurn.ts) through ensurePushRegistered, with the real push, pushEpoch and
// sparkWatch modules: one registration at a time, each slow step bounded at 30 s, and every signature a
// second past the last one, so the registration that started later is the one the gateway keeps.

jest.mock('../src/config', () => ({
  getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
  getBreezSparkApiKey: jest.fn(() => 'key'),
  getBreezApiKey: jest.fn(() => 'key'),
  getSparkReaderPubkey: jest.fn(() => null),
  getRetiredSparkReaders: jest.fn(() => []),
}))

jest.mock('../src/wallet/spark', () => ({
  sparkGetIdentityPubkey: jest.fn(async () => '02' + 'd4'.repeat(32)),
  sparkConnectedIdentity: jest.fn(async () => ({ walletId: 'w1', pubkey: '02' + 'd4'.repeat(32) })),
  sparkSignMessage: jest.fn(async () => '3044aa'),
  sparkWebhookSession: jest.fn(() => ({
    list: async () => [],
    register: async () => 'hook-1',
    unregister: async () => undefined,
  })),
  sparkReadReader: jest.fn(async () => 'none'),
  sparkSetVoltzReader: jest.fn(),
  sparkReaderHeldByExit: jest.fn(async () => false),
}))

const DEVICE_URL = 'https://usevoltz.app/api/device'
const WATCH_URL = 'https://usevoltz.app/api/spark/watch'
const DECOY = 'com.voltz.wallet.pin.decoy'
const NOW_MS = 1_800_000_000_400

const { getSparkReaderPubkey } = jest.requireMock('../src/config')

const keychain = new Map<string, string>()

// Each request the gateway got, and a way to hold one until the test lets it answer.
let sent: { url: string; body: Record<string, unknown> }[] = []
let hold: ((url: string) => Promise<void> | null) | null = null

const answered = (url: string): Response =>
  ({
    ok: true,
    status: 200,
    json: async () => (url === DEVICE_URL ? { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: true } : { watching: true }),
  }) as unknown as Response

const devices = () => sent.filter(request => request.url === DEVICE_URL)
const signedStatements = (): string[] => jest.mocked(sparkSignMessage).mock.calls.map(call => call[0])

function gate(): { open: () => void; wait: Promise<void> } {
  let open = (): void => undefined
  const wait = new Promise<void>(resolve => {
    open = resolve
  })
  return { open, wait }
}

// Lets the registration under way run until its request is out and held.
async function drain(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  __resetRegistrationTurnForTests()
  __forgetV6MarkReadForTests()
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  getSparkReaderPubkey.mockReturnValue(null)
  jest.spyOn(Date, 'now').mockReturnValue(NOW_MS)
  sent = []
  hold = null
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body ?? '{}')) })
    await hold?.(url)
    return answered(url)
  }) as unknown as typeof fetch
  keychain.clear()
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (_user, password, options) => {
    keychain.set(options?.service ?? '', password)
    return false
  })
  jest
    .mocked(Keychain.getGenericPassword)
    .mockImplementation(async options =>
      keychain.has(options?.service ?? '') ? ({ username: 'u', password: keychain.get(options?.service ?? '')! } as never) : false,
    )
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => keychain.delete(options?.service ?? ''))
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

test('two registrations started together sign in order at strictly increasing seconds, also inside one wall-clock second', async () => {
  const first = gate()
  hold = url => (url === DEVICE_URL && devices().length === 1 ? first.wait : null)

  const a = ensurePushRegistered(false)
  const b = ensurePushRegistered(false)
  await drain()
  // The second waits for the first's turn: nothing of it is signed while the first request is out.
  expect(devices()).toHaveLength(1)
  expect(signedStatements()).toHaveLength(1)
  first.open()
  await expect(Promise.all([a, b])).resolves.toEqual([true, true])

  expect(devices().map(request => request.body.timestamp)).toEqual([1_800_000_000, 1_800_000_001])
})

test('two registrations with the epoch file absent draw once and sign the same epoch', async () => {
  await Promise.all([ensurePushRegistered(false), ensurePushRegistered(false)])
  const epochs = devices().map(request => request.body.epoch)
  expect(epochs).toHaveLength(2)
  expect(epochs[0]).toMatch(/^[0-9a-f]{32}$/)
  expect(epochs[1]).toBe(epochs[0])
})

// A decoy PIN saved while an earlier registration holds the turn is read by every registration that
// starts after it, since the read is made only once the turn comes.
test('the decoy PIN is read when the turn comes, not when the registration is asked for', async () => {
  const first = gate()
  hold = url => (url === DEVICE_URL && devices().length === 1 ? first.wait : null)

  const a = ensurePushRegistered(false)
  const b = ensurePushRegistered(false)
  await drain()
  expect(devices()).toHaveLength(1)
  keychain.set(DECOY, JSON.stringify({ wallet: 'w1', pin: '246810' }))
  first.open()
  await Promise.all([a, b])

  const statements = signedStatements().filter(statement => statement.startsWith('voltz-push:'))
  expect(statements.map(statement => statement.slice(0, 13))).toEqual(['voltz-push:v6', 'voltz-push:v5'])
  expect(statements[1]).not.toContain('{amount}')
  expect(devices()[1]!.body.epoch).toBeUndefined()
})

test('a watch registration in the turn signs after the device one, and the next registration after both', async () => {
  getSparkReaderPubkey.mockReturnValue('03' + 'a1'.repeat(32))
  jest.mocked(sparkReadReader).mockResolvedValue('voltz')

  await ensurePushRegistered(false)
  await ensurePushRegistered(false)

  expect(sent.map(request => [request.url, request.body.timestamp])).toEqual([
    [DEVICE_URL, 1_800_000_000],
    [WATCH_URL, 1_800_000_001],
    [DEVICE_URL, 1_800_000_002],
    [WATCH_URL, 1_800_000_003],
  ])
})

// The dialog is answered before the turn is taken, so one left open holds no registration behind it.
test('a permission dialog left open holds no registration queued after it', async () => {
  ;(PermissionsAndroid.request as unknown as jest.Mock) = jest.fn(() => new Promise(() => undefined))
  ensurePushRegistered(true).catch(() => undefined)
  await expect(ensurePushRegistered(false)).resolves.toBe(true)
  expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1)
  expect(devices()).toHaveLength(1)
})

describe('a step that never answers', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'Date'] })
  })

  test('a request that never answers is abandoned at 30 s, the turn passes on, and the next registration signs a later second', async () => {
    hold = url => (url === DEVICE_URL && devices().length === 1 ? new Promise<void>(() => undefined) : null)

    const a = ensurePushRegistered(false).catch((error: unknown) => error)
    const b = ensurePushRegistered(false)
    await jest.advanceTimersByTimeAsync(29_999)
    expect(devices()).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)

    expect(await a).toBeInstanceOf(StepTimedOut)
    await expect(b).resolves.toBe(true)
    expect(devices().map(request => request.body.timestamp)).toEqual([1_800_000_000, 1_800_000_001])
  })

  test('a token read that never answers ends the work at 30 s with nothing signed or sent', async () => {
    jest.mocked(getToken).mockImplementationOnce(() => new Promise<string>(() => undefined))

    const a = ensurePushRegistered(false).catch((error: unknown) => error)
    const b = ensurePushRegistered(false)
    await jest.advanceTimersByTimeAsync(30_000)

    expect(await a).toBeInstanceOf(StepTimedOut)
    await expect(b).resolves.toBe(true)
    expect(signedStatements().filter(statement => statement.startsWith('voltz-push:'))).toHaveLength(1)
    expect(devices()).toHaveLength(1)
  })

  test('a signature that never answers ends the work at 30 s with nothing sent', async () => {
    jest.mocked(sparkSignMessage).mockImplementationOnce(() => new Promise<string>(() => undefined))

    const a = ensurePushRegistered(false).catch((error: unknown) => error)
    const b = ensurePushRegistered(false)
    await jest.advanceTimersByTimeAsync(30_000)

    expect(await a).toBeInstanceOf(StepTimedOut)
    await expect(b).resolves.toBe(true)
    // The abandoned signature took a second, and the one after it signs past it.
    expect(devices().map(request => request.body.timestamp)).toEqual([1_800_000_001])
  })
})
