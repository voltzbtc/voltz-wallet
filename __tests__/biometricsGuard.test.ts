import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import NativeBiometric from '../specs/NativeVoltzBiometric'
import {
  BiometricsWaitNeeded,
  biometricOfferAfterUnlock,
  disableBiometricUnlock,
  enableBiometricUnlock,
  ensureMarkFromEntry,
  replacePin,
  unlockWithBiometrics,
} from '../src/wallet/biometrics'
import { verifyPin } from '../src/wallet/pin'
import { WAIT_MS, readWait, startWait } from '../src/wallet/securityWait'
import { readGuard } from '../src/wallet/wordsGuard'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The biometric entry and the mark, written and removed in the order that keeps the mark first, and
// written again only through an open security wait.

jest.mock('../specs/NativeVoltzBiometric', () => ({
  __esModule: true,
  default: { enroll: jest.fn(), reveal: jest.fn(), isEnrolled: jest.fn(), remove: jest.fn() },
}))

const device: { advance(ms: number): void } = jest.requireMock('../specs/NativeVoltzPrivacy').device
const PIN = 'com.voltz.wallet.pin'
const ENTRY = 'com.voltz.wallet.biometric.currentSet'
const LEGACY = 'com.voltz.wallet.biometric'
const MARK = 'com.voltz.wallet.guard.biometricOn'
const WAIT = 'com.voltz.wallet.guard.wait'
const prompt = { title: 'Confirm', cancel: 'Cancel' }

let store: KeychainStore

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore(new Map([[PIN, '123456']]))
  jest.mocked(Keychain.getSupportedBiometryType).mockResolvedValue(Keychain.BIOMETRY_TYPE.FACE_ID as never)
})

describe('the mark comes before the entry (W2)', () => {
  it('writes the mark, then the entry, the first time', async () => {
    await enableBiometricUnlock('123456', prompt)
    expect(store.entries.get(MARK)).toBe('1')
    expect(store.entries.get(ENTRY)).toBe('123456')
    const services = jest.mocked(Keychain.setGenericPassword).mock.calls.map(([, , o]) => o?.service)
    expect(services).toEqual([MARK, ENTRY])
  })

  it('writes no entry when the mark cannot be written', async () => {
    store.fail(MARK, 'set')
    await expect(enableBiometricUnlock('123456', prompt)).rejects.toThrow()
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('writes the mark from an entry before the prompt that may remove it', async () => {
    store.entries.set(ENTRY, '123456')
    store.unreadable.add(ENTRY)
    expect(await unlockWithBiometrics('Unlock', 'Cancel')).toBe(false)
    expect(store.entries.get(MARK)).toBe('1')
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('asks nothing and keeps the entry when the mark cannot be written', async () => {
    store.entries.set(ENTRY, '123456')
    store.fail(MARK, 'set')
    expect(await unlockWithBiometrics('Unlock', 'Cancel')).toBe(false)
    expect(store.prompts).toEqual([])
    expect(store.entries.get(ENTRY)).toBe('123456')
  })

  it('turning it off keeps the mark behind, and removes nothing when the mark cannot be written', async () => {
    store.entries.set(ENTRY, '123456')
    store.fail(MARK, 'set')
    await expect(disableBiometricUnlock()).rejects.toThrow()
    expect(store.entries.get(ENTRY)).toBe('123456')
    store.failing.clear()
    await disableBiometricUnlock()
    expect(store.entries.has(ENTRY)).toBe(false)
    expect(store.entries.get(MARK)).toBe('1')
  })

  it('an entry an earlier version wrote leaves the mark, and stays when the mark cannot be written', async () => {
    store.entries.set(LEGACY, '123456')
    store.fail(MARK, 'set')
    await expect(disableBiometricUnlock()).rejects.toThrow()
    expect(store.entries.get(LEGACY)).toBe('123456')
    store.failing.clear()
    await disableBiometricUnlock()
    expect(store.entries.has(LEGACY)).toBe(false)
    expect(store.entries.get(MARK)).toBe('1')
  })

  // The first boot of a version with the mark, on a phone whose only entry an earlier version wrote: the
  // words then wait for the guard, as for any install where biometric unlock was on.
  it('an entry an earlier version wrote, alone, writes the mark at the first read and stays', async () => {
    store.entries.set(LEGACY, '123456')
    await ensureMarkFromEntry()
    expect(store.entries.get(MARK)).toBe('1')
    expect(store.entries.get(LEGACY)).toBe('123456')
    expect(await readGuard()).toEqual({ kind: 'wait', wait: { phase: 'none', expired: false } })
  })
})

describe('turning it on again waits (W3)', () => {
  beforeEach(() => {
    store.entries.set(MARK, '1')
  })

  it.each([
    ['no wait', async () => undefined],
    [
      'a wait that runs',
      async () => {
        await startWait()
      },
    ],
    [
      'a wait whose window closed',
      async () => {
        await startWait()
        device.advance(2 * WAIT_MS)
      },
    ],
  ])('refuses with %s and writes nothing', async (_name, arrange) => {
    await arrange()
    await expect(enableBiometricUnlock('123456', prompt)).rejects.toBeInstanceOf(BiometricsWaitNeeded)
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('writes under an open window, and the write closes it', async () => {
    await startWait()
    device.advance(WAIT_MS)
    await enableBiometricUnlock('123456', prompt)
    expect(store.entries.get(ENTRY)).toBe('123456')
    expect(store.entries.has(WAIT)).toBe(false)
    expect(await readWait()).toEqual({ phase: 'none', expired: false })
  })

  it('writes nothing when the wait cannot be read', async () => {
    store.fail(WAIT, 'get')
    await expect(enableBiometricUnlock('123456', prompt)).rejects.toThrow()
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('writes nothing when the mark cannot be read', async () => {
    store.fail(MARK, 'get')
    await expect(enableBiometricUnlock('123456', prompt)).rejects.toThrow()
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('on Android too, where the write is the prompt', async () => {
    const original = Platform.OS
    Platform.OS = 'android'
    try {
      await expect(enableBiometricUnlock('123456', prompt)).rejects.toBeInstanceOf(BiometricsWaitNeeded)
      expect(NativeBiometric!.enroll).not.toHaveBeenCalled()
    } finally {
      Platform.OS = original
    }
  })
})

describe('the offer after an unlock (W7)', () => {
  it('offers nothing once biometric unlock has been on', async () => {
    store.entries.set(MARK, '1')
    expect(await biometricOfferAfterUnlock()).toBeNull()
  })

  it('offers nothing when the mark cannot be read', async () => {
    store.fail(MARK, 'get')
    expect(await biometricOfferAfterUnlock()).toBeNull()
  })

  it('still offers on an install where it never was', async () => {
    expect(await biometricOfferAfterUnlock()).toBe('face')
  })
})

// SetPin and ChangePin store a new PIN through changeSessionPin, which in the full session is replacePin,
// so a removal that fails is the keypad's failure to save, which is then true, and Try again repeats both.
describe('a new PIN takes the biometric copy of the old one away first', () => {
  beforeEach(() => {
    store.entries.set(MARK, '1')
    store.entries.set(ENTRY, '123456')
  })

  it('removes the entry, then stores the PIN', async () => {
    await replacePin('654321')
    expect(store.entries.has(ENTRY)).toBe(false)
    expect(await verifyPin('654321')).toBe(true)
    const resets = jest.mocked(Keychain.resetGenericPassword).mock.invocationCallOrder[0]
    const pinWrite = jest
      .mocked(Keychain.setGenericPassword)
      .mock.calls.findIndex(([, , options]) => options?.service === PIN)
    expect(resets).toBeLessThan(jest.mocked(Keychain.setGenericPassword).mock.invocationCallOrder[pinWrite])
  })

  it.each([
    ['the entry cannot be removed', ENTRY, 'reset'],
    ['the mark cannot be read', MARK, 'get'],
  ] as const)('changes nothing when %s', async (_name, service, op) => {
    store.fail(service, op)
    await expect(replacePin('654321')).rejects.toThrow()
    expect(await verifyPin('123456')).toBe(true)
    expect(store.entries.get(ENTRY)).toBe('123456')
    store.failing.clear()
    await replacePin('654321')
    expect(await verifyPin('654321')).toBe(true)
    expect(store.entries.has(ENTRY)).toBe(false)
  })

  it('is the only way the settings routes store a PIN', () => {
    const source: string = require('fs').readFileSync(
      require('path').join(__dirname, '../src/navigation/RootNavigator.tsx'),
      'utf8',
    )
    expect(source.match(/await changeSessionPin\(pin\)/g)).toHaveLength(2)
    expect(source).not.toMatch(/\breplacePin\b|\bsavePin\b|\bsaveDecoyPin\b|\bdisableBiometricUnlock\b/)
  })
})
