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
 * platform refuses the read or the draw cannot be written, and the registration is then a v5. A reset
 * that lands between the draw and the signature costs nothing, since this registration signs the epoch
 * it drew and the next one draws again and signs later.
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

/**
 * The epoch on file, for the line under Notifications and nothing that signs: null when the file is
 * absent or does not parse. It never draws, so a read outside the registration turn cannot start an epoch
 * a registration did not sign. Throws when the platform refuses the read.
 */
export function epochOnFile(): Promise<string | null> {
  return readEpoch()
}

// The epoch file is still there after a reset asked for its delete. A retire that queued no forget stops
// with this, since going on would leave the wallet counted at the gateway for as long as the token lives.
export class PushResetFailed extends Error {
  constructor(readonly reason: unknown) {
    super('the notification epoch could not be deleted')
    this.name = 'PushResetFailed'
  }
}

/**
 * Deletes the epoch, so the next registration draws a new one and every wallet that has not registered
 * in it stops counting at the gateway. Run by a retire that ends with no forget queued (webhookSecret.ts)
 * and by Forgot PIN, never inside the registration turn. Throws PushResetFailed when the file stays.
 */
export async function resetEpoch(): Promise<void> {
  try {
    if (await RNFS.exists(FILE)) {
      await RNFS.unlink(FILE)
    }
  } catch (error) {
    throw new PushResetFailed(error)
  }
}

// The install's v6 mark: a Keychain entry written before the first v6 is signed and deleted by nothing,
// Forgot PIN included. Its absence proves no registration of this phone was ever a v6, which is what a
// decoy PIN saved with no push token rests on (docs/decoy-pin.md). Kept on this device only and never
// synchronized, as the decoy PIN is; a service of its own, sharing no prefix with one a reader lists.
const MARK_SERVICE = 'com.voltz.wallet.pushv6'

let markHeld = false

/**
 * Writes the mark unless it is already there. An entry the read finds is remembered for the process, and
 * only the Keychain's answer that there is none writes it. Throws when the read throws or the write
 * fails, and the registration is then a v5, since a v6 signed without the mark would let a later decoy
 * save believe no wallet of this phone counts at the gateway. A read that throws never reaches the write:
 * on iOS the write deletes the item before adding it, so an add that then fails would lose the mark.
 */
export async function keepV6Mark(): Promise<void> {
  if (markHeld) {
    return
  }
  const held = await Keychain.getGenericPassword({ service: MARK_SERVICE })
  if (!held) {
    await Keychain.setGenericPassword('pushv6', 'v6', {
      service: MARK_SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  }
  markHeld = true
}

/**
 * Whether the mark stands, for a decoy save that got no push token (pushToken.ts). False only when the
 * Keychain finds no entry; rejects when the read is refused, which the save takes as a mark, never as
 * none.
 */
export async function v6MarkStands(): Promise<boolean> {
  if (markHeld) {
    return true
  }
  return (await Keychain.getGenericPassword({ service: MARK_SERVICE })) !== false
}

// A fresh process for a test.
export function __forgetV6MarkReadForTests(): void {
  markHeld = false
}
