import RNFS from 'react-native-fs'
import {
  asideExists,
  isUnreadableFile,
  readDurable,
  removeDurable,
  serialQueue,
  setAside,
  writeDurable,
} from './durableFile'

/**
 * The on-chain addresses this device handed out for a wallet, and whether the next hand-out has to be a
 * new one. One file per wallet, and this module is its only writer.
 *
 * The SDK keeps one active address and lists none of those it archived, and neither a deposit nor a
 * payment says which address it paid. So a deposit no hand-out knew of counts as the address having been
 * used, and every address handed out is kept for the one check that needs them all, that an exit does not
 * end in the wallet it leaves. No screen is ever given an address from this file.
 *
 * A torn file goes aside, bytes kept, and the read that found it rejects. The next one starts with no
 * record, and what the lost list held stays unknown for good (`wasHandedOut`). A read the platform
 * refuses rejects too, and nothing is written over it.
 *
 * The folder is out of iCloud and computer backups, as the SDK's is (spark.ts): addresses and
 * transaction ids tell whoever reads them what the wallet received.
 */

const VERSION = 1

export type HandedOut = {
  // The deposits known when an address was last handed out, each as its output (`txid:vout`).
  known: readonly string[]
  // The address those deposits retired. While the SDK still answers it, a new one is owed.
  used: string | null
  addresses: readonly string[]
}

type Stored = HandedOut & { version: number; walletId: string }

const NEVER: HandedOut = { known: [], used: null, addresses: [] }

const DIR = `${RNFS.DocumentDirectoryPath}/onchain-addresses`

const nameOf = (walletId: string): string => `${encodeURIComponent(walletId)}.json`

const pathOf = (walletId: string): string => `${DIR}/${nameOf(walletId)}`

const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every(item => typeof item === 'string')

// A file that names another wallet is not this wallet's record, and reads as torn.
const validFor =
  (walletId: string) =>
  (value: unknown): boolean => {
    const file = value as Partial<Stored> | null
    return (
      typeof file === 'object' &&
      file !== null &&
      file.version === VERSION &&
      file.walletId === walletId &&
      isTexts(file.known) &&
      (file.used === null || typeof file.used === 'string') &&
      isTexts(file.addresses)
    )
  }

const serial = serialQueue()

// How many times a wallet's record was forgotten this run. A hand-out begun for a wallet removed since
// must not write it back under an id the next wallet may take.
const forgotten = new Map<string, number>()

export function handedOutEra(walletId: string): number {
  return forgotten.get(walletId) ?? 0
}

async function stored(walletId: string): Promise<HandedOut> {
  const path = pathOf(walletId)
  try {
    return ((await readDurable(path, validFor(walletId))) as Stored | null) ?? NEVER
  } catch (err) {
    if (isUnreadableFile(err)) {
      await setAside(path)
    }
    throw err
  }
}

/** The wallet's record, empty when nothing was ever handed out. Rejects when it cannot be read. */
export function readHandedOut(walletId: string): Promise<HandedOut> {
  return serial(() => stored(walletId))
}

/** Whether one of these deposits was known to no hand-out. */
export function hasNewDeposit(record: HandedOut, deposits: readonly string[]): boolean {
  const known = new Set(record.known)
  return deposits.some(id => !known.has(id))
}

/**
 * Whether the active address has to be replaced rather than handed out: the wallet holds a deposit no
 * hand-out knew of, or this very address was retired before and the new one was never made.
 */
export function needsNewAddress(record: HandedOut, deposits: readonly string[], active: string): boolean {
  return record.used === active || hasNewDeposit(record, deposits)
}

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])]

function update(walletId: string, era: number, change: (was: HandedOut) => HandedOut): Promise<void> {
  return serial(async () => {
    if (era !== handedOutEra(walletId)) {
      throw new Error('the wallet was removed')
    }
    const was = await stored(walletId)
    const { known, used, addresses } = change(was)
    if (known.length === was.known.length && used === was.used && addresses.length === was.addresses.length) {
      return
    }
    // On every write, so the folder is out of backups before anything is in it.
    await RNFS.mkdir(DIR, { NSURLIsExcludedFromBackupKey: true })
    const file: Stored = { version: VERSION, walletId, known, used, addresses }
    await writeDurable(pathOf(walletId), JSON.stringify(file), validFor(walletId))
  })
}

/**
 * Keeps an address as handed out. `era` is the wallet's when the hand-out began. Rejects when it could
 * not be kept.
 */
export function noteAddress(walletId: string, address: string, era: number): Promise<void> {
  return update(walletId, era, was => ({ ...was, addresses: union(was.addresses, [address]) }))
}

/**
 * Keeps that these deposits retired this address, before the new one is made. Rejects when it could not
 * be kept, and then no new address is made: the SDK would archive one this record does not hold, and
 * every later hand-out would make another.
 */
export function retireAddress(
  walletId: string,
  address: string,
  deposits: readonly string[],
  era: number,
): Promise<void> {
  return update(walletId, era, was => ({
    known: union(was.known, deposits),
    used: address,
    addresses: union(was.addresses, [address]),
  }))
}

/**
 * Whether this device handed the address out for the wallet. Null when the list cannot be read, or when
 * an earlier one was set aside and the address is not in what came after, since it can have been there.
 */
export function wasHandedOut(walletId: string, address: string): Promise<boolean | null> {
  return serial(async () => {
    const { addresses } = await stored(walletId)
    // Bech32 is one address in either case (BIP-173).
    if (addresses.some(held => held.toLowerCase() === address.toLowerCase())) {
      return true
    }
    return (await asideExists(pathOf(walletId))) ? null : false
  }).catch(() => null)
}

/** Drops the wallet's record, for a wallet being removed, with its temporary copy and any set aside. */
export function forgetHandedOut(walletId: string): Promise<void> {
  forgotten.set(walletId, handedOutEra(walletId) + 1)
  return serial(async () => {
    // No folder is no record ever written, and a directory that is not there cannot be synced.
    if (!(await RNFS.exists(DIR))) {
      return
    }
    await removeDurable(pathOf(walletId))
    for (const entry of await RNFS.readDir(DIR)) {
      if (entry.name.startsWith(`${nameOf(walletId)}.`)) {
        await removeDurable(`${DIR}/${entry.name}`)
      }
    }
  })
}

let deposits = 0

/**
 * Moves each time a deposit is heard of or found. A code drawn under an earlier mark holds an address
 * that may have been used, so a screen keeps it on display and asks again for anything later.
 */
export function depositMark(): number {
  return deposits
}

export function noteDepositSeen(): void {
  deposits += 1
}
