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
  /** The invoice of the code on screen, so a restart draws it again; null on the keypad and after Paid. */
  showing: string | null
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
    v.charges.every(isCharge) &&
    (v.showing === null || typeof v.showing === 'string')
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
  return {
    kind: 'on',
    record: { walletId: stored.walletId, since: stored.since, charges: stored.charges, showing: stored.showing },
  }
}

function writeIn(record: MerchantRecord): Promise<void> {
  const stored: Stored = { version: VERSION, ...record }
  // A file that cannot be read is worth nothing here, so a write goes over it.
  return writeDurable(pathOf(), JSON.stringify(stored), isStored, 'replace', 'nothing')
}

const listeners = new Set<(walletId: string | null) => void>()

/** Hears the mode start, with the wallet it is on for, and end, with null, in this process. */
export function onChargeModeChanged(fn: (walletId: string | null) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function announce(walletId: string | null): void {
  listeners.forEach(fn => fn(walletId))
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
  await serial(() => writeIn({ walletId, since: now, charges: [], showing: null }))
  announce(walletId)
}

export class ChargeModeOff extends Error {
  constructor() {
    super('charge mode is not on for this wallet')
    this.name = 'ChargeModeOff'
  }
}

/**
 * Keeps a charge just made, beside the earlier ones still worth watching, as the code on screen, so a
 * restart in the middle of a sale reads them again and draws that code. Refuses when the mode is not
 * on for the wallet.
 */
export function noteCharge(walletId: string, charge: Charge, now: number = Date.now()): Promise<Charge[]> {
  return serial(async () => {
    const current = await readIn()
    if (current.kind !== 'on' || current.record.walletId !== walletId) {
      throw new ChargeModeOff()
    }
    const charges = chargesToWatch([...current.record.charges, charge], now)
    await writeIn({ ...current.record, charges, showing: charge.invoice })
    return charges
  })
}

const sameInvoice = (a: string | null, b: string): boolean => a !== null && a.toLowerCase() === b.toLowerCase()

/**
 * Forgets a charge once it shows as paid, so a restart never shows it again. A file of another wallet,
 * or no file, is left as it is.
 */
export function dropCharge(walletId: string, invoice: string): Promise<void> {
  return serial(async () => {
    const current = await readIn()
    if (current.kind !== 'on' || current.record.walletId !== walletId) {
      return
    }
    const charges = current.record.charges.filter(charge => !sameInvoice(charge.invoice, invoice))
    const showing = sameInvoice(current.record.showing, invoice) ? null : current.record.showing
    if (charges.length !== current.record.charges.length || showing !== current.record.showing) {
      await writeIn({ ...current.record, charges, showing })
    }
  })
}

/**
 * Takes the code off screen, as Cancel and New charge do, so a restart opens on the keypad. The charge
 * stays listed until it is paid or ages out, though the screen never says Paid for a code it no longer
 * shows. A file of another wallet, or no file, is left as it is.
 */
export function setAsideCharge(walletId: string): Promise<void> {
  return serial(async () => {
    const current = await readIn()
    if (current.kind !== 'on' || current.record.walletId !== walletId || current.record.showing === null) {
      return
    }
    await writeIn({ ...current.record, showing: null })
  })
}

/** Turns the mode off. The file goes whole, charges included. */
export async function endChargeMode(): Promise<void> {
  await serial(() => removeDurable(pathOf()))
  announce(null)
}

/**
 * What the boot does with the file. The mode opens without the PIN only on a cold start that would
 * otherwise ask for it: a PIN is set, no words are owed first, and the file names the wallet the boot
 * settled on. Any other file is taken away, so a file that came with a backup, or outlived its
 * wallet, never opens the mode later. A read that fails opens nothing and moves nothing. `wordsOwed`
 * is asked only of a file that would open the mode, and a rejection counts as words owed.
 */
export async function chargeModeAtBoot(
  activeWalletId: string,
  pinned: boolean,
  wordsOwed: () => Promise<boolean>,
): Promise<boolean> {
  const read = await readChargeMode().catch((): null => null)
  if (read === null || read.kind === 'off') {
    return false
  }
  if (
    read.kind === 'on' &&
    pinned &&
    read.record.walletId === activeWalletId &&
    !(await wordsOwed().catch(() => true))
  ) {
    return true
  }
  await serial(() => removeDurable(pathOf())).catch((err: unknown) =>
    console.warn(`charge mode file not removed at boot: ${(err as Error)?.message ?? String(err)}`),
  )
  return false
}
