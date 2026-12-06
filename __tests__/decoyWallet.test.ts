import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import * as sdk from '@breeztech/breez-sdk-spark-react-native'
import {
  addAndActivateWallet,
  addFirstWallet,
  addPasskeyWallet,
  eraseAllWallets,
  onActiveWalletChanged,
  removeActiveWallet,
  removeWallet,
  removeWalletById,
  switchWalletAndConnect,
  switchWalletWithoutReconnecting,
} from '../src/wallet/wallet'
import { disconnectSpark } from '../src/wallet/spark'
import { currentSession, isDecoySessionRefuses, setSession } from '../src/wallet/session'
import type { PasskeyWallet } from '../src/wallet/passkey'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The wallet lifecycle against I2, and the erase's order against I7, over the real wallet, registry and spark modules, the SDK mock, an
// in-memory fs and a Keychain that keeps what it is given. The list holds A, B and the decoy D, A active.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
  getDistribution: () => 'store',
}))

const REGISTRY = `${RNFS.DocumentDirectoryPath}/wallets.json`
const SEED = 'com.voltz.wallet.seed'
const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'
const onDisk = {
  wallets: [
    { id: 'w_a', fingerprint: 'fp-a' },
    { id: 'w_b', fingerprint: 'fp-b' },
    { id: 'w_d', fingerprint: 'fp-d' },
  ],
  active: 'w_a',
}

let store: KeychainStore

const fileNow = async (): Promise<unknown> => JSON.parse(await RNFS.readFile(REGISTRY, 'utf8'))
const keychainNow = () => new Map(store.entries)

beforeEach(async () => {
  await disconnectSpark()
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  for (const id of ['w_a', 'w_b', 'w_d']) {
    store.entries.set(`${SEED}.${id}`, WORDS)
  }
  store.entries.set(PIN, '123456')
  store.entries.set(DECOY, '246810')
  store.usernames.set(DECOY, 'w_d')
  await RNFS.writeFile(REGISTRY, JSON.stringify(onDisk), 'utf8')
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  setSession({ kind: 'full' })
  jest.restoreAllMocks()
})

// Nothing done in the decoy session removes another wallet, moves the pointer on disk, or deletes or
// overwrites another wallet's data (I2).
describe('the decoy session', () => {
  beforeEach(() => setSession({ kind: 'decoy', wallet: 'w_d' }))

  const passkey = { mnemonic: OTHER, note: { created: true } } as unknown as PasskeyWallet
  const acts: Array<[string, () => Promise<unknown>]> = [
    ['adds a wallet', () => addAndActivateWallet(OTHER, undefined, 'typed')],
    ['adds a first wallet', () => addFirstWallet(OTHER, undefined, 'typed')],
    ['adds a passkey wallet', () => addPasskeyWallet(passkey)],
    ['removes another wallet', () => removeWallet('w_a', 'fp-a')],
    ['removes the decoy wallet itself', () => removeWallet('w_d', 'fp-d')],
    ['removes another wallet by id', () => removeWalletById('w_b', 'fp-b')],
    ['removes the decoy wallet by id', () => removeWalletById('w_d', 'fp-d')],
    ['removes the active wallet', () => removeActiveWallet()],
    ['switches to another wallet', () => switchWalletWithoutReconnecting('w_a')],
    ['switches to another wallet and connects', () => switchWalletAndConnect('w_b')],
  ]

  it.each(acts)('refuses when it %s, before anything is touched', async (_name, act) => {
    const keychain = keychainNow()
    let caught: unknown
    await act().catch(err => (caught = err))
    expect(isDecoySessionRefuses(caught)).toBe(true)
    expect(await fileNow()).toEqual(onDisk)
    expect(store.entries).toEqual(keychain)
    expect(sdk.connect).not.toHaveBeenCalled()
  })

  it('switches to the decoy wallet in memory, announcing it and writing nothing', async () => {
    const heard: string[] = []
    const stop = onActiveWalletChanged(id => heard.push(id))
    await switchWalletWithoutReconnecting('w_d')
    stop()
    expect(heard).toEqual(['w_d'])
    expect(await fileNow()).toEqual(onDisk)
  })
})

describe('the full session', () => {
  it('takes the decoy PIN away with its wallet, before the wallet goes', async () => {
    await removeWallet('w_d', 'fp-d')
    expect(store.entries.has(DECOY)).toBe(false)
    expect(store.entries.has(`${SEED}.w_d`)).toBe(false)
    const resets = jest.mocked(Keychain.resetGenericPassword).mock.calls.map(([options]) => options?.service)
    expect(resets.indexOf(DECOY)).toBeLessThan(resets.indexOf(`${SEED}.w_d`))
  })

  it('leaves the decoy PIN when another wallet goes', async () => {
    await removeWallet('w_b', 'fp-b')
    expect(store.entries.get(DECOY)).toBe('246810')
    expect(store.usernames.get(DECOY)).toBe('w_d')
  })

  it('removes nothing when the decoy PIN cannot be taken away with its wallet', async () => {
    store.fail(DECOY, 'reset')
    const keychain = keychainNow()
    await expect(removeWallet('w_d', 'fp-d')).rejects.toThrow()
    expect(store.entries).toEqual(keychain)
    expect(await fileNow()).toEqual(onDisk)
  })

  it('removes nothing when the decoy cannot be read', async () => {
    store.fail(DECOY, 'get')
    const keychain = keychainNow()
    await expect(removeWallet('w_d', 'fp-d')).rejects.toThrow()
    expect(store.entries).toEqual(keychain)
    expect(await fileNow()).toEqual(onDisk)
  })
})

// Forgot PIN erases everything from either session, the decoy PIN before the PIN (I7).
describe('the erase behind Forgot PIN', () => {
  it('runs from the decoy session, erases every wallet, and ends in the full session', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    await eraseAllWallets()
    expect(currentSession()).toEqual({ kind: 'full' })
    expect([...store.entries.keys()].filter(service => service.startsWith(SEED))).toEqual([])
    expect(store.entries.has(DECOY)).toBe(false)
    expect(store.entries.has(PIN)).toBe(false)
  })

  it('takes the decoy PIN before the PIN', async () => {
    await eraseAllWallets()
    const resets = jest.mocked(Keychain.resetGenericPassword).mock.calls.map(([options]) => options?.service)
    expect(resets).toContain(DECOY)
    expect(resets.indexOf(DECOY)).toBeLessThan(resets.indexOf(PIN))
  })

  it('takes a decoy PIN whose wallet is no longer on the device', async () => {
    store.usernames.set(DECOY, 'w_gone')
    await eraseAllWallets()
    expect(store.entries.has(DECOY)).toBe(false)
    const resets = jest.mocked(Keychain.resetGenericPassword).mock.calls.map(([options]) => options?.service)
    expect(resets.indexOf(DECOY)).toBeLessThan(resets.indexOf(PIN))
  })

  it('keeps the PIN when the decoy PIN cannot be taken away', async () => {
    store.fail(DECOY, 'reset')
    await expect(eraseAllWallets()).rejects.toThrow()
    expect(store.entries.get(PIN)).toBe('123456')
  })
})
