import RNFS from 'react-native-fs'
import type { AllowanceView } from '../src/wallet/allowance'
import {
  allowanceStoreState,
  forgetAllowanceStore,
  noteAllowanceIntroSeen,
  noteAllowanceSynced,
  noteGrantedList,
  noteReceivedList,
  noteSpentSeen,
  readAllowanceStore,
  setAllowanceName,
  type AllowanceRecord,
} from '../src/wallet/allowanceStore'

// The record of the feature opened for a wallet on this device, which gates the warning before a
// removal (I17): absent only when nothing is there, and every doubt read as present.

const DIR = '/mock/Documents/spark-allowance'
const PATH = `${DIR}/allowance-store-primary.json`

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.restoreAllMocks()
})

test('absent for a wallet that never opened the feature, with or without the folder', async () => {
  expect(await allowanceStoreState('primary')).toBe('absent')
  await RNFS.mkdir(DIR)
  expect(await allowanceStoreState('primary')).toBe('absent')
})

test('present once the introduction was seen, for that wallet only', async () => {
  const before = Date.now()
  await noteAllowanceIntroSeen('primary')

  expect(await allowanceStoreState('primary')).toBe('present')
  expect(await allowanceStoreState('second')).toBe('absent')
  const stored = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
  expect(stored).toEqual({ version: 1, walletId: 'primary', introSeenAt: expect.any(Number) })
  expect(stored.introSeenAt).toBeGreaterThanOrEqual(before)
})

test('a torn record reads as unreadable, never as absent', async () => {
  await RNFS.mkdir(DIR)
  await RNFS.writeFile(PATH, '{"version":1,"wal', 'utf8')

  expect(await allowanceStoreState('primary')).toBe('unreadable')
})

test("another wallet's record under this name reads as unreadable", async () => {
  await RNFS.mkdir(DIR)
  await RNFS.writeFile(PATH, JSON.stringify({ version: 1, walletId: 'second', introSeenAt: null }), 'utf8')

  expect(await allowanceStoreState('primary')).toBe('unreadable')
})

test('a read the platform refuses reads as unreadable, and the writer leaves the file alone', async () => {
  await noteAllowanceIntroSeen('primary')
  const kept = await RNFS.readFile(PATH, 'utf8')
  jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))
  const write = jest.spyOn(RNFS, 'writeFile')

  expect(await allowanceStoreState('primary')).toBe('unreadable')
  await expect(noteAllowanceIntroSeen('primary')).rejects.toThrow('EACCES')
  expect(write).not.toHaveBeenCalled()
  jest.restoreAllMocks()
  expect(await RNFS.readFile(PATH, 'utf8')).toBe(kept)
})

test('the writer replaces a torn record and keeps fields a later version wrote', async () => {
  await RNFS.mkdir(DIR)
  await RNFS.writeFile(PATH, '{"version":1,"wal', 'utf8')
  await noteAllowanceIntroSeen('primary')
  expect(await allowanceStoreState('primary')).toBe('present')

  await RNFS.writeFile(
    PATH,
    JSON.stringify({ version: 1, walletId: 'primary', introSeenAt: null, names: { a1: 'Gym' } }),
    'utf8',
  )
  await noteAllowanceIntroSeen('primary')
  expect(JSON.parse(await RNFS.readFile(PATH, 'utf8')).names).toEqual({ a1: 'Gym' })
})

test('a failed write rejects and leaves the wallet absent', async () => {
  jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))

  await expect(noteAllowanceIntroSeen('primary')).rejects.toThrow('ENOSPC')
  expect(await allowanceStoreState('primary')).toBe('absent')
})

test("the forget removes this wallet's record only, and resolves with no folder", async () => {
  await expect(forgetAllowanceStore('primary')).resolves.toBeUndefined()
  await noteAllowanceIntroSeen('primary')
  await noteAllowanceIntroSeen('second')

  await forgetAllowanceStore('primary')

  expect(await RNFS.exists(PATH)).toBe(false)
  expect(await allowanceStoreState('primary')).toBe('absent')
  expect(await allowanceStoreState('second')).toBe('present')
})

describe('the record read back (T1, T2, T5)', () => {
  // Above 2^53, so a number would lose it and only the decimal string keeps it.
  const BIG = 9_007_199_254_740_993n

  const view = (id: string, over: Partial<AllowanceView> = {}): AllowanceView => ({
    id,
    ownerAddress: 'spark1owner',
    spenderAddress: `spark1${id}`,
    tokenIdentifier: 'btkn1usdb',
    maxPerPayment: 5_000_000n,
    maxTotal: BIG,
    spentAmount: 1_000_000n,
    expiryTime: 1_900_000_000n,
    status: 'active',
    ...over,
  })

  const present = async (walletId = 'primary'): Promise<AllowanceRecord> => {
    const read = await readAllowanceStore(walletId)
    if (read.kind !== 'present') {
      throw new Error(`expected a record, read ${read.kind}`)
    }
    return read.record
  }

  const stored = async () => JSON.parse(await RNFS.readFile(PATH, 'utf8'))

  test('absent before anything is written, and an empty record once one is', async () => {
    expect(await readAllowanceStore('primary')).toEqual({ kind: 'absent' })
    await noteAllowanceSynced('primary', 42)

    expect(await present()).toEqual({
      introSeenAt: null,
      names: new Map(),
      spentSeen: new Map(),
      granted: null,
      received: null,
      syncedAt: 42,
    })
  })

  test('every field comes back as written, amounts as bigints past 2^53', async () => {
    const list = [view('a1'), view('a2', { maxPerPayment: null, maxTotal: null, spentAmount: BIG, status: 'revoked' })]
    await noteAllowanceIntroSeen('primary')
    await setAllowanceName('primary', 'a1', '  Gym  ')
    await noteSpentSeen('primary', [{ id: 'a1', spentAmount: BIG }])
    await noteGrantedList('primary', { allowances: list, complete: true }, 1_234)
    await noteAllowanceSynced('primary', 5_678)

    const record = await present()
    expect(record.introSeenAt).toEqual(expect.any(Number))
    expect(record.names).toEqual(new Map([['a1', 'Gym']]))
    expect(record.spentSeen).toEqual(new Map([['a1', BIG]]))
    expect(record.granted).toEqual({ readAt: 1_234, allowances: list })
    expect(record.syncedAt).toBe(5_678)
    expect((await stored()).spentSeen).toEqual({ a1: '9007199254740993' })
    expect(await allowanceStoreState('primary')).toBe('present')
  })

  test('the creation time is kept as decimal text and comes back as written, on either list', async () => {
    const dated = [view('a1', { createdAt: 1_764_000_000n }), view('a2', { createdAt: BIG })]
    await noteGrantedList('primary', { allowances: dated, complete: true }, 1)
    await noteReceivedList('primary', { allowances: dated, complete: true }, 2)

    const file = await stored()
    expect(file.granted.allowances[0].createdAt).toBe('1764000000')
    expect(file.received.allowances[1].createdAt).toBe('9007199254740993')
    const record = await present()
    expect(record.granted).toEqual({ readAt: 1, allowances: dated })
    expect(record.received).toEqual({ readAt: 2, allowances: dated })
  })

  // A view written before the creation time was kept, byte for byte as the file holds it.
  test('a record whose views have no creation time reads whole, and the read writes nothing', async () => {
    const old = {
      id: 'a1',
      ownerAddress: 'spark1owner',
      spenderAddress: 'spark1a1',
      tokenIdentifier: 'btkn1usdb',
      maxPerPayment: '5000000',
      maxTotal: '9007199254740993',
      spentAmount: '1000000',
      expiryTime: '1900000000',
      status: 'active',
    }
    const text = JSON.stringify({
      version: 1,
      walletId: 'primary',
      introSeenAt: 7,
      names: { a1: 'Gym' },
      spentSeen: { a1: '1000000' },
      granted: { readAt: 100, allowances: [old] },
      received: { readAt: 200, allowances: [old] },
      syncedAt: 8,
    })
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, text, 'utf8')
    const write = jest.spyOn(RNFS, 'writeFile')

    const record = await present()
    expect(record).toEqual({
      introSeenAt: 7,
      names: new Map([['a1', 'Gym']]),
      spentSeen: new Map([['a1', 1_000_000n]]),
      granted: { readAt: 100, allowances: [view('a1')] },
      received: { readAt: 200, allowances: [view('a1')] },
      syncedAt: 8,
    })
    expect(record.granted?.allowances[0].createdAt).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(text)

    // A write of another field leaves the old views as they were, with no creation time made up for them.
    await setAllowanceName('primary', 'a1', 'Rent')
    const file = await stored()
    expect(file.granted).toEqual({ readAt: 100, allowances: [old] })
    expect(file.received).toEqual({ readAt: 200, allowances: [old] })
  })

  test('an empty name removes the name, so the screen falls back to the short address', async () => {
    await setAllowanceName('primary', 'a1', 'Gym')
    await setAllowanceName('primary', 'a2', 'Rent')
    await setAllowanceName('primary', 'a1', '   ')

    expect((await present()).names).toEqual(new Map([['a2', 'Rent']]))
  })

  test('seen amounts update the allowances read and keep the others', async () => {
    await noteSpentSeen('primary', [
      { id: 'a1', spentAmount: 10n },
      { id: 'a2', spentAmount: 20n },
    ])
    await noteSpentSeen('primary', [{ id: 'a1', spentAmount: 15n }])

    expect((await present()).spentSeen).toEqual(new Map([['a1', 15n], ['a2', 20n]]))
  })

  test('a list that is not complete is never kept, and the last complete one stays', async () => {
    await noteGrantedList('primary', { allowances: [view('a1')], complete: true }, 100)
    const write = jest.spyOn(RNFS, 'writeFile')

    await noteGrantedList('primary', { allowances: [view('a2')], complete: false }, 200)

    expect(write).not.toHaveBeenCalled()
    expect((await present()).granted).toEqual({ readAt: 100, allowances: [view('a1')] })
  })

  // D-c. The received tab keeps its own last complete list, beside the granted one and apart from it.
  test('the received list is kept apart from the granted one, and comes back as written', async () => {
    const granted = [view('a1')]
    const received = [view('r1', { spentAmount: BIG }), view('r2', { maxTotal: null, status: 'expired' })]
    await noteGrantedList('primary', { allowances: granted, complete: true }, 100)
    await noteReceivedList('primary', { allowances: received, complete: true }, 200)

    const record = await present()
    expect(record.granted).toEqual({ readAt: 100, allowances: granted })
    expect(record.received).toEqual({ readAt: 200, allowances: received })
    expect((await stored()).received.allowances[0].spentAmount).toBe('9007199254740993')
  })

  test('a received list that is not complete is never kept, and the last complete one stays', async () => {
    await noteReceivedList('primary', { allowances: [view('r1')], complete: true }, 100)
    const write = jest.spyOn(RNFS, 'writeFile')

    await noteReceivedList('primary', { allowances: [view('r2')], complete: false }, 200)

    expect(write).not.toHaveBeenCalled()
    expect((await present()).received).toEqual({ readAt: 100, allowances: [view('r1')] })
  })

  test('a record written before the received list existed still reads, with none kept', async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, JSON.stringify({ version: 1, walletId: 'primary', introSeenAt: 7, syncedAt: 8 }), 'utf8')

    const record = await present()
    expect(record.received).toBeNull()
    expect(record.introSeenAt).toBe(7)
  })

  test('an incomplete list on a wallet with no record creates none', async () => {
    await noteGrantedList('primary', { allowances: [], complete: false }, 200)
    await noteReceivedList('primary', { allowances: [], complete: false }, 200)

    expect(await readAllowanceStore('primary')).toEqual({ kind: 'absent' })
  })

  test('only the first Synced is kept, and a later one writes nothing', async () => {
    await noteAllowanceSynced('primary', 10)
    const write = jest.spyOn(RNFS, 'writeFile')

    await noteAllowanceSynced('primary', 20)

    expect(write).not.toHaveBeenCalled()
    expect((await present()).syncedAt).toBe(10)
  })

  test("each writer keeps the other fields, a later version's included", async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(
      PATH,
      JSON.stringify({ version: 1, walletId: 'primary', introSeenAt: 7, syncedAt: 8, laterField: { kept: true } }),
      'utf8',
    )
    await setAllowanceName('primary', 'a1', 'Gym')
    await noteSpentSeen('primary', [{ id: 'a1', spentAmount: 1n }])
    await noteGrantedList('primary', { allowances: [view('a1')], complete: true }, 9)
    await noteReceivedList('primary', { allowances: [view('r1')], complete: true }, 10)
    await noteAllowanceIntroSeen('primary')

    const file = await stored()
    expect(file.laterField).toEqual({ kept: true })
    expect(file.syncedAt).toBe(8)
    expect(file.names).toEqual({ a1: 'Gym' })
    expect(file.spentSeen).toEqual({ a1: '1' })
    expect(file.granted.readAt).toBe(9)
    expect(file.received.readAt).toBe(10)
  })

  test('writers queued together all land', async () => {
    await Promise.all([
      setAllowanceName('primary', 'a1', 'Gym'),
      noteSpentSeen('primary', [{ id: 'a1', spentAmount: 3n }]),
      noteAllowanceSynced('primary', 4),
      noteGrantedList('primary', { allowances: [view('a1')], complete: true }, 5),
    ])

    const record = await present()
    expect(record.names.get('a1')).toBe('Gym')
    expect(record.spentSeen.get('a1')).toBe(3n)
    expect(record.syncedAt).toBe(4)
    expect(record.granted?.readAt).toBe(5)
  })

  test('a read the platform refuses is unreadable, and no writer touches the file (trap 19)', async () => {
    await setAllowanceName('primary', 'a1', 'Gym')
    const kept = await RNFS.readFile(PATH, 'utf8')
    jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))
    const write = jest.spyOn(RNFS, 'writeFile')

    expect(await readAllowanceStore('primary')).toEqual({ kind: 'unreadable' })
    await expect(setAllowanceName('primary', 'a1', 'Rent')).rejects.toThrow('EACCES')
    await expect(noteSpentSeen('primary', [{ id: 'a1', spentAmount: 1n }])).rejects.toThrow('EACCES')
    await expect(noteGrantedList('primary', { allowances: [], complete: true }, 1)).rejects.toThrow('EACCES')
    await expect(noteReceivedList('primary', { allowances: [], complete: true }, 1)).rejects.toThrow('EACCES')
    await expect(noteAllowanceSynced('primary', 1)).rejects.toThrow('EACCES')
    expect(write).not.toHaveBeenCalled()
    jest.restoreAllMocks()
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(kept)
  })

  test("a torn record, or another wallet's, is unreadable, and a writer starts it fresh", async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, '{"version":1,"wal', 'utf8')
    expect(await readAllowanceStore('primary')).toEqual({ kind: 'unreadable' })
    await setAllowanceName('primary', 'a1', 'Gym')
    expect((await present()).names).toEqual(new Map([['a1', 'Gym']]))

    await RNFS.writeFile(PATH, JSON.stringify({ version: 1, walletId: 'second', introSeenAt: 3, syncedAt: 3 }), 'utf8')
    expect(await readAllowanceStore('primary')).toEqual({ kind: 'unreadable' })
    await noteSpentSeen('primary', [{ id: 'a1', spentAmount: 2n }])
    const file = await stored()
    expect(file.walletId).toBe('primary')
    expect(file.syncedAt).toBeUndefined()
    expect(file.introSeenAt).toBeNull()
  })

  test.each([
    ['a seen amount that is not a whole number', { spentSeen: { a1: '1.5' } }],
    ['a seen amount stored as a number', { spentSeen: { a1: 1 } }],
    ['a name that is not text', { names: { a1: 7 } }],
    ['a list without its date', { granted: { allowances: [] } }],
    ['a received list without its date', { received: { allowances: [] } }],
    ['a received list that is not a list', { received: { readAt: 1, allowances: 'a1' } }],
    [
      'a listed allowance with an unknown status',
      {
        granted: {
          readAt: 1,
          allowances: [
            {
              id: 'a1',
              ownerAddress: 'spark1owner',
              spenderAddress: 'spark1a1',
              tokenIdentifier: 'btkn1usdb',
              maxPerPayment: null,
              maxTotal: '10',
              spentAmount: '0',
              expiryTime: '1900000000',
              status: 'paused',
            },
          ],
        },
      },
    ],
    ...['1764000000.5', '', '-1', 1_764_000_000, null].map((createdAt): [string, object] => [
      `a listed allowance whose creation time is ${JSON.stringify(createdAt)}`,
      {
        granted: {
          readAt: 1,
          allowances: [
            {
              id: 'a1',
              ownerAddress: 'spark1owner',
              spenderAddress: 'spark1a1',
              tokenIdentifier: 'btkn1usdb',
              maxPerPayment: null,
              maxTotal: '10',
              spentAmount: '0',
              expiryTime: '1900000000',
              createdAt,
              status: 'active',
            },
          ],
        },
      },
    ]),
    ['a synced time that is not a number', { syncedAt: '2026-12-14' }],
  ])('%s makes the record unreadable, never a partial one, and the next write starts it fresh', async (_name, field) => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, JSON.stringify({ version: 1, walletId: 'primary', introSeenAt: null, ...field }), 'utf8')

    expect(await readAllowanceStore('primary')).toEqual({ kind: 'unreadable' })
    await noteAllowanceSynced('primary', 1)
    expect((await present()).syncedAt).toBe(1)
  })

  test('a refusal of the writer\'s own read rejects, even when the file reads again right after', async () => {
    await setAllowanceName('primary', 'a1', 'Gym')
    const kept = await RNFS.readFile(PATH, 'utf8')
    // Refuses the text read and its byte retry, then reads again for the write's own check.
    jest
      .spyOn(RNFS, 'readFile')
      .mockRejectedValueOnce(new Error('EACCES'))
      .mockRejectedValueOnce(new Error('EACCES'))

    await expect(setAllowanceName('primary', 'a2', 'Rent')).rejects.toThrow('EACCES')
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(kept)
  })
})
