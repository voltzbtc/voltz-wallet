import RNFS from 'react-native-fs'
import {
  isUnreadableFile,
  readDurable,
  removeDurable,
  serialQueue,
  setAside,
  writeDurable,
} from './durableFile'
import { BatchInDoubt } from './errors'

/**
 * The batch a wallet sent without learning how it ended, one file per wallet. This module is its only
 * writer.
 *
 * A token transfer has no idempotency key (the binding's own note on `sendBatch`), so a batch whose
 * send failed in any way but a proven refusal may have gone out, and paying the list again may pay
 * everyone twice. The record goes to disk before `sendBatch` is called and leaves only when the
 * outcome is known or the person starts over, so a process killed mid send still finds it, and while
 * it stands no new batch is prepared or paid from that wallet.
 */

const VERSION = 1

export type BatchInDoubtLine = { address: string; amount: bigint }

export type BatchInDoubtRecord = {
  walletId: string
  /** Unix seconds, taken just before the send. */
  at: number
  tokenIdentifier: string
  total: bigint
  lines: BatchInDoubtLine[]
}

type Stored = {
  version: number
  walletId: string
  at: number
  tokenIdentifier: string
  total: string
  lines: { address: string; amount: string }[]
}

const DECIMAL = /^[0-9]+$/

const isStored = (value: unknown): boolean => {
  const v = value as Partial<Stored> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    v.version === VERSION &&
    typeof v.walletId === 'string' &&
    typeof v.at === 'number' &&
    Number.isFinite(v.at) &&
    typeof v.tokenIdentifier === 'string' &&
    v.tokenIdentifier !== '' &&
    typeof v.total === 'string' &&
    DECIMAL.test(v.total) &&
    Array.isArray(v.lines) &&
    v.lines.length > 0 &&
    v.lines.every(
      line =>
        typeof line === 'object' &&
        line !== null &&
        typeof line.address === 'string' &&
        typeof line.amount === 'string' &&
        DECIMAL.test(line.amount),
    )
  )
}

const pathOf = (walletId: string): string =>
  `${RNFS.DocumentDirectoryPath}/batch-in-doubt-${encodeURIComponent(walletId)}.json`

const serial = serialQueue()

// A batch send under way in this process, from its record's note to the SDK's answer. A send the SDK has
// not answered may still go out, and a list paid again beside it would pay everyone twice, so while one
// stands only the send itself clears its record. The identity of the ticket is the proof.
export type SendTicket = { readonly walletId: string }
const underWay = new Map<string, SendTicket>()

const toStored = (record: BatchInDoubtRecord): Stored => ({
  version: VERSION,
  walletId: record.walletId,
  at: record.at,
  tokenIdentifier: record.tokenIdentifier,
  total: record.total.toString(),
  lines: record.lines.map(line => ({ address: line.address, amount: line.amount.toString() })),
})

const fromStored = (stored: Stored): BatchInDoubtRecord => ({
  walletId: stored.walletId,
  at: stored.at,
  tokenIdentifier: stored.tokenIdentifier,
  total: BigInt(stored.total),
  lines: stored.lines.map(line => ({ address: line.address, amount: BigInt(line.amount) })),
})

/**
 * `torn` when the file's bytes cannot be read, or name another wallet, which no caller may take for no
 * batch in doubt; a read the platform refuses rejects with its own error, which is no answer either.
 */
export type BatchInDoubtRead =
  | { kind: 'none' }
  | { kind: 'doubt'; record: BatchInDoubtRecord }
  | { kind: 'torn' }

async function readIn(walletId: string): Promise<BatchInDoubtRead> {
  let stored: Stored | null
  try {
    stored = (await readDurable(pathOf(walletId), isStored)) as Stored | null
  } catch (cause) {
    if (isUnreadableFile(cause)) {
      return { kind: 'torn' }
    }
    throw cause
  }
  if (stored === null) {
    return { kind: 'none' }
  }
  return stored.walletId === walletId
    ? { kind: 'doubt', record: fromStored(stored) }
    : { kind: 'torn' }
}

export function readBatchInDoubt(walletId: string): Promise<BatchInDoubtRead> {
  return serial(() => readIn(walletId))
}

/**
 * Writes the record of a batch about to be sent. Throws `BatchInDoubt` when a record already stands,
 * readable or not, and rejects when the read or the write fails; either way the caller sends nothing.
 * The check and the write are one turn of the queue, so two sends never both write.
 */
export function noteBatchInFlight(record: BatchInDoubtRecord): Promise<SendTicket> {
  return serial(async () => {
    const current = await readIn(record.walletId)
    if (current.kind !== 'none') {
      throw new BatchInDoubt()
    }
    await writeDurable(pathOf(record.walletId), JSON.stringify(toStored(record)), isStored)
    const ticket: SendTicket = { walletId: record.walletId }
    underWay.set(record.walletId, ticket)
    return ticket
  })
}

/** Ends the send a ticket stands for, once the SDK has answered it, so its record may be cleared. */
export function endBatchSend(ticket: SendTicket): void {
  if (underWay.get(ticket.walletId) === ticket) {
    underWay.delete(ticket.walletId)
  }
}

/** Whether a batch send of the wallet is under way in this process. */
export function batchSendUnderWay(walletId: string): boolean {
  return underWay.has(walletId)
}

const sameRecord = (a: BatchInDoubtRecord, b: BatchInDoubtRecord): boolean =>
  a.walletId === b.walletId &&
  a.at === b.at &&
  a.tokenIdentifier === b.tokenIdentifier &&
  a.total === b.total &&
  a.lines.length === b.lines.length &&
  a.lines.every((line, i) => line.address === b.lines[i].address && line.amount === b.lines[i].amount)

/**
 * Takes away the record a caller read or wrote, once its batch's outcome is known or the person starts
 * over. `expected` names that record, or `torn` for a file that could not be read. Any other record
 * standing at this turn belongs to a later batch and stays, since a slow history search must never
 * clear the doubt of a batch sent after it began. Answers whether the record was taken away. A file
 * that cannot be read is set aside rather than deleted, so its bytes stay. While a send of the wallet is
 * under way only its own `ticket` clears, so neither Start over nor a history search can clear the
 * record of a send the SDK has not answered.
 */
export function clearBatch(
  walletId: string,
  expected: BatchInDoubtRecord | 'torn',
  ticket?: SendTicket,
): Promise<boolean> {
  return serial(async () => {
    const send = underWay.get(walletId)
    if (send !== undefined && send !== ticket) {
      return false
    }
    const path = pathOf(walletId)
    const current = await readIn(walletId)
    if (current.kind === 'none') {
      return false
    }
    if (current.kind === 'torn') {
      if (expected !== 'torn') {
        return false
      }
      await setAside(path)
      return true
    }
    if (expected === 'torn' || !sameRecord(current.record, expected)) {
      return false
    }
    await removeDurable(path)
    return true
  })
}

/** Drops the wallet's record, for a wallet being removed. */
export function forgetBatchInDoubt(walletId: string): Promise<void> {
  return serial(() => removeDurable(pathOf(walletId)))
}
