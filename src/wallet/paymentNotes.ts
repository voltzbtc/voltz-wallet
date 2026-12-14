import RNFS from 'react-native-fs'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, setAside, writeDurable } from './durableFile'
import type { HistoryItem } from './payment'

/**
 * The note a person writes on a payment, kept on this device only, one file per wallet. This module is
 * its only writer, and nothing here sends a note anywhere: it leaves the device only in a file the
 * person shares.
 *
 * The SDK keeps no note of its own, so the note lives beside the payment, keyed by the payment's id in
 * the wallet it was written in, and only ever reaches that payment in that wallet.
 *
 * The text exists nowhere else, so a torn file is never written over nor read as empty for the next
 * write: it goes aside, bytes kept, and the wallet starts again with no notes. A read the platform
 * refuses says nothing about the notes, so it rejects and nothing is written.
 *
 * The folder is out of iCloud and computer backups, as the SDK's is (spark.ts): the note is personal
 * text in the clear. Android backs up nothing (`allowBackup="false"`).
 */

const VERSION = 1

/** The longest note, in code points. */
export const NOTE_MAX = 280

type Entry = { text: string; updatedAt: number }

type Stored = { version: number; walletId: string; notes: Record<string, Entry> }

const DIR = `${RNFS.DocumentDirectoryPath}/payment-notes`

const nameOf = (walletId: string): string => `${encodeURIComponent(walletId)}.json`

const pathOf = (walletId: string): string => `${DIR}/${nameOf(walletId)}`

const isEntry = (value: unknown): boolean => {
  const entry = value as Partial<Entry> | null
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof entry.text === 'string' &&
    entry.text.length > 0 &&
    typeof entry.updatedAt === 'number'
  )
}

// A file that names another wallet is not this wallet's notes, and reads as torn.
const validFor =
  (walletId: string) =>
  (value: unknown): boolean => {
    const file = value as Partial<Stored> | null
    return (
      typeof file === 'object' &&
      file !== null &&
      file.version === VERSION &&
      file.walletId === walletId &&
      typeof file.notes === 'object' &&
      file.notes !== null &&
      !Array.isArray(file.notes) &&
      Object.values(file.notes).every(isEntry)
    )
  }

const serial = serialQueue()

// How many times a wallet's notes were forgotten this run. A save begun for a wallet that has since
// been removed belongs to the wallet that left, and written after it would come back to life under
// whichever wallet takes the id next.
const forgotten = new Map<string, number>()

export function paymentNotesEra(walletId: string): number {
  return forgotten.get(walletId) ?? 0
}

// The wallet's notes, an empty set when none was ever written. A torn file goes aside here, at the read
// that finds it. A read the platform refuses rejects.
async function stored(walletId: string): Promise<Record<string, Entry>> {
  const path = pathOf(walletId)
  try {
    const value = (await readDurable(path, validFor(walletId))) as Stored | null
    return value?.notes ?? {}
  } catch (err) {
    if (!isUnreadableFile(err)) {
      throw err
    }
    await setAside(path)
    return {}
  }
}

function textIn(notes: Record<string, Entry>, paymentId: string): string | null {
  return Object.prototype.hasOwnProperty.call(notes, paymentId) ? notes[paymentId].text : null
}

/** The text a note is kept as: trimmed, and empty when there is nothing to keep. */
export function noteText(text: string): string {
  return text.trim()
}

/** A note's length as the limit counts it, in code points, so an emoji counts once. */
export function noteLength(text: string): number {
  return Array.from(text).length
}

const ZWJ = 0x200d

// Code points that continue the character before them: combining marks, variation selectors, emoji
// skin tones, tag characters and the joiner. Listed by range because Hermes has no `Intl.Segmenter`.
function continuesPrevious(point: number): boolean {
  return (
    point === ZWJ ||
    (point >= 0x0300 && point <= 0x036f) ||
    (point >= 0x1ab0 && point <= 0x1aff) ||
    (point >= 0x1dc0 && point <= 0x1dff) ||
    (point >= 0x20d0 && point <= 0x20ff) ||
    (point >= 0xfe00 && point <= 0xfe0f) ||
    (point >= 0xfe20 && point <= 0xfe2f) ||
    (point >= 0x1f3fb && point <= 0x1f3ff) ||
    (point >= 0xe0020 && point <= 0xe007f) ||
    (point >= 0xe0100 && point <= 0xe01ef)
  )
}

const isRegional = (point: number): boolean => point >= 0x1f1e6 && point <= 0x1f1ff

/**
 * The text cut to the limit, for a field that must never hold more than can be kept. The cut never
 * lands inside a character the eye reads as one: a joined emoji, a base with its marks or a flag goes
 * whole or not at all.
 */
export function capNote(text: string): string {
  const points = Array.from(text)
  if (points.length <= NOTE_MAX) {
    return text
  }
  const codes = points.map(point => point.codePointAt(0) as number)
  let cut = NOTE_MAX
  for (;;) {
    let regionalRun = 0
    for (let i = cut - 1; i >= 0 && isRegional(codes[i]); i--) {
      regionalRun++
    }
    const splitsFlag = isRegional(codes[cut]) && regionalRun % 2 === 1
    if (cut > 0 && (continuesPrevious(codes[cut]) || codes[cut - 1] === ZWJ || splitsFlag)) {
      cut--
    } else {
      break
    }
  }
  return points.slice(0, cut).join('')
}

export class NoteTooLong extends Error {
  constructor() {
    super(`a note holds at most ${NOTE_MAX} characters`)
    this.name = 'NoteTooLong'
  }
}

/** The note on the payment, or null for none. Rejects when the platform refuses the read. */
export function readNote(walletId: string, paymentId: string): Promise<string | null> {
  return serial(async () => textIn(await stored(walletId), paymentId))
}

/** Every note of the wallet, for a list. Any failure answers none, so a list never fails over a note. */
export async function notesFor(walletId: string): Promise<Record<string, string>> {
  try {
    return await exportNotesFor(walletId)
  } catch {
    return {}
  }
}

/**
 * Every note of the wallet, for the history export. Rejects when the platform refuses the read, so no
 * file is made without the notes it should carry; a torn file is set aside and answers none, as it does
 * for every reader.
 */
export async function exportNotesFor(walletId: string): Promise<Record<string, string>> {
  const notes = await serial(() => stored(walletId))
  return Object.fromEntries(Object.entries(notes).map(([id, entry]) => [id, entry.text]))
}

/**
 * Keeps the text as the payment's note, or removes the note when the text is empty once trimmed.
 * Rejects when it could not be kept, which includes a read the platform refuses, so nothing is written
 * over notes it could not read. `era` is the wallet's when the editing began; a save for a wallet
 * removed since then writes nothing.
 */
export function setNote(
  walletId: string,
  paymentId: string,
  text: string,
  era = paymentNotesEra(walletId),
): Promise<void> {
  const kept = noteText(text)
  if (noteLength(kept) > NOTE_MAX) {
    return Promise.reject(new NoteTooLong())
  }
  return serial(async () => {
    if (era !== paymentNotesEra(walletId)) {
      return
    }
    const path = pathOf(walletId)
    const notes = { ...(await stored(walletId)) }
    if (kept.length === 0) {
      if (textIn(notes, paymentId) === null) {
        return
      }
      delete notes[paymentId]
    } else {
      notes[paymentId] = { text: kept, updatedAt: Date.now() }
    }
    if (Object.keys(notes).length === 0) {
      await removeDurable(path)
      return
    }
    // On every write, so a folder an earlier version made is taken out of backups too.
    await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
    const file: Stored = { version: VERSION, walletId, notes }
    await writeDurable(path, JSON.stringify(file), validFor(walletId))
  })
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The names `setAside` gives: `<file>.unreadable` and `<file>.tmp.unreadable`, each with `-<ms>` when
// the plain name was taken.
const asideOf = (walletId: string): RegExp =>
  new RegExp(`^${escaped(nameOf(walletId))}(\\.tmp)?\\.unreadable(-\\d+)?$`)

/**
 * Drops the wallet's notes, for a wallet being removed: the file, its temporary copy, and every copy
 * set aside for it, and nothing of any other wallet.
 */
export function forgetPaymentNotes(walletId: string): Promise<void> {
  forgotten.set(walletId, paymentNotesEra(walletId) + 1)
  return serial(async () => {
    // No folder is no note ever written, and a directory that is not there cannot be synced.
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

/**
 * Drops every note file no listed wallet owns, for a removal: a forget that failed on an earlier
 * removal leaves that wallet's notes, which nothing else reaches before an erase. The list is read in
 * the queue, so a wallet listed before any note of it was written keeps its files, and a list that
 * cannot be read removes nothing.
 */
export function forgetUnlistedPaymentNotes(listed: () => Promise<readonly string[]>): Promise<void> {
  return serial(async () => {
    if (!(await RNFS.exists(DIR))) {
      return
    }
    const owners = (await listed()).map(walletId => {
      const name = nameOf(walletId)
      const aside = asideOf(walletId)
      return (file: string) => file === name || file === `${name}.tmp` || aside.test(file)
    })
    for (const entry of await RNFS.readDir(DIR)) {
      if (!owners.some(owns => owns(entry.name))) {
        await removeDurable(`${DIR}/${entry.name}`)
      }
    }
  })
}

/**
 * Drops every note file of every wallet, for the erase of the whole app: a removal by id leaves the
 * files of an id no list or Keychain entry names any more, which this does not depend on.
 */
export function forgetAllPaymentNotes(): Promise<void> {
  return serial(async () => {
    if (!(await RNFS.exists(DIR))) {
      return
    }
    for (const entry of await RNFS.readDir(DIR)) {
      const match = /^(.+?)\.json$/.exec(entry.name)
      if (match) {
        try {
          forgotten.set(decodeURIComponent(match[1]), paymentNotesEra(decodeURIComponent(match[1])) + 1)
        } catch {
          // A name that is not a wallet's encoded id has no save in flight to fence.
        }
      }
      await removeDurable(`${DIR}/${entry.name}`)
    }
  })
}

/** The rows with their notes, read from the wallet they were listed from. Null names no wallet. */
export async function withPaymentNotes(
  items: HistoryItem[],
  walletId: string | null,
  read: (walletId: string) => Promise<Record<string, string>> = notesFor,
): Promise<HistoryItem[]> {
  if (walletId === null || items.length === 0) {
    return items
  }
  const notes = await read(walletId)
  return items.map(item => {
    const note = Object.prototype.hasOwnProperty.call(notes, item.id) ? notes[item.id] : undefined
    return note ? { ...item, note } : item
  })
}
