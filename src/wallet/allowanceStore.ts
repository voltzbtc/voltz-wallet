import RNFS from 'react-native-fs'
import type { AllowanceStatus, AllowanceView } from './allowance'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, writeDurable } from './durableFile'

/**
 * What the device keeps of authorized charges for one wallet, one file per wallet. Its existence says
 * the feature was opened for the wallet on this device, which is what gates the warning before a
 * removal. Losing it costs a name and that warning, never money, so a torn file is written over rather
 * than set aside; a read the platform refused is never written over.
 *
 * The writers are `noteAllowanceIntroSeen`, `setAllowanceName`, `noteSpentSeen`, `noteGrantedList`,
 * `noteReceivedList` and `noteAllowanceSynced`, all through `update`, and `forgetAllowanceStore`, called by a removal, is the
 * only remover.
 */

const VERSION = 1

// The second account's own folder (ALLOWANCE_STORAGE_DIR in spark.ts), so erasing every wallet takes
// these files along with the account's storage.
const DIR = `${RNFS.DocumentDirectoryPath}/spark-allowance`

// Amounts are kept as decimal strings, since JSON has no bigint and a number loses precision past 2^53.
// createdAt is absent from a view written before it was kept, which stays readable without it.
type StoredView = Omit<AllowanceView, 'maxPerPayment' | 'maxTotal' | 'spentAmount' | 'expiryTime' | 'createdAt'> & {
  maxPerPayment: string | null
  maxTotal: string | null
  spentAmount: string
  expiryTime: string
  createdAt?: string
}

// Fields a later version adds sit beside these and survive a write by this one. The fields after
// introSeenAt are absent from a record written before they existed.
type Stored = {
  version: number
  walletId: string
  introSeenAt: number | null
  names?: Record<string, string>
  spentSeen?: Record<string, string>
  granted?: { readAt: number; allowances: StoredView[] } | null
  received?: { readAt: number; allowances: StoredView[] } | null
  syncedAt?: number | null
}

const STATUSES: readonly AllowanceStatus[] = ['active', 'exhausted', 'expired', 'revoked']

const isTime = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v)
const isAmount = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isMapOf = (v: unknown, valid: (entry: unknown) => boolean): boolean =>
  isObject(v) && Object.values(v).every(valid)

const isStoredView = (value: unknown): boolean => {
  if (!isObject(value)) {
    return false
  }
  const v = value as Partial<Record<keyof StoredView, unknown>>
  return (
    typeof v.id === 'string' &&
    typeof v.ownerAddress === 'string' &&
    typeof v.spenderAddress === 'string' &&
    typeof v.tokenIdentifier === 'string' &&
    (v.maxPerPayment === null || isAmount(v.maxPerPayment)) &&
    (v.maxTotal === null || isAmount(v.maxTotal)) &&
    isAmount(v.spentAmount) &&
    isAmount(v.expiryTime) &&
    (v.createdAt === undefined || isAmount(v.createdAt)) &&
    STATUSES.includes(v.status as AllowanceStatus)
  )
}

const isStoredList = (v: unknown): boolean =>
  v === null || (isObject(v) && isTime(v.readAt) && Array.isArray(v.allowances) && v.allowances.every(isStoredView))

const isStored = (value: unknown): boolean => {
  const v = value as Partial<Record<keyof Stored, unknown>> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    v.version === VERSION &&
    typeof v.walletId === 'string' &&
    (v.introSeenAt === null || isTime(v.introSeenAt)) &&
    (v.names === undefined || isMapOf(v.names, name => typeof name === 'string')) &&
    (v.spentSeen === undefined || isMapOf(v.spentSeen, isAmount)) &&
    (v.granted === undefined || isStoredList(v.granted)) &&
    (v.received === undefined || isStoredList(v.received)) &&
    (v.syncedAt === undefined || v.syncedAt === null || isTime(v.syncedAt))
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
  return readAllowanceStore(walletId).then(read => read.kind)
}

export type AllowanceRecord = {
  // When the person confirmed the introduction (T1), null when the record exists without it.
  introSeenAt: number | null
  // The name the person gave each allowance, by its id, on either side.
  names: ReadonlyMap<string, string>
  // The operator's spentAmount last seen on this device, by allowance id, for usageNotices.
  spentSeen: ReadonlyMap<string, bigint>
  // The last complete list of allowances this wallet granted, and when its read started.
  granted: { readAt: number; allowances: AllowanceView[] } | null
  // The last complete list of allowances granted to this wallet, and when its read started.
  received: { readAt: number; allowances: AllowanceView[] } | null
  // When account 2 first reached Synced on this device; null means its folder may still read zero.
  syncedAt: number | null
}

export type AllowanceStoreRead =
  | { kind: 'absent' }
  | { kind: 'unreadable' }
  | { kind: 'present'; record: AllowanceRecord }

const viewOf = ({ createdAt, ...v }: StoredView): AllowanceView => ({
  ...v,
  maxPerPayment: v.maxPerPayment === null ? null : BigInt(v.maxPerPayment),
  maxTotal: v.maxTotal === null ? null : BigInt(v.maxTotal),
  spentAmount: BigInt(v.spentAmount),
  expiryTime: BigInt(v.expiryTime),
  ...(createdAt === undefined ? {} : { createdAt: BigInt(createdAt) }),
})

const storedViewOf = (v: AllowanceView): StoredView => ({
  id: v.id,
  ownerAddress: v.ownerAddress,
  spenderAddress: v.spenderAddress,
  tokenIdentifier: v.tokenIdentifier,
  maxPerPayment: v.maxPerPayment === null ? null : v.maxPerPayment.toString(),
  maxTotal: v.maxTotal === null ? null : v.maxTotal.toString(),
  spentAmount: v.spentAmount.toString(),
  expiryTime: v.expiryTime.toString(),
  createdAt: v.createdAt?.toString(),
  status: v.status,
})

const listOf = (
  list: { readAt: number; allowances: StoredView[] } | null | undefined,
): { readAt: number; allowances: AllowanceView[] } | null =>
  list === undefined || list === null ? null : { readAt: list.readAt, allowances: list.allowances.map(viewOf) }

const recordOf = (stored: Stored): AllowanceRecord => ({
  introSeenAt: stored.introSeenAt,
  names: new Map(Object.entries(stored.names ?? {})),
  spentSeen: new Map(Object.entries(stored.spentSeen ?? {}).map(([id, amount]) => [id, BigInt(amount)])),
  granted: listOf(stored.granted),
  received: listOf(stored.received),
  syncedAt: stored.syncedAt ?? null,
})

/**
 * The wallet's record on this device. Never rejects: a torn file, a read the platform refused and a
 * record of another wallet all answer `unreadable`, which a screen treats as no names and no stored
 * list, and the removal warning as present.
 */
export function readAllowanceStore(walletId: string): Promise<AllowanceStoreRead> {
  return serial(async () => {
    try {
      const stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
      if (stored === null) {
        return { kind: 'absent' }
      }
      return stored.walletId === walletId ? { kind: 'present', record: recordOf(stored) } : { kind: 'unreadable' }
    } catch {
      return { kind: 'unreadable' }
    }
  })
}

// The one write path. Rejects when the read is refused by the platform, since what it could not read
// is never written over, and when the write fails. A torn record, or one of another wallet, starts
// fresh. `change` answering null writes nothing.
function update(walletId: string, change: (stored: Stored) => Stored | null): Promise<void> {
  return serial(async () => {
    let kept: Stored = { version: VERSION, walletId, introSeenAt: null }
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
    const next = change(kept)
    if (next === null) {
      return
    }
    await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
    const stored: Stored = { ...next, version: VERSION, walletId }
    await writeDurable(pathOf(walletId), JSON.stringify(stored), isStored, 'replace')
  })
}

/**
 * Records that the person read the feature's introduction for the wallet, which also creates the record.
 * Rejects when the read is refused by the platform and when the write fails.
 */
export function noteAllowanceIntroSeen(walletId: string): Promise<void> {
  return update(walletId, stored => ({ ...stored, introSeenAt: Date.now() }))
}

/**
 * Names an allowance on this device. The name is trimmed, and an empty one removes the name, so the
 * screen falls back to the short address. Rejects as noteAllowanceIntroSeen does.
 */
export function setAllowanceName(walletId: string, allowanceId: string, name: string): Promise<void> {
  const trimmed = name.trim()
  return update(walletId, stored => {
    const names = new Map(Object.entries(stored.names ?? {}))
    if (trimmed === '') {
      names.delete(allowanceId)
    } else {
      names.set(allowanceId, trimmed)
    }
    return { ...stored, names: Object.fromEntries(names) }
  })
}

/**
 * Records the operator's spentAmount of each allowance in `list` as seen, so the next usageNotices
 * compares against it. Allowances missing from `list` keep what was last seen of them. Rejects as
 * noteAllowanceIntroSeen does.
 */
export function noteSpentSeen(
  walletId: string,
  list: readonly Pick<AllowanceView, 'id' | 'spentAmount'>[],
): Promise<void> {
  return update(walletId, stored => {
    const seen = new Map(Object.entries(stored.spentSeen ?? {}))
    for (const view of list) {
      seen.set(view.id, view.spentAmount.toString())
    }
    return { ...stored, spentSeen: Object.fromEntries(seen) }
  })
}

/**
 * Keeps `list` as the last granted list, read at `readAt`, for the screen to show when a later read
 * fails. A list that is not complete is never kept, since showing it later would hide an allowance, so
 * it resolves without writing. Rejects as noteAllowanceIntroSeen does.
 */
export function noteGrantedList(
  walletId: string,
  list: { allowances: readonly AllowanceView[]; complete: boolean },
  readAt: number,
): Promise<void> {
  if (!list.complete) {
    return Promise.resolve()
  }
  const granted = { readAt, allowances: list.allowances.map(storedViewOf) }
  return update(walletId, stored => ({ ...stored, granted }))
}

/**
 * Keeps `list` as the last list of allowances granted to this wallet, read at `readAt`, for the received
 * tab to show when a later read fails. As with noteGrantedList, a list that is not complete is never
 * kept and resolves without writing. Rejects as noteAllowanceIntroSeen does.
 */
export function noteReceivedList(
  walletId: string,
  list: { allowances: readonly AllowanceView[]; complete: boolean },
  readAt: number,
): Promise<void> {
  if (!list.complete) {
    return Promise.resolve()
  }
  const received = { readAt, allowances: list.allowances.map(storedViewOf) }
  return update(walletId, stored => ({ ...stored, received }))
}

/**
 * Records that account 2 reached Synced on this device. Only the first is kept, since what the card
 * needs is whether its folder ever synced here (a folder that never did reads zero), so a later call
 * writes nothing. Rejects as noteAllowanceIntroSeen does.
 */
export function noteAllowanceSynced(walletId: string, at: number = Date.now()): Promise<void> {
  return update(walletId, stored =>
    stored.syncedAt !== undefined && stored.syncedAt !== null ? null : { ...stored, syncedAt: at },
  )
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
