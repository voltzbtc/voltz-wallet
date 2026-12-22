import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import { AuthorizationStatus, hasPermission } from '@react-native-firebase/messaging'
import * as Keychain from 'react-native-keychain'
import { getBreezLnurlDomain } from '../src/config'
import * as heldWallets from '../src/wallet/heldWallets'
import * as deletionMark from '../src/wallet/deletionMark'
import { PushResetFailed } from '../src/wallet/pushEpoch'
import { ensurePushRegistered } from '../src/wallet/pushToken'
import { __resetRegistrationTurnForTests, inRegistrationTurn } from '../src/wallet/pushTurn'
import { paymentWebhookSettled } from '../src/wallet/paymentWebhook'
import { deviceForgetSettled } from '../src/wallet/deviceForget'
import { disconnectSpark, sparkSignMessage } from '../src/wallet/spark'
import { removeActiveWallet, removeWallet } from '../src/wallet/wallet'

// A removal and the install's epoch (wallet.ts, retireOnRemoval; webhookSecret.ts, underReset): the
// retire runs before anything else of the wallet, a reset it cannot make stops the removal, and a reset it
// made registers the connected wallet once the removed one is gone.

jest.mock('../src/config', () => {
  const actual = jest.requireActual('../src/config')
  return {
    ...actual,
    getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
    // No reader in these builds, so the Spark notice stays out of every registration.
    getSparkReaderPubkey: jest.fn(() => null),
  }
})

// The live connection, which a disconnect drops; every read and signature needs it.
const mockLink: { connected: { walletId: string; pubkey: string } | null } = { connected: null }

jest.mock('../src/wallet/spark', () => {
  const live = () => {
    if (!mockLink.connected) {
      throw new Error('spark not connected')
    }
    return mockLink.connected
  }
  return {
    SparkReconnectBusy: class extends Error {},
    closeAllowanceAccount: jest.fn(),
    connectActiveSpark: jest.fn(async () => undefined),
    connectSpark: jest.fn(async () => undefined),
    disconnectSpark: jest.fn(async () => {
      mockLink.connected = null
    }),
    disconnectSparkWhenIdle: jest.fn(async () => undefined),
    sparkEraseLocalData: jest.fn(async () => undefined),
    whileSparkErasing: jest.fn((work: () => Promise<unknown>) => work()),
    sparkGetIdentityPubkey: jest.fn(async () => live().pubkey),
    sparkConnectedIdentity: jest.fn(async () => live()),
    sparkSignMessage: jest.fn(async () => {
      live()
      return '3044aa'
    }),
    sparkWebhookSession: jest.fn(() => ({
      list: async () => [],
      register: async () => 'hook-1',
      unregister: async () => undefined,
    })),
    sparkReadReader: jest.fn(async () => 'none'),
    sparkSetVoltzReader: jest.fn(),
    sparkReaderHeldByExit: jest.fn(async () => false),
  }
})

const DEVICE_URL = 'https://usevoltz.app/api/device'
const DOCS = RNFS.DocumentDirectoryPath
const REGISTRY = `${DOCS}/wallets.json`
const EPOCH_DIR = `${DOCS}/push-epoch`
const EPOCH_FILE = `${EPOCH_DIR}/epoch`
const EPOCH = 'e0'.repeat(16)
const SEED = 'com.voltz.wallet.seed'
const DECOY = 'com.voltz.wallet.pin.decoy'
const STATE = (id: string) => `com.voltz.wallet.pushwebhook.${id}`
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const OPEN = { walletId: 'w_open', pubkey: '02' + 'd4'.repeat(32) }
const GONE = { walletId: 'w_gone', pubkey: '03' + 'e5'.repeat(32) }

// Each Keychain item with the user it was written under, which the decoy PIN keeps its wallet in.
const MARK = 'com.voltz.wallet.pushv6'
const keychain = new Map<string, { username: string; password: string }>()

// Every device registration the gateway got, with whether the registry still listed the removed wallet
// when it went out.
let sent: { body: Record<string, unknown>; goneListed: boolean }[] = []

const pushStatements = (): { statement: string; key: string }[] =>
  jest
    .mocked(sparkSignMessage)
    .mock.calls.filter(call => call[0].startsWith('voltz-push:'))
    .map(call => ({ statement: call[0], key: String(call[1]) }))

async function listWallets(active: string, ...ids: string[]): Promise<void> {
  await RNFS.writeFile(
    REGISTRY,
    JSON.stringify({ active, wallets: ids.map(id => ({ id, fingerprint: `fp${id}` })) }),
    'utf8',
  )
  ids.forEach(id => keychain.set(`${SEED}.${id}`, { username: 'seed', password: WORDS }))
}

async function plantEpoch(): Promise<void> {
  await RNFS.mkdir(EPOCH_DIR)
  await RNFS.writeFile(EPOCH_FILE, EPOCH, 'utf8')
}

function holdState(id: string, state: Record<string, unknown> | string): void {
  const password = typeof state === 'string' ? state : JSON.stringify({ secret: 'c3'.repeat(32), ...state })
  keychain.set(STATE(id), { username: 'webhook', password })
}

function refuseRead(service: string): void {
  const own = jest.mocked(Keychain.getGenericPassword).getMockImplementation()!
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    if (options?.service === service) {
      throw new Error('keychain read refused')
    }
    return own(options)
  })
}

function refuseEpochDelete(): void {
  const unlink = RNFS.unlink
  jest.spyOn(RNFS, 'unlink').mockImplementation(async (path: string) => {
    if (path === EPOCH_FILE) {
      throw new Error('EPERM')
    }
    return unlink(path)
  })
}

// Waits for the registration a removal fired without awaiting, and what it queued after it.
async function registrationsSettled(): Promise<void> {
  await inRegistrationTurn(async () => undefined)
  await paymentWebhookSettled()
  await deviceForgetSettled()
}

const listed = async (): Promise<string[]> =>
  JSON.parse(await RNFS.readFile(REGISTRY, 'utf8')).wallets.map((wallet: { id: string }) => wallet.id)

beforeEach(async () => {
  jest.clearAllMocks()
  __resetRegistrationTurnForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  jest.mocked(getBreezLnurlDomain).mockReturnValue('usevoltz.app')
  mockLink.connected = OPEN
  sent = []
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    if (url === DEVICE_URL) {
      sent.push({ body: JSON.parse(String(init.body)), goneListed: (await listed()).includes(GONE.walletId) })
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: true }),
    }
  }) as unknown as typeof fetch
  keychain.clear()
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (username, password, options) => {
    keychain.set(options?.service ?? '', { username, password })
    return false
  })
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    const item = keychain.get(options?.service ?? '')
    return item ? ({ ...item, service: options?.service ?? '', storage: 'keychain' } as never) : false
  })
  jest.mocked(Keychain.hasGenericPassword).mockImplementation(async options => keychain.has(options?.service ?? ''))
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => keychain.delete(options?.service ?? ''))
  jest.mocked(Keychain.getAllGenericPasswordServices).mockImplementation(async () => [...keychain.keys()])
  await plantEpoch()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('a removal whose retire queued no forget and whose epoch delete fails', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    // No domain, so the retire queues no forget and has to delete the epoch.
    jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined)
    refuseEpochDelete()
  })

  test('stops before the decoy PIN, the marks and the seed are touched', async () => {
    await listWallets(OPEN.walletId, OPEN.walletId, GONE.walletId, 'w_third')
    keychain.set(DECOY, { username: GONE.walletId, password: '246810' })
    holdState(GONE.walletId, { pubkey: GONE.pubkey })
    const noteHeld = jest.spyOn(heldWallets, 'noteHeld')
    const clearMark = jest.spyOn(deletionMark, 'clearDeletionMark')
    const clearCheck = jest.spyOn(deletionMark, 'clearImportCheck')

    await expect(removeWallet(GONE.walletId, `fp${GONE.walletId}`)).rejects.toBeInstanceOf(PushResetFailed)

    expect(keychain.get(DECOY)?.username).toBe(GONE.walletId)
    expect(noteHeld).not.toHaveBeenCalled()
    expect(clearMark).not.toHaveBeenCalled()
    expect(clearCheck).not.toHaveBeenCalled()
    expect(keychain.has(`${SEED}.${GONE.walletId}`)).toBe(true)
    expect(await listed()).toContain(GONE.walletId)
    // The entry stays for the next retire to read again.
    expect(keychain.has(STATE(GONE.walletId))).toBe(true)
    expect(await RNFS.readFile(EPOCH_FILE, 'utf8')).toBe(EPOCH)
  })

  test('removing the open wallet stops before its decoy PIN, the disconnect and the switch', async () => {
    mockLink.connected = GONE
    await listWallets(GONE.walletId, GONE.walletId, OPEN.walletId)
    keychain.set(DECOY, { username: OPEN.walletId, password: '246810' })
    holdState(GONE.walletId, { pubkey: GONE.pubkey })

    await expect(removeActiveWallet()).rejects.toBeInstanceOf(PushResetFailed)

    expect(keychain.get(DECOY)?.username).toBe(OPEN.walletId)
    expect(disconnectSpark).not.toHaveBeenCalled()
    expect(JSON.parse(await RNFS.readFile(REGISTRY, 'utf8')).active).toBe(GONE.walletId)
    expect(keychain.has(`${SEED}.${GONE.walletId}`)).toBe(true)
  })
})

test('a removal whose state read the Keychain refuses deletes the epoch, finishes, and registers the connected wallet after the entry is gone', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  await listWallets(OPEN.walletId, OPEN.walletId, GONE.walletId)
  holdState(GONE.walletId, { pubkey: GONE.pubkey })
  refuseRead(STATE(GONE.walletId))

  await removeWallet(GONE.walletId, `fp${GONE.walletId}`)
  await registrationsSettled()

  expect(keychain.has(`${SEED}.${GONE.walletId}`)).toBe(false)
  expect(await listed()).toEqual([OPEN.walletId])
  expect(sent).toHaveLength(1)
  expect(sent[0]!.goneListed).toBe(false)
  expect(sent[0]!.body.pubkey).toBe(OPEN.pubkey)
  // A new epoch, drawn after the old one was deleted.
  expect(sent[0]!.body.epoch).toMatch(/^[0-9a-f]{32}$/)
  expect(sent[0]!.body.epoch).not.toBe(EPOCH)
})

test('a removal whose retire reset the epoch registers the connected wallet after the entry is gone, never the removed one', async () => {
  await listWallets(OPEN.walletId, OPEN.walletId, GONE.walletId)
  // An entry that does not parse queues no forget, so the retire deletes the epoch.
  holdState(GONE.walletId, 'not json')

  await removeWallet(GONE.walletId, `fp${GONE.walletId}`)
  await registrationsSettled()

  expect(sent).toHaveLength(1)
  expect(sent[0]!.goneListed).toBe(false)
  expect(sent[0]!.body.pubkey).toBe(OPEN.pubkey)
  expect(sent[0]!.body.epoch).not.toBe(EPOCH)
  expect(pushStatements().map(({ key }) => key)).toEqual([OPEN.pubkey])
})

test('a removal whose retire queued its forget leaves the epoch and registers nothing', async () => {
  await listWallets(OPEN.walletId, OPEN.walletId, GONE.walletId)
  holdState(GONE.walletId, { pubkey: GONE.pubkey })

  await removeWallet(GONE.walletId, `fp${GONE.walletId}`)
  await registrationsSettled()

  expect(await RNFS.readFile(EPOCH_FILE, 'utf8')).toBe(EPOCH)
  expect(sent).toEqual([])
})

// Its own retire runs first and queues the forget, and removeWallet's retire then finds no entry.
test('removing the open wallet, whose second retire finds no entry, leaves the epoch', async () => {
  mockLink.connected = GONE
  await listWallets(GONE.walletId, GONE.walletId, OPEN.walletId)
  holdState(GONE.walletId, { pubkey: GONE.pubkey })

  await removeActiveWallet()
  await registrationsSettled()

  expect(await listed()).toEqual([OPEN.walletId])
  expect(keychain.has(STATE(GONE.walletId))).toBe(false)
  expect(await RNFS.readFile(EPOCH_FILE, 'utf8')).toBe(EPOCH)
  expect(sent).toEqual([])
})

// A decoy saved with no push token trusts the mark's absence, so no removal may take it.
test.each(['queued its forget', 'reset the epoch'])('a removal whose retire %s leaves the v6 mark', async retire => {
  keychain.set(MARK, { username: 'pushv6', password: 'v6' })
  await listWallets(OPEN.walletId, OPEN.walletId, GONE.walletId)
  holdState(GONE.walletId, retire === 'reset the epoch' ? 'not json' : { pubkey: GONE.pubkey })

  await removeWallet(GONE.walletId, `fp${GONE.walletId}`)
  await registrationsSettled()

  expect(await listed()).toEqual([OPEN.walletId])
  expect(keychain.get(MARK)?.password).toBe('v6')
  // The registration after a reset writes a missing mark again, so its delete is checked as well.
  expect(jest.mocked(Keychain.resetGenericPassword).mock.calls.map(call => call[0]?.service)).not.toContain(MARK)
})

test('a removed wallet never signs a registration again', async () => {
  mockLink.connected = GONE
  await listWallets(GONE.walletId, GONE.walletId, OPEN.walletId)
  // Left in place by both retires, so each one deletes the epoch.
  holdState(GONE.walletId, 'not json')

  await removeActiveWallet()
  await registrationsSettled()
  expect(await RNFS.exists(EPOCH_FILE)).toBe(false)

  // The other wallet's connect.
  mockLink.connected = OPEN
  await ensurePushRegistered(false)
  await registrationsSettled()

  expect(pushStatements().map(({ key }) => key)).toEqual([OPEN.pubkey])
  for (const { statement } of pushStatements()) {
    expect(statement).not.toContain(GONE.pubkey)
  }
  expect(sent.map(({ body }) => body.pubkey)).toEqual([OPEN.pubkey])
  expect(sent[0]!.body.epoch).not.toBe(EPOCH)
})
