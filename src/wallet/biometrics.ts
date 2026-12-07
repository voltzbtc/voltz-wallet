import { Platform } from 'react-native'
import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import NativeBiometric from '../../specs/NativeVoltzBiometric'
import { hasDecoyPin, savePin, verifyPin } from './pin'
import { refuseInDecoy } from './session'
import { asOwnActivity } from './relock'
import { endWait, hasMark, noteBiometricsOn, readWait } from './securityWait'

// Biometric unlock stores a copy of the app PIN that only a biometric releases; on success the
// released PIN is verified against the canonical one. The PIN is gated rather than the seed because
// the SDK reads the seed on every balance refresh, which would pop biometrics each time. The PIN
// keypad remains as the fallback.
//
// The PIN exists so that a phone that is unlocked, or whose passcode someone knows, does not open the
// wallet, so nothing that the device's own passcode can do may release the copy:
// - iOS keeps it in the Keychain behind BiometryCurrentSet, which a face or finger enrolled after it
//   (and enrolling needs only the passcode) does not open.
// - Android keeps it under a key of the app's own module (specs/NativeVoltzBiometric.ts) that opens
//   for one operation at a time after a strong biometric on the prompt, never in a window after the
//   lock screen's unlock, and that a new enrollment invalidates. react-native-keychain cannot make such
//   a key.
const SERVICE = 'com.voltz.wallet.biometric.currentSet'

// The entry every version before this wrote: BiometryAny on iOS, and on Android a key that opened for
// five seconds after any unlock of the phone. It is never read again, only removed, and a wallet that
// had it is offered biometric unlock again after its next keypad unlock.
const LEGACY_SERVICE = 'com.voltz.wallet.biometric'

const android = (): boolean => Platform.OS === 'android'

export type BiometryKind = 'face' | 'fingerprint' | null

// Collapses the platform biometry enum into what the UI needs for icon and label. Face auth
// maps to 'face', everything else (Touch ID, fingerprint, iris) to 'fingerprint'. null
// means no biometric hardware or enrollment, and on Android no module to keep the entry.
export async function getBiometryKind(): Promise<BiometryKind> {
  if (android() && !NativeBiometric) {
    return null
  }
  const type = await Keychain.getSupportedBiometryType()
  if (type === null) {
    return null
  }
  if (type === Keychain.BIOMETRY_TYPE.FACE_ID || type === Keychain.BIOMETRY_TYPE.FACE) {
    return 'face'
  }
  return 'fingerprint'
}

// Existence check only; does not trigger a biometric prompt.
export async function isBiometricUnlockEnabled(): Promise<boolean> {
  if (android()) {
    return NativeBiometric ? NativeBiometric.isEnrolled() : false
  }
  return Keychain.hasGenericPassword({ service: SERVICE })
}

// Whether the lock may offer the biometric. Never while a decoy PIN exists: the biometric opens the full
// session, and whoever is made to unlock the phone with a face or finger would open it. The entry itself
// stays, since street protection and the words guard confirm with it inside an open session. Any read
// that fails answers false, and the keypad stays.
export async function lockBiometricsAllowed(): Promise<boolean> {
  try {
    const [enabled, decoy] = await Promise.all([isBiometricUnlockEnabled(), hasDecoyPin()])
    return enabled && !decoy
  } catch {
    return false
  }
}

// The PIN the entry copies has to be the real one, which is what a released copy is checked against.
export class NotThePin extends Error {
  constructor() {
    super('biometric unlock takes the real PIN only')
    this.name = 'NotThePin'
  }
}

// Biometric unlock was on before, so turning it on again waits for the security wait to run: whoever
// holds the phone with its passcode can enrol a face of their own, which leaves the entry unreadable,
// and the PIN alone must not let them make that face the app's.
export class BiometricsWaitNeeded extends Error {
  constructor() {
    super('biometric unlock was on before; the security wait has not run')
    this.name = 'BiometricsWaitNeeded'
  }
}

// On Android the write itself raises the system prompt, since the entry's key works only for an
// operation a strong biometric authorized, so a cancelled prompt rejects and nothing is stored. The
// prompt's wording comes from the caller, which Android needs. iOS stores without asking.
//
// The first time, the mark goes down before the entry, so an entry never exists without it. Every time
// after, the entry is written only while the security wait is open, read here at the write, and the
// write closes it. Any read that fails rejects with nothing written.
export async function enableBiometricUnlock(
  pin: string,
  prompt?: { title: string; cancel: string },
): Promise<void> {
  refuseInDecoy('turning biometric unlock on')
  if (!(await verifyPin(pin))) {
    throw new NotThePin()
  }
  await retireLegacyEntry()
  const again = await hasMark()
  if (again) {
    if ((await readWait()).phase !== 'open') {
      throw new BiometricsWaitNeeded()
    }
  } else {
    await noteBiometricsOn()
  }
  await writeEntry(pin, prompt)
  if (again) {
    await endWait()
  }
}

async function writeEntry(pin: string, prompt?: { title: string; cancel: string }): Promise<void> {
  if (android()) {
    if (!NativeBiometric || !prompt) {
      throw new Error('biometric unlock unavailable')
    }
    const native = NativeBiometric
    // The prompt is the app's own, so a trip that begins under it on Android raises no cover and is
    // timed against ten minutes instead of two.
    await asOwnActivity(() => native.enroll(pin, prompt.title, prompt.cancel))
    return
  }
  await asOwnActivity(() =>
    Keychain.setGenericPassword('pin', pin, {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      // CURRENT_SET, so a face or finger enrolled later with the passcode does not release the PIN.
      // Such an enrollment leaves the entry unreadable, which unlockWithBiometrics clears.
      accessControl: Keychain.ACCESS_CONTROL.BIOMETRY_CURRENT_SET,
      ...(prompt && { authenticationPrompt: prompt }),
    }),
  )
}

// The mark is made sure of first, so an entry taken away always leaves the guard behind it. Refused in the
// decoy session, whose Change PIN never reaches the real PIN or this entry.
export async function disableBiometricUnlock(): Promise<void> {
  refuseInDecoy('turning biometric unlock off')
  await retireLegacyEntry()
  await ensureMarkFromEntry()
  if (android()) {
    await NativeBiometric?.remove()
    return
  }
  await Keychain.resetGenericPassword({ service: SERVICE })
}

// A new PIN, set or changed in the settings. The biometric entry holds a copy of the old one, so it goes
// first: a removal that fails leaves the old PIN and the entry as they were, and the keypad's word that
// the PIN was not saved is then true. Turning biometric unlock on again goes through the security wait.
export async function replacePin(pin: string): Promise<void> {
  await disableBiometricUnlock()
  await savePin(pin)
}

// Whether biometric unlock has been on in this install, which is when turning it off or changing the PIN
// costs a security wait to turn it on again. An entry without the mark writes the mark, as every reader
// of the guard does.
export async function biometricsWasOn(): Promise<boolean> {
  await ensureMarkFromEntry()
  return hasMark()
}

// Whether an entry from an earlier version was there, which this removes. That entry means biometric
// unlock was on, so the mark is written before it goes, and a mark that cannot be written removes
// nothing.
async function retireLegacyEntry(): Promise<boolean> {
  if (!(await Keychain.hasGenericPassword({ service: LEGACY_SERVICE }))) {
    return false
  }
  await noteBiometricsOn()
  await Keychain.resetGenericPassword({ service: LEGACY_SERVICE })
  return true
}

// Writes the mark when an entry, current or from an earlier version, is on the device and the mark is
// not, as on the first boot of a version that has the mark. Rejects when any read or the write fails.
export async function ensureMarkFromEntry(): Promise<void> {
  if (await hasMark()) {
    return
  }
  const legacy = await Keychain.hasGenericPassword({ service: LEGACY_SERVICE })
  if (legacy || (await isBiometricUnlockEnabled())) {
    await noteBiometricsOn()
  }
}

// Re-verifying the released PIN guards against a stale copy left by a PIN change.
// Cancel or failure resolves to false rather than throwing. The mark is made sure of before the prompt,
// since an entry found unreadable is removed on the way; a mark that cannot be made asks nothing.
export async function unlockWithBiometrics(prompt: string, cancel?: string): Promise<boolean> {
  try {
    await ensureMarkFromEntry()
    // The prompt over the lock is the app's own, so a pause under it is timed against ten minutes
    // instead of two, and one answered within that does not lock again under the unlock it is
    // completing.
    const pin = await asOwnActivity(() => releasePin(prompt, cancel))
    return pin !== null && (await verifyPin(pin))
  } catch {
    return false
  }
}

async function releasePin(prompt: string, cancel?: string): Promise<string | null> {
  if (android()) {
    // An entry whose key a new enrollment invalidated rejects, and the module has removed it.
    return NativeBiometric && cancel ? NativeBiometric.reveal(prompt, cancel) : null
  }
  const creds = await Keychain.getGenericPassword({
    service: SERVICE,
    authenticationPrompt: cancel ? { title: prompt, cancel } : { title: prompt },
  })
  if (creds === false) {
    // An entry that is gone, or that a change to the enrolled biometrics made unreadable. Removing it
    // turns the switch off rather than leave a prompt that can never answer.
    await Keychain.resetGenericPassword({ service: SERVICE })
    return null
  }
  return creds.password
}

// A throwaway entry behind the device's own lock, written and read to raise the system's check.
const OWNER_CHECK = 'com.voltz.wallet.ownerCheck'

// Whether the person holding the phone passes the device's own lock, for an action the app's PIN cannot
// guard because the PIN is what was forgotten. The prompt is the system's. A cancel and a failure both
// answer false, and nothing retries by itself. A device with no lock answers true, as there is nothing
// to ask, while a read of that which fails says nothing about the lock, so it answers false. Android
// below 11 reports no lock whatever is set (DeviceAvailability.isDevicePasscodeAvailable in
// react-native-keychain), so it takes the first path.
export async function passesDeviceCheck(prompt: { title: string; cancel: string }): Promise<boolean> {
  const lockSet = await Keychain.isPasscodeAuthAvailable().catch(() => null)
  if (lockSet !== true) {
    return lockSet === false
  }
  try {
    // The device's own lock screen is the app's prompt here, which Android shows as an activity.
    const read = await asOwnActivity(async () => {
      await Keychain.setGenericPassword('check', 'check', {
        service: OWNER_CHECK,
        accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        accessControl: Keychain.ACCESS_CONTROL.DEVICE_PASSCODE,
        authenticationPrompt: prompt,
      })
      return Keychain.getGenericPassword({
        service: OWNER_CHECK,
        accessControl: Keychain.ACCESS_CONTROL.DEVICE_PASSCODE,
        authenticationPrompt: prompt,
      })
    })
    return read !== false
  } catch {
    return false
  } finally {
    await Keychain.resetGenericPassword({ service: OWNER_CHECK }).catch(() => undefined)
  }
}

// Whether this device was offered biometric unlock. A plain file, since it is no secret, written as
// the offer shows rather than when it is answered, so closing the app on the offer still counts as
// the one time.
const OFFERED = `${RNFS.DocumentDirectoryPath}/biometric-offer.json`

export async function markBiometricOffered(): Promise<void> {
  await RNFS.writeFile(OFFERED, JSON.stringify({ offered: true }), 'utf8')
}

// What to offer after a keypad unlock, which is how an install whose PIN came before the offer meets
// it: null once offered on this device, while biometric unlock is on, once it has ever been on (turning
// it on again goes through the security wait, from the PIN settings), without enrolled biometry, or while
// a decoy PIN exists, whose lock offers no biometric. The offer is marked as made before it is returned,
// and any failure answers null, so the unlock never waits on more than these reads.
export async function biometricOfferAfterUnlock(): Promise<NonNullable<BiometryKind> | null> {
  try {
    if (await hasDecoyPin()) {
      return null
    }
    await retireLegacyEntry()
    if ((await hasMark()) || (await RNFS.exists(OFFERED)) || (await isBiometricUnlockEnabled())) {
      return null
    }
    const kind = await getBiometryKind()
    if (!kind) {
      return null
    }
    await markBiometricOffered()
    return kind
  } catch {
    return null
  }
}
