import RNFS from 'react-native-fs'
import { base64 } from '@scure/base'
import {
  isUnreadableFile,
  readDurable,
  removeDurable,
  serialQueue,
  setAside,
  writeDurable,
} from './durableFile'
import { partyOf, pullDeadlinePassed, type PullWritten } from './allowance'
import { ChargeInDoubt } from './errors'
import { readBootClock, type BootClock } from './relock'

/**
 * The charges a wallet sent without learning how they ended, one file per wallet holding at most one
 * record per pair (payer, token). This module is its only writer.
 *
 * A pull sent again with the same prepare response never charges twice, while a new prepare for the
 * same pair can, so the whole response goes to disk before `pullPayment` is called and leaves only when
 * the outcome is known, the deadline has passed and the person starts over, or the file cannot be read
 * and the person starts over. While a pair has a record no new charge of that pair is prepared or sent.
 * A file that cannot be read names no pair, so it holds every pair of the wallet.
 */

const VERSION = 1

// PreparePullPaymentResponse of the binding, field for field, since only spark.ts imports the SDK. What
// spark.ts sends is this record's response, so the first call and every resume send the same bytes.
export type PreparedPull = {
  payerAddress: string
  tokenIdentifier: string
  receivers: { amount: bigint; receiverAddress: string | undefined }[]
  amount: bigint
  allowanceId: string
  expiryTime: bigint
  pullContext: ArrayBuffer
}

export type PullPair = { payerAddress: string; tokenIdentifier: string }

export type PullRecord = {
  walletId: string
  /** Unix seconds on the wall clock, read just before the SDK prepared the pull. */
  writtenAtSec: number
  /** The boot clock read just after the prepare returned, null when it could not be read. */
  writtenBoot: BootClock | null
  response: PreparedPull
}

type StoredResponse = {
  payerAddress: string
  tokenIdentifier: string
  receivers: { amount: string; receiverAddress: string | null }[]
  amount: string
  allowanceId: string
  expiryTime: string
  pullContext: string
}

type StoredRecord = {
  writtenAtSec: number
  writtenBoot: { ms: number; boot: string } | null
  response: StoredResponse
}

type Stored = { version: number; walletId: string; records: StoredRecord[] }

const DECIMAL = /^[0-9]+$/

const isDecimal = (value: unknown): boolean => typeof value === 'string' && DECIMAL.test(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

// Base64 that decodes and encodes back to the same text, so a context read from disk is the one written.
function isBase64(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false
  }
  try {
    return base64.encode(base64.decode(value)) === value
  } catch {
    return false
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function isStoredResponse(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.payerAddress === 'string' &&
    typeof value.tokenIdentifier === 'string' &&
    Array.isArray(value.receivers) &&
    value.receivers.every(
      receiver =>
        isObject(receiver) &&
        isDecimal(receiver.amount) &&
        (receiver.receiverAddress === null || typeof receiver.receiverAddress === 'string'),
    ) &&
    isDecimal(value.amount) &&
    typeof value.allowanceId === 'string' &&
    isDecimal(value.expiryTime) &&
    isBase64(value.pullContext)
  )
}

// Every field a later BigInt or comparison reads is checked here, so a file that would make one throw
// reads as torn instead. The stamps are held to what their writers can produce, a wall clock in Unix
// seconds and a boot clock readBootClock answered, so a stamp no writer makes cannot move the deadline.
function isStoredRecord(value: unknown): boolean {
  return (
    isObject(value) &&
    isFiniteNumber(value.writtenAtSec) &&
    value.writtenAtSec >= 0 &&
    (value.writtenBoot === null ||
      (isObject(value.writtenBoot) &&
        isFiniteNumber(value.writtenBoot.ms) &&
        value.writtenBoot.ms > 0 &&
        typeof value.writtenBoot.boot === 'string')) &&
    isStoredResponse(value.response)
  )
}

const isStored = (value: unknown): boolean =>
  isObject(value) &&
  value.version === VERSION &&
  typeof value.walletId === 'string' &&
  Array.isArray(value.records) &&
  value.records.every(isStoredRecord)

const pathOf = (walletId: string): string =>
  `${RNFS.DocumentDirectoryPath}/pull-in-doubt-${encodeURIComponent(walletId)}.json`

const serial = serialQueue()

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length)
  new Uint8Array(buffer).set(bytes)
  return buffer
}

const toStoredRecord = (record: PullRecord): StoredRecord => ({
  writtenAtSec: record.writtenAtSec,
  writtenBoot:
    record.writtenBoot === null
      ? null
      : { ms: record.writtenBoot.ms, boot: record.writtenBoot.boot },
  response: {
    payerAddress: record.response.payerAddress,
    tokenIdentifier: record.response.tokenIdentifier,
    receivers: record.response.receivers.map(receiver => ({
      amount: receiver.amount.toString(),
      receiverAddress: receiver.receiverAddress ?? null,
    })),
    amount: record.response.amount.toString(),
    allowanceId: record.response.allowanceId,
    expiryTime: record.response.expiryTime.toString(),
    pullContext: base64.encode(new Uint8Array(record.response.pullContext)),
  },
})

const fromStoredRecord = (walletId: string, stored: StoredRecord): PullRecord => ({
  walletId,
  writtenAtSec: stored.writtenAtSec,
  writtenBoot:
    stored.writtenBoot === null
      ? null
      : { ms: stored.writtenBoot.ms, boot: stored.writtenBoot.boot },
  response: {
    payerAddress: stored.response.payerAddress,
    tokenIdentifier: stored.response.tokenIdentifier,
    receivers: stored.response.receivers.map(receiver => ({
      amount: BigInt(receiver.amount),
      receiverAddress: receiver.receiverAddress ?? undefined,
    })),
    amount: BigInt(stored.response.amount),
    allowanceId: stored.response.allowanceId,
    expiryTime: BigInt(stored.response.expiryTime),
    pullContext: bufferOf(base64.decode(stored.response.pullContext)),
  },
})

const storedOf = (walletId: string, records: readonly PullRecord[]): Stored => ({
  version: VERSION,
  walletId,
  records: records.map(toStoredRecord),
})

/** Whether two pairs are the same payer, by the identity its address carries, in the same token. */
export function samePair(a: PullPair, b: PullPair): boolean {
  return (
    a.tokenIdentifier === b.tokenIdentifier && partyOf(a.payerAddress) === partyOf(b.payerAddress)
  )
}

// Two records are the same when they store as the same text, the context's bytes included.
const sameRecord = (a: PullRecord, b: PullRecord): boolean =>
  JSON.stringify(toStoredRecord(a)) === JSON.stringify(toStoredRecord(b))

/**
 * `read` holds every record of the wallet, none when nothing is in doubt. `torn` when the file's bytes
 * cannot be read, or name another wallet, which no caller may take for no charge in doubt; a read the
 * platform refuses rejects with its own error, which is no answer either.
 */
export type PullInDoubtRead = { kind: 'read'; records: PullRecord[] } | { kind: 'torn' }

async function readIn(walletId: string): Promise<PullInDoubtRead> {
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
    return { kind: 'read', records: [] }
  }
  if (stored.walletId !== walletId) {
    return { kind: 'torn' }
  }
  return { kind: 'read', records: stored.records.map(record => fromStoredRecord(walletId, record)) }
}

export function readPullInDoubt(walletId: string): Promise<PullInDoubtRead> {
  return serial(() => readIn(walletId))
}

// Writes the wallet's records, or removes the file when none is left. A record that would not read back
// throws before anything is written.
async function writeIn(walletId: string, records: readonly PullRecord[]): Promise<void> {
  const path = pathOf(walletId)
  if (records.length === 0) {
    await removeDurable(path)
    return
  }
  const stored = storedOf(walletId, records)
  if (!isStored(stored)) {
    throw new Error('pull record would not read back')
  }
  await writeDurable(path, JSON.stringify(stored), isStored)
}

// The turn of a wallet's pulls in this process, from a note or the start of a resume to the SDK's last
// answer. A pull the SDK has not answered may still land, so while a turn stands no other pull of the
// wallet starts and only the turn itself clears a record by its outcome. The identity of the ticket is
// the proof.
export type PullTicket = { readonly walletId: string }
const underWay = new Map<string, PullTicket>()

/**
 * Writes the record of a pull about to be sent and opens the wallet's turn. The record keeps the clocks
 * its prepare read (`written`), never the clocks at the write, since the deadline counts from the
 * prepare and a wall clock moved in between must not shorten it. Throws `ChargeInDoubt` when a turn of
 * the wallet stands (`busy`), the file cannot be read (`torn`) or the pair already has a record
 * (`pair`), and rejects when the read or the write fails; either way the caller sends nothing.
 * The check and the write are one turn of the queue, so two notes never both write. Answers the record
 * as stored, whose response is what the caller sends.
 */
export function notePullInFlight(
  walletId: string,
  response: PreparedPull,
  written: PullWritten,
): Promise<{ record: PullRecord; ticket: PullTicket }> {
  return serial(async () => {
    if (underWay.has(walletId)) {
      throw new ChargeInDoubt('busy')
    }
    const current = await readIn(walletId)
    if (current.kind === 'torn') {
      throw new ChargeInDoubt('torn')
    }
    if (current.records.some(record => samePair(record.response, response))) {
      throw new ChargeInDoubt('pair')
    }
    const record: PullRecord = {
      walletId,
      writtenAtSec: written.writtenAtSec,
      writtenBoot: written.writtenBoot,
      response,
    }
    try {
      await writeIn(walletId, [...current.records, record])
    } catch (cause) {
      // A write can land and then fail its sync. The records as they were go back, so a pull never sent
      // is not resumed later; should that fail too, the record holds its pair until it is resolved, which
      // can only charge once.
      await writeIn(walletId, current.records).catch(() => undefined)
      throw cause
    }
    const ticket: PullTicket = { walletId }
    underWay.set(walletId, ticket)
    return { record: fromStoredRecord(walletId, toStoredRecord(record)), ticket }
  })
}

/**
 * Opens the wallet's turn for a resume of its records, or answers null when a turn already stands. Taken
 * before the records are read, so nothing clears one between the read and the call.
 */
export function beginPullResume(walletId: string): Promise<PullTicket | null> {
  return serial(async () => {
    if (underWay.has(walletId)) {
      return null
    }
    const ticket: PullTicket = { walletId }
    underWay.set(walletId, ticket)
    return ticket
  })
}

/** Ends the turn a ticket stands for, once the SDK has answered every pull of it. */
export function endPull(ticket: PullTicket): void {
  if (underWay.get(ticket.walletId) === ticket) {
    underWay.delete(ticket.walletId)
  }
}

/** Whether a turn of the wallet's pulls stands in this process. */
export function pullUnderWay(walletId: string): boolean {
  return underWay.has(walletId)
}

/**
 * How a record may be taken away: by the turn that sent it, once the SDK's answer settled its outcome,
 * or after its deadline, when the person starts over and no turn stands.
 */
export type PullClear = { ticket: PullTicket } | { afterDeadline: true }

/**
 * Takes away the record a caller read or wrote. Any other record standing at this turn stays, since a
 * slow answer must never clear the doubt of a pull noted after it began. `afterDeadline` refuses while
 * the deadline of the record on disk has not passed (pullDeadlinePassed), on both clocks in the boot the
 * record was written in, and on the wall clock alone in another boot or with no boot clock to read. Answers
 * whether the record was taken away; a file that cannot be read is never written here.
 */
export function clearPullInDoubt(
  walletId: string,
  expected: PullRecord,
  how: PullClear,
): Promise<boolean> {
  return serial(async () => {
    const turn = underWay.get(walletId)
    if ('ticket' in how ? turn !== how.ticket : turn !== undefined) {
      return false
    }
    const current = await readIn(walletId)
    if (current.kind === 'torn') {
      return false
    }
    const found = current.records.find(record => sameRecord(record, expected))
    if (found === undefined) {
      return false
    }
    if (
      'afterDeadline' in how &&
      !pullDeadlinePassed(found.response.expiryTime, found, {
        wallMs: Date.now(),
        boot: readBootClock(),
      })
    ) {
      return false
    }
    await writeIn(
      walletId,
      current.records.filter(record => record !== found),
    )
    return true
  })
}

/**
 * Sets a file that cannot be read aside, so its bytes stay and the wallet can charge again; the person
 * starts over on it at any time no turn stands, since it names no pair and no deadline. A read the
 * platform refuses rejects here as everywhere and sets nothing aside. Answers whether the file went.
 */
export function setAsidePullInDoubt(walletId: string): Promise<boolean> {
  return serial(async () => {
    if (underWay.has(walletId)) {
      return false
    }
    if ((await readIn(walletId)).kind !== 'torn') {
      return false
    }
    await setAside(pathOf(walletId))
    return true
  })
}

/** Drops the wallet's records, for a wallet being removed. */
export function forgetPullInDoubt(walletId: string): Promise<void> {
  return serial(() => removeDurable(pathOf(walletId)))
}
