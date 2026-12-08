import RNFS from 'react-native-fs'
import {
  batchSendUnderWay,
  clearBatch,
  endBatchSend,
  forgetBatchInDoubt,
  noteBatchInFlight,
  readBatchInDoubt,
  type BatchInDoubtRecord,
} from '../src/wallet/batchInDoubt'
import { leftOnDisk } from './support/batchRecord'
import { BatchInDoubt } from '../src/wallet/errors'

const PATH = '/mock/Documents/batch-in-doubt-primary.json'

const record = (walletId = 'primary'): BatchInDoubtRecord => ({
  walletId,
  at: 1_765_000_000,
  tokenIdentifier: 'btkn1usdb',
  // Past 2^53, so a Number anywhere on the way would change it.
  total: 18_000_000_000_000_000_001n,
  lines: [
    { address: 'spark1aaa', amount: 9_000_000_000_000_000_000n },
    { address: 'spark1bbb', amount: 9_000_000_000_000_000_001n },
  ],
})

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.restoreAllMocks()
})

test('nothing is in doubt for a wallet that never sent a batch', async () => {
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
})

test('a batch noted in flight is read back exactly, per wallet', async () => {
  await leftOnDisk(record())

  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })
  expect(await readBatchInDoubt('other')).toEqual({ kind: 'none' })
  expect(JSON.parse(await RNFS.readFile(PATH, 'utf8')).total).toBe('18000000000000000001')
})

// The record is on disk, so a new process, fresh modules over the same files, still finds it (I2).
test('a batch in doubt survives a restart', async () => {
  await leftOnDisk(record())

  await jest.isolateModulesAsync(async () => {
    jest.doMock('react-native-fs', () => ({ __esModule: true, default: RNFS }))
    const fresh =
      require('../src/wallet/batchInDoubt') as typeof import('../src/wallet/batchInDoubt')
    expect(await fresh.readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })
  })
})

test('a second batch cannot be noted while one is in doubt, nor over a torn record', async () => {
  await leftOnDisk(record())
  await expect(noteBatchInFlight({ ...record(), at: 1_765_000_100 })).rejects.toBeInstanceOf(
    BatchInDoubt,
  )
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })

  await RNFS.writeFile(
    '/mock/Documents/batch-in-doubt-torn.json',
    '{"version":1,"walletId":"torn","li',
    'utf8',
  )
  await expect(noteBatchInFlight(record('torn'))).rejects.toBeInstanceOf(BatchInDoubt)
})

test('two batches noted at once: one is written and the other refused', async () => {
  const results = await Promise.allSettled([
    noteBatchInFlight(record()),
    noteBatchInFlight({ ...record(), at: 1 }),
  ])

  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  results.forEach(r => r.status === 'fulfilled' && endBatchSend(r.value))
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })
})

test('a write the disk refuses rejects and leaves nothing noted', async () => {
  jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))

  await expect(noteBatchInFlight(record())).rejects.toThrow('ENOSPC')
  jest.restoreAllMocks()
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
})

test('a torn record reads as torn, never as nothing in doubt', async () => {
  await RNFS.writeFile(PATH, '{"version":1,"walletId":"primary","at":1765', 'utf8')
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'torn' })
})

test('a record that names another wallet reads as torn', async () => {
  const stored = {
    version: 1,
    walletId: 'other',
    at: 1,
    tokenIdentifier: 't',
    total: '1',
    lines: [{ address: 'a', amount: '1' }],
  }
  await RNFS.writeFile(PATH, JSON.stringify(stored), 'utf8')
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'torn' })
})

test('a read the platform refuses rejects rather than answering', async () => {
  await leftOnDisk(record())
  jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))

  await expect(readBatchInDoubt('primary')).rejects.toThrow('EACCES')
  await expect(noteBatchInFlight(record())).rejects.toThrow('EACCES')
})

test('clearing takes the record away, and a torn one goes aside with its bytes', async () => {
  await leftOnDisk(record())
  expect(await clearBatch('primary', record())).toBe(true)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })

  const torn = '{"version":1,"walletId":"primary","li'
  await RNFS.writeFile(PATH, torn, 'utf8')
  expect(await clearBatch('primary', 'torn')).toBe(true)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)
})

test('clearing leaves any record but the one it names', async () => {
  const later = { ...record(), at: record().at + 60 }
  await leftOnDisk(later)

  expect(await clearBatch('primary', record())).toBe(false)
  expect(await clearBatch('primary', { ...later, lines: later.lines.slice(1) })).toBe(false)
  expect(await clearBatch('primary', 'torn')).toBe(false)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: later })

  await RNFS.writeFile(PATH, '{"version":1,"walletId":"primary","li', 'utf8')
  expect(await clearBatch('primary', later)).toBe(false)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'torn' })

  await forgetBatchInDoubt('primary')
  expect(await clearBatch('primary', later)).toBe(false)
})

// Only the send itself clears its record while the SDK has not answered it (I17); its end lifts that.
test('while a send is under way only its own ticket clears the record', async () => {
  const ticket = await noteBatchInFlight(record())
  expect(batchSendUnderWay('primary')).toBe(true)
  expect(batchSendUnderWay('other')).toBe(false)

  expect(await clearBatch('primary', record())).toBe(false)
  expect(await clearBatch('primary', record(), { walletId: 'primary' })).toBe(false)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })

  endBatchSend({ walletId: 'primary' })
  expect(batchSendUnderWay('primary')).toBe(true)
  endBatchSend(ticket)
  expect(batchSendUnderWay('primary')).toBe(false)
  expect(await clearBatch('primary', record())).toBe(true)

  const second = await noteBatchInFlight(record())
  expect(await clearBatch('primary', record(), second)).toBe(true)
  endBatchSend(second)
})

// The mark lives in memory and dies with the process: a killed app leaves its record standing, never a
// lock that refuses every clear for good.
test('a send under way when the process dies leaves the record, and a new process clears it', async () => {
  const ticket = await noteBatchInFlight(record())
  expect(await clearBatch('primary', record())).toBe(false)

  await jest.isolateModulesAsync(async () => {
    jest.doMock('react-native-fs', () => ({ __esModule: true, default: RNFS }))
    const fresh =
      require('../src/wallet/batchInDoubt') as typeof import('../src/wallet/batchInDoubt')
    expect(fresh.batchSendUnderWay('primary')).toBe(false)
    expect(await fresh.readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: record() })
    expect(await fresh.clearBatch('primary', record())).toBe(true)
    expect(await fresh.readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  })
  endBatchSend(ticket)
})

test('a note that fails leaves no send under way', async () => {
  jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
  await expect(noteBatchInFlight(record())).rejects.toThrow('ENOSPC')
  expect(batchSendUnderWay('primary')).toBe(false)
})

test("forgetting a wallet's record leaves every other wallet's", async () => {
  await leftOnDisk(record('primary'))
  await leftOnDisk(record('other'))

  await forgetBatchInDoubt('primary')

  expect(await RNFS.exists(PATH)).toBe(false)
  expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  expect(await readBatchInDoubt('other')).toEqual({ kind: 'doubt', record: record('other') })
})
