import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import {
  NotThePin,
  biometricOfferAfterUnlock,
  disableBiometricUnlock,
  enableBiometricUnlock,
  lockBiometricsAllowed,
  unlockWithBiometrics,
} from '../src/wallet/biometrics'
import { DecoySessionRefuses, setSession } from '../src/wallet/session'

// While a decoy PIN exists the lock offers no biometric, since the biometric opens the full session (I5,
// at the logic). The entry itself stays for street protection and the words guard, and the decoy session
// can neither turn it on nor off.

const PIN = 'com.voltz.wallet.pin'
const DECOY = 'com.voltz.wallet.pin.decoy'
const BIOMETRIC = 'com.voltz.wallet.biometric.currentSet'
const OFFERED = `${RNFS.DocumentDirectoryPath}/biometric-offer.json`
const REAL = '123456'
const FAKE = '246810'

let store: KeychainStore

const withDecoy = (): void => {
  store.entries.set(DECOY, FAKE)
  store.usernames.set(DECOY, 'w_d')
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  store.entries.set(PIN, REAL)
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(Keychain.BIOMETRY_TYPE.FACE_ID as never)
})

afterEach(() => setSession({ kind: 'full' }))

describe('the biometric at the lock', () => {
  it('is offered while biometric unlock is on and no decoy PIN exists', async () => {
    store.entries.set(BIOMETRIC, REAL)
    expect(await lockBiometricsAllowed()).toBe(true)
  })

  it('is not offered with biometric unlock off', async () => {
    expect(await lockBiometricsAllowed()).toBe(false)
  })

  it('is not offered while a decoy PIN exists, though the entry stays', async () => {
    store.entries.set(BIOMETRIC, REAL)
    withDecoy()
    expect(await lockBiometricsAllowed()).toBe(false)
    expect(store.entries.get(BIOMETRIC)).toBe(REAL)
  })

  it('is not offered when the decoy cannot be read, which counts as a decoy', async () => {
    store.entries.set(BIOMETRIC, REAL)
    store.fail(DECOY, 'get')
    expect(await lockBiometricsAllowed()).toBe(false)
  })

  it('is not offered when the entry cannot be read', async () => {
    store.fail(BIOMETRIC, 'has')
    expect(await lockBiometricsAllowed()).toBe(false)
  })
})

describe('the offer after a keypad unlock', () => {
  it('is made on a device never offered, with no decoy', async () => {
    expect(await biometricOfferAfterUnlock()).toBe('face')
  })

  it('is not made while a decoy PIN exists, and is not spent', async () => {
    withDecoy()
    expect(await biometricOfferAfterUnlock()).toBeNull()
    expect(await RNFS.exists(OFFERED)).toBe(false)
  })

  it('is not made when the decoy cannot be read', async () => {
    store.fail(DECOY, 'get')
    expect(await biometricOfferAfterUnlock()).toBeNull()
    expect(await RNFS.exists(OFFERED)).toBe(false)
  })
})

describe('turning biometric unlock on and off', () => {
  it('takes the real PIN', async () => {
    await enableBiometricUnlock(REAL)
    expect(store.entries.get(BIOMETRIC)).toBe(REAL)
  })

  // A copy of the decoy PIN would never verify, and turning biometric unlock on stays the real PIN's act.
  it('refuses any PIN but the real one, the decoy PIN included', async () => {
    withDecoy()
    await expect(enableBiometricUnlock(FAKE)).rejects.toBeInstanceOf(NotThePin)
    await expect(enableBiometricUnlock('000000')).rejects.toBeInstanceOf(NotThePin)
    expect(store.entries.has(BIOMETRIC)).toBe(false)
  })

  // The decoy session reaches neither the real PIN nor its biometric copy (I4).
  it('is refused both ways in the decoy session, with the real PIN given', async () => {
    withDecoy()
    setSession({ kind: 'decoy', wallet: 'w_d' })
    await expect(enableBiometricUnlock(REAL)).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(store.entries.has(BIOMETRIC)).toBe(false)
    store.entries.set(BIOMETRIC, REAL)
    await expect(disableBiometricUnlock()).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(store.entries.get(BIOMETRIC)).toBe(REAL)
  })

  // Street protection and the words guard confirm with it inside the decoy session as anywhere.
  it('still releases the entry for a confirmation inside the decoy session', async () => {
    withDecoy()
    store.entries.set(BIOMETRIC, REAL)
    setSession({ kind: 'decoy', wallet: 'w_d' })
    expect(await unlockWithBiometrics('Confirm', 'Cancel')).toBe(true)
  })
})
