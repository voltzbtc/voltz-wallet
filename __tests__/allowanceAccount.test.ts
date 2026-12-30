import RNFS from 'react-native-fs'
import * as bindingModule from '@breeztech/breez-sdk-spark-react-native'
import { SdkBuilder, SdkEvent_Tags, connect } from '@breeztech/breez-sdk-spark-react-native'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  LANDING_WAIT_MS,
  SHOP_CODE_READERS,
  SparkConnectSuperseded,
  closeAllowanceAccount,
  connectActiveSpark,
  disconnectSpark,
  onSparkSynced,
  requireConnected,
  sparkAddEventListener,
  sparkAllowanceSync,
  sparkEraseLocalData,
  sparkNoteResumed,
  sparkOpenAllowanceAccount,
  sparkSyncState,
  whileSparkErasing,
} from '../src/wallet/spark'
import { __setAllowancesLiveForTests, allowanceErrorKey } from '../src/wallet/allowance'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  WalletNotActive,
  WalletNotConnected,
} from '../src/wallet/errors'
import * as identityModule from '../src/wallet/allowanceIdentity'
import { setSession } from '../src/wallet/session'
import { loadPassphraseFor, loadSeedFor } from '../src/wallet/seed'
import { getActiveWalletId } from '../src/wallet/walletRegistry'

const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
// Identities Breez SDK 0.29.0 answered for these words, measured on the SDK (allowanceIdentity.test.ts).
const ID1 = '0281363910b0dc0015a4a25e758da30f0e28388ea5252c0e3713936f2d4ef7d3d5'
const ID2 = '02c3e8e07a0030b14fde3d88ea15345683c4dedf510ff850a5695c208520fd806d'
const CONTROL = '02698b27ac308b275671b3ca25436346469d04a5bba578ae39feba1d65897a6abc'
// The same words under the passphrase TREZOR, the second wallet here.
const TREZOR_ID2 = '03b94a3cc98445e13d9624d99bfce3b7d94b6424b7f32a402099a2c980c90f52f5'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async (id: string) => (id === 'second' ? 'TREZOR' : undefined)),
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

type Mocked = Record<string, jest.Mock>
type Instance = {
  getInfo: jest.Mock
  getUserSettings: jest.Mock
  updateUserSettings: jest.Mock
  addEventListener: jest.Mock
  removeEventListener: jest.Mock
  disconnect: jest.Mock
}
type Record_ = { config: Record<string, unknown>; seed: unknown; accountNumber?: number; storageDir?: string; instance?: Instance }

// Read from the module the code under test imports: jest.requireMock answers a separate copy of a
// manual mock, whose builder records would never see the builds made here.
const binding = bindingModule as unknown as {
  __sdkInstance: Mocked
  __allowance: {
    identityPubkey: string
    builders: Record_[]
    onBuild: ((instance: Instance, record: Record_) => void | Promise<void>) | null
    reset: () => void
  }
}
const main = binding.__sdkInstance
const account = binding.__allowance

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

// The main connection's own listener, the last one it registered on the main instance.
async function mainHears(tag: SdkEvent_Tags): Promise<void> {
  const [listener] = main.addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag })
}

async function accountHears(instance: Instance, tag: SdkEvent_Tags): Promise<void> {
  const [listener] = instance.addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag })
}

async function connectMain(walletId: string, synced = true): Promise<void> {
  jest.mocked(getActiveWalletId).mockResolvedValue(walletId)
  await connectActiveSpark()
  if (synced) {
    await mainHears(SdkEvent_Tags.Synced)
  }
}

const lastInstance = (): Instance => account.builders.at(-1)!.instance!

// Bounded, so a regression fails the case instead of spinning past its timeout.
async function until(reached: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (reached()) {
      return
    }
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error('never reached')
}

type Outcome = { state: 'pending' | 'resolved' | 'rejected'; error?: unknown }

function track(promise: Promise<unknown>): Outcome {
  const outcome: Outcome = { state: 'pending' }
  promise.then(
    () => {
      outcome.state = 'resolved'
    },
    (error: unknown) => {
      outcome.state = 'rejected'
      outcome.error = error
    },
  )
  return outcome
}

async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

// Timers and the clock faked, with the turns the suite waits on left real.
function fakeClock(): void {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
}

const never = <T>(): Promise<T> => new Promise<T>(() => undefined)

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

async function start(): Promise<void> {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  account.reset()
  account.identityPubkey = ID2
  jest.mocked(connect).mockResolvedValue(main as never)
  __setAllowancesLiveForTests(true)
  await connectMain('primary')
}

async function tearDown(): Promise<void> {
  setSession({ kind: 'full' })
  await disconnectSpark()
}

// A case's teardown and start, so each step of a sweep begins as a case does.
async function startOver(): Promise<void> {
  await tearDown()
  await start()
  await flush()
}

async function hops(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await Promise.resolve()
  }
}

// Once the opening of a sweep step has settled, it either finished before the close or was refused
// as superseded, nothing stays open, and every instance built was disconnected once.
function expectReleased(opening: Outcome): void {
  if (opening.state === 'rejected') {
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)
  } else {
    expect(opening.state).toBe('resolved')
  }
  expect(sparkAllowanceSync('primary')).toBeNull()
  // A builder cut before its build() was asked holds no instance.
  account.builders.forEach(record => record.instance && expect(record.instance.disconnect).toHaveBeenCalledTimes(1))
}

// Reaches from the answer past the guarded action, which each sweep proves by seeing both sides.
const SWEEP_HOPS = 15

beforeEach(start)

afterEach(async () => {
  await tearDown()
  __setAllowancesLiveForTests(null)
  jest.useRealTimers()
})

describe('refusals before any SDK call', () => {
  test('with the switch off no builder is ever made (I21)', async () => {
    __setAllowancesLiveForTests(false)
    jest.mocked(loadSeedFor).mockClear()
    await expect(sparkOpenAllowanceAccount('primary', 'prepare')).rejects.toEqual(new AllowanceNotReady('off'))
    expect(SdkBuilder).not.toHaveBeenCalled()
    expect(loadSeedFor).not.toHaveBeenCalled()
  })

  test('a wallet that is not the active one is refused (I15)', async () => {
    jest.mocked(getActiveWalletId).mockResolvedValue('primary')
    await expect(sparkOpenAllowanceAccount('second', 'read')).rejects.toBeInstanceOf(WalletNotActive)
    expect(SdkBuilder).not.toHaveBeenCalled()
  })

  test('the active wallet that the live connection does not sign for is refused (I22)', async () => {
    // A switch that did not reconnect: the registry names the second wallet, the connection is the first's.
    jest.mocked(getActiveWalletId).mockResolvedValue('second')
    await expect(sparkOpenAllowanceAccount('second', 'prepare')).rejects.toBeInstanceOf(WalletNotConnected)
    expect(SdkBuilder).not.toHaveBeenCalled()
  })

  test('the guard passes the connected wallet and refuses any other, or none (I22)', async () => {
    expect(() => requireConnected('primary')).not.toThrow()
    expect(() => requireConnected('second')).toThrow(WalletNotConnected)
    await disconnectSpark()
    expect(() => requireConnected('primary')).toThrow(WalletNotConnected)
  })

  test('before the live connection has synced once, nothing opens', async () => {
    await disconnectSpark()
    await connectMain('primary', false)
    await expect(sparkOpenAllowanceAccount('primary', 'read')).rejects.toEqual(new AllowanceNotReady('mainNotSynced'))
    expect(SdkBuilder).not.toHaveBeenCalled()
    await mainHears(SdkEvent_Tags.Synced)
    await expect(sparkOpenAllowanceAccount('primary', 'read')).resolves.toBeUndefined()
    expect(SdkBuilder).toHaveBeenCalledTimes(1)
  })

  test('a return from the background does not undo the first sync', async () => {
    sparkNoteResumed()
    await expect(sparkOpenAllowanceAccount('primary', 'read')).resolves.toBeUndefined()
  })
})

describe('the instance it builds (I11)', () => {
  test('account 2 of the wallet words, its own folder, no address and nothing spent on its own', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(account.builders).toHaveLength(1)
    const [built] = account.builders
    expect(built.accountNumber).toBe(2)
    expect(built.storageDir).toBe(`${RNFS.DocumentDirectoryPath}/spark-allowance`)
    expect(built.seed).toEqual({ mnemonic: WORDS, passphrase: undefined })
    expect('lnurlDomain' in built.config).toBe(true)
    expect(built.config.lnurlDomain).toBeUndefined()
    expect(built.config.stableBalanceConfig).toBeUndefined()
    expect(built.config.preferSparkOverLightning).toBe(false)
    expect(built.config.privateEnabledDefault).toBe(false)
    expect((built.config.leafOptimizationConfig as { autoEnabled: boolean }).autoEnabled).toBe(false)
    expect(built.config.apiKey).toBe('test-spark-api-key')
    expect(built.config.useDefaultExternalInputParsers).toBe(false)
    expect(built.config.externalInputParsers).toEqual(SHOP_CODE_READERS)
  })

  test('the folder is kept out of backups before the SDK writes in it', async () => {
    const mkdir = jest.spyOn(RNFS, 'mkdir')
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(mkdir).toHaveBeenCalledWith(`${RNFS.DocumentDirectoryPath}/spark-allowance`, {
      NSURLIsExcludedFromBackupKey: true,
    })
    expect(mkdir.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(SdkBuilder).mock.invocationCallOrder[0])
    mkdir.mockRestore()
  })
})

describe('private mode on the proven account (I1, I20)', () => {
  test('prepare on account 2 with private mode on writes false, once', async () => {
    await sparkOpenAllowanceAccount('primary', 'prepare')
    const instance = lastInstance()
    expect(instance.updateUserSettings).toHaveBeenCalledTimes(1)
    expect(instance.updateUserSettings).toHaveBeenCalledWith({
      sparkPrivateModeEnabled: false,
      stableBalanceActiveLabel: undefined,
      sparkMasterIdentityPublicKey: undefined,
    })
    expect(main.updateUserSettings).not.toHaveBeenCalledWith(expect.objectContaining({ sparkPrivateModeEnabled: false }))
  })

  test('prepare with private mode already off writes nothing', async () => {
    account.onBuild = instance => {
      instance.getUserSettings.mockResolvedValue({ sparkPrivateModeEnabled: false })
    }
    await sparkOpenAllowanceAccount('primary', 'prepare')
    expect(lastInstance().getUserSettings).toHaveBeenCalledTimes(1)
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })

  test('read never writes a setting, with private mode on', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
    expect(lastInstance().getUserSettings).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: null })
  })

  test.each([
    ['account 1 of the same words, as from a builder that ignored the account number', ID1],
    ['an identity that is neither account', CONTROL],
    ['account 2 of other words', TREZOR_ID2],
  ])('%s is refused, closed and never written', async (_case, identity) => {
    account.identityPubkey = identity
    await expect(sparkOpenAllowanceAccount('primary', 'prepare')).rejects.toBeInstanceOf(AllowanceIdentityMismatch)
    const instance = lastInstance()
    expect(instance.getUserSettings).not.toHaveBeenCalled()
    expect(instance.updateUserSettings).not.toHaveBeenCalled()
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('an identity that cannot be read is refused, closed and never written', async () => {
    account.onBuild = instance => {
      instance.getInfo.mockRejectedValue(new Error('offline'))
    }
    await expect(sparkOpenAllowanceAccount('primary', 'prepare')).rejects.toBeInstanceOf(AllowanceIdentityMismatch)
    const instance = lastInstance()
    expect(instance.getUserSettings).not.toHaveBeenCalled()
    expect(instance.updateUserSettings).not.toHaveBeenCalled()
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('a settings read that fails is not ready, and nothing further is called', async () => {
    account.onBuild = instance => {
      instance.getUserSettings.mockRejectedValue(new Error('offline'))
    }
    await expect(sparkOpenAllowanceAccount('primary', 'prepare')).rejects.toEqual(new AllowanceNotReady('settings'))
    const instance = lastInstance()
    expect(instance.getInfo).toHaveBeenCalledTimes(1)
    expect(instance.getUserSettings).toHaveBeenCalledTimes(1)
    expect(instance.updateUserSettings).not.toHaveBeenCalled()
    expect(instance.disconnect).not.toHaveBeenCalled()
  })

  test('a write that fails is not ready, and the next prepare asks again', async () => {
    account.onBuild = instance => {
      instance.updateUserSettings.mockRejectedValueOnce(new Error('offline'))
    }
    await expect(sparkOpenAllowanceAccount('primary', 'prepare')).rejects.toEqual(new AllowanceNotReady('settings'))
    const instance = lastInstance()
    expect(instance.getUserSettings).toHaveBeenCalledTimes(1)
    expect(instance.updateUserSettings).toHaveBeenCalledTimes(1)
    expect(instance.getInfo).toHaveBeenCalledTimes(1)
    expect(instance.disconnect).not.toHaveBeenCalled()

    await sparkOpenAllowanceAccount('primary', 'prepare')
    expect(account.builders).toHaveLength(1)
    expect(instance.getUserSettings).toHaveBeenCalledTimes(2)
    expect(instance.updateUserSettings).toHaveBeenCalledTimes(2)
  })

  test('an instance opened to read is checked again when opened to prepare', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    await sparkOpenAllowanceAccount('primary', 'prepare')
    expect(account.builders).toHaveLength(1)
    expect(lastInstance().updateUserSettings).toHaveBeenCalledTimes(1)
  })
})

describe('one instance, closed with the session', () => {
  test('a live connection for another wallet closes it, and the next opening builds from that wallet', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const first = lastInstance()
    await connectMain('second')
    expect(first.removeEventListener).toHaveBeenCalledWith('account_listener')
    expect(first.disconnect).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()

    account.identityPubkey = TREZOR_ID2
    await sparkOpenAllowanceAccount('second', 'read')
    expect(account.builders).toHaveLength(2)
    expect(account.builders[1].seed).toEqual({ mnemonic: WORDS, passphrase: 'TREZOR' })
    expect(first.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(SdkBuilder).mock.invocationCallOrder[1],
    )
    expect(lastInstance().disconnect).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('second')).toEqual({ state: 'waiting', lastSyncedAt: null })
  })

  test('opening the same wallet again keeps the open instance', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(account.builders).toHaveLength(1)
    expect(lastInstance().disconnect).not.toHaveBeenCalled()
  })

  test('disconnectSpark closes it and drops its listener', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    await disconnectSpark()
    expect(instance.removeEventListener).toHaveBeenCalledWith('account_listener')
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('a change of PIN session closes it', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    setSession({ kind: 'decoy', wallet: 'primary' })
    expect(sparkAllowanceSync('primary')).toBeNull()
    await new Promise(resolve => setImmediate(resolve))
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('the erase closes it and takes its folder', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    const folder = `${RNFS.DocumentDirectoryPath}/spark-allowance`
    expect(await RNFS.exists(folder)).toBe(true)
    await whileSparkErasing(() => sparkEraseLocalData())
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(await RNFS.exists(folder)).toBe(false)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('the erase waits for a build already asked, so nothing writes in the folder once it is taken', async () => {
    const folder = `${RNFS.DocumentDirectoryPath}/spark-allowance`
    const landing = deferred<void>()
    // The SDK writes its database in the folder as the build lands.
    account.onBuild = async () => {
      await landing.promise
      await RNFS.mkdir(folder)
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => account.builders[0]?.instance !== undefined)
    const erase = track(whileSparkErasing(() => sparkEraseLocalData()))
    await until(() => opening.state !== 'pending')
    await flush()
    expect(erase.state).toBe('pending')
    landing.resolve()
    await until(() => erase.state !== 'pending')
    expect(erase.state).toBe('resolved')
    expect(lastInstance().disconnect).toHaveBeenCalledTimes(1)
    expect(await RNFS.exists(folder)).toBe(false)
  })

  test('a close waits for an opening cut after its build to hand over its disconnect', async () => {
    const answer = deferred<{ identityPubkey: string }>()
    const disconnected = deferred<void>()
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(answer.promise)
      instance.disconnect.mockReturnValueOnce(disconnected.promise)
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    const close = track(closeAllowanceAccount())
    await until(() => opening.state !== 'pending')
    await flush()
    expect(lastInstance().disconnect).toHaveBeenCalledTimes(1)
    expect(close.state).toBe('pending')
    disconnected.resolve()
    await until(() => close.state !== 'pending')
    expect(close.state).toBe('resolved')
  })

  test('nothing opens while an erase runs', async () => {
    const opened = deferred<void>()
    const erase = whileSparkErasing(async () => {
      await opened.promise
    })
    await expect(sparkOpenAllowanceAccount('primary', 'read')).rejects.toBeInstanceOf(SparkConnectSuperseded)
    expect(SdkBuilder).not.toHaveBeenCalled()
    opened.resolve()
    await erase
  })
})

describe('late answers', () => {
  test('a build that lands after a close is disconnected and kept nowhere', async () => {
    const landing = deferred<void>()
    account.onBuild = () => landing.promise
    const opening = sparkOpenAllowanceAccount('primary', 'prepare')
    await until(() => account.builders[0]?.instance !== undefined)
    const closed = track(closeAllowanceAccount())
    // The cut opening rejects at the close, before the build lands; the landing disconnects its instance,
    // and the close waits for that.
    await expect(opening).rejects.toBeInstanceOf(SparkConnectSuperseded)
    await flush()
    expect(closed.state).toBe('pending')
    landing.resolve()
    const instance = lastInstance()
    await until(() => closed.state !== 'pending')
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    expect(instance.addEventListener).not.toHaveBeenCalled()
    expect(instance.getInfo).not.toHaveBeenCalled()
    expect(instance.updateUserSettings).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('an identity that answers after a close is discarded', async () => {
    const answer = deferred<{ identityPubkey: string }>()
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(answer.promise)
    }
    const opening = sparkOpenAllowanceAccount('primary', 'prepare')
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    await closeAllowanceAccount()
    answer.resolve({ identityPubkey: ID2 })
    await expect(opening).rejects.toBeInstanceOf(SparkConnectSuperseded)
    expect(lastInstance().disconnect).toHaveBeenCalledTimes(1)
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('a settings read that answers after a close writes nothing', async () => {
    const answer = deferred<{ sparkPrivateModeEnabled: boolean }>()
    account.onBuild = instance => {
      instance.getUserSettings.mockReturnValueOnce(answer.promise)
    }
    const opening = sparkOpenAllowanceAccount('primary', 'prepare')
    await until(() => (account.builders[0]?.instance?.getUserSettings.mock.calls.length ?? 0) > 0)
    await closeAllowanceAccount()
    answer.resolve({ sparkPrivateModeEnabled: true })
    await expect(opening).rejects.toBeInstanceOf(SparkConnectSuperseded)
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })
  test('a close during the reads stops the opening before any builder is made', async () => {
    const passphrase = deferred<string | undefined>()
    jest.mocked(loadPassphraseFor).mockReturnValueOnce(passphrase.promise)
    // The live connect in beforeEach read the passphrase already.
    const readsBefore = jest.mocked(loadPassphraseFor).mock.calls.length
    const opening = sparkOpenAllowanceAccount('primary', 'prepare')
    await until(() => jest.mocked(loadPassphraseFor).mock.calls.length > readsBefore)
    await closeAllowanceAccount()
    passphrase.resolve(undefined)
    await expect(opening).rejects.toBeInstanceOf(SparkConnectSuperseded)
    expect(SdkBuilder).not.toHaveBeenCalled()
  })

  test('a wallet that stops being active while the settings are read writes nothing', async () => {
    const answer = deferred<{ sparkPrivateModeEnabled: boolean }>()
    account.onBuild = instance => {
      instance.getUserSettings.mockReturnValueOnce(answer.promise)
    }
    const opening = sparkOpenAllowanceAccount('primary', 'prepare')
    await until(() => (account.builders[0]?.instance?.getUserSettings.mock.calls.length ?? 0) > 0)
    jest.mocked(getActiveWalletId).mockResolvedValue('second')
    answer.resolve({ sparkPrivateModeEnabled: true })
    await expect(opening).rejects.toBeInstanceOf(WalletNotActive)
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })
})

describe('its own sync', () => {
  test('waiting until its own Synced, then synced with the time of it', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: null })
    const before = Date.now()
    await accountHears(lastInstance(), SdkEvent_Tags.Synced)
    const sync = sparkAllowanceSync('primary')!
    expect(sync.state).toBe('synced')
    expect(sync.lastSyncedAt).toBeGreaterThanOrEqual(before)
  })

  test('a Synced over a failed sync does not count', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    instance.getInfo.mockResolvedValueOnce({ identityPubkey: ID2, lastSyncError: { tag: 0, inner: { message: 'x' } } })
    await accountHears(instance, SdkEvent_Tags.Synced)
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'stale', lastSyncedAt: null })
  })

  test('stale once ALLOWANCE_SYNC_WAIT_MS passes without one, and not before', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(ALLOWANCE_SYNC_WAIT_MS).toBe(30_000)
    jest.useFakeTimers({ now: Date.now() })
    jest.advanceTimersByTime(ALLOWANCE_SYNC_WAIT_MS - 1_000)
    expect(sparkAllowanceSync('primary')?.state).toBe('waiting')
    jest.advanceTimersByTime(1_000)
    expect(sparkAllowanceSync('primary')?.state).toBe('stale')
  })

  test('its events never reach the live connection or its listeners', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    sparkNoteResumed()
    expect(sparkSyncState()).toBe('waiting')
    const heardSynced = jest.fn()
    const off = onSparkSynced(heardSynced)
    const subscriber = jest.fn()
    const remove = await sparkAddEventListener(subscriber)
    await accountHears(lastInstance(), SdkEvent_Tags.Synced)
    await accountHears(lastInstance(), SdkEvent_Tags.PaymentSucceeded)
    await new Promise(resolve => setImmediate(resolve))
    expect(heardSynced).not.toHaveBeenCalled()
    expect(subscriber).not.toHaveBeenCalled()
    expect(sparkSyncState()).toBe('waiting')
    expect(sparkAllowanceSync('primary')?.state).toBe('synced')
    off()
    remove()
  })
})

describe('a close cuts the opening loose (R1, R2)', () => {
  test('a build that never answers holds nothing: the next opening is served at once', async () => {
    const landing = deferred<void>()
    account.onBuild = () => landing.promise
    const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => account.builders[0]?.instance !== undefined)
    closeAllowanceAccount()
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)

    __setAllowancesLiveForTests(false)
    const refused = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => refused.state !== 'pending')
    expect(refused.error).toEqual(new AllowanceNotReady('off'))
    __setAllowancesLiveForTests(true)

    account.onBuild = null
    landing.resolve()
    const late = account.builders[0].instance!
    await until(() => late.disconnect.mock.calls.length > 0)
    await sparkOpenAllowanceAccount('primary', 'read')
    expect(account.builders).toHaveLength(2)
    expect(late.addEventListener).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: null })
  })

  test('an identity read that never answers holds nothing: the next opening builds afresh', async () => {
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(never())
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    const first = account.builders[0].instance!
    account.onBuild = null
    closeAllowanceAccount()
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)

    const next = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => next.state !== 'pending')
    expect(next.state).toBe('resolved')
    expect(account.builders).toHaveLength(2)
    expect(first.disconnect).toHaveBeenCalledTimes(1)
    expect(first.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(SdkBuilder).mock.invocationCallOrder[1],
    )
    expect(first.getUserSettings).not.toHaveBeenCalled()
    expect(first.updateUserSettings).not.toHaveBeenCalled()
    expect(lastInstance().updateUserSettings).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: null })
  })

  test('a settings read that never answers holds nothing: the next opening builds afresh', async () => {
    account.onBuild = instance => {
      instance.getUserSettings.mockReturnValueOnce(never())
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => (account.builders[0]?.instance?.getUserSettings.mock.calls.length ?? 0) > 0)
    const first = account.builders[0].instance!
    account.onBuild = null
    closeAllowanceAccount()
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)

    const next = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => next.state !== 'pending')
    expect(next.state).toBe('resolved')
    expect(account.builders).toHaveLength(2)
    expect(first.disconnect).toHaveBeenCalledTimes(1)
    expect(first.updateUserSettings).not.toHaveBeenCalled()
    expect(lastInstance().updateUserSettings).toHaveBeenCalledTimes(1)
  })

  test('a settings write that never answers holds nothing: the next opening builds afresh', async () => {
    account.onBuild = instance => {
      instance.updateUserSettings.mockReturnValueOnce(never())
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => (account.builders[0]?.instance?.updateUserSettings.mock.calls.length ?? 0) > 0)
    const first = account.builders[0].instance!
    account.onBuild = null
    closeAllowanceAccount()
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)

    const next = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => next.state !== 'pending')
    expect(next.state).toBe('resolved')
    expect(account.builders).toHaveLength(2)
    expect(first.disconnect).toHaveBeenCalledTimes(1)
    expect(first.updateUserSettings).toHaveBeenCalledTimes(1)
    expect(lastInstance().updateUserSettings).toHaveBeenCalledTimes(1)
  })

  test('a change of PIN session cuts an opening whose identity read never answers', async () => {
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(never())
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    setSession({ kind: 'decoy', wallet: 'primary' })
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)
    await until(() => account.builders[0].instance!.disconnect.mock.calls.length > 0)
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('a settings read that answers on after the close writes nothing, and the opening ended at the close', async () => {
    const answer = deferred<{ sparkPrivateModeEnabled: boolean }>()
    account.onBuild = instance => {
      instance.getUserSettings.mockReturnValueOnce(answer.promise)
    }
    const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => (account.builders[0]?.instance?.getUserSettings.mock.calls.length ?? 0) > 0)
    closeAllowanceAccount()
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)
    answer.resolve({ sparkPrivateModeEnabled: true })
    await flush()
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
    expect(sparkAllowanceSync('primary')).toBeNull()
  })

  test('a close during the last gate read keeps nothing', async () => {
    const held = deferred<string>()
    account.onBuild = instance => {
      const answer = instance.getInfo.getMockImplementation()!
      instance.getInfo.mockImplementationOnce(async (...args: unknown[]) => {
        jest.mocked(getActiveWalletId).mockReturnValueOnce(held.promise)
        return answer(...args)
      })
    }
    const readsBefore = jest.mocked(getActiveWalletId).mock.calls.length
    const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    await until(() => jest.mocked(getActiveWalletId).mock.calls.length >= readsBefore + 3)
    closeAllowanceAccount()
    held.resolve('primary')
    await until(() => opening.state !== 'pending')
    expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)
    await until(() => lastInstance().disconnect.mock.calls.length > 0)
    expect(sparkAllowanceSync('primary')).toBeNull()
    expect(lastInstance().getUserSettings).not.toHaveBeenCalled()
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })
})

// Each case holds the last wait before one action, answers it, and closes after k microtasks.
// untilCut checks the cut before it returns and the opening resumes some microtasks later, so
// only a check in the same step as the action catches a close in between.
describe('a close in the microtasks after an answer (C1, C2, C3)', () => {
  test('after the last gate answers, a cut opening never publishes (C1)', async () => {
    const outcomes = new Set<Outcome['state']>()
    for (let k = 0; k <= SWEEP_HOPS; k++) {
      await startOver()
      const held = deferred<string>()
      account.onBuild = instance => {
        const answer = instance.getInfo.getMockImplementation()!
        instance.getInfo.mockImplementationOnce(async (...args: unknown[]) => {
          jest.mocked(getActiveWalletId).mockReturnValueOnce(held.promise)
          return answer(...args)
        })
      }
      const readsBefore = jest.mocked(getActiveWalletId).mock.calls.length
      const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
      await until(() => jest.mocked(getActiveWalletId).mock.calls.length >= readsBefore + 3)
      expect(opening.state).toBe('pending')
      held.resolve('primary')
      await hops(k)
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      await flush()
      expect(account.builders).toHaveLength(1)
      expectReleased(opening)
      outcomes.add(opening.state)
    }
    expect(outcomes).toEqual(new Set(['rejected', 'resolved']))
  })

  test('after the landing wait answers, a cut opening starts no build (C2)', async () => {
    const startedBeforeClose = new Set<boolean>()
    for (let k = 0; k <= SWEEP_HOPS; k++) {
      await startOver()
      await sparkOpenAllowanceAccount('primary', 'read')
      const disconnected = deferred<void>()
      lastInstance().disconnect.mockReturnValueOnce(disconnected.promise)
      // The disconnect left pending holds the next opening at the end of the landing wait.
      closeAllowanceAccount()
      const readsBefore = jest.mocked(getActiveWalletId).mock.calls.length
      const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
      await until(() => jest.mocked(getActiveWalletId).mock.calls.length >= readsBefore + 2)
      await flush()
      expect(opening.state).toBe('pending')
      expect(SdkBuilder).toHaveBeenCalledTimes(1)
      disconnected.resolve()
      await hops(k)
      // The builder is made in the step that marks the build as landing, so no builder made after
      // the close also means no landing marked for a cut opening.
      const buildersAtClose = jest.mocked(SdkBuilder).mock.calls.length
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      await flush()
      expect(jest.mocked(SdkBuilder).mock.calls.length).toBe(buildersAtClose)
      expectReleased(opening)
      startedBeforeClose.add(buildersAtClose > 1)
    }
    expect(startedBeforeClose).toEqual(new Set([false, true]))
  })

  test('after the first gates answer, a cut opening reads no words (C3)', async () => {
    const readBeforeClose = new Set<boolean>()
    for (let k = 0; k <= SWEEP_HOPS; k++) {
      await startOver()
      const held = deferred<string>()
      jest.mocked(getActiveWalletId).mockReturnValueOnce(held.promise)
      const readsBefore = jest.mocked(getActiveWalletId).mock.calls.length
      const seedsBefore = jest.mocked(loadSeedFor).mock.calls.length
      const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
      await until(() => jest.mocked(getActiveWalletId).mock.calls.length > readsBefore)
      expect(opening.state).toBe('pending')
      expect(jest.mocked(loadSeedFor).mock.calls.length).toBe(seedsBefore)
      held.resolve('primary')
      await hops(k)
      const seedsAtClose = jest.mocked(loadSeedFor).mock.calls.length
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      await flush()
      expect(jest.mocked(loadSeedFor).mock.calls.length).toBe(seedsAtClose)
      expectReleased(opening)
      readBeforeClose.add(seedsAtClose > seedsBefore)
    }
    expect(readBeforeClose).toEqual(new Set([false, true]))
  })

  test('after the last check before the settings write answers, a cut opening writes nothing', async () => {
    const wroteBeforeClose = new Set<boolean>()
    for (let k = 0; k <= SWEEP_HOPS; k++) {
      await startOver()
      const held = deferred<string>()
      account.onBuild = instance => {
        const answer = instance.getUserSettings.getMockImplementation()!
        instance.getUserSettings.mockImplementationOnce(async () => {
          // The read of the active wallet in the check that follows the settings read.
          jest.mocked(getActiveWalletId).mockReturnValueOnce(held.promise)
          return answer()
        })
      }
      const opening = track(sparkOpenAllowanceAccount('primary', 'prepare'))
      await until(() => (account.builders[0]?.instance?.getUserSettings.mock.calls.length ?? 0) > 0)
      await flush()
      const instance = lastInstance()
      expect(opening.state).toBe('pending')
      expect(instance.updateUserSettings).not.toHaveBeenCalled()
      held.resolve('primary')
      await hops(k)
      const writesAtClose = instance.updateUserSettings.mock.calls.length
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      await flush()
      expect(instance.updateUserSettings).toHaveBeenCalledTimes(writesAtClose)
      expectReleased(opening)
      wroteBeforeClose.add(writesAtClose > 0)
    }
    expect(wroteBeforeClose).toEqual(new Set([false, true]))
  })

  test('after the identities answer, a cut opening makes no folder', async () => {
    const folder = `${RNFS.DocumentDirectoryPath}/spark-allowance`
    const madeBeforeClose = new Set<boolean>()
    const ids = await identityModule.accountIdentities(WORDS, undefined)
    for (let k = 0; k <= SWEEP_HOPS; k++) {
      await startOver()
      const mkdir = jest.spyOn(RNFS, 'mkdir')
      const held = deferred<typeof ids>()
      const derive = jest.spyOn(identityModule, 'accountIdentities').mockReturnValueOnce(held.promise)
      const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
      await until(() => derive.mock.calls.length > 0)
      held.resolve(ids)
      await hops(k)
      const madeAtClose = mkdir.mock.calls.filter(([dir]) => dir === folder).length
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      await flush()
      expect(mkdir.mock.calls.filter(([dir]) => dir === folder)).toHaveLength(madeAtClose)
      expect(SdkBuilder).not.toHaveBeenCalled()
      expectReleased(opening)
      madeBeforeClose.add(madeAtClose > 0)
      mkdir.mockRestore()
      derive.mockRestore()
    }
    expect(madeBeforeClose).toEqual(new Set([false, true]))
  })
})

describe('a close before build() is asked', () => {
  type Builder = { withAccountNumber: jest.Mock; withDefaultStorage: jest.Mock; build: jest.Mock }

  // The next builder made, with `step` held until the case answers it.
  function holdBuilderStep(step: 'withAccountNumber' | 'withDefaultStorage'): { builder: () => Builder; answer: () => void } {
    const original = jest.mocked(SdkBuilder).getMockImplementation()!
    const held = deferred<void>()
    let made: Builder | undefined
    jest.mocked(SdkBuilder).mockImplementationOnce(function (this: unknown, ...args: unknown[]) {
      made = (original as unknown as (...a: unknown[]) => Builder).apply(this, args)
      const real = made[step].getMockImplementation()!
      made[step].mockImplementationOnce(async (...stepArgs: unknown[]) => {
        await held.promise
        return real(...stepArgs)
      })
      return made
    } as never)
    return { builder: () => made!, answer: () => held.resolve() }
  }

  test.each(['withAccountNumber', 'withDefaultStorage'] as const)(
    'a close while %s is out builds nothing, and the next opening is served at once',
    async step => {
      const { builder, answer } = holdBuilderStep(step)
      const opening = track(sparkOpenAllowanceAccount('primary', 'read'))
      await until(() => jest.mocked(SdkBuilder).mock.calls.length > 0 && builder()[step].mock.calls.length > 0)
      closeAllowanceAccount()
      await until(() => opening.state !== 'pending')
      expect(opening.error).toBeInstanceOf(SparkConnectSuperseded)
      answer()
      await flush()
      expect(builder().build).not.toHaveBeenCalled()
      if (step === 'withAccountNumber') {
        expect(builder().withDefaultStorage).not.toHaveBeenCalled()
      }
      // The landing it marked is over, so the next build waits for nothing.
      await sparkOpenAllowanceAccount('primary', 'read')
      expect(account.builders).toHaveLength(2)
      expect(account.builders[1].instance).toBeDefined()
    },
  )
})

describe('one instance on the folder at a time (R3)', () => {
  test('a second build does not start before the first lands', async () => {
    const landing = deferred<void>()
    account.onBuild = () => landing.promise
    const first = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => account.builders[0]?.instance !== undefined)
    closeAllowanceAccount()
    await until(() => first.state !== 'pending')
    account.onBuild = null

    const second = track(sparkOpenAllowanceAccount('primary', 'read'))
    await flush()
    expect(second.state).toBe('pending')
    expect(SdkBuilder).toHaveBeenCalledTimes(1)

    landing.resolve()
    await until(() => second.state !== 'pending')
    expect(second.state).toBe('resolved')
    const late = account.builders[0].instance!
    expect(late.disconnect).toHaveBeenCalledTimes(1)
    expect(late.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(SdkBuilder).mock.invocationCallOrder[1],
    )
    expect(lastInstance().disconnect).not.toHaveBeenCalled()
  })

  test('a first build that never lands makes the second refuse once the bound runs out', async () => {
    const landing = deferred<void>()
    account.onBuild = () => landing.promise
    const first = track(sparkOpenAllowanceAccount('primary', 'read'))
    await until(() => account.builders[0]?.instance !== undefined)
    closeAllowanceAccount()
    await until(() => first.state !== 'pending')
    account.onBuild = null

    fakeClock()
    const second = track(sparkOpenAllowanceAccount('primary', 'read'))
    await flush()
    jest.advanceTimersByTime(LANDING_WAIT_MS - 1)
    await flush()
    expect(second.state).toBe('pending')
    jest.advanceTimersByTime(1)
    await flush()
    expect(second.state).toBe('rejected')
    expect(second.error).toEqual(new AllowanceNotReady('busy'))
    // Before the SDK, so a create refused this way says the account was not ready, never that it is checking.
    expect(allowanceErrorKey('create', second.error)).toBe('allowance.err.notReady')
    expect(SdkBuilder).toHaveBeenCalledTimes(1)
    expect(sparkAllowanceSync('primary')).toBeNull()

    landing.resolve()
    await until(() => account.builders[0].instance!.disconnect.mock.calls.length > 0)
  })

  test('a disconnect that never answers makes the next opening refuse once the bound runs out', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const first = lastInstance()
    const answer = deferred<void>()
    first.disconnect.mockReturnValueOnce(answer.promise)
    fakeClock()
    closeAllowanceAccount()
    expect(sparkAllowanceSync('primary')).toBeNull()
    const next = track(sparkOpenAllowanceAccount('primary', 'read'))
    await flush()
    jest.advanceTimersByTime(LANDING_WAIT_MS)
    await flush()
    expect(next.error).toEqual(new AllowanceNotReady('busy'))
    expect(SdkBuilder).toHaveBeenCalledTimes(1)
    answer.resolve()
    await flush()
  })
})

describe('closing never waits on a disconnect past the bound (R4)', () => {
  test('disconnectSpark resolves once the bound runs out, and the instance is gone from the close', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    const answer = deferred<void>()
    instance.disconnect.mockReturnValueOnce(answer.promise)
    fakeClock()
    const closing = track(closeAllowanceAccount())
    // The live connection is still up, so only the close hides the second account.
    expect(requireConnected('primary')).toBeUndefined()
    expect(sparkAllowanceSync('primary')).toBeNull()
    const disconnecting = track(disconnectSpark())
    await flush()
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(LANDING_WAIT_MS - 1)
    await flush()
    expect(disconnecting.state).toBe('pending')
    expect(closing.state).toBe('pending')
    jest.advanceTimersByTime(1)
    await flush()
    expect(disconnecting.state).toBe('resolved')
    expect(closing.state).toBe('resolved')
    answer.resolve()
    await flush()
  })

  test('the erase resolves once the bound runs out and takes the folder', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    const instance = lastInstance()
    const answer = deferred<void>()
    instance.disconnect.mockReturnValueOnce(answer.promise)
    const folder = `${RNFS.DocumentDirectoryPath}/spark-allowance`
    fakeClock()
    const erase = track(whileSparkErasing(() => sparkEraseLocalData()))
    await flush()
    jest.advanceTimersByTime(LANDING_WAIT_MS - 1)
    await flush()
    expect(erase.state).toBe('pending')
    jest.advanceTimersByTime(1)
    await flush()
    expect(erase.state).toBe('resolved')
    expect(await RNFS.exists(folder)).toBe(false)
    answer.resolve()
    await flush()
  })
})

describe('a return from the background (R5)', () => {
  test('puts the account back to waiting until its own next Synced, and stale after the wait', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    fakeClock()
    await accountHears(lastInstance(), SdkEvent_Tags.Synced)
    const synced = sparkAllowanceSync('primary')!
    expect(synced.state).toBe('synced')
    jest.advanceTimersByTime(1_000)
    sparkNoteResumed()
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: synced.lastSyncedAt })
    jest.advanceTimersByTime(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(sparkAllowanceSync('primary')?.state).toBe('waiting')
    jest.advanceTimersByTime(1)
    expect(sparkAllowanceSync('primary')?.state).toBe('stale')
    await accountHears(lastInstance(), SdkEvent_Tags.Synced)
    expect(sparkAllowanceSync('primary')?.state).toBe('synced')
  })

  test('with no second account open, it changes nothing there and throws nothing', () => {
    expect(() => sparkNoteResumed()).not.toThrow()
    expect(sparkAllowanceSync('primary')).toBeNull()
    expect(sparkSyncState()).toBe('waiting')
  })

  test('a return while the account opens undoes a Synced it heard before', async () => {
    const identity = deferred<{ identityPubkey: string }>()
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(identity.promise)
    }
    const opening = sparkOpenAllowanceAccount('primary', 'read')
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    const instance = lastInstance()
    await accountHears(instance, SdkEvent_Tags.Synced)
    sparkNoteResumed()
    identity.resolve({ identityPubkey: ID2 })
    await opening
    expect(sparkAllowanceSync('primary')).toEqual({ state: 'waiting', lastSyncedAt: expect.any(Number) })
    await accountHears(instance, SdkEvent_Tags.Synced)
    expect(sparkAllowanceSync('primary')?.state).toBe('synced')
  })

  test('a Synced heard while the account opens, with no return, counts', async () => {
    const identity = deferred<{ identityPubkey: string }>()
    account.onBuild = instance => {
      instance.getInfo.mockReturnValueOnce(identity.promise)
    }
    const opening = sparkOpenAllowanceAccount('primary', 'read')
    await until(() => (account.builders[0]?.instance?.getInfo.mock.calls.length ?? 0) > 0)
    await accountHears(lastInstance(), SdkEvent_Tags.Synced)
    identity.resolve({ identityPubkey: ID2 })
    await opening
    expect(sparkAllowanceSync('primary')?.state).toBe('synced')
  })

  test('a Synced whose failure read is out across the return does not count', async () => {
    await sparkOpenAllowanceAccount('primary', 'read')
    fakeClock()
    const instance = lastInstance()
    const read = deferred<{ identityPubkey: string; lastSyncError: undefined }>()
    instance.getInfo.mockReturnValueOnce(read.promise)
    const hearing = accountHears(instance, SdkEvent_Tags.Synced)
    jest.advanceTimersByTime(1_000)
    sparkNoteResumed()
    read.resolve({ identityPubkey: ID2, lastSyncError: undefined })
    await hearing
    expect(sparkAllowanceSync('primary')?.state).toBe('waiting')
  })
})
