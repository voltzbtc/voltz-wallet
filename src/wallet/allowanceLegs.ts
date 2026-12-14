import RNFS from 'react-native-fs'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, writeDurable } from './durableFile'

/**
 * The sends that moved a wallet's USDB to its own account 2 for authorized charges, one file per
 * wallet. `sparkAddToAllowance` is its only writer, once `sendPayment` resolved, and `streetHistory` its
 * only reader, which drops these sends from the street protection's sum as it drops a conversion leg.
 *
 * The file only ever makes that sum smaller, so every doubt reads as no file: a missing, torn or
 * refused read answers nothing recorded, and the Add counts. An Add whose end is unknown, cut before
 * the write, or made on another device is never recorded, and counts too.
 */

const VERSION = 1

// Twice the street window, so an entry never leaves the file before its send leaves the window.
const KEEP_SECS = 48 * 60 * 60

export type AllowanceLeg = {
  paymentId: string
  // The token transfer's hash, which still matches the send in `listPayments` should its id there ever
  // differ from the one `sendPayment` answered.
  txHash: string | undefined
  atSec: number
}

type Stored = { version: number; walletId: string; legs: AllowanceLeg[] }

const isLeg = (value: unknown): boolean => {
  const v = value as Partial<AllowanceLeg> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.paymentId === 'string' &&
    v.paymentId !== '' &&
    (v.txHash === undefined || (typeof v.txHash === 'string' && v.txHash !== '')) &&
    typeof v.atSec === 'number' &&
    Number.isFinite(v.atSec)
  )
}

const isStored = (value: unknown): boolean => {
  const v = value as Partial<Stored> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    v.version === VERSION &&
    typeof v.walletId === 'string' &&
    Array.isArray(v.legs) &&
    v.legs.every(isLeg)
  )
}

const pathOf = (walletId: string): string =>
  `${RNFS.DocumentDirectoryPath}/allowance-legs-${encodeURIComponent(walletId)}.json`

const serial = serialQueue()

const nowSec = (): number => Math.floor(Date.now() / 1000)

/**
 * Records an Add that `sendPayment` answered, and drops entries older than 48 h. Rejects when the write
 * fails, and the caller lets the Add count. A file that cannot be read is written over: it held only
 * sends to leave out of the sum, so losing them only makes the protection ask sooner.
 */
export function noteAllowanceLeg(walletId: string, leg: AllowanceLeg): Promise<void> {
  // A leg the reader would refuse would make the whole file unreadable, and every Add in it count.
  if (!isLeg(leg)) {
    return Promise.reject(new Error('allowance leg: not a payment'))
  }
  return serial(async () => {
    let kept: AllowanceLeg[] = []
    try {
      const stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
      kept = stored?.walletId === walletId ? stored.legs : []
    } catch (cause) {
      if (!isUnreadableFile(cause)) {
        throw cause
      }
    }
    const since = nowSec() - KEEP_SECS
    const legs = [...kept.filter(l => l.atSec >= since && l.paymentId !== leg.paymentId), leg]
    const stored: Stored = { version: VERSION, walletId, legs }
    await writeDurable(pathOf(walletId), JSON.stringify(stored), isStored, 'replace')
  })
}

export type AllowanceLegIds = { paymentIds: ReadonlySet<string>; txHashes: ReadonlySet<string> }

const NONE: AllowanceLegIds = { paymentIds: new Set(), txHashes: new Set() }

/**
 * The payment ids and transfer hashes of the wallet's recorded Adds. Never rejects: anything short of a
 * file that reads whole, for this wallet, answers none, so the street sum counts every Add.
 */
export function allowanceLegIds(walletId: string): Promise<AllowanceLegIds> {
  return serial(async () => {
    try {
      const stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
      if (!stored || stored.walletId !== walletId) {
        return NONE
      }
      return {
        paymentIds: new Set(stored.legs.map(l => l.paymentId)),
        txHashes: new Set(stored.legs.flatMap(l => (l.txHash ? [l.txHash] : []))),
      }
    } catch {
      return NONE
    }
  })
}

/** Drops the wallet's recorded Adds, for a wallet being removed. */
export function forgetAllowanceLegs(walletId: string): Promise<void> {
  return serial(() => removeDurable(pathOf(walletId)))
}
