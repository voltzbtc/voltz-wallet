import RNFS from 'react-native-fs'
import * as bindingModule from '@breeztech/breez-sdk-spark-react-native'
import { SdkBuilder, SdkEvent_Tags, connect } from '@breeztech/breez-sdk-spark-react-native'
import {
  ALLOWANCE_SYNC_WAIT_MS,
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
import { __setAllowancesLiveForTests } from '../src/wallet/allowance'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  WalletNotActive,
  WalletNotConnected,
} from '../src/wallet/errors'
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

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  account.reset()
  account.identityPubkey = ID2
  jest.mocked(connect).mockResolvedValue(main as never)
  __setAllowancesLiveForTests(true)
  await connectMain('primary')
})

afterEach(async () => {
  setSession({ kind: 'full' })
  await disconnectSpark()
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
    await closeAllowanceAccount()
    landing.resolve()
    await expect(opening).rejects.toBeInstanceOf(SparkConnectSuperseded)
    const instance = lastInstance()
    expect(instance.disconnect).toHaveBeenCalledTimes(1)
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
