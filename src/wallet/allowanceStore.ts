import RNFS from 'react-native-fs'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, writeDurable } from './durableFile'

/**
 * What the device keeps of authorized charges for one wallet, one file per wallet. Its existence says
 * the feature was opened for the wallet on this device, which is what gates the warning before a
 * removal. Losing it costs a name and that warning, never money, so a torn file is written over rather
 * than set aside.
 *
 * `noteAllowanceIntroSeen` is the only writer and `forgetAllowanceStore`, called by a removal, the only
 * remover.
 */

const VERSION = 1

// The second account's own folder (ALLOWANCE_STORAGE_DIR in spark.ts), so erasing every wallet takes
// these files along with the account's storage.
const DIR = `${RNFS.DocumentDirectoryPath}/spark-allowance`

// Fields a later version adds sit beside these and survive a write by this one.
type Stored = { version: number; walletId: string; introSeenAt: number | null }

const isStored = (value: unknown): boolean => {
  const v = value as Partial<Stored> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    v.version === VERSION &&
    typeof v.walletId === 'string' &&
    (v.introSeenAt === null || (typeof v.introSeenAt === 'number' && Number.isFinite(v.introSeenAt)))
  )
}

const pathOf = (walletId: string): string => `${DIR}/allowance-store-${encodeURIComponent(walletId)}.json`

const serial = serialQueue()

export type AllowanceStoreState = 'absent' | 'present' | 'unreadable'

/**
 * Whether the wallet has a record on this device. Never rejects: a torn file, a read the platform
 * refused and a record of another wallet all answer `unreadable`, which the removal warning treats as
 * present, since none of them proves the feature was never opened.
 */
export function allowanceStoreState(walletId: string): Promise<AllowanceStoreState> {
  return serial(async () => {
    try {
      const stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
      if (stored === null) {
        return 'absent'
      }
      return stored.walletId === walletId ? 'present' : 'unreadable'
    } catch {
      return 'unreadable'
    }
  })
}

/**
 * Records that the person read the feature's introduction for the wallet, which also creates the record.
 * Rejects when the read is refused by the platform, since what it could not read is never written over,
 * and when the write fails.
 */
export function noteAllowanceIntroSeen(walletId: string): Promise<void> {
  return serial(async () => {
    let kept: Record<string, unknown> = {}
    try {
      const stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
      if (stored?.walletId === walletId) {
        kept = stored
      }
    } catch (cause) {
      if (!isUnreadableFile(cause)) {
        throw cause
      }
    }
    await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
    const stored: Stored = { ...kept, version: VERSION, walletId, introSeenAt: Date.now() }
    await writeDurable(pathOf(walletId), JSON.stringify(stored), isStored, 'replace')
  })
}

/** Removes the wallet's record, for a removal of the wallet. */
export function forgetAllowanceStore(walletId: string): Promise<void> {
  return serial(async () => {
    // No folder is no record ever written, and a directory that is not there cannot be synced.
    if (!(await RNFS.exists(DIR))) {
      return
    }
    await removeDurable(pathOf(walletId))
  })
}
