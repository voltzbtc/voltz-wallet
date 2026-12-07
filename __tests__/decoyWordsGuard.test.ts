import * as seed from '../src/wallet/seed'
import {
  WordsGuarded,
  noteCreatedWallet,
  passForCreated,
  passFromTypedPin,
  readWordsFor,
} from '../src/wallet/wordsGuard'
import { setSession } from '../src/wallet/session'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// In the decoy session the typed PIN is the decoy PIN, and only the decoy wallet's words are read,
// whatever pass a screen holds (I4, at the words).

const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const REAL = '123456'
const FAKE = '246810'

let store: KeychainStore
let loadSeed: jest.SpyInstance

beforeEach(() => {
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  store.entries.set(DECOY, FAKE)
  store.usernames.set(DECOY, 'w_d')
  loadSeed = jest.spyOn(seed, 'loadSeedFor').mockResolvedValue('abandon about')
  jest.spyOn(seed, 'loadPassphraseFor').mockResolvedValue(undefined)
})

afterEach(() => {
  setSession({ kind: 'full' })
  jest.restoreAllMocks()
})

it('takes the real PIN and not the decoy PIN in the full session', async () => {
  expect(await passFromTypedPin(FAKE)).toBeNull()
  const pass = await passFromTypedPin(REAL)
  expect(pass).not.toBeNull()
  expect(await readWordsFor('w_a', pass!)).toEqual({ words: 'abandon about', passphrase: undefined })
})

it('takes the decoy PIN and not the real PIN in the decoy session', async () => {
  setSession({ kind: 'decoy', wallet: 'w_d' })
  expect(await passFromTypedPin(REAL)).toBeNull()
  const pass = await passFromTypedPin(FAKE)
  expect(pass).not.toBeNull()
  expect(await readWordsFor('w_d', pass!)).toEqual({ words: 'abandon about', passphrase: undefined })
})

it("never reads another wallet's words in the decoy session, whatever the pass", async () => {
  // A pass made in the full session, held by a screen across the switch.
  const full = await passFromTypedPin(REAL)
  noteCreatedWallet('w_a')
  const created = passForCreated('w_a')
  setSession({ kind: 'decoy', wallet: 'w_d' })
  const decoy = await passFromTypedPin(FAKE)
  for (const pass of [full, created, decoy]) {
    await expect(readWordsFor('w_a', pass!)).rejects.toBeInstanceOf(WordsGuarded)
  }
  expect(loadSeed).not.toHaveBeenCalled()
})
