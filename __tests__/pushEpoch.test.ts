import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import { AuthorizationStatus, hasPermission } from '@react-native-firebase/messaging'
import * as Keychain from 'react-native-keychain'
import { getBreezLnurlDomain } from '../src/config'
import { ensurePushRegistered } from '../src/wallet/pushToken'
import { __resetRegistrationTurnForTests } from '../src/wallet/pushTurn'
import { __forgetV6MarkReadForTests, PushResetFailed } from '../src/wallet/pushEpoch'
import { retirePaymentWebhook } from '../src/wallet/paymentWebhook'
import { forgetProof } from '../src/wallet/webhook'
import {
  epochResetBy,
  loadDeviceForgets,
  retireForgottenSecret,
  retireWebhookState,
  RetireFailedAfterReset,
  webhookStateFor,
} from '../src/wallet/webhookSecret'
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

  test('a mark the read finds is not written again', async () => {
    keychain.set(MARK, 'v6')
    await ensurePushRegistered(false)
    expect(markWrites()).toBe(0)
    expect(statements()[0]!.startsWith('voltz-push:v6\n')).toBe(true)
  })

  // On iOS the write deletes the item before adding it, so a write after a refused read could lose a mark
  // that stands, and a later decoy save with no token would then find none.
  test('a mark read that throws writes nothing and signs v5 with the wording the decoy read chose', async () => {
    keychain.set(MARK, 'v6')
    const read = jest.mocked(Keychain.getGenericPassword).getMockImplementation()!
    jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
      if (options?.service === MARK) {
        throw new Error('keychain')
      }
      return read(options)
    })
    await expect(ensurePushRegistered(false)).resolves.toBe(true)
    expect(markWrites()).toBe(0)
    expect(keychain.get(MARK)).toBe('v6')
    expect(statements()).toHaveLength(1)
    expect(statements()[0]!.startsWith('voltz-push:v5\n')).toBe(true)
    expect(statements()[0]).toContain('{amount}')
    expect(bodies[0]!.epoch).toBeUndefined()
  })

  // A decoy saved with no push token trusts the mark's absence, so nothing but its write may touch it.
  test('notifications off leaves the mark', async () => {
    await ensurePushRegistered(false)
    expect(keychain.get(MARK)).toBe('v6')
    jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.DENIED)
    await ensurePushRegistered(false)
    expect(keychain.get(MARK)).toBe('v6')
    expect(jest.mocked(Keychain.resetGenericPassword).mock.calls.map(call => call[0]?.service)).not.toContain(MARK)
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

// The reset at the boundary of every entry into retireHeld (webhookSecret.ts): any exit before the
// retired secret's forget is written deletes the epoch, so the next registration starts a new one.
describe('the reset at the retire boundary', () => {
  const W = 'w1'
  const STATE = `com.voltz.wallet.pushwebhook.${W}`
  const RETIRING = 'com.voltz.wallet.pushwebhook.retiring'
  const FORGETS = 'com.voltz.wallet.pushwebhook.forget'
  const PK = '02' + 'a'.repeat(64)
  const PK2 = '03' + 'b'.repeat(64)
  const SECRET = 'c3'.repeat(32)
  const EPOCH = 'e0'.repeat(16)

  const plantEpoch = async (): Promise<void> => {
    await RNFS.mkdir(EPOCH_DIR)
    await RNFS.writeFile(EPOCH_FILE, EPOCH, 'utf8')
  }
  const epochLeft = (): Promise<boolean> => RNFS.exists(EPOCH_FILE)
  const holdState = (state: Record<string, unknown>): void => {
    keychain.set(STATE, JSON.stringify({ secret: SECRET, webhookId: 'AbCdEfGhIjKlMnOpQrStUv', ...state }))
  }
  const refuse = (op: 'read' | 'write', service: string): void => {
    const mock = op === 'read' ? jest.mocked(Keychain.getGenericPassword) : jest.mocked(Keychain.setGenericPassword)
    const own = mock.getMockImplementation()! as (...args: unknown[]) => Promise<unknown>
    mock.mockImplementation((async (...args: unknown[]) => {
      const options = (op === 'read' ? args[0] : args[2]) as { service?: string } | undefined
      if (options?.service === service) {
        throw new Error(`keychain ${op} refused`)
      }
      return own(...args)
    }) as never)
  }

  beforeEach(async () => {
    jest.mocked(getBreezLnurlDomain).mockReturnValue('usevoltz.app')
    await plantEpoch()
  })

  // Each exit, how to reach it, and whether it ends in a throw.
  const exits: [string, () => void, boolean][] = [
    ['a state read the Keychain refuses', () => refuse('read', STATE), true],
    ['a marker read that throws', () => refuse('read', RETIRING), true],
    ['a marker write that throws', () => refuse('write', RETIRING), true],
    ['a marker that does not parse', () => keychain.set(RETIRING, 'not json'), true],
    ['a forget list read that throws', () => refuse('read', FORGETS), true],
    ['a forget list write that throws', () => refuse('write', FORGETS), true],
    ['a forget list that does not parse', () => keychain.set(FORGETS, 'not json'), true],
    ['a state entry that does not parse', () => keychain.set(STATE, 'not json'), false],
    ['no domain', () => jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined), false],
  ]

  describe.each([
    ['retireWebhookState', () => retireWebhookState(W, PK)],
    ['retireForgottenSecret', () => retireForgottenSecret(W, SECRET, PK)],
  ])('each exit of %s before the forget is written deletes the epoch', (_name, retire) => {
    test.each(exits)('%s', async (_exit, reach, throws) => {
      holdState({ pubkey: PK })
      reach()
      if (throws) {
        const failure = await retire().catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(RetireFailedAfterReset)
      } else {
        await retire()
      }
      expect(await epochLeft()).toBe(false)
      expect(keychain.get(FORGETS) ?? '').not.toContain(PK)
    })

    test('a key the forget list filters out', async () => {
      holdState({})
      await (_name === 'retireWebhookState' ? retireWebhookState(W, 'not a key') : retireForgottenSecret(W, SECRET, 'not a key'))
      expect(await epochLeft()).toBe(false)
      expect(keychain.has(STATE)).toBe(false)
    })
  })

  test('each exit of retireWebhookState before the forget is written deletes the epoch, for a keyless state', async () => {
    holdState({})
    await expect(retireWebhookState(W)).resolves.toBe(true)
    expect(await epochLeft()).toBe(false)
    // Left as it is, since it names a webhook the provider may hold with no key to file it under.
    expect(keychain.has(STATE)).toBe(true)
  })

  // A key the registration does not hold the secret for retires the held state before drawing.
  describe("each exit of webhookStateFor's retire before the forget is written deletes the epoch", () => {
    test.each(exits.filter(([exit]) => exit !== 'a state read the Keychain refuses' && exit !== 'a state entry that does not parse'))(
      '%s',
      async (_exit, reach, throws) => {
        holdState({ pubkey: PK })
        reach()
        if (throws) {
          await expect(webhookStateFor(W, PK2)).rejects.toBeInstanceOf(RetireFailedAfterReset)
        } else {
          expect((await webhookStateFor(W, PK2)).pubkey).toBe(PK2)
        }
        expect(await epochLeft()).toBe(false)
      },
    )

    test('a key the forget list filters out', async () => {
      holdState({ pubkey: 'not a key' })
      expect((await webhookStateFor(W, PK2)).pubkey).toBe(PK2)
      expect(await epochLeft()).toBe(false)
    })

    // Nothing was dropped and nothing is registered, so nothing is left counting.
    test('a state read that fails before the retire deletes nothing', async () => {
      holdState({ pubkey: PK })
      refuse('read', STATE)
      await expect(webhookStateFor(W, PK2)).rejects.toThrow('keychain read refused')
      expect(await epochLeft()).toBe(true)
    })
  })

  test('a retire whose forget is written deletes nothing', async () => {
    holdState({ pubkey: PK })
    await expect(retireWebhookState(W, PK)).resolves.toBe(false)
    expect(await epochLeft()).toBe(true)
    expect(await loadDeviceForgets()).toEqual([{ pubkey: PK, proof: forgetProof('usevoltz.app', PK, SECRET) }])
    expect(keychain.has(STATE)).toBe(false)
  })

  // Removing the open wallet retires it twice, and the second retire always finds no entry.
  test('a read that finds no entry deletes nothing', async () => {
    await expect(retireWebhookState(W, PK)).resolves.toBe(false)
    await retireForgottenSecret(W, SECRET, PK)
    jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined)
    await expect(retireWebhookState(W)).resolves.toBe(false)
    expect(await epochLeft()).toBe(true)
  })

  describe("the secret's entry is never deleted before its forget is written or the epoch deleted", () => {
    const order = (): string[] => {
      const calls: [number, string][] = [
        ...jest
          .mocked(Keychain.setGenericPassword)
          .mock.calls.map((call, i): [number, string] => [
            jest.mocked(Keychain.setGenericPassword).mock.invocationCallOrder[i]!,
            `write ${call[2]?.service}`,
          ]),
        ...jest
          .mocked(Keychain.resetGenericPassword)
          .mock.calls.map((call, i): [number, string] => [
            jest.mocked(Keychain.resetGenericPassword).mock.invocationCallOrder[i]!,
            `delete ${call[0]?.service}`,
          ]),
        ...jest
          .mocked(RNFS.unlink)
          .mock.calls.map((call, i): [number, string] => [jest.mocked(RNFS.unlink).mock.invocationCallOrder[i]!, `unlink ${call[0]}`]),
      ]
      return calls.sort((a, b) => a[0] - b[0]).map(([, what]) => what)
    }

    beforeEach(() => {
      jest.spyOn(RNFS, 'unlink')
    })

    test('after the forget', async () => {
      holdState({ pubkey: PK })
      await retireWebhookState(W, PK)
      expect(order()).toEqual([`write ${RETIRING}`, `write ${FORGETS}`, `delete ${STATE}`])
    })

    test('after the epoch, with no forget', async () => {
      holdState({ pubkey: PK })
      jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined)
      await retireWebhookState(W, PK)
      expect(order()).toEqual([`write ${RETIRING}`, `unlink ${EPOCH_FILE}`, `delete ${STATE}`])
    })

    // The entry stays, so the next retire reads it and deletes the epoch again.
    test('kept when the epoch delete fails', async () => {
      holdState({ pubkey: PK })
      jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined)
      jest.mocked(RNFS.unlink).mockRejectedValue(new Error('EPERM'))
      await expect(retireWebhookState(W, PK)).rejects.toBeInstanceOf(PushResetFailed)
      expect(keychain.has(STATE)).toBe(true)
      expect(await epochLeft()).toBe(true)

      jest.mocked(RNFS.unlink).mockRestore()
      await expect(retireWebhookState(W, PK)).resolves.toBe(true)
      expect(keychain.has(STATE)).toBe(false)
      expect(await epochLeft()).toBe(false)
    })
  })

  describe('a throw after a reset carries the reset flag, and retirePaymentWebhook hands the answer on, returned or thrown', () => {
    test('a throw before the reset is flagged, with its own message', async () => {
      holdState({ pubkey: PK })
      keychain.set(RETIRING, 'not json')
      const failure = await retireWebhookState(W, PK).catch((error: unknown) => error)
      expect(epochResetBy(failure)).toBe(true)
      expect((failure as Error).message).toBe('the payment webhook removal marker does not parse')
    })

    test('a throw after the forget was written is not', async () => {
      holdState({ pubkey: PK })
      const reset = jest.mocked(Keychain.resetGenericPassword).getMockImplementation()!
      jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => {
        if (options?.service === STATE) {
          throw new Error('keychain delete refused')
        }
        return reset(options)
      })
      const failure = await retireWebhookState(W, PK).catch((error: unknown) => error)
      expect((failure as Error).message).toBe('keychain delete refused')
      expect(epochResetBy(failure)).toBe(false)
      expect(await epochLeft()).toBe(true)
    })

    test('returned', async () => {
      holdState({ pubkey: PK })
      jest.mocked(getBreezLnurlDomain).mockReturnValue(undefined)
      await expect(retirePaymentWebhook(W, PK, 0)).resolves.toBe(true)

      await plantEpoch()
      jest.mocked(getBreezLnurlDomain).mockReturnValue('usevoltz.app')
      holdState({ pubkey: PK })
      await expect(retirePaymentWebhook(W, PK, 0)).resolves.toBe(false)
      expect(await epochLeft()).toBe(true)
    })

    test('thrown', async () => {
      holdState({ pubkey: PK })
      refuse('read', STATE)
      const failure = await retirePaymentWebhook(W, PK, 0).catch((error: unknown) => error)
      expect(epochResetBy(failure)).toBe(true)
      expect((failure as Error).message).toBe('keychain read refused')
      expect(await epochLeft()).toBe(false)
    })
  })
})
