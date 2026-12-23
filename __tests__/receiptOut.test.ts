import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { counterOffers } from '../src/wallet/merchant'
import { LOCK_READ_MS, lockState } from '../src/wallet/receiptOut'

jest.mock('../specs/NativeVoltzReceipt')

const { phone } = jest.requireMock('../specs/NativeVoltzReceipt') as {
  phone: typeof import('../specs/__mocks__/NativeVoltzReceipt').phone
}

const ALLOWED = { phoneScreens: true }

beforeEach(() => {
  phone.reset()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('the lock state (I7)', () => {
  test.each(['none', 'pinned', 'locked', 'guided'])('hands over %s as the platform says it', async state => {
    phone.lock(state)
    expect(await lockState()).toBe(state)
  })

  test('is read again each time, since the person can pin the app between two presses', async () => {
    expect(await lockState()).toBe('none')
    phone.lock('pinned')
    expect(await lockState()).toBe('pinned')
    expect(phone.reads).toBe(2)
  })

  test('a read that fails is unknown, which opens none of the phone screens', async () => {
    phone.lockFails()
    const lock = await lockState()
    expect(lock).toBe('unknown')
    expect(counterOffers(ALLOWED, lock, 'none')).toEqual({ print: null, send: false })
  })

  test.each(['', 'NONE', 'pinning'])('the answer %p, which this build does not know, is unknown', async state => {
    phone.lock(state)
    expect(await lockState()).toBe('unknown')
  })

  test('a read that never answers settles as unknown, and an answer after that changes nothing', async () => {
    jest.useFakeTimers()
    const answers = phone.holdsLock()
    const settled = jest.fn()
    const read = lockState().then(settled)

    await jest.advanceTimersByTimeAsync(LOCK_READ_MS - 1)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await read
    expect(settled).toHaveBeenCalledWith('unknown')

    answers('none')
    await jest.advanceTimersByTimeAsync(LOCK_READ_MS)
    expect(settled).toHaveBeenCalledTimes(1)
  })
})

test('receiptOut.ts is the one reader of the receipt module', () => {
  const root = join(__dirname, '..')
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? sources(join(dir, entry.name)) : [join(dir, entry.name)],
    )
  const readers = [...sources(join(root, 'src')), join(root, 'App.tsx')].filter(file =>
    /from '[^']*specs\/NativeVoltzReceipt'/.test(readFileSync(file, 'utf8')),
  )
  expect(readers.map(file => relative(root, file))).toEqual(['src/wallet/receiptOut.ts'])
})
