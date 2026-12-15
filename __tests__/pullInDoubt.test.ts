import RNFS from 'react-native-fs'
import { base64, bech32m } from '@scure/base'
import NativeVoltzDurable from '../specs/NativeVoltzDurable'
import {
  beginPullResume,
  clearPullInDoubt,
  endPull,
  notePullInFlight,
  pullUnderWay,
  readPullInDoubt,
  setAsidePullInDoubt,
  type PreparedPull,
  type PullRecord,
  type PullTicket,
} from '../src/wallet/pullInDoubt'
import { ChargeInDoubt } from '../src/wallet/errors'
import { readBootClock } from '../src/wallet/relock'
import type { PullWritten } from '../src/wallet/allowance'

// The record of a charge in doubt, one file per wallet with one record per pair (payer, token). The
// response goes to disk whole and comes back the same, its context byte for byte and every amount past
// 2^53, so a resume sends what the first call sent (I10). A pair with a record holds only that pair, and
// a file that cannot be read holds every pair (I14). A read the platform refuses is no answer and is
// never set aside (D4). Start over clears a record only after its deadline on both clocks (I24).

const PATH = '/mock/Documents/pull-in-doubt-primary.json'
const TOKEN = 'btkn1usdb'
const OTHER_TOKEN = 'btkn1other'

const device: {
  clockMs: number
  bootId: string
  bootClockThrows: boolean
  advance(ms: number): void
} = jest.requireMock('../specs/NativeVoltzPrivacy').device
const Durable = NativeVoltzDurable as NonNullable<typeof NativeVoltzDurable>

const hex = (key: string): number[] => key.match(/../g)!.map(b => parseInt(b, 16))
const addressOf = (key: string, prefix = 'spark'): string =>
  bech32m.encode(prefix, bech32m.toWords(Uint8Array.from([0x0a, 0x21, ...hex(key)])), false)

const PAYER_KEY = `02${'44'.repeat(32)}`
const PAYER = addressOf(PAYER_KEY)
const OTHER_PAYER = addressOf(`03${'55'.repeat(32)}`)
const RECEIVER = addressOf(`02${'66'.repeat(32)}`)

// Every byte value at the edges, and a zero last so a context cut short reads as a different one.
const CONTEXT = [0, 1, 2, 62, 63, 127, 128, 200, 254, 255, 0]
const bufferOf = (bytes: number[]): ArrayBuffer => Uint8Array.from(bytes).buffer
const bytesOf = (buffer: ArrayBuffer): number[] => Array.from(new Uint8Array(buffer))

const WALL_MS = 1_800_000_000_000
const EXPIRY = BigInt(WALL_MS / 1000) + 300n

function prepared(overrides: Partial<PreparedPull> = {}): PreparedPull {
  return {
    payerAddress: PAYER,
    tokenIdentifier: TOKEN,
    receivers: [
      // Past 2^53, so a Number anywhere on the way would change it.
      { amount: 9_007_199_254_740_993n, receiverAddress: RECEIVER },
      { amount: 2n ** 100n + 1n, receiverAddress: undefined },
    ],
    amount: 2n ** 100n + 9_007_199_254_740_994n,
    allowanceId: 'allowance_1',
    expiryTime: EXPIRY,
    pullContext: bufferOf(CONTEXT),
    ...overrides,
  }
}

// Every turn a test opens ends after it, so one test that fails does not leave the wallet busy for the
// tests after it.
const opened: PullTicket[] = []
// The clocks as a prepare made just now would have read them.
const preparedNow = (): PullWritten => ({
  writtenAtSec: Math.floor(Date.now() / 1000),
  writtenBoot: readBootClock(),
})
async function note(
  walletId: string,
  response: PreparedPull,
  written: PullWritten = preparedNow(),
): Promise<{ record: PullRecord; ticket: PullTicket }> {
  const out = await notePullInFlight(walletId, response, written)
  opened.push(out.ticket)
  return out
}
async function resume(walletId: string): Promise<PullTicket | null> {
  const ticket = await beginPullResume(walletId)
  if (ticket !== null) {
    opened.push(ticket)
  }
  return ticket
}
afterEach(() => opened.splice(0).forEach(endPull))

// Notes a record and ends its turn, as a call that answered without settling the outcome leaves it.
async function noted(response: PreparedPull, walletId = 'primary'): Promise<PullRecord> {
  const { record, ticket } = await note(walletId, response)
  endPull(ticket)
  return record
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return err
  }
  throw new Error('resolved where a refusal was expected')
}

const reasonOf = async (promise: Promise<unknown>): Promise<string | null> => {
  const err = await refusal(promise)
  return err instanceof ChargeInDoubt ? err.reason : null
}

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.restoreAllMocks()
  jest.spyOn(Date, 'now').mockReturnValue(WALL_MS)
})

test('nothing is in doubt for a wallet that never charged', async () => {
  expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [] })
  expect(await RNFS.exists(PATH)).toBe(false)
})

describe('the codec (I10)', () => {
  test('a pull noted comes back whole after a restart, its context byte for byte', async () => {
    const { record, ticket } = await note('primary', prepared())
    expect(record).toEqual({
      walletId: 'primary',
      writtenAtSec: WALL_MS / 1000,
      writtenBoot: { ms: device.clockMs, boot: device.bootId },
      response: prepared(),
    })
    expect(bytesOf(record.response.pullContext)).toEqual(CONTEXT)
    const stored = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    expect(stored.records[0].response.pullContext).toBe(base64.encode(Uint8Array.from(CONTEXT)))
    expect(stored.records[0].response.amount).toBe((2n ** 100n + 9_007_199_254_740_994n).toString())

    await jest.isolateModulesAsync(async () => {
      jest.doMock('react-native-fs', () => ({ __esModule: true, default: RNFS }))
      const fresh =
        require('../src/wallet/pullInDoubt') as typeof import('../src/wallet/pullInDoubt')
      const read = await fresh.readPullInDoubt('primary')
      expect(read).toEqual({ kind: 'read', records: [record] })
      if (read.kind !== 'read') {
        throw new Error('unread')
      }
      const [again] = read.records
      expect(bytesOf(again.response.pullContext)).toEqual(CONTEXT)
      expect(again.response.receivers.map(receiver => receiver.amount)).toEqual([
        9_007_199_254_740_993n,
        2n ** 100n + 1n,
      ])
      expect(again.response.receivers.map(receiver => receiver.receiverAddress)).toEqual([
        RECEIVER,
        undefined,
      ])
      expect(again.response.expiryTime).toBe(EXPIRY)
    })
    endPull(ticket)
  })

  // The deadline counts from the prepare, so a wall clock moved between the prepare and the write
  // changes nothing the record holds.
  test('a pull noted holds the clocks its prepare read, not the clocks at the write', async () => {
    const atPrepare = { writtenAtSec: WALL_MS / 1000 - 900, writtenBoot: { ms: 1_234, boot: 'b-prepare' } }
    device.advance(60_000)
    const { record, ticket } = await note('primary', prepared(), atPrepare)
    expect(record).toEqual({ walletId: 'primary', ...atPrepare, response: prepared() })
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [record] })
    endPull(ticket)
  })

  test('an empty context and a boot clock that could not be read come back as they went', async () => {
    device.bootClockThrows = true
    const record = await noted(prepared({ pullContext: new ArrayBuffer(0) }))
    expect(record.writtenBoot).toBeNull()
    const read = await readPullInDoubt('primary')
    expect(read).toEqual({ kind: 'read', records: [record] })
  })

  test('a response that would not read back is refused before anything is written', async () => {
    const err = await refusal(note('primary', prepared({ amount: -1n })))
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(ChargeInDoubt)
    expect(await RNFS.exists(PATH)).toBe(false)
    expect(pullUnderWay('primary')).toBe(false)
  })
})

describe('what a record holds (I14)', () => {
  test('a pair in doubt refuses only itself, by the payer it names in any spelling', async () => {
    await noted(prepared())
    expect(await reasonOf(note('primary', prepared({ allowanceId: 'allowance_2' })))).toBe('pair')
    expect(await reasonOf(note('primary', prepared({ payerAddress: PAYER.toUpperCase() })))).toBe(
      'pair',
    )
    expect(
      await reasonOf(note('primary', prepared({ payerAddress: addressOf(PAYER_KEY, 'sp') }))),
    ).toBe('pair')

    await noted(prepared({ payerAddress: OTHER_PAYER }))
    await noted(prepared({ tokenIdentifier: OTHER_TOKEN }))
    await noted(prepared(), 'second')
    const read = await readPullInDoubt('primary')
    expect(
      read.kind === 'read' &&
        read.records.map(r => [r.response.payerAddress, r.response.tokenIdentifier]),
    ).toEqual([
      [PAYER, TOKEN],
      [OTHER_PAYER, TOKEN],
      [PAYER, OTHER_TOKEN],
    ])
  })

  test('one turn per wallet: a second note or resume waits for the first to end', async () => {
    const { ticket } = await note('primary', prepared())
    expect(pullUnderWay('primary')).toBe(true)
    expect(await reasonOf(note('primary', prepared({ payerAddress: OTHER_PAYER })))).toBe('busy')
    expect(await resume('primary')).toBeNull()

    // Another wallet has turns of its own.
    const other = await resume('second')
    expect(other).not.toBeNull()
    endPull(other!)

    endPull({ walletId: 'primary' })
    expect(pullUnderWay('primary')).toBe(true)
    endPull(ticket)
    expect(pullUnderWay('primary')).toBe(false)
    const resumed = await resume('primary')
    expect(resumed).not.toBeNull()
    expect(await reasonOf(note('primary', prepared({ payerAddress: OTHER_PAYER })))).toBe('busy')
    endPull(resumed!)
  })

  test('two notes at once: one is written and the other refused', async () => {
    const [first, second] = await Promise.allSettled([
      note('primary', prepared()),
      note('primary', prepared({ payerAddress: OTHER_PAYER })),
    ])
    expect(first.status).toBe('fulfilled')
    expect(second.status === 'rejected' && (second.reason as ChargeInDoubt).reason).toBe('busy')
    endPull((first as PromiseFulfilledResult<{ ticket: { walletId: string } }>).value.ticket)
    const read = await readPullInDoubt('primary')
    expect(read.kind === 'read' && read.records).toHaveLength(1)
  })

  test('a write the disk refuses leaves nothing noted and no turn', async () => {
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
    await expect(note('primary', prepared())).rejects.toThrow('ENOSPC')
    expect(pullUnderWay('primary')).toBe(false)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [] })
  })

  test('a write that lands and then fails its sync is taken back, other records kept', async () => {
    const kept = await noted(prepared({ payerAddress: OTHER_PAYER }))
    jest.spyOn(Durable, 'syncDirectory').mockRejectedValueOnce(new Error('EIO'))
    await expect(note('primary', prepared())).rejects.toThrow('EIO')
    expect(pullUnderWay('primary')).toBe(false)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [kept] })
  })

  test('the first record that lands and then fails its sync leaves no file', async () => {
    jest.spyOn(Durable, 'syncDirectory').mockRejectedValueOnce(new Error('EIO'))
    await expect(note('primary', prepared())).rejects.toThrow('EIO')
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [] })
    expect(await RNFS.exists(PATH)).toBe(false)
  })
})

describe('a file that cannot be read (D4)', () => {
  // A valid file of one record, changed by `mutate`, written as the text `raw` makes of it.
  async function written(
    mutate: (stored: any) => void,
    raw: (text: string) => string = text => text,
  ): Promise<void> {
    await noted(prepared())
    const stored = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    mutate(stored)
    await RNFS.writeFile(PATH, raw(JSON.stringify(stored)), 'utf8')
  }
  const first = (stored: any) => stored.records[0]

  const cases: [string, (stored: any) => void, ((text: string) => string)?][] = [
    ['a wall clock that is text', s => (first(s).writtenAtSec = '1800000000')],
    [
      'a wall clock past any number',
      () => undefined,
      t => t.replace(/"writtenAtSec":\d+/, '"writtenAtSec":1e400'),
    ],
    ['a boot clock past any number', () => undefined, t => t.replace(/"ms":\d+/, '"ms":1e400')],
    ['a wall clock before 1970', s => (first(s).writtenAtSec = -1)],
    ['a boot clock at zero', s => (first(s).writtenBoot.ms = 0)],
    ['a negative boot clock', s => (first(s).writtenBoot.ms = -5)],
    ['a boot that is a number', s => (first(s).writtenBoot.boot = 1)],
    ['a boot clock with no ms', s => delete first(s).writtenBoot.ms],
    ['an expiry with a fraction', s => (first(s).response.expiryTime = '1800000300.5')],
    ['a negative expiry', s => (first(s).response.expiryTime = '-1')],
    ['an expiry as a number', s => (first(s).response.expiryTime = 1800000300)],
    ['an expiry in hex', s => (first(s).response.expiryTime = '0x10')],
    ['an empty amount', s => (first(s).response.amount = '')],
    ['an amount in exponent form', s => (first(s).response.amount = '1e3')],
    [
      'a receiver amount that is not a number',
      s => (first(s).response.receivers[0].amount = 'abc'),
    ],
    [
      'a receiver address that is a number',
      s => (first(s).response.receivers[0].receiverAddress = 5),
    ],
    ['a context that is not base64', s => (first(s).response.pullContext = 'not base64!')],
    ['a context with stray padding bits', s => (first(s).response.pullContext = 'AB==')],
    [
      'a context cut short',
      s => (first(s).response.pullContext = first(s).response.pullContext.slice(0, -1)),
    ],
    ['a context that is a number', s => (first(s).response.pullContext = 5)],
    ['a missing allowance id', s => delete first(s).response.allowanceId],
    ['another wallet', s => (s.walletId = 'other')],
    ['another version', s => (s.version = 2)],
    ['records that are not a list', s => (s.records = {})],
    ['a write cut short', () => undefined, t => t.slice(0, t.length - 40)],
  ]

  test.each(cases.map(([name, mutate, raw]) => ({ name, mutate, raw })))(
    '$name reads as torn, and holds every pair',
    async ({ mutate, raw }) => {
      await written(mutate, raw)
      expect(await readPullInDoubt('primary')).toEqual({ kind: 'torn' })
      expect(await reasonOf(note('primary', prepared({ payerAddress: OTHER_PAYER })))).toBe('torn')
      expect(await reasonOf(note('primary', prepared({ tokenIdentifier: OTHER_TOKEN })))).toBe(
        'torn',
      )
      expect(pullUnderWay('primary')).toBe(false)
    },
  )

  test('a torn file goes aside with its bytes, and the wallet charges again', async () => {
    const torn = '{"version":1,"walletId":"primary","records":[{"writ'
    await RNFS.writeFile(PATH, torn, 'utf8')
    expect(await setAsidePullInDoubt('primary')).toBe(true)
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [] })
    const record = await noted(prepared())
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [record] })
  })

  test('nothing is set aside from a readable file, nor while a turn stands', async () => {
    await noted(prepared())
    expect(await setAsidePullInDoubt('primary')).toBe(false)
    expect(await RNFS.exists(`${PATH}.unreadable`)).toBe(false)

    await RNFS.writeFile(PATH, '{"version":1,"wal', 'utf8')
    const ticket = await resume('primary')
    expect(await setAsidePullInDoubt('primary')).toBe(false)
    expect(await RNFS.exists(`${PATH}.unreadable`)).toBe(false)
    endPull(ticket!)
    expect(await setAsidePullInDoubt('primary')).toBe(true)
  })

  test('a read the platform refuses rejects everywhere and sets nothing aside', async () => {
    const record = await noted(prepared())
    jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))

    await expect(readPullInDoubt('primary')).rejects.toThrow('EACCES')
    const refused = await refusal(note('primary', prepared({ payerAddress: OTHER_PAYER })))
    expect(refused).not.toBeInstanceOf(ChargeInDoubt)
    expect((refused as Error).message).toBe('EACCES')
    await expect(setAsidePullInDoubt('primary')).rejects.toThrow('EACCES')
    await expect(clearPullInDoubt('primary', record, { afterDeadline: true })).rejects.toThrow(
      'EACCES',
    )
    expect(pullUnderWay('primary')).toBe(false)

    jest.mocked(RNFS.readFile).mockRestore()
    expect(await RNFS.exists(`${PATH}.unreadable`)).toBe(false)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [record] })
  })
})

describe('clearing', () => {
  test('the turn that sent a record clears it by its outcome, and nothing else does meanwhile', async () => {
    const kept = await noted(prepared({ payerAddress: OTHER_PAYER }))
    const { record, ticket } = await note('primary', prepared())

    expect(await clearPullInDoubt('primary', record, { walletId: 'primary' } as never)).toBe(false)
    expect(await clearPullInDoubt('primary', record, { ticket: { walletId: 'primary' } })).toBe(
      false,
    )
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)
    expect(
      await clearPullInDoubt(
        'primary',
        { ...record, writtenAtSec: record.writtenAtSec + 1 },
        { ticket },
      ),
    ).toBe(false)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [kept, record] })

    expect(await clearPullInDoubt('primary', record, { ticket })).toBe(true)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [kept] })
    endPull(ticket)
    // A ticket whose turn ended clears nothing more.
    const again = await noted(prepared())
    expect(await clearPullInDoubt('primary', again, { ticket })).toBe(false)
  })

  test('the last record cleared takes the file with it', async () => {
    const { record, ticket } = await note('primary', prepared())
    expect(await clearPullInDoubt('primary', record, { ticket })).toBe(true)
    endPull(ticket)
    expect(await RNFS.exists(PATH)).toBe(false)
  })

  test('a torn file is never written over by a clear', async () => {
    const record = await noted(prepared())
    const torn = '{"version":1,"walletId":"primary","rec'
    await RNFS.writeFile(PATH, torn, 'utf8')
    const ticket = await resume('primary')
    expect(await clearPullInDoubt('primary', record, { ticket: ticket! })).toBe(false)
    endPull(ticket!)
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(torn)
  })
})

describe('Start over after the deadline (I24)', () => {
  // expiryTime + 600 + 120 s after the write's wall clock, which is the expiry less 300 s.
  const DEADLINE_AFTER_WRITE_MS = (300 + 600 + 120) * 1000

  test('refuses before the deadline on either clock, and clears once both have passed it', async () => {
    const record = await noted(prepared())
    const other = await noted(prepared({ payerAddress: OTHER_PAYER }))

    jest.mocked(Date.now).mockReturnValue(WALL_MS + DEADLINE_AFTER_WRITE_MS - 1_000)
    device.advance(DEADLINE_AFTER_WRITE_MS - 1_000)
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)

    // The wall clock set forward alone, in the boot the record was written in.
    jest.mocked(Date.now).mockReturnValue(WALL_MS + 10 * DEADLINE_AFTER_WRITE_MS)
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [record, other] })

    device.advance(2_000)
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(true)
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [other] })
  })

  test('refuses while a turn stands, even past the deadline', async () => {
    const record = await noted(prepared())
    jest.mocked(Date.now).mockReturnValue(WALL_MS + 2 * DEADLINE_AFTER_WRITE_MS)
    device.advance(2 * DEADLINE_AFTER_WRITE_MS)
    const ticket = await resume('primary')
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)
    endPull(ticket!)
    expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(true)
  })
})
