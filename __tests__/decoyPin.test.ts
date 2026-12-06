import type * as KeychainModule from 'react-native-keychain'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The decoy PIN beside the real one, over a Keychain that keeps what it is given and a list whose
// wallets each test names. Each test starts a process of its own, since the module holds the count.

const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const FAILURES = 'com.voltz.wallet.pin.failures'
const seedOf = (id: string): string => `com.voltz.wallet.seed.${id}`
const REAL = '123456'
const FAKE = '246810'

let pin: typeof import('../src/wallet/pin')
let session: typeof import('../src/wallet/session')
let keychain: typeof KeychainModule
let store: KeychainStore
let listed: string[]
let listFails: boolean
let loadAllWallets: jest.Mock
let steady: number

beforeEach(() => {
  jest.resetModules()
  keychain = require('react-native-keychain')
  store = installKeychainStore(new Map(), keychain)
  listed = ['w_a', 'w_d']
  listFails = false
  loadAllWallets = jest.fn(async () => {
    if (listFails) {
      throw new Error('list unreadable')
    }
    return { wallets: listed.map(id => ({ id, fingerprint: `fp-${id}` })), active: listed[0] ?? null }
  })
  jest.doMock('../src/wallet/walletRegistry', () => ({ loadAllWallets }))
  pin = require('../src/wallet/pin')
  session = require('../src/wallet/session')
  store.entries.set(PIN, REAL)
  store.usernames.set(PIN, 'pin')
  store.entries.set(seedOf('w_a'), 'words a')
  store.entries.set(seedOf('w_d'), 'words d')
  steady = 1_000
  jest.spyOn(performance, 'now').mockImplementation(() => steady)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  jest.restoreAllMocks()
})

const withDecoy = (wallet = 'w_d', decoyPin = FAKE): void => {
  store.entries.set(DECOY, decoyPin)
  store.usernames.set(DECOY, wallet)
}

describe('the lock takes either PIN and says which session it opens', () => {
  it('opens the full session with the real PIN and nothing with another, with no decoy set', async () => {
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 0 })
  })

  it('opens the decoy session on its wallet with the decoy PIN, and the full one with the real PIN', async () => {
    withDecoy()
    expect(await pin.enterPin(FAKE)).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    expect(await pin.enterPin('000000')).toEqual({ ok: false, waitMs: 0 })
  })

  it('takes the decoy PIN as wrong once its wallet is no longer listed', async () => {
    withDecoy()
    listed = ['w_a']
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 0 })
    expect(store.entries.get(FAILURES)).toBe('1')
  })

  it("takes the decoy PIN as wrong once its wallet's seed is not on the device", async () => {
    withDecoy()
    store.entries.delete(seedOf('w_d'))
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 0 })
  })

  it('takes the decoy PIN as wrong when the list cannot be read, and still opens with the real PIN', async () => {
    withDecoy()
    listFails = true
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 0 })
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
  })

  it('never lets a decoy entry that cannot be read stop the real PIN, and any other PIN is wrong', async () => {
    withDecoy()
    store.fail(DECOY, 'get')
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 0 })
  })

  it('rejects as before when the real entry cannot be read, the attempt already counted', async () => {
    withDecoy()
    store.fail(PIN, 'get')
    await expect(pin.enterPin(FAKE)).rejects.toThrow('keychain get failed')
    expect(store.entries.get(FAILURES)).toBe('1')
  })
})

describe('a gate inside a session takes only that session’s PIN', () => {
  it('counts the decoy PIN as wrong in the full session', async () => {
    withDecoy()
    expect(await pin.enterPin(FAKE, 'session')).toEqual({ ok: false, waitMs: 0 })
    expect(store.entries.get(FAILURES)).toBe('1')
    expect(await pin.enterPin(REAL, 'session')).toEqual({ ok: true, opens: { kind: 'full' } })
  })

  it('counts the real PIN as wrong in the decoy session', async () => {
    withDecoy()
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    expect(await pin.enterPin(REAL, 'session')).toEqual({ ok: false, waitMs: 0 })
    expect(store.entries.get(FAILURES)).toBe('1')
    expect(await pin.enterPin(FAKE, 'session')).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(store.entries.has(FAILURES)).toBe(false)
  })

  it('compares the PIN of the session in front without counting, for a PIN already counted', async () => {
    withDecoy()
    expect(await pin.verifyPinForSession(REAL)).toBe(true)
    expect(await pin.verifyPinForSession(FAKE)).toBe(false)
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    expect(await pin.verifyPinForSession(FAKE)).toBe(true)
    expect(await pin.verifyPinForSession(REAL)).toBe(false)
    // verifyPin stays the real PIN in either session.
    expect(await pin.verifyPin(REAL)).toBe(true)
    expect(await pin.verifyPin(FAKE)).toBe(false)
    expect(store.entries.has(FAILURES)).toBe(false)
  })

  it('takes no decoy PIN for a decoy session on another wallet', async () => {
    withDecoy('w_d')
    session.setSession({ kind: 'decoy', wallet: 'w_a' })
    expect(await pin.verifyPinForSession(FAKE)).toBe(false)
  })
})

// Whoever watches the phone must not tell the two PINs apart by what the check does (I6).
describe('every check reads both entries, and with a decoy the decoy wallet, whichever PIN is typed', () => {
  const reads = () => {
    const calls = jest.mocked(keychain.getGenericPassword).mock.calls.map(([options]) => options?.service)
    const has = jest.mocked(keychain.hasGenericPassword).mock.calls.map(([options]) => options?.service)
    return {
      pin: calls.filter(service => service === PIN).length,
      decoy: calls.filter(service => service === DECOY).length,
      seed: has.filter(service => service === seedOf('w_d')).length,
      list: loadAllWallets.mock.calls.length,
    }
  }
  const readsOf = async (typed: string) => {
    jest.mocked(keychain.getGenericPassword).mockClear()
    jest.mocked(keychain.hasGenericPassword).mockClear()
    loadAllWallets.mockClear()
    await pin.enterPin(typed)
    return reads()
  }

  it('reads both entries for the real PIN and a wrong one, with no decoy set', async () => {
    expect(await readsOf(REAL)).toEqual({ pin: 1, decoy: 1, seed: 0, list: 0 })
    expect(await readsOf('000000')).toEqual({ pin: 1, decoy: 1, seed: 0, list: 0 })
  })

  it('reads the same for the real PIN, the decoy PIN and a wrong one, with a decoy set', async () => {
    withDecoy()
    const expected = { pin: 1, decoy: 1, seed: 1, list: 1 }
    expect(await readsOf(REAL)).toEqual(expected)
    expect(await readsOf(FAKE)).toEqual(expected)
    expect(await readsOf('000000')).toEqual(expected)
  })

  it('serves both PINs with one count: wrong PINs of either kind add up to one wait', async () => {
    withDecoy()
    for (const typed of ['000000', '000001', '000002', '000003']) {
      steady += 60 * 60_000
      await pin.enterPin(typed)
    }
    // A decoy PIN typed in the full session's gate counts as the fifth wrong one.
    expect(await pin.enterPin(FAKE, 'session')).toEqual({ ok: false, waitMs: 30_000 })
    expect(await pin.enterPin(FAKE)).toEqual({ ok: false, waitMs: 30_000, waiting: true })
    expect(await pin.enterPin(REAL)).toEqual({ ok: false, waitMs: 30_000, waiting: true })
    steady += 30_000
    expect(await pin.enterPin(FAKE)).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(store.entries.has(FAILURES)).toBe(false)
  })
})

describe('setting the decoy PIN', () => {
  it('keeps the wallet and the PIN in one item, behind the device unlock', async () => {
    await pin.saveDecoyPin('w_d', FAKE)
    expect(store.entries.get(DECOY)).toBe(FAKE)
    expect(store.usernames.get(DECOY)).toBe('w_d')
    expect(keychain.setGenericPassword).toHaveBeenCalledWith(
      'w_d',
      FAKE,
      expect.objectContaining({ service: DECOY, accessible: keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
    )
    expect(await pin.hasDecoyPin()).toBe(true)
    expect(await pin.decoyWalletId()).toBe('w_d')
  })

  // The two PINs never match (I3).
  it('refuses the real PIN as the decoy PIN, and writes nothing', async () => {
    await expect(pin.saveDecoyPin('w_d', REAL)).rejects.toBeInstanceOf(pin.PinsMustDiffer)
    expect(store.entries.has(DECOY)).toBe(false)
  })

  it('refuses a PIN that is not six digits', async () => {
    await expect(pin.saveDecoyPin('w_d', '12345')).rejects.toBeInstanceOf(pin.InvalidPin)
    await expect(pin.saveDecoyPin('w_d', 'abcdef')).rejects.toBeInstanceOf(pin.InvalidPin)
    expect(store.entries.has(DECOY)).toBe(false)
  })

  it('refuses when the real PIN cannot be read, since that read tells the two apart', async () => {
    store.fail(PIN, 'get')
    await expect(pin.saveDecoyPin('w_d', FAKE)).rejects.toThrow()
    expect(store.entries.has(DECOY)).toBe(false)
  })

  it('moves the decoy to another wallet keeping its PIN', async () => {
    withDecoy()
    await pin.moveDecoyPin('w_a')
    expect(store.entries.get(DECOY)).toBe(FAKE)
    expect(store.usernames.get(DECOY)).toBe('w_a')
  })

  it('answers no decoy after it is deleted, and fails a read it cannot make rather than answer none', async () => {
    withDecoy()
    await pin.deleteDecoyPin()
    expect(await pin.hasDecoyPin()).toBe(false)
    expect(await pin.decoyWalletId()).toBeNull()
    store.fail(DECOY, 'get')
    await expect(pin.hasDecoyPin()).rejects.toThrow()
    await expect(pin.decoyWalletId()).rejects.toThrow()
  })
})

describe('the real PIN beside a decoy', () => {
  // Change PIN in the full session cannot make the two equal either (I3, from the real PIN's side).
  it('refuses a new real PIN equal to the decoy PIN, and keeps the old one', async () => {
    withDecoy()
    await expect(pin.savePin(FAKE)).rejects.toBeInstanceOf(pin.PinsMustDiffer)
    expect(store.entries.get(PIN)).toBe(REAL)
    await pin.savePin('135790')
    expect(store.entries.get(PIN)).toBe('135790')
  })

  it('refuses a new real PIN while the decoy cannot be read', async () => {
    withDecoy()
    store.fail(DECOY, 'get')
    await expect(pin.savePin('135790')).rejects.toThrow()
    expect(store.entries.get(PIN)).toBe(REAL)
  })

  // The decoy session never reaches the real PIN (I4).
  it('refuses any write of the real PIN in the decoy session', async () => {
    withDecoy()
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    await expect(pin.savePin('135790')).rejects.toThrow('refused in the decoy session')
    expect(store.entries.get(PIN)).toBe(REAL)
  })
})
