import * as seed from '../src/wallet/seed'
import {
  WordsGuarded,
  addBiometric,
  forgetCreatedWallet,
  noteCreatedWallet,
  passForCreated,
  passFromTypedPin,
  passWithoutPin,
  readGuard,
  readWordsFor,
  type WordsPass,
} from '../src/wallet/wordsGuard'
import { WAIT_MS, WINDOW_MS, startWait } from '../src/wallet/securityWait'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// Every combination of the mark, the biometric entry, the pass a screen holds and the security wait, on
// an iOS Keychain that keeps what it is given. The seed is read only where the guard allows it.

const device: { advance(ms: number): void; clockFails: boolean } =
  jest.requireMock('../specs/NativeVoltzPrivacy').device

const PIN = 'com.voltz.wallet.pin'
const ENTRY = 'com.voltz.wallet.biometric.currentSet'
const MARK = 'com.voltz.wallet.guard.biometricOn'
const WAIT = 'com.voltz.wallet.guard.wait'
const ID = 'wallet-a'

let store: KeychainStore
let loadSeed: jest.SpyInstance

beforeEach(() => {
  store = installKeychainStore()
  loadSeed = jest.spyOn(seed, 'loadSeedFor').mockResolvedValue('abandon about')
  jest.spyOn(seed, 'loadPassphraseFor').mockResolvedValue(undefined)
})

afterEach(() => {
  jest.restoreAllMocks()
})

type Wait = 'none' | 'running' | 'open' | 'expired'
type PassKind = 'forged' | 'pin' | 'pinBiometric' | 'createdOther' | 'createdSame' | 'noPin'

async function setWait(wait: Wait): Promise<void> {
  if (wait === 'none') {
    return
  }
  await startWait()
  device.advance(wait === 'running' ? WAIT_MS / 2 : wait === 'open' ? WAIT_MS + 1 : WAIT_MS + WINDOW_MS)
}

async function makePass(kind: PassKind): Promise<WordsPass | null> {
  switch (kind) {
    case 'forged':
      return Object.freeze({ words: 'pass' as const })
    case 'pin':
      return passFromTypedPin('123456')
    case 'pinBiometric': {
      const pass = await passFromTypedPin('123456')
      return pass && (await addBiometric(pass, 'Confirm', 'Cancel')) ? pass : null
    }
    case 'createdOther':
      noteCreatedWallet('wallet-other')
      return passForCreated('wallet-other')
    case 'createdSame':
      noteCreatedWallet(ID)
      return passForCreated(ID)
    case 'noPin':
      return passWithoutPin()
  }
}

function allowed(mark: boolean, pinStored: boolean, pass: PassKind, wait: Wait): boolean {
  switch (pass) {
    case 'forged':
    case 'createdOther':
      return false
    case 'createdSame':
      return true
    case 'noPin':
      return !mark && !pinStored
    case 'pin':
      return !mark || wait === 'open'
    case 'pinBiometric':
      return true
  }
}

describe('readWordsFor over every combination (W1)', () => {
  const cells: Array<[boolean, boolean, boolean, PassKind, Wait]> = []
  for (const mark of [false, true]) {
    for (const entry of [false, true]) {
      for (const pinStored of [false, true]) {
        for (const pass of ['forged', 'pin', 'pinBiometric', 'createdOther', 'createdSame', 'noPin'] as PassKind[]) {
          for (const wait of ['none', 'running', 'open', 'expired'] as Wait[]) {
            // A typed PIN needs one stored, a biometric needs the entry, and an entry always comes with
            // the mark (the boot writes it).
            if ((pass === 'pin' || pass === 'pinBiometric') && !pinStored) continue
            if (pass === 'pinBiometric' && !entry) continue
            if (entry && !mark) continue
            cells.push([mark, entry, pinStored, pass, wait])
          }
        }
      }
    }
  }

  it.each(cells)('mark %s, entry %s, PIN stored %s, pass %s, wait %s', async (mark, entry, pinStored, kind, wait) => {
    if (pinStored) store.entries.set(PIN, '123456')
    if (entry) store.entries.set(ENTRY, '123456')
    if (mark) store.entries.set(MARK, '1')
    await setWait(wait)
    const pass = await makePass(kind)
    expect(pass).not.toBeNull()
    const read = readWordsFor(ID, pass!)
    if (allowed(mark, pinStored, kind, wait)) {
      await expect(read).resolves.toEqual({ words: 'abandon about', passphrase: undefined })
      expect(loadSeed).toHaveBeenCalledWith(ID)
    } else {
      await expect(read).rejects.toBeInstanceOf(WordsGuarded)
      expect(loadSeed).not.toHaveBeenCalled()
    }
  })

  it('takes no pass from the empty PIN a biometric unlock hands back, nor from a wrong PIN', async () => {
    store.entries.set(PIN, '123456')
    expect(await passFromTypedPin('')).toBeNull()
    expect(await passFromTypedPin('654321')).toBeNull()
  })

  it('reads an entry without the mark as the mark, which it then writes', async () => {
    store.entries.set(PIN, '123456')
    store.entries.set(ENTRY, '123456')
    const pass = await passFromTypedPin('123456')
    await expect(readWordsFor(ID, pass!)).rejects.toBeInstanceOf(WordsGuarded)
    expect(store.entries.get(MARK)).toBe('1')
    expect(loadSeed).not.toHaveBeenCalled()
  })

  it('reads the window again at the read, so one that closed after the PIN shows nothing', async () => {
    store.entries.set(PIN, '123456')
    store.entries.set(MARK, '1')
    await setWait('open')
    const pass = await passFromTypedPin('123456')
    device.advance(WINDOW_MS)
    await expect(readWordsFor(ID, pass!)).rejects.toBeInstanceOf(WordsGuarded)
  })

  it('does not count a biometric that failed', async () => {
    store.entries.set(PIN, '123456')
    store.entries.set(ENTRY, '123456')
    store.entries.set(MARK, '1')
    store.unreadable.add(ENTRY)
    const pass = await passFromTypedPin('123456')
    expect(await addBiometric(pass!, 'Confirm', 'Cancel')).toBe(false)
    await expect(readWordsFor(ID, pass!)).rejects.toBeInstanceOf(WordsGuarded)
  })
})

describe('a wallet this process created shows its words once (W10)', () => {
  const ONCE = 'wallet-once'

  beforeEach(() => {
    store.entries.set(PIN, '123456')
    store.entries.set(MARK, '1')
  })

  it('hands them over to the first read, and to no read or pass after it', async () => {
    noteCreatedWallet(ONCE)
    const pass = passForCreated(ONCE)!
    await expect(readWordsFor(ONCE, pass)).resolves.toEqual({ words: 'abandon about', passphrase: undefined })
    await expect(readWordsFor(ONCE, pass)).rejects.toBeInstanceOf(WordsGuarded)
    expect(passForCreated(ONCE)).toBeNull()
    expect(loadSeed).toHaveBeenCalledTimes(1)
  })

  it('lets only one of two reads at once through', async () => {
    noteCreatedWallet(ONCE)
    const pass = passForCreated(ONCE)!
    const reads = await Promise.allSettled([readWordsFor(ONCE, pass), readWordsFor(ONCE, pass)])
    expect(reads.map(read => read.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(loadSeed).toHaveBeenCalledTimes(1)
  })

  it('keeps the once for a read that failed or found no words, since nothing was shown', async () => {
    noteCreatedWallet(ONCE)
    const pass = passForCreated(ONCE)!
    loadSeed.mockRejectedValueOnce(new Error('keychain busy'))
    await expect(readWordsFor(ONCE, pass)).rejects.toThrow('keychain busy')
    loadSeed.mockResolvedValueOnce(null)
    await expect(readWordsFor(ONCE, pass)).resolves.toEqual({ words: null, passphrase: undefined })
    await expect(readWordsFor(ONCE, pass)).resolves.toEqual({ words: 'abandon about', passphrase: undefined })
    await expect(readWordsFor(ONCE, pass)).rejects.toBeInstanceOf(WordsGuarded)
  })

  it('gives no pass for a wallet a sign-in landed on', async () => {
    noteCreatedWallet(ONCE)
    forgetCreatedWallet(ONCE)
    expect(passForCreated(ONCE)).toBeNull()
  })
})

describe('a read that fails shows nothing (W5)', () => {
  beforeEach(() => {
    store.entries.set(PIN, '123456')
    store.entries.set(MARK, '1')
  })

  it.each([
    ['the mark', MARK],
    ['the wait', WAIT],
  ])('rejects when %s cannot be read', async (_name, service) => {
    await setWait('open')
    const pass = await passFromTypedPin('123456')
    store.fail(service, 'get')
    await expect(readGuard()).rejects.toThrow()
    await expect(readWordsFor(ID, pass!)).rejects.toThrow()
    expect(loadSeed).not.toHaveBeenCalled()
  })

  it('rejects when the boot clock cannot be read', async () => {
    await setWait('open')
    const pass = await passFromTypedPin('123456')
    device.clockFails = true
    await expect(readGuard()).rejects.toThrow()
    await expect(readWordsFor(ID, pass!)).rejects.toThrow()
    expect(loadSeed).not.toHaveBeenCalled()
  })

  it('rejects when the PIN cannot be read', async () => {
    store.entries.delete(MARK)
    store.fail(PIN, 'get')
    await expect(passFromTypedPin('123456')).rejects.toThrow()
    await expect(readWordsFor(ID, passWithoutPin())).rejects.toThrow()
    expect(loadSeed).not.toHaveBeenCalled()
  })

  it('rejects when the entry cannot be checked', async () => {
    store.entries.delete(MARK)
    store.fail(ENTRY, 'has')
    await expect(readGuard()).rejects.toThrow()
    const pass = await passFromTypedPin('123456')
    await expect(readWordsFor(ID, pass!)).rejects.toThrow()
    expect(loadSeed).not.toHaveBeenCalled()
  })

  it('writes nothing when it rejects', async () => {
    store.fail(MARK, 'get')
    const before = new Map(store.entries)
    await expect(readGuard()).rejects.toThrow()
    expect(store.entries).toEqual(before)
  })
})

describe('readGuard', () => {
  it('says what stands before the words', async () => {
    expect(await readGuard()).toEqual({ kind: 'pin' })
    store.entries.set(MARK, '1')
    expect(await readGuard()).toEqual({ kind: 'wait', wait: { phase: 'none', expired: false } })
    store.entries.set(ENTRY, '123456')
    expect(await readGuard()).toEqual({ kind: 'biometric', wait: { phase: 'none', expired: false } })
  })
})
