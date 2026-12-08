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
import { onDecoyChanged } from '../src/wallet/decoy'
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

  // Each refusal stands before the reads behind it, so the decoy session learns nothing of a hidden wallet
  // from which error comes back: not that its seed is gone, nor that an exit holds it.
  it('refuses a switch to a hidden wallet whose seed is gone as a switch, not as a missing seed', async () => {
    store.entries.delete(`${SEED}.w_a`)
    let caught: unknown
    await switchWalletWithoutReconnecting('w_a').catch(err => (caught = err))
    expect(isDecoySessionRefuses(caught)).toBe(true)
  })

  it('refuses the removal of a hidden wallet before its exit plan is read, a torn one left as it is', async () => {
    const plan = `${RNFS.DocumentDirectoryPath}/exit-plan-w_b.json`
    await RNFS.writeFile(plan, '{torn', 'utf8')
    let caught: unknown
    await removeWalletById('w_b', 'fp-b').catch(err => (caught = err))
    expect(isDecoySessionRefuses(caught)).toBe(true)
    expect(await RNFS.readFile(plan, 'utf8')).toBe('{torn')
    expect(await RNFS.exists(`${plan}.unreadable`)).toBe(false)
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

// A decoy stands only over two listed wallets, so a removal that leaves fewer turns it off first, and a
// decoy that cannot be taken away removes nothing.
describe('a removal that leaves fewer than two wallets', () => {
  const two = (active: string) => ({ wallets: [onDisk.wallets[0], onDisk.wallets[2]], active })

  beforeEach(async () => {
    store.entries.delete(`${SEED}.w_b`)
  })

  it('turns the decoy off, and says so, before the wallet goes', async () => {
    await RNFS.writeFile(REGISTRY, JSON.stringify(two('w_d')), 'utf8')
    const heard = jest.fn()
    const stop = onDecoyChanged(heard)
    await removeWallet('w_a', 'fp-a')
    stop()
    expect(store.entries.has(DECOY)).toBe(false)
    expect(store.entries.get(PIN)).toBe('123456')
    expect(heard).toHaveBeenCalledTimes(1)
    const resets = jest.mocked(Keychain.resetGenericPassword).mock.calls.map(([options]) => options?.service)
    expect(resets.indexOf(DECOY)).toBeLessThan(resets.indexOf(`${SEED}.w_a`))
    expect(await fileNow()).toEqual({ wallets: [onDisk.wallets[2]], active: 'w_d' })
  })

  it('turns the decoy off before the active wallet is switched away from', async () => {
    await RNFS.writeFile(REGISTRY, JSON.stringify(two('w_a')), 'utf8')
    let decoyAtSwitch: boolean | undefined
    const stop = onActiveWalletChanged(() => (decoyAtSwitch = store.entries.has(DECOY)))
    await removeActiveWallet()
    stop()
    expect(decoyAtSwitch).toBe(false)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(await fileNow()).toEqual({ wallets: [onDisk.wallets[2]], active: 'w_d' })
  })

  it.each([
    ['another wallet', 'reset', () => removeWallet('w_a', 'fp-a'), 'w_d'],
    ['the active wallet', 'reset', () => removeActiveWallet(), 'w_a'],
    ['another wallet', 'get', () => removeWallet('w_a', 'fp-a'), 'w_d'],
    ['the active wallet', 'get', () => removeActiveWallet(), 'w_a'],
  ] as const)('removing %s, touches nothing when the decoy PIN fails to %s', async (_name, op, act, active) => {
    await RNFS.writeFile(REGISTRY, JSON.stringify(two(active)), 'utf8')
    store.fail(DECOY, op)
    const keychain = keychainNow()
    await expect(act()).rejects.toThrow()
    expect(store.entries).toEqual(keychain)
    expect(await fileNow()).toEqual(two(active))
  })

  it('keeps the decoy when two wallets are left', async () => {
    store.entries.set(`${SEED}.w_b`, WORDS)
    await removeWallet('w_b', 'fp-b')
    expect(store.entries.get(DECOY)).toBe('246810')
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
