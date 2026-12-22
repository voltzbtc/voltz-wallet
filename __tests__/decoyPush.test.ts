import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import { AuthorizationStatus, getToken, hasPermission } from '@react-native-firebase/messaging'
import * as Keychain from 'react-native-keychain'
import type * as BridgeDouble from '../specs/__mocks__/NativeVoltzNotifications'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { changeDecoyWallet, onDecoyChanged, turnOnDecoy } from '../src/wallet/decoy'
import { PinsMustDiffer } from '../src/wallet/pin'
import {
  DecoyNeedsConnection,
  DecoyNeedsNotificationService,
  ensurePushRegistered,
} from '../src/wallet/pushToken'
import { __resetRegistrationTurnForTests, inRegistrationTurn } from '../src/wallet/pushTurn'
import { __forgetV6MarkReadForTests } from '../src/wallet/pushEpoch'
import { writeDeletionMark } from '../src/wallet/deletionMark'
import { loadDeviceForgets, webhookStateFor } from '../src/wallet/webhookSecret'
import { sparkConnectedIdentity, sparkReadReader, sparkSignMessage } from '../src/wallet/spark'
import { loadRegistry } from '../src/wallet/walletRegistry'

// The decoy save (I13): turning the decoy PIN on, or moving it, writes the PIN inside the registration
// turn only after a v5 with plain wording was answered as applied, or, with notifications off, after every
// forget owed was answered, or, with no push token, only while the install never signed a v6. Over the
// real decoy, PIN, push, epoch and webhook modules, a Keychain that keeps what it is given and a gateway
// each test answers.

jest.mock('../src/config', () => ({
  getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
  getBreezSparkApiKey: jest.fn(() => 'key'),
  getBreezApiKey: jest.fn(() => 'key'),
  getSparkReaderPubkey: jest.fn(() => null),
  getRetiredSparkReaders: jest.fn(() => []),
}))

const PUB = '02' + 'd4'.repeat(32)

jest.mock('../src/wallet/spark', () => ({
  sparkGetIdentityPubkey: jest.fn(async () => '02' + 'd4'.repeat(32)),
  sparkConnectedIdentity: jest.fn(async () => ({
    walletId: 'w_a',
    pubkey: '02' + 'd4'.repeat(32),
  })),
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

// Two wallets, the open one and the one the decoy opens, in the full session.
jest.mock('../src/wallet/walletRegistry', () => {
  const registry = {
    wallets: [
      { id: 'w_a', fingerprint: 'fp-a' },
      { id: 'w_d', fingerprint: 'fp-d' },
    ],
    active: 'w_a',
  }
  return {
    loadAllWallets: jest.fn(async () => registry),
    loadRegistry: jest.fn(async () => registry),
  }
})

const { getBreezLnurlDomain, getSparkReaderPubkey } = jest.requireMock('../src/config')
const notifications: typeof BridgeDouble = jest.requireMock('../specs/NativeVoltzNotifications')

const DEVICE_URL = 'https://usevoltz.app/api/device'
const FORGET_URL = 'https://usevoltz.app/api/device/forget'
const WATCH_URL = 'https://usevoltz.app/api/spark/watch'
const EPOCH_FILE = `${RNFS.DocumentDirectoryPath}/push-epoch/epoch`
const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const MARK = 'com.voltz.wallet.pushv6'
const REAL = '135790'
const FAKE = '246802'

let store: KeychainStore
let heard = 0
let stopHearing: () => void = () => undefined
let sent: { url: string; body: Record<string, unknown> }[] = []
// The gateway's answer to a device registration, and a way to hold it until the test lets it answer.
let deviceAnswer: () => Promise<Response>
let hold: Promise<void> | null = null
let forgetStatus = 200
let watchStatus = 200

const response = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response)

const applied = (): Promise<Response> =>
  Promise.resolve(
    response(200, { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: true }),
  )

const devices = () => sent.filter(request => request.url === DEVICE_URL)
const statements = (): string[] =>
  jest
    .mocked(sparkSignMessage)
    .mock.calls.map(call => call[0])
    .filter(statement => statement.startsWith('voltz-push:'))
const decoyNow = () => ({ pin: store.entries.get(DECOY), wallet: store.usernames.get(DECOY) })

function withDecoy(wallet: string): void {
  store.entries.set(DECOY, FAKE)
  store.usernames.set(DECOY, wallet)
}

function gate(): { open: () => void; wait: Promise<void> } {
  let open = (): void => undefined
  const wait = new Promise<void>(resolve => {
    open = resolve
  })
  return { open, wait }
}

async function drain(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  __resetRegistrationTurnForTests()
  __forgetV6MarkReadForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  getBreezLnurlDomain.mockReturnValue('usevoltz.app')
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_400)
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  store.entries.set('com.voltz.wallet.seed.w_a', 'words a')
  store.entries.set('com.voltz.wallet.seed.w_d', 'words d')
  sent = []
  hold = null
  forgetStatus = 200
  watchStatus = 200
  getSparkReaderPubkey.mockReturnValue(null)
  deviceAnswer = applied
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body ?? '{}')) })
    if (url === DEVICE_URL) {
      await hold
      return deviceAnswer()
    }
    if (url === FORGET_URL) {
      return response(forgetStatus, {})
    }
    return response(watchStatus, { watching: watchStatus === 200 })
  }) as unknown as typeof fetch
  heard = 0
  stopHearing = onDecoyChanged(() => (heard += 1))
})

afterEach(() => {
  stopHearing()
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('with notifications allowed and a token', () => {
  test('a v5 with plain wording, device only, answered as applied, writes the PIN after its answer', async () => {
    await turnOnDecoy('w_d', REAL, FAKE)

    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
    expect(heard).toBe(1)
    expect(statements()).toHaveLength(1)
    expect(statements()[0]!.startsWith('voltz-push:v5\n')).toBe(true)
    expect(statements()[0]).not.toContain('{amount}')
    expect(sent.map(request => request.url)).toEqual([DEVICE_URL])
    expect(devices()[0]!.body.pubkey).toBe(PUB)
    expect(devices()[0]!.body.epoch).toBeUndefined()
    expect(devices()[0]!.body.sparkTitles).toBeUndefined()
    const answeredAt = jest.mocked(global.fetch).mock.invocationCallOrder[0]!
    const writes = jest.mocked(Keychain.setGenericPassword).mock
    const writtenAt =
      writes.invocationCallOrder[writes.calls.findIndex(call => call[2]?.service === DECOY)]!
    expect(writtenAt).toBeGreaterThan(answeredAt)
  })

  test('the PIN is not there while the v5 waits for its answer', async () => {
    const answer = gate()
    hold = answer.wait
    const saving = turnOnDecoy('w_d', REAL, FAKE)
    await drain()
    expect(devices()).toHaveLength(1)
    expect(store.entries.has(DECOY)).toBe(false)
    answer.open()
    await saving
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
  })

  const refusals: Array<[string, () => Promise<Response>]> = [
    ['no connection', () => Promise.reject(new TypeError('Network request failed'))],
    ['a 500', () => Promise.resolve(response(500, {}))],
    ['a 409 deleted', () => Promise.resolve(response(409, { error: 'deleted' }))],
    ['a 410 forgotten', () => Promise.resolve(response(410, { error: 'forgotten' }))],
    [
      'a 200 without applied',
      () =>
        Promise.resolve(response(200, { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv' })),
    ],
    [
      'a 200 that lost to a later registration',
      () =>
        Promise.resolve(
          response(200, { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: false }),
        ),
    ],
  ]

  test.each(refusals)(
    'turning the decoy on with %s writes no PIN and throws DecoyNeedsConnection',
    async (_case, answer) => {
      deviceAnswer = answer
      await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
      expect(store.entries.has(DECOY)).toBe(false)
      expect(heard).toBe(0)
      expect(devices()).toHaveLength(1)
    },
  )

  test.each(refusals)(
    'moving the decoy to another wallet with %s refuses the same way and leaves it on the wallet it had',
    async (_case, answer) => {
      withDecoy('w_d')
      deviceAnswer = answer
      await expect(changeDecoyWallet('w_a', REAL)).rejects.toBeInstanceOf(DecoyNeedsConnection)
      expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
      expect(heard).toBe(0)
    },
  )

  test('moving the decoy after a v5 answered as applied moves it', async () => {
    withDecoy('w_d')
    await changeDecoyWallet('w_a', REAL)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_a' })
    expect(statements().map(statement => statement.slice(0, 13))).toEqual(['voltz-push:v5'])
    expect(heard).toBe(1)
  })

  // The v5 is device only, and the gateway words a phone's one wallet's Spark notices from its watch row,
  // so a row left with amounts would carry them past the save.
  describe('with the Spark notice on for the open wallet', () => {
    beforeEach(() => {
      getSparkReaderPubkey.mockReturnValue('03' + 'a1'.repeat(32))
      jest.mocked(sparkReadReader).mockResolvedValue('voltz')
    })

    test('the save words the watch plain in its own turn, after the v5 and before the PIN', async () => {
      await turnOnDecoy('w_d', REAL, FAKE)
      expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
      expect(sent.map(request => request.url)).toEqual([DEVICE_URL, WATCH_URL])
      const watch = sent[1]!.body
      expect(watch.pubkey).toBe(PUB)
      expect(String(watch.titles)).not.toContain('{amount}')
      expect(String(watch.bodies)).not.toContain('{amount}')
      const watchedAt = jest.mocked(global.fetch).mock.invocationCallOrder[1]!
      const writes = jest.mocked(Keychain.setGenericPassword).mock
      const writtenAt =
        writes.invocationCallOrder[writes.calls.findIndex(call => call[2]?.service === DECOY)]!
      expect(writtenAt).toBeGreaterThan(watchedAt)
    })

    test('a watch the gateway did not take writes no PIN and throws DecoyNeedsConnection', async () => {
      watchStatus = 500
      await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
      expect(store.entries.has(DECOY)).toBe(false)
      expect(heard).toBe(0)
      expect(sent.map(request => request.url)).toEqual([DEVICE_URL, WATCH_URL])
    })
  })

  test('a registration queued while the save runs reads the new PIN and signs v5', async () => {
    const answer = gate()
    hold = answer.wait
    const saving = turnOnDecoy('w_d', REAL, FAKE)
    await drain()
    expect(devices()).toHaveLength(1)
    const queued = ensurePushRegistered(false)
    await drain()
    // Nothing of the queued registration is signed while the save holds the turn.
    expect(statements()).toHaveLength(1)
    hold = null
    answer.open()
    await saving
    await queued

    expect(statements().map(statement => statement.slice(0, 13))).toEqual([
      'voltz-push:v5',
      'voltz-push:v5',
    ])
    expect(statements()[1]).not.toContain('{amount}')
    expect(devices()[1]!.body.epoch).toBeUndefined()
  })

  test('a v5 applied and a PIN write that fails leave no PIN and the next connect signs v6', async () => {
    store.fail(DECOY, 'set')
    const failed = await turnOnDecoy('w_d', REAL, FAKE).catch((error: unknown) => error)
    expect(failed).not.toBeInstanceOf(DecoyNeedsConnection)
    expect(failed).not.toBeInstanceOf(DecoyNeedsNotificationService)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(0)

    await ensurePushRegistered(false)
    expect(statements().map(statement => statement.slice(0, 13))).toEqual([
      'voltz-push:v5',
      'voltz-push:v6',
    ])
  })

  test('a decoy PIN equal to the real PIN is refused before anything is sent', async () => {
    await expect(turnOnDecoy('w_d', REAL, REAL)).rejects.toBeInstanceOf(PinsMustDiffer)
    expect(sent).toEqual([])
    expect(store.entries.has(DECOY)).toBe(false)
  })

  test.each([
    [
      'an open wallet held by a deletion',
      async () => writeDeletionMark('w_a', { pubkey: PUB, state: 'asked', askedAt: 1_800_000_000 }),
    ],
    [
      'no connected wallet',
      async () => {
        jest.mocked(sparkConnectedIdentity).mockRejectedValueOnce(new Error('not connected'))
      },
    ],
  ])('%s refuses before the token is read', async (_case, arrange) => {
    await arrange()
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
    expect(getToken).not.toHaveBeenCalled()
    expect(sent).toEqual([])
    expect(store.entries.has(DECOY)).toBe(false)
  })
})

describe('with notifications allowed and no token', () => {
  const missing: Array<[string, () => void]> = [
    [
      'a token that does not arrive',
      () => {
        jest.mocked(getToken).mockResolvedValueOnce(null as unknown as string)
      },
    ],
    [
      'a token read that rejects',
      () => {
        jest.mocked(getToken).mockRejectedValueOnce(new Error('SERVICE_NOT_AVAILABLE'))
      },
    ],
    [
      'a token read that runs out at 30 s',
      () => {
        jest.mocked(getToken).mockImplementationOnce(() => new Promise<string>(() => undefined))
      },
    ],
  ]

  async function save(): Promise<unknown> {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'Date'] })
    const saving = turnOnDecoy('w_d', REAL, FAKE).then(
      () => 'saved',
      (error: unknown) => error,
    )
    await jest.advanceTimersByTimeAsync(30_000)
    return saving
  }

  test.each(missing)(
    '%s, with no v6 mark, writes the PIN and sends no registration',
    async (_case, arrange) => {
      arrange()
      expect(await save()).toBe('saved')
      expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
      expect(sent).toEqual([])
      expect(statements()).toEqual([])
    },
  )

  test.each(missing)(
    '%s, with the v6 mark present, writes no PIN and throws DecoyNeedsNotificationService',
    async (_case, arrange) => {
      store.entries.set(MARK, 'v6')
      arrange()
      expect(await save()).toBeInstanceOf(DecoyNeedsNotificationService)
      expect(store.entries.has(DECOY)).toBe(false)
      expect(sent).toEqual([])
    },
  )

  test.each(missing)(
    '%s, with a mark read that throws, writes no PIN and throws DecoyNeedsNotificationService',
    async (_case, arrange) => {
      store.fail(MARK, 'get')
      arrange()
      expect(await save()).toBeInstanceOf(DecoyNeedsNotificationService)
      expect(store.entries.has(DECOY)).toBe(false)
    },
  )

  test('a mark this process wrote counts, before any Keychain read', async () => {
    await ensurePushRegistered(false)
    expect(statements()[0]!.startsWith('voltz-push:v6\n')).toBe(true)
    jest.mocked(getToken).mockResolvedValueOnce(null as unknown as string)
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(
      DecoyNeedsNotificationService,
    )
    expect(store.entries.has(DECOY)).toBe(false)
  })
})

describe('with notifications off', () => {
  beforeEach(() => {
    jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.DENIED)
  })

  test('a forget left unanswered writes no PIN', async () => {
    await webhookStateFor('w_a', PUB)
    forgetStatus = 500
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(sent.map(request => request.url)).toEqual([FORGET_URL])
    expect(await loadDeviceForgets()).toHaveLength(1)
  })

  // Such a wallet may still count at the gateway with no forget queued, so an empty queue proves nothing.
  test('a wallet list that cannot be read writes no PIN', async () => {
    jest.mocked(loadRegistry).mockRejectedValueOnce(new Error('unreadable'))
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(0)
  })

  test.each([
    ['its state read refused', false],
    ['its state read refused and the epoch delete failing, a PushResetFailed', true],
  ])('another wallet whose retire fails, %s, writes no PIN', async (_case, resetFails) => {
    store.fail('com.voltz.wallet.pushwebhook.w_d', 'get')
    if (resetFails) {
      await RNFS.mkdir(`${RNFS.DocumentDirectoryPath}/push-epoch`)
      await RNFS.writeFile(EPOCH_FILE, 'ab'.repeat(16), 'utf8')
      jest.spyOn(RNFS, 'unlink').mockRejectedValue(new Error('EPERM'))
    }
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsConnection)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(0)
    expect(await RNFS.exists(EPOCH_FILE)).toBe(resetFails)
  })

  test.each([
    ['no forget owed', false],
    ['the forget owed answered', true],
  ])('with %s the save writes the PIN and sends no registration', async (_case, owed) => {
    if (owed) {
      await webhookStateFor('w_a', PUB)
    }
    await turnOnDecoy('w_d', REAL, FAKE)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
    expect(devices()).toEqual([])
    expect(sent.map(request => request.url)).toEqual(owed ? [FORGET_URL] : [])
    expect(await loadDeviceForgets()).toEqual([])
  })
})

describe('without a gateway to tell', () => {
  test.each([
    [
      'no push platform',
      () => Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true }),
    ],
    ['no gateway domain', () => getBreezLnurlDomain.mockReturnValue(undefined)],
  ])('%s writes as before', async (_case, arrange) => {
    arrange()
    await turnOnDecoy('w_d', REAL, FAKE)
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
    expect(sent).toEqual([])
    expect(getToken).not.toHaveBeenCalled()
  })

  test('an iOS build without the notification bridge writes as before, even with the v6 mark', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true })
    store.entries.set(MARK, 'v6')
    const bridgeModule = notifications as unknown as { default: unknown }
    const saved = bridgeModule.default
    bridgeModule.default = null
    try {
      await turnOnDecoy('w_d', REAL, FAKE)
    } finally {
      bridgeModule.default = saved
    }
    expect(decoyNow()).toEqual({ pin: FAKE, wallet: 'w_d' })
    expect(sent).toEqual([])
  })
})

test('the save waits 30 s at most for the turn, and one that gave up writes nothing when its turn comes', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'Date'] })
  const busy = gate()
  const holding = inRegistrationTurn(() => busy.wait)
  const saving = turnOnDecoy('w_d', REAL, FAKE).catch((error: unknown) => error)
  await jest.advanceTimersByTimeAsync(30_000)
  expect(await saving).toBeInstanceOf(DecoyNeedsConnection)

  busy.open()
  await holding
  await drain()
  expect(store.entries.has(DECOY)).toBe(false)
  expect(sent).toEqual([])
  expect(heard).toBe(0)
})
