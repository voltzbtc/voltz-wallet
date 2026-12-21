import RNFS from 'react-native-fs'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, setAside, writeDurable } from './durableFile'
import { isContactSort, type ContactSort } from './contactBook'
import { contactKey } from './history'

/**
 * What the app keeps about a contact beyond the SDK's record, which holds only an id, a name and one
 * payment identifier: the contact's Spark address, the favourites with their order, and the order the
 * list is sorted in. One file per
 * wallet, keyed by the wallet the contacts belong to, and this module is its only writer.
 *
 * It goes through durableFile because a write torn halfway could leave a Spark address that reads as
 * another one, and that address is where a token send goes. A file that does not read whole is set aside,
 * bytes kept, and the wallet starts again with none: losing an address costs a paste, never a payment. A
 * read the platform refuses says nothing about the records, so it rejects and nothing is written.
 *
 * A contact's entry is bound to the Lightning address it was saved beside, as a pinned key is bound to
 * the host it was made for. Contacts sync between a wallet's devices, so the same id can come back
 * renamed and pointing at someone else; what was kept for the old address is then never offered, and
 * the next save of the contact writes the entry for the address it has now.
 *
 * The folder is out of iCloud and computer backups, as the SDK's is (spark.ts). Android backs up
 * nothing (`allowBackup="false"`).
 *
 * Version 1 changed shape in place, without a migration, since no release and no commit on main ever
 * held this file.
 */

const VERSION = 1

// `forAddress` is the contactKey of the Lightning address the entry was saved beside.
type Entry = { forAddress: string; sparkAddress?: string }

type Stored = { version: number; walletId: string; contacts: Record<string, Entry>; favourites: string[]; sort?: ContactSort }

// `sort` is absent until the person picks one, which reads as the name order.
export type ContactRecords = { contacts: Record<string, Entry>; favourites: string[]; sort?: ContactSort }

const EMPTY: ContactRecords = { contacts: {}, favourites: [] }

const DIR = `${RNFS.DocumentDirectoryPath}/contact-records`

const nameOf = (walletId: string): string => `${encodeURIComponent(walletId)}.json`

const pathOf = (walletId: string): string => `${DIR}/${nameOf(walletId)}`

// Bech32m on mainnet: the `spark1` prefix and the data charset. The SDK's parse is what admits an
// address (sparkReadSparkAddress); this only keeps a value that cannot be one from ever being offered.
const SPARK_SHAPE = /^spark1[02-9ac-hj-np-z]{20,}$/

const isEntry = (value: unknown): boolean => {
  const entry = value as Entry | null
  return (
    typeof entry === 'object' &&
    entry !== null &&
    !Array.isArray(entry) &&
    typeof entry.forAddress === 'string' &&
    (entry.sparkAddress === undefined || typeof entry.sparkAddress === 'string')
  )
}

// A file that names another wallet is not this wallet's records, and reads as torn.
const validFor =
  (walletId: string) =>
  (value: unknown): boolean => {
    const file = value as Partial<Stored> | null
    return (
      typeof file === 'object' &&
      file !== null &&
      file.version === VERSION &&
      file.walletId === walletId &&
      typeof file.contacts === 'object' &&
      file.contacts !== null &&
      !Array.isArray(file.contacts) &&
      Object.values(file.contacts).every(isEntry) &&
      Array.isArray(file.favourites) &&
      file.favourites.every(id => typeof id === 'string')
    )
  }

const serial = serialQueue()

// How many times a wallet's records were forgotten this run. A save begun for a wallet removed since
// would otherwise bring its records back under whichever wallet takes the id next.
const forgotten = new Map<string, number>()

export function contactRecordsEra(walletId: string): number {
  return forgotten.get(walletId) ?? 0
}

async function stored(walletId: string): Promise<ContactRecords> {
  const path = pathOf(walletId)
  try {
    const value = (await readDurable(path, validFor(walletId))) as Stored | null
    // A sort that is not one reads as none, rather than set aside the addresses beside it.
    return value
      ? { contacts: value.contacts, favourites: value.favourites, ...(isContactSort(value.sort) ? { sort: value.sort } : {}) }
      : EMPTY
  } catch (err) {
    if (!isUnreadableFile(err)) {
      throw err
    }
    await setAside(path)
    return EMPTY
  }
}

async function write(walletId: string, records: ContactRecords): Promise<void> {
  const path = pathOf(walletId)
  if (Object.keys(records.contacts).length === 0 && records.favourites.length === 0 && records.sort === undefined) {
    await removeDurable(path)
    return
  }
  // On every write, so a folder made before the exclusion is taken out of backups too.
  await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
  const file: Stored = { version: VERSION, walletId, ...records }
  await writeDurable(path, JSON.stringify(file), validFor(walletId))
}

const own = (contacts: Record<string, Entry>, id: string): Entry | undefined =>
  Object.prototype.hasOwnProperty.call(contacts, id) ? contacts[id] : undefined

/** The wallet's records, none when nothing was ever kept. Rejects when the platform refuses the read. */
export function readContactRecords(walletId: string): Promise<ContactRecords> {
  return serial(() => stored(walletId))
}

// The contact's entry, only while it was saved beside the Lightning address the contact has now.
const boundEntry = (records: ContactRecords, contactId: string, address: string): Entry | undefined => {
  const entry = own(records.contacts, contactId)
  return entry !== undefined && entry.forAddress === contactKey(address) ? entry : undefined
}

/**
 * The contact's Spark address as kept beside `address`, its Lightning address now, or null: for none,
 * for one kept beside another address, and for a value that cannot be a mainnet Spark address, which is
 * never offered as a destination whatever put it there.
 */
export function sparkAddressIn(records: ContactRecords, contactId: string, address: string): string | null {
  const kept = boundEntry(records, contactId, address)?.sparkAddress
  return typeof kept === 'string' && SPARK_SHAPE.test(kept) ? kept : null
}

/** True when the contact has an entry kept beside another Lightning address, which a save replaces. */
export function staleEntryIn(records: ContactRecords, contactId: string, address: string): boolean {
  return own(records.contacts, contactId) !== undefined && boundEntry(records, contactId, address) === undefined
}

// Applies `change` to the wallet's records in the queue, unless the wallet was forgotten since `era`.
function update(walletId: string, era: number, change: (records: ContactRecords) => ContactRecords): Promise<void> {
  return serial(async () => {
    if (era !== contactRecordsEra(walletId)) {
      return
    }
    await write(walletId, change(await stored(walletId)))
  })
}

/**
 * Keeps `address` as the contact's Spark address beside `lightning`, the Lightning address the contact is
 * saved with, or drops it for null. An entry kept beside another Lightning address goes whole. The caller
 * passes only what sparkReadSparkAddress admitted; a value of any other shape is refused here too and
 * nothing is written.
 */
export function setContactSparkAddress(
  walletId: string,
  contactId: string,
  lightning: string,
  address: string | null,
  era = contactRecordsEra(walletId),
): Promise<void> {
  if (address !== null && !SPARK_SHAPE.test(address)) {
    return Promise.reject(new Error('not a mainnet Spark address'))
  }
  return update(walletId, era, records => {
    const next = { ...records.contacts }
    const entry: Entry = { ...boundEntry(records, contactId, lightning), forAddress: contactKey(lightning) }
    if (address === null) {
      delete entry.sparkAddress
    } else {
      entry.sparkAddress = address
    }
    // An entry that binds nothing to its address is no entry.
    if (entry.sparkAddress === undefined) {
      delete next[contactId]
    } else {
      next[contactId] = entry
    }
    return { ...records, contacts: next }
  })
}

/** Keeps the favourites as `ids`, in that order, each once. Taking one out never touches the contact. */
export function setFavourites(walletId: string, ids: readonly string[], era = contactRecordsEra(walletId)): Promise<void> {
  const once = [...new Set(ids)]
  return update(walletId, era, records => ({ ...records, favourites: once }))
}

/** Keeps the order the wallet's contact list is sorted in, on this device. */
export function setContactSort(walletId: string, sort: ContactSort, era = contactRecordsEra(walletId)): Promise<void> {
  if (!isContactSort(sort)) {
    return Promise.reject(new Error('not a contact sort'))
  }
  return update(walletId, era, records => ({ ...records, sort }))
}

/** Drops everything kept about one contact, for its removal: its entry and its place among favourites. */
export function forgetContactRecord(walletId: string, contactId: string, era = contactRecordsEra(walletId)): Promise<void> {
  return update(walletId, era, records => {
    const next = { ...records.contacts }
    delete next[contactId]
    return { ...records, contacts: next, favourites: records.favourites.filter(id => id !== contactId) }
  })
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The names `setAside` gives: `<file>.unreadable` and `<file>.tmp.unreadable`, each with `-<ms>` when
// the plain name was taken.
const asideOf = (walletId: string): RegExp =>
  new RegExp(`^${escaped(nameOf(walletId))}(\\.tmp)?\\.unreadable(-\\d+)?$`)

/** Drops the wallet's records, for a wallet being removed, and nothing of any other wallet. */
export function forgetContactRecords(walletId: string): Promise<void> {
  forgotten.set(walletId, contactRecordsEra(walletId) + 1)
  return serial(async () => {
    if (!(await RNFS.exists(DIR))) {
      return
    }
    await removeDurable(pathOf(walletId))
    const aside = asideOf(walletId)
    for (const entry of await RNFS.readDir(DIR)) {
      if (aside.test(entry.name)) {
        await removeDurable(`${DIR}/${entry.name}`)
      }
    }
  })
}

/** Drops every wallet's records, for the erase of the whole app. */
export function forgetAllContactRecords(): Promise<void> {
  return serial(async () => {
    if (!(await RNFS.exists(DIR))) {
      return
    }
    for (const entry of await RNFS.readDir(DIR)) {
      const match = /^(.+?)\.json/.exec(entry.name)
      if (match) {
        try {
          const walletId = decodeURIComponent(match[1])
          forgotten.set(walletId, contactRecordsEra(walletId) + 1)
        } catch {
          // A name that is not a wallet's encoded id has no save in flight to fence.
        }
      }
      await removeDurable(`${DIR}/${entry.name}`)
    }
  })
}
