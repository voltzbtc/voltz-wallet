import {
  ClockUnreadable,
  WAIT_MS,
  WINDOW_MS,
  cancelWait,
  forgetGuard,
  hasMark,
  noteBiometricsOn,
  readWait,
  startWait,
} from '../src/wallet/securityWait'
import { readBootClock } from '../src/wallet/relock'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The security wait runs on the boot clock alone, which the mock moves by hand and which knows nothing of
// Date.now(). A restart starts that clock again near zero, with a new boot identity where the platform
// gives one.

const device: {
  clockMs: number
  clockFails: boolean
  bootId: string
  bootClockThrows: boolean
  advance(ms: number): void
  reboot(afterMs?: number): void
} = jest.requireMock('../specs/NativeVoltzPrivacy').device

const WAIT = 'com.voltz.wallet.guard.wait'
const MARK = 'com.voltz.wallet.guard.biometricOn'
let store: KeychainStore

beforeEach(() => {
  store = installKeychainStore()
})

describe('readBootClock', () => {
  it('reads the clock and the boot identity', () => {
    expect(readBootClock()).toEqual({ ms: device.clockMs, boot: 'boot-1' })
  })

  it('answers null for a clock that reads zero or a method that throws', () => {
    device.clockFails = true
    expect(readBootClock()).toBeNull()
    device.clockFails = false
    device.bootClockThrows = true
    expect(readBootClock()).toBeNull()
  })
})

describe('the wait on the boot clock (W4)', () => {
  it('runs until the hour, opens for an hour, then expires', async () => {
    expect(await readWait()).toEqual({ phase: 'none', expired: false })
    expect(await startWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: false })
    device.advance(WAIT_MS - 1)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: 1, restarted: false })
    device.advance(1)
    expect(await readWait()).toEqual({ phase: 'open', closesInMs: WINDOW_MS })
    device.advance(WINDOW_MS - 1)
    expect((await readWait()).phase).toBe('open')
    device.advance(1)
    expect(await readWait()).toEqual({ phase: 'none', expired: true })
  })

  it('takes no notice of the wall clock', async () => {
    await startWait()
    const now = Date.now()
    const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 2 * 60 * 60_000)
    try {
      expect((await readWait()).phase).toBe('running')
    } finally {
      spy.mockRestore()
    }
  })

  it('throws on a clock that cannot be read, and writes nothing', async () => {
    await startWait()
    const before = store.entries.get(WAIT)
    device.clockFails = true
    await expect(readWait()).rejects.toBeInstanceOf(ClockUnreadable)
    expect(store.entries.get(WAIT)).toBe(before)
    await cancelWait()
    await expect(startWait()).rejects.toBeInstanceOf(ClockUnreadable)
    expect(store.entries.has(WAIT)).toBe(false)
  })

  it('never begins again or shortens a wait that runs or is open', async () => {
    await startWait()
    device.advance(30 * 60_000)
    expect(await startWait()).toEqual({ phase: 'running', leftMs: 30 * 60_000, restarted: false })
    device.advance(30 * 60_000)
    expect((await startWait()).phase).toBe('open')
  })

  it('begins a new wait after an expired one', async () => {
    await startWait()
    device.advance(WAIT_MS + WINDOW_MS)
    expect(await startWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: false })
  })

  it('reads a record it cannot parse as no wait, which the next start replaces', async () => {
    store.entries.set(WAIT, '{"v":2}')
    expect(await readWait()).toEqual({ phase: 'none', expired: false })
    expect((await startWait()).phase).toBe('running')
  })

  it('rejects when the record cannot be read', async () => {
    store.fail(WAIT, 'get')
    await expect(readWait()).rejects.toThrow()
    await expect(startWait()).rejects.toThrow()
  })

  it('rejects a start whose write fails', async () => {
    store.fail(WAIT, 'set')
    await expect(startWait()).rejects.toThrow()
  })
})

describe('a restart never shortens the wait (W8)', () => {
  it('begins again in full on a new boot identity', async () => {
    await startWait()
    device.advance(10 * 60_000)
    device.reboot(55 * 60_000 + device.clockMs)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
    device.advance(WAIT_MS - 1)
    expect((await readWait()).phase).toBe('running')
    device.advance(1)
    expect((await readWait()).phase).toBe('open')
  })

  it('does not bring back an open window from an earlier boot', async () => {
    await startWait()
    device.advance(WAIT_MS + 10 * 60_000)
    expect((await readWait()).phase).toBe('open')
    device.reboot(device.clockMs)
    expect((await readWait()).phase).toBe('running')
  })

  it('begins again on a clock behind the record when no boot identity is given', async () => {
    device.bootId = ''
    device.clockMs = 10 * 60_000
    await startWait()
    device.reboot(60_000)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
  })

  it('ends no sooner than an hour after the restart when the clock lands ahead of the record', async () => {
    device.bootId = ''
    device.clockMs = 10 * 60_000
    await startWait()
    device.reboot(69 * 60_000)
    expect((await readWait()).phase).toBe('running')
    device.advance(60_000)
    expect((await readWait()).phase).toBe('open')
  })

  it('keeps saying the wait began again until it ends', async () => {
    await startWait()
    device.reboot()
    await readWait()
    device.advance(60_000)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS - 60_000, restarted: true })
  })
})

describe('the mark', () => {
  it('is absent until noted, and gone after the erase forgets it', async () => {
    expect(await hasMark()).toBe(false)
    await noteBiometricsOn()
    expect(await hasMark()).toBe(true)
    await startWait()
    await forgetGuard()
    expect(await hasMark()).toBe(false)
    expect(store.entries.has(WAIT)).toBe(false)
  })

  it('rejects a read that fails rather than answer absent (W5)', async () => {
    store.fail(MARK, 'get')
    await expect(hasMark()).rejects.toThrow()
  })
})
