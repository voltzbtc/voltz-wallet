import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import {
  DecoyNeedsTwoWallets,
  DecoyWalletUnavailable,
  RealPinNeeded,
  changeDecoyPin,
  changeDecoyWallet,
  changeSessionPin,
  onDecoyChanged,
  turnOffDecoy,
  turnOnDecoy,
} from '../src/wallet/decoy'
import { InvalidPin, NoDecoyPin, PinsMustDiffer } from '../src/wallet/pin'
import { DecoySessionRefuses, setSession } from '../src/wallet/session'
import { loadAllWallets } from '../src/wallet/walletRegistry'

// The decoy's rules over the real PIN and biometric modules, a Keychain that keeps what it is given, and
// a list each test names.

jest.mock('../src/wallet/walletRegistry', () => ({ loadAllWallets: jest.fn() }))

const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const BIOMETRIC = 'com.voltz.wallet.biometric.currentSet'
const MARK = 'com.voltz.wallet.guard.biometricOn'
const FAILURES = 'com.voltz.wallet.pin.failures'
const seedOf = (id: string): string => `com.voltz.wallet.seed.${id}`
const REAL = '123456'
const FAKE = '246810'

let store: KeychainStore
let heard: number
let stopHearing: () => void

const list = (...ids: string[]): void => {
  jest
    .mocked(loadAllWallets)
    .mockResolvedValue({ wallets: ids.map(id => ({ id, fingerprint: `fp-${id}` })), active: ids[0] ?? null })
}

const withDecoy = (wallet = 'w_d', decoyPin = FAKE): void => {
  store.entries.set(DECOY, decoyPin)
  store.usernames.set(DECOY, wallet)
}

// What the Keychain holds of the three PIN entries, compared whole before and after a refusal.
const pins = () => ({
  real: store.entries.get(PIN),
  decoy: store.entries.get(DECOY),
  decoyWallet: store.usernames.get(DECOY),
  biometric: store.entries.get(BIOMETRIC),
})

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  store.entries.set(seedOf('w_a'), 'words a')
  store.entries.set(seedOf('w_d'), 'words d')
  list('w_a', 'w_d')
  heard = 0
  stopHearing = onDecoyChanged(() => (heard += 1))
})

afterEach(() => {
  stopHearing()
  setSession({ kind: 'full' })
})

describe('turning the decoy on', () => {
  it('stores the wallet and the PIN in one entry, and says so', async () => {
    await turnOnDecoy('w_d', REAL, FAKE)
    expect(pins()).toEqual({ real: REAL, decoy: FAKE, decoyWallet: 'w_d', biometric: undefined })
    expect(heard).toBe(1)
  })

  // Only in the full session, and only after the real PIN (I3).
  it('is refused in the decoy session, with the real PIN given', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    await expect(turnOnDecoy('w_a', REAL, '135790')).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(0)
  })

  it('is refused without the real PIN', async () => {
    await expect(turnOnDecoy('w_d', '000000', FAKE)).rejects.toBeInstanceOf(RealPinNeeded)
    await expect(turnOnDecoy('w_d', FAKE, FAKE)).rejects.toBeInstanceOf(RealPinNeeded)
    expect(store.entries.has(DECOY)).toBe(false)
  })

  it('is refused with one wallet on the device, which it could not hide anything beside', async () => {
    list('w_d')
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyNeedsTwoWallets)
    expect(store.entries.has(DECOY)).toBe(false)
  })

  it('is refused on a wallet the list does not name, or whose seed is not here', async () => {
    await expect(turnOnDecoy('w_x', REAL, FAKE)).rejects.toBeInstanceOf(DecoyWalletUnavailable)
    store.entries.delete(seedOf('w_d'))
    await expect(turnOnDecoy('w_d', REAL, FAKE)).rejects.toBeInstanceOf(DecoyWalletUnavailable)
    expect(store.entries.has(DECOY)).toBe(false)
  })

  // The two PINs never match (I3).
  it('is refused with the real PIN as the decoy PIN, or a PIN that is not six digits', async () => {
    await expect(turnOnDecoy('w_d', REAL, REAL)).rejects.toBeInstanceOf(PinsMustDiffer)
    await expect(turnOnDecoy('w_d', REAL, '1234')).rejects.toBeInstanceOf(InvalidPin)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(0)
  })
})

describe('changing and turning off the decoy', () => {
  beforeEach(() => withDecoy())

  it('moves the decoy to another wallet with the same PIN', async () => {
    await changeDecoyWallet('w_a', REAL)
    expect(pins()).toEqual(expect.objectContaining({ decoy: FAKE, decoyWallet: 'w_a' }))
    expect(heard).toBe(1)
  })

  it('changes the decoy PIN on the same wallet, never to the real PIN', async () => {
    await changeDecoyPin('135790', REAL)
    expect(pins()).toEqual(expect.objectContaining({ decoy: '135790', decoyWallet: 'w_d' }))
    await expect(changeDecoyPin(REAL, REAL)).rejects.toBeInstanceOf(PinsMustDiffer)
    expect(store.entries.get(DECOY)).toBe('135790')
    expect(heard).toBe(1)
  })

  it('turns the decoy off', async () => {
    await turnOffDecoy(REAL)
    expect(store.entries.has(DECOY)).toBe(false)
    expect(heard).toBe(1)
  })

  it('asks the real PIN for each change', async () => {
    const before = pins()
    await expect(changeDecoyWallet('w_a', FAKE)).rejects.toBeInstanceOf(RealPinNeeded)
    await expect(changeDecoyPin('135790', FAKE)).rejects.toBeInstanceOf(RealPinNeeded)
    await expect(turnOffDecoy(FAKE)).rejects.toBeInstanceOf(RealPinNeeded)
    expect(pins()).toEqual(before)
    expect(heard).toBe(0)
  })

  // The decoy session cannot change or turn off the decoy, whatever PIN it gives (I3, I4).
  it('refuses every change in the decoy session, even with the real PIN', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    const before = pins()
    await expect(changeDecoyWallet('w_a', REAL)).rejects.toBeInstanceOf(DecoySessionRefuses)
    await expect(changeDecoyPin('135790', REAL)).rejects.toBeInstanceOf(DecoySessionRefuses)
    await expect(turnOffDecoy(REAL)).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(pins()).toEqual(before)
    expect(heard).toBe(0)
  })

  it('refuses a change to a decoy that is not set', async () => {
    store.entries.delete(DECOY)
    await expect(changeDecoyWallet('w_a', REAL)).rejects.toBeInstanceOf(NoDecoyPin)
    await expect(changeDecoyPin('135790', REAL)).rejects.toBeInstanceOf(NoDecoyPin)
  })
})

describe('Change PIN in each session', () => {
  beforeEach(() => {
    withDecoy()
    store.entries.set(BIOMETRIC, REAL)
  })

  it('changes the real PIN in the full session, turning biometric unlock off as before', async () => {
    await changeSessionPin('135790')
    expect(pins()).toEqual({ real: '135790', decoy: FAKE, decoyWallet: 'w_d', biometric: undefined })
    expect(store.entries.has(MARK)).toBe(true)
  })

  // The full session cannot make the real PIN the decoy PIN, and refusing costs no biometric (I3).
  it('refuses the decoy PIN as the new real PIN before anything is touched', async () => {
    const before = pins()
    await expect(changeSessionPin(FAKE)).rejects.toBeInstanceOf(PinsMustDiffer)
    expect(pins()).toEqual(before)
  })

  // The decoy session's Change PIN changes the decoy PIN alone (I4).
  it('changes only the decoy PIN in the decoy session, never the real PIN or the biometric entry', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    await changeSessionPin('135790')
    expect(pins()).toEqual({ real: REAL, decoy: '135790', decoyWallet: 'w_d', biometric: REAL })
    expect(heard).toBe(1)
  })

  // A refusal there would say the real PIN was guessed. The change is still one counted attempt, and it
  // is announced as any change is, so nothing it sets off tells the real PIN apart (C2).
  it('answers the real PIN as done in the decoy session, writing only the count', async () => {
    setSession({ kind: 'decoy', wallet: 'w_d' })
    jest.mocked(Keychain.setGenericPassword).mockClear()
    await expect(changeSessionPin(REAL)).resolves.toBeUndefined()
    expect(pins()).toEqual({ real: REAL, decoy: FAKE, decoyWallet: 'w_d', biometric: REAL })
    const written = jest.mocked(Keychain.setGenericPassword).mock.calls.map(([, , options]) => options?.service)
    expect(written).toEqual([FAILURES])
    expect(heard).toBe(1)
  })

  it('refuses a PIN that is not six digits in either session', async () => {
    await expect(changeSessionPin('12a456')).rejects.toBeInstanceOf(InvalidPin)
    setSession({ kind: 'decoy', wallet: 'w_d' })
    await expect(changeSessionPin('12345')).rejects.toBeInstanceOf(InvalidPin)
    expect(pins()).toEqual({ real: REAL, decoy: FAKE, decoyWallet: 'w_d', biometric: REAL })
  })
})
