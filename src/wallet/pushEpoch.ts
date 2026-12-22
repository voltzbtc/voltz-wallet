import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import { secureBytes, toHex } from './secureRandom'

// The install's epoch and its v6 mark, this module their one reader and writer
// (docs/push-notifications.md, Every wallet).
//
// The epoch is a random value a v6 registration carries. The gateway counts a wallet as one of the
// phone's only while a registration of it in the phone's current epoch is alive, so a new epoch leaves
// out every wallet that has not registered again. It lives in a file and never in the Keychain: iOS keeps
// Keychain items past an uninstall, and a new install has to start a new epoch. The folder is out of
// iCloud backups, and Android backs nothing up (allowBackup false).

const DIR = `${RNFS.DocumentDirectoryPath}/push-epoch`
const FILE = `${DIR}/epoch`

const EPOCH_BYTES = 16
const EPOCH = /^[0-9a-f]{32}$/

async function readEpoch(): Promise<string | null> {
  if (!(await RNFS.exists(FILE))) {
    return null
  }
  const held = (await RNFS.readFile(FILE, 'utf8')).trim()
  return EPOCH.test(held) ? held : null
}

/**
 * The epoch a v6 signs, drawn and written first when the file is absent or does not parse. Called only
 * inside the registration turn (pushTurn.ts), so two registrations never draw two epochs. Throws when the
 * platform refuses the read or the draw cannot be written, and the registration is then a v5.
 */
export async function epochForRegistration(): Promise<string> {
  const held = await readEpoch()
  if (held) {
    return held
  }
  const epoch = toHex(secureBytes(EPOCH_BYTES, 'a notification epoch'))
  await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
  await RNFS.writeFile(FILE, epoch, 'utf8')
  return epoch
}

// The install's v6 mark: a Keychain entry written before the first v6 is signed and deleted by nothing,
// Forgot PIN included. Its absence proves no registration of this phone was ever a v6, which is what a
// decoy PIN saved with no push token rests on (docs/decoy-pin.md). Kept on this device only and never
// synchronized, as the decoy PIN is; a service of its own, sharing no prefix with one a reader lists.
const MARK_SERVICE = 'com.voltz.wallet.pushv6'

let markHeld = false

/**
 * Writes the mark unless it is already there. An entry the read finds is remembered for the process; any
 * other answer, a read that throws included, writes it. Throws when the write fails, and the
 * registration is then a v5, since a v6 signed without the mark would let a later decoy save believe no
 * wallet of this phone counts at the gateway.
 */
export async function keepV6Mark(): Promise<void> {
  if (markHeld) {
    return
  }
  const held = await Keychain.getGenericPassword({ service: MARK_SERVICE }).catch(() => false as const)
  if (!held) {
    await Keychain.setGenericPassword('pushv6', 'v6', {
      service: MARK_SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  }
  markHeld = true
}

// A fresh process for a test.
export function __forgetV6MarkReadForTests(): void {
  markHeld = false
}
