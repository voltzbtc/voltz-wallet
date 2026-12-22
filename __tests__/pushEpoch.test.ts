import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import { AuthorizationStatus, hasPermission } from '@react-native-firebase/messaging'
import * as Keychain from 'react-native-keychain'
import { ensurePushRegistered } from '../src/wallet/pushToken'
import { __resetRegistrationTurnForTests } from '../src/wallet/pushTurn'
import { __forgetV6MarkReadForTests } from '../src/wallet/pushEpoch'
import { sparkSignMessage } from '../src/wallet/spark'
import { sparkWatchTemplates } from '../src/wallet/sparkWatch'
import { consoleLines } from './support/consoleLines'

// The install's epoch file and v6 mark (pushEpoch.ts), as the registration body reads and writes them.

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

jest.mock('../src/wallet/sparkWatch', () => {
  const actual = jest.requireActual('../src/wallet/sparkWatch')
  return { ...actual, sparkWatchTemplates: jest.fn(actual.sparkWatchTemplates) }
})

const DEVICE_URL = 'https://usevoltz.app/api/device'
const EPOCH_DIR = `${RNFS.DocumentDirectoryPath}/push-epoch`
const EPOCH_FILE = `${EPOCH_DIR}/epoch`
const MARK = 'com.voltz.wallet.pushv6'
const DECOY = 'com.voltz.wallet.pin.decoy'

const keychain = new Map<string, string>()
let bodies: Record<string, unknown>[] = []

const statements = (): string[] =>
  jest
    .mocked(sparkSignMessage)
    .mock.calls.map(call => call[0])
    .filter(statement => statement.startsWith('voltz-push:'))

const markWrites = (): number =>
  jest.mocked(Keychain.setGenericPassword).mock.calls.filter(call => call[2]?.service === MARK).length

beforeEach(async () => {
  jest.clearAllMocks()
  __resetRegistrationTurnForTests()
  __forgetV6MarkReadForTests()
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  if (await RNFS.exists(EPOCH_FILE)) {
    await RNFS.unlink(EPOCH_FILE)
  }
  bodies = []
  global.fetch = jest.fn(async (url: string, init: RequestInit) => {
    if (url === DEVICE_URL) {
      bodies.push(JSON.parse(String(init.body)))
    }
    return { ok: true, status: 200, json: async () => ({ registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', applied: true }) }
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
  jest.restoreAllMocks()
})

describe('the epoch file', () => {
  test('an absent or unparseable epoch file draws a new one inside the turn, and a whole one is kept', async () => {
    await ensurePushRegistered(false)
    const drawn = bodies[0]!.epoch as string
    expect(drawn).toMatch(/^[0-9a-f]{32}$/)
    expect(await RNFS.readFile(EPOCH_FILE, 'utf8')).toBe(drawn)

    await ensurePushRegistered(false)
    expect(bodies[1]!.epoch).toBe(drawn)

    for (const torn of ['', drawn.slice(0, 31), drawn.toUpperCase(), `${drawn}0`, 'not an epoch']) {
      await RNFS.writeFile(EPOCH_FILE, torn, 'utf8')
      await ensurePushRegistered(false)
      const next = bodies[bodies.length - 1]!.epoch as string
      expect(next).toMatch(/^[0-9a-f]{32}$/)
      expect(next).not.toBe(torn)
      expect(await RNFS.readFile(EPOCH_FILE, 'utf8')).toBe(next)
    }
  })

  test('the folder is made out of backups before the epoch is written', async () => {
    const mkdir = jest.spyOn(RNFS, 'mkdir')
    await ensurePushRegistered(false)
    expect(mkdir).toHaveBeenCalledWith(EPOCH_DIR, { NSURLIsExcludedFromBackupKey: true })
  })

  // The v5 keeps the phone in the mode that notifies one wallet, which also leaves out every wallet a
  // new epoch was meant to leave out; registering nothing would leave the gateway on the last v6.
  test('an epoch read the platform refuses, or a draw it cannot write, signs v5 with the wording the decoy read chose', async () => {
    await RNFS.writeFile(EPOCH_FILE, 'ab'.repeat(16), 'utf8')
    const readFile = RNFS.readFile
    jest.spyOn(RNFS, 'readFile').mockImplementation(async (path: string, encoding?: string) => {
      if (path === EPOCH_FILE) {
        throw new Error('EACCES')
      }
      return readFile(path, encoding as never)
    })
    await expect(ensurePushRegistered(false)).resolves.toBe(true)
    jest.mocked(RNFS.readFile).mockRestore()

    await RNFS.unlink(EPOCH_FILE)
    const writeFile = RNFS.writeFile
    jest.spyOn(RNFS, 'writeFile').mockImplementation(async (path: string, content: string, encoding?: string) => {
      if (path === EPOCH_FILE) {
        throw new Error('ENOSPC')
      }
      return writeFile(path, content, encoding as never)
    })
    await expect(ensurePushRegistered(false)).resolves.toBe(true)

    expect(statements().map(statement => statement.slice(0, 13))).toEqual(['voltz-push:v5', 'voltz-push:v5'])
    for (const statement of statements()) {
      expect(statement).toContain('{amount}')
    }
    expect(bodies.map(body => body.epoch)).toEqual([undefined, undefined])
    expect(bodies.map(body => body.sparkTitles)).toEqual([undefined, undefined])
  })
})

describe('the v6 mark', () => {
  test('no v6 is signed before the mark is written', async () => {
    await ensurePushRegistered(false)
    expect(statements()[0]!.startsWith('voltz-push:v6\n')).toBe(true)
    const markAt = jest.mocked(Keychain.setGenericPassword).mock.invocationCallOrder[
      jest.mocked(Keychain.setGenericPassword).mock.calls.findIndex(call => call[2]?.service === MARK)
    ]!
    const signedAt = jest.mocked(sparkSignMessage).mock.invocationCallOrder[
      jest.mocked(sparkSignMessage).mock.calls.findIndex(call => call[0].startsWith('voltz-push:v6'))
    ]!
    expect(markAt).toBeLessThan(signedAt)
    expect(jest.mocked(Keychain.setGenericPassword).mock.calls.find(call => call[2]?.service === MARK)?.[2]).toEqual({
      service: MARK,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  })

  test('a mark write that fails signs v5 with the wording the decoy read chose', async () => {
    const write = jest.mocked(Keychain.setGenericPassword).getMockImplementation()!
    jest.mocked(Keychain.setGenericPassword).mockImplementation(async (user, password, options) => {
      if (options?.service === MARK) {
        throw new Error('keychain')
      }
      return write(user, password, options)
    })
    await expect(ensurePushRegistered(false)).resolves.toBe(true)
    expect(statements()).toHaveLength(1)
    expect(statements()[0]!.startsWith('voltz-push:v5\n')).toBe(true)
    expect(statements()[0]).toContain('{amount}')
    expect(bodies[0]!.epoch).toBeUndefined()
  })

  test('a mark the read finds is not written again, and a read that throws writes it', async () => {
    keychain.set(MARK, 'v6')
    await ensurePushRegistered(false)
    expect(markWrites()).toBe(0)

    __forgetV6MarkReadForTests()
    keychain.clear()
    const read = jest.mocked(Keychain.getGenericPassword).getMockImplementation()!
    jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
      if (options?.service === MARK) {
        throw new Error('keychain')
      }
      return read(options)
    })
    await ensurePushRegistered(false)
    expect(markWrites()).toBe(1)
    expect(statements()[1]!.startsWith('voltz-push:v6\n')).toBe(true)
  })

  test('beside a decoy PIN nothing draws an epoch or writes the mark', async () => {
    keychain.set(DECOY, '246810')
    await ensurePushRegistered(false)
    expect(statements()[0]!.startsWith('voltz-push:v5\n')).toBe(true)
    expect(markWrites()).toBe(0)
    expect(await RNFS.exists(EPOCH_FILE)).toBe(false)
  })
})

// A v6 whose Spark notices cannot be worded is never sent as the v5 inside it, which would put the phone
// back in the mode that notifies one wallet; nothing is sent, and the log says why.
test('a v6 whose Spark notices cannot be worded registers nothing and logs why', async () => {
  jest.mocked(sparkWatchTemplates).mockReturnValueOnce(null)
  const lines = await consoleLines(async () => {
    await expect(ensurePushRegistered(false)).rejects.toThrow('could not be worded')
  })
  expect(lines.some(line => line.includes('device registration not sent'))).toBe(true)
  expect(statements()).toEqual([])
  expect(bodies).toEqual([])
  expect(markWrites()).toBe(0)
})
