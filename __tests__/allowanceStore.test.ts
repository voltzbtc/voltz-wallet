import RNFS from 'react-native-fs'
import {
  allowanceStoreState,
  forgetAllowanceStore,
  noteAllowanceIntroSeen,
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
