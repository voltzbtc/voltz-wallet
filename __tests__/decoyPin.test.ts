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

  // The decoy PIN that opens the gate leaves the count where the real PIN left it (C1).
  it('counts the real PIN as wrong in the decoy session', async () => {
    withDecoy()
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    expect(await pin.enterPin(REAL, 'session')).toEqual({ ok: false, waitMs: 0 })
    expect(store.entries.get(FAILURES)).toBe('1')
    expect(await pin.enterPin(FAKE, 'session')).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(store.entries.get(FAILURES)).toBe('1')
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
    // The decoy PIN opens and leaves the five behind it, so the next wrong PIN waits the next wait (C1).
    expect(await pin.enterPin(FAKE)).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(store.entries.get(FAILURES)).toBe('5')
    expect(await pin.enterPin('000004')).toEqual({ ok: false, waitMs: 60_000 })
  })
})

// The decoy PIN is known to whoever was made to give it, so nothing it opens may take a wrong PIN's wait
// away or try a guess at the real PIN for free (round 2, C1 to C3).
describe('only the real PIN clears the count', () => {
  // The attempt after which a wait first runs, for guesses typed at the lock, with the decoy PIN typed
  // after every FREE_ATTEMPTS - 1 of them when `decoyBetween`. Advances the steady clock past the wait
  // and opens with the real PIN, so the count is clear again for the next run.
  const firstWaitAt = async (decoyBetween: boolean): Promise<number> => {
    let attempt = 0
    for (let i = 0; i < 40; i++) {
      if (decoyBetween && i > 0 && i % (pin.FREE_ATTEMPTS - 1) === 0) {
        expect(await pin.enterPin(FAKE)).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
      }
      attempt += 1
      await pin.enterPin(String(100000 + i))
      if ((await pin.pinWaitLeft()) > 0) {
        break
      }
    }
    steady += 60 * 60_000
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    return attempt
  }

  it('waits at the same wrong guess whether or not the decoy PIN is typed between them', async () => {
    withDecoy()
    const control = await firstWaitAt(false)
    expect(control).toBe(pin.FREE_ATTEMPTS)
    expect(await firstWaitAt(true)).toBe(control)
  })

  it('neither counts nor clears the decoy PIN at the lock, and clears with the real PIN', async () => {
    withDecoy()
    for (const typed of ['000000', '000001', '000002']) {
      await pin.enterPin(typed)
    }
    expect(await pin.enterPin(FAKE)).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    expect(store.entries.get(FAILURES)).toBe('3')
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    expect(store.entries.has(FAILURES)).toBe(false)
  })

  // A new process starts the whole wait for the count again, so the decoy PIN left no gap to restart into.
  it('keeps the count across a restart after the decoy PIN', async () => {
    withDecoy()
    for (const typed of ['000000', '000001', '000002', '000003']) {
      await pin.enterPin(typed)
    }
    await pin.enterPin(FAKE)
    // A new process over the same Keychain.
    const usernames = new Map(store.usernames)
    jest.resetModules()
    keychain = require('react-native-keychain')
    store = installKeychainStore(store.entries, keychain)
    usernames.forEach((name, service) => store.usernames.set(service, name))
    jest.doMock('../src/wallet/walletRegistry', () => ({ loadAllWallets }))
    pin = require('../src/wallet/pin')
    expect(await pin.enterPin('000004')).toEqual({ ok: false, waitMs: 30_000 })
  })

  // A biometric unlock in the full session proves the owner; nothing in the decoy session does.
  it('clears nothing for a biometric unlock in the decoy session, and clears in the full one', async () => {
    withDecoy()
    for (const typed of ['000000', '000001', '000002']) {
      await pin.enterPin(typed)
    }
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    await pin.clearPinFailures()
    expect(store.entries.get(FAILURES)).toBe('3')
    session.setSession({ kind: 'full' })
    await pin.clearPinFailures()
    expect(store.entries.has(FAILURES)).toBe(false)
  })
})

describe("the decoy session's Change PIN is one attempt at the lock's count", () => {
  let decoy: typeof import('../src/wallet/decoy')

  beforeEach(() => {
    decoy = require('../src/wallet/decoy')
    withDecoy()
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
  })

  it('counts each change and starts its wait, whether or not the new PIN is the real one', async () => {
    await decoy.changeSessionPin('135790')
    expect(store.entries.get(DECOY)).toBe('135790')
    expect(store.entries.get(FAILURES)).toBe('1')
    await decoy.changeSessionPin(REAL)
    // The real PIN answers as done and writes nothing of either PIN.
    expect(store.entries.get(DECOY)).toBe('135790')
    expect(store.entries.get(PIN)).toBe(REAL)
    expect(store.entries.get(FAILURES)).toBe('2')
    for (const typed of ['111111', '222222']) {
      await decoy.changeSessionPin(typed)
    }
    expect(await pin.pinWaitLeft()).toBe(0)
    await decoy.changeSessionPin('333333')
    expect(store.entries.get(FAILURES)).toBe('5')
    expect(await pin.pinWaitLeft()).toBe(30_000)
  })

  it('is refused while a wait runs, unread and uncounted, and the lock meets the same wait', async () => {
    for (const typed of ['000000', '000001', '000002', '000003', '000004']) {
      await pin.enterPin(typed)
    }
    const reads = (): number =>
      jest.mocked(keychain.getGenericPassword).mock.calls.filter(([options]) => options?.service === PIN).length
    const before = reads()
    await expect(decoy.changeSessionPin(REAL)).rejects.toMatchObject({ name: 'PinWaitRunning', waitMs: 30_000 })
    await expect(decoy.changeSessionPin('135790')).rejects.toMatchObject({ name: 'PinWaitRunning' })
    expect(reads()).toBe(before)
    expect(store.entries.get(DECOY)).toBe(FAKE)
    expect(store.entries.get(FAILURES)).toBe('5')
    steady += 30_000
    await decoy.changeSessionPin('135790')
    expect(store.entries.get(FAILURES)).toBe('6')
    expect(await pin.enterPin('135790')).toEqual({ ok: false, waitMs: 60_000, waiting: true })
  })

  // The reviewer's shape: a guess written as the decoy PIN, then typed at the lock, where a miss opens the
  // decoy and the real PIN opens everything. The wait comes at the same attempt as at the lock alone.
  it('reaches a wait at the same guess as the lock alone, with the decoy PIN typed between guesses', async () => {
    const guesses = ['111111', '222222', '333333', '444444', '555555', REAL]
    let attempt = 0
    let found: string | null = null
    for (const guess of guesses) {
      attempt += 1
      await decoy.changeSessionPin(guess)
      if ((await pin.pinWaitLeft()) > 0) {
        break
      }
      const entry = await pin.enterPin(guess, 'either')
      if (entry.ok && entry.opens.kind === 'full') {
        found = guess
        break
      }
      expect(entry).toEqual({ ok: true, opens: { kind: 'decoy', wallet: 'w_d' } })
    }
    expect(found).toBeNull()
    expect(attempt).toBe(pin.FREE_ATTEMPTS)
    await expect(decoy.changeSessionPin(REAL)).rejects.toMatchObject({ name: 'PinWaitRunning' })
    expect(await pin.enterPin('555555', 'either')).toEqual({ ok: false, waitMs: 30_000, waiting: true })
  })

  // A change and a lock check never read the same count, whichever starts first.
  it('takes its turn with the keypad checks, so neither gets past the wait the other starts', async () => {
    const slow = jest.mocked(keychain.getGenericPassword).getMockImplementation()!
    jest
      .mocked(keychain.getGenericPassword)
      .mockImplementation(options => new Promise(resolve => setTimeout(() => resolve(slow(options)), 1)))
    for (const typed of ['000000', '000001', '000002', '000003']) {
      await pin.enterPin(typed)
    }
    const [changed, checked] = await Promise.allSettled([
      decoy.changeSessionPin('135790'),
      pin.enterPin('000004', 'either'),
    ])
    expect(changed.status).toBe('fulfilled')
    expect(checked).toEqual({ status: 'fulfilled', value: { ok: false, waitMs: 30_000, waiting: true } })
    steady += 60 * 60_000
    expect(await pin.enterPin(REAL)).toEqual({ ok: true, opens: { kind: 'full' } })
    session.setSession({ kind: 'decoy', wallet: 'w_d' })
    for (const typed of ['000000', '000001', '000002', '000003']) {
      await pin.enterPin(typed)
    }
    const [first, second] = await Promise.allSettled([
      pin.enterPin('000004', 'either'),
      decoy.changeSessionPin('246802'),
    ])
    expect(first).toEqual({ status: 'fulfilled', value: { ok: false, waitMs: 30_000 } })
    expect(second).toMatchObject({ status: 'rejected', reason: { name: 'PinWaitRunning' } })
    expect(store.entries.get(DECOY)).toBe('135790')
  })

  // Nothing the decoy session can reach writes the decoy entry after a comparison with the real PIN that
  // the count does not hold.
  it('refuses the uncounted decoy write in the decoy session before reading the real PIN', async () => {
    const reads = (): number =>
      jest.mocked(keychain.getGenericPassword).mock.calls.filter(([options]) => options?.service === PIN).length
    const before = reads()
    await expect(pin.saveDecoyPin('w_d', REAL)).rejects.toThrow('refused in the decoy session')
    await expect(pin.moveDecoyPin('w_d')).rejects.toThrow('refused in the decoy session')
    expect(reads()).toBe(before)
    expect(store.entries.get(FAILURES)).toBeUndefined()
  })
})

// Every caller of the uncounted comparison with the real PIN, by file and count. Each refuses in the
// decoy session before it compares (decoy.ts fullWithRealPin, enableBiometricUnlock), compares only in
// the full session (verifyPinForSession), or compares the copy the biometric entry releases, which no
// typed PIN reaches (unlockWithBiometrics). A new caller is checked against that before it joins.
it('holds the callers of verifyPin to a closed list', () => {
  const fs = jest.requireActual('fs') as typeof import('fs')
  const path = jest.requireActual('path') as typeof import('path')
  const root = path.join(__dirname, '..')
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const full = path.join(dir, entry.name)
      return entry.isDirectory() ? files(full) : /\.tsx?$/.test(entry.name) ? [full] : []
    })
  const calls: Record<string, number> = {}
  for (const file of [...files(path.join(root, 'src')), path.join(root, 'App.tsx')]) {
    const found = fs.readFileSync(file, 'utf8').match(/\bverifyPin\(/g)?.length ?? 0
    if (found > 0) {
      calls[path.relative(root, file)] = found
    }
  }
  expect(calls).toEqual({
    'src/wallet/biometrics.ts': 2,
    'src/wallet/decoy.ts': 1,
    'src/wallet/pin.ts': 2,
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
