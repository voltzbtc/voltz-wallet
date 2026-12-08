import RNFS from 'react-native-fs'
import { isUnreadableFile, readDurable, removeDurable, serialQueue, writeDurable } from './durableFile'
import { exitHoldOnSigner } from './exitHold'
import { chargesToWatch, type Charge } from './merchant'

/**
 * Whether charge mode is on, for which wallet, and the charges it made, in one file this module alone
 * writes (`Documents/merchant.json`).
 *
 * Losing the file costs no money, since a missing or unreadable file is a normal boot with the PIN, never an
 * open wallet, and a charge it no longer lists is still a receive the wallet's history holds. It is
 * written whole all the same (durableFile.ts), so a cut write never leaves bytes a later boot misreads.
 */

const VERSION = 1

export type MerchantRecord = {
  walletId: string
  /** Milliseconds since the epoch. */
  since: number
  charges: Charge[]
}

export type MerchantRead = { kind: 'off' } | { kind: 'on'; record: MerchantRecord } | { kind: 'torn' }

type Stored = MerchantRecord & { version: number }

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const isCharge = (value: unknown): boolean => {
  const c = value as Partial<Charge> | null
  if (typeof c !== 'object' || c === null) {
    return false
  }
  const fiat = c.fiat as Charge['fiat'] | undefined
  const fiatOk =
    fiat === null ||
    (typeof fiat === 'object' &&
      fiat !== undefined &&
      typeof fiat.typed === 'string' &&
      typeof fiat.currency === 'string' &&
      isNumber(fiat.rate))
  return (
    typeof c.invoice === 'string' &&
    c.invoice !== '' &&
    isNumber(c.sats) &&
    isNumber(c.createdAt) &&
    isNumber(c.expiresAt) &&
    fiatOk
  )
}

const isStored = (value: unknown): boolean => {
  const v = value as Partial<Stored> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    v.version === VERSION &&
    typeof v.walletId === 'string' &&
    v.walletId !== '' &&
    isNumber(v.since) &&
    Array.isArray(v.charges) &&
    v.charges.every(isCharge)
  )
}

const pathOf = (): string => `${RNFS.DocumentDirectoryPath}/merchant.json`

const serial = serialQueue()

async function readIn(): Promise<MerchantRead> {
  let stored: Stored | null
  try {
    stored = (await readDurable(pathOf(), isStored, 'nothing')) as Stored | null
  } catch (cause) {
    if (isUnreadableFile(cause)) {
      return { kind: 'torn' }
    }
    throw cause
  }
  if (stored === null) {
    return { kind: 'off' }
  }
  return { kind: 'on', record: { walletId: stored.walletId, since: stored.since, charges: stored.charges } }
}

function writeIn(record: MerchantRecord): Promise<void> {
  const stored: Stored = { version: VERSION, ...record }
  // A file that cannot be read is worth nothing here, so a write goes over it.
  return writeDurable(pathOf(), JSON.stringify(stored), isStored, 'replace', 'nothing')
}

const listeners = new Set<(on: boolean) => void>()

/** Hears the mode start and end, in this process. */
export function onChargeModeChanged(fn: (on: boolean) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function announce(on: boolean): void {
  listeners.forEach(fn => fn(on))
}

export function readChargeMode(): Promise<MerchantRead> {
  return serial(readIn)
}

export class ChargeModeHeldByExit extends Error {
  constructor() {
    super('charge mode stays off while the wallet has an exit alive or unread')
    this.name = 'ChargeModeHeldByExit'
  }
}

/**
 * Whether the wallet's exit holds it, which keeps charge mode off, since an exit spends the wallet's leaves,
 * and every receive waits for it to end (spark.ts).
 */
export async function chargeModeHeld(walletId: string): Promise<boolean> {
  return (await exitHoldOnSigner(walletId)) !== 'none'
}

/**
 * Turns the mode on for the wallet, with no charge. Refuses while the wallet's exit is alive or its
 * plan cannot be read, and rejects when the write fails, in which case the mode stays off.
 */
export async function startChargeMode(walletId: string, now: number = Date.now()): Promise<void> {
  if (await chargeModeHeld(walletId)) {
    throw new ChargeModeHeldByExit()
  }
  await serial(() => writeIn({ walletId, since: now, charges: [] }))
  announce(true)
}

export class ChargeModeOff extends Error {
  constructor() {
    super('charge mode is not on for this wallet')
    this.name = 'ChargeModeOff'
  }
}

/**
 * Keeps a charge just made, beside the earlier ones still worth watching, so a restart in the middle
 * of a sale reads them again. Refuses when the mode is not on for the wallet.
 */
export function noteCharge(walletId: string, charge: Charge, now: number = Date.now()): Promise<Charge[]> {
  return serial(async () => {
    const current = await readIn()
    if (current.kind !== 'on' || current.record.walletId !== walletId) {
      throw new ChargeModeOff()
    }
    const charges = chargesToWatch([...current.record.charges, charge], now)
    await writeIn({ ...current.record, charges })
    return charges
  })
}

/** Turns the mode off. The file goes whole, charges included. */
export async function endChargeMode(): Promise<void> {
  await serial(() => removeDurable(pathOf()))
  announce(false)
}

/**
 * What the boot does with the file. The mode opens without the PIN only on a cold start that would
 * otherwise ask for it: a PIN is set, no words are owed first, and the file names the wallet the boot
 * settled on. Any other file is taken away, so a file that came with a backup, or outlived its
 * wallet, never opens the mode later. A read that fails opens nothing and moves nothing.
 */
export async function chargeModeAtBoot(
  activeWalletId: string,
  pinned: boolean,
  wordsOwed: boolean,
): Promise<boolean> {
  const read = await readChargeMode().catch((): null => null)
  if (read === null || read.kind === 'off') {
    return false
  }
  if (read.kind === 'on' && pinned && !wordsOwed && read.record.walletId === activeWalletId) {
    return true
  }
  await serial(() => removeDurable(pathOf())).catch((err: unknown) =>
    console.warn(`charge mode file not removed at boot: ${(err as Error)?.message ?? String(err)}`),
  )
  return false
}
