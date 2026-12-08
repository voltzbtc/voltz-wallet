import {
  ClockUnreadable,
  STREET_WAIT_MS,
  WAIT_MS,
  WINDOW_MS,
  cancelWait,
  forgetGuard,
  hasMark,
  noteBiometricsOn,
  readWait,
  securityWaitMs,
  startWait,
} from '../src/wallet/securityWait'
import * as Keychain from 'react-native-keychain'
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
// The wall clock, which the code reads only to throw away a record from another boot. `pass` moves it
// with the boot clock, as real time does; a test moves it alone to stand for a clock someone set.
let wall: number

beforeEach(() => {
  store = installKeychainStore()
  wall = 1_800_000_000_000
  jest.spyOn(Date, 'now').mockImplementation(() => wall)
})

afterEach(() => {
  jest.restoreAllMocks()
})

const MIN = 60_000
const HOUR = 60 * MIN

function pass(ms: number): void {
  device.advance(ms)
  wall += ms
}

// The phone goes down for `downMs` and has been up for `upMs` when read again.
function restart(upMs: number, downMs = 0): void {
  wall += downMs + upMs
  device.reboot(upMs)
}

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
    wall += 2 * HOUR
    expect((await readWait()).phase).toBe('running')
    device.advance(WAIT_MS)
    wall -= 3 * HOUR
    expect((await readWait()).phase).toBe('open')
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

describe('a wait past its window is gone for good', () => {
  // A restart in the middle of the wait with the phone off past its window: the wait never ran.
  it('does not call a wait expired when the phone restarted in the middle of it and stayed off', async () => {
    await startWait()
    pass(20 * MIN)
    restart(MIN, 3 * HOUR)
    expect(await readWait()).toEqual({ phase: 'none', expired: false, discarded: true })
    expect(store.entries.has(WAIT)).toBe(false)
  })

  it('removes the record it reads as expired, so a restart after it begins nothing', async () => {
    await startWait()
    pass(WAIT_MS + WINDOW_MS)
    expect(await readWait()).toEqual({ phase: 'none', expired: true })
    expect(store.entries.has(WAIT)).toBe(false)
    restart(30_000)
    expect(await readWait()).toEqual({ phase: 'none', expired: false })
    pass(WAIT_MS)
    expect((await readWait()).phase).toBe('none')
    pass(WINDOW_MS)
    expect((await readWait()).phase).toBe('none')
  })

  // The wall clock cannot say the wait ran: the phone may have stayed off past it, or the clock moved. So
  // the answer is not the one the screen reads as a wait that closed.
  it('throws away a record from another boot that the wall clock dates past its window, never as expired', async () => {
    await startWait()
    pass(WAIT_MS + 10 * MIN)
    restart(WINDOW_MS)
    expect(await readWait()).toEqual({ phase: 'none', expired: false, discarded: true })
    expect(store.entries.has(WAIT)).toBe(false)
    pass(WAIT_MS)
    expect((await readWait()).phase).toBe('none')
  })

  it('lets a wall clock set forward throw a record away, never open it', async () => {
    await startWait()
    pass(10 * MIN)
    wall += 5 * HOUR
    restart(30_000)
    expect(await readWait()).toEqual({ phase: 'none', expired: false, discarded: true })
    expect((await startWait()).phase).toBe('running')
  })

  it('begins again in full when the wall clock was set back across a restart', async () => {
    await startWait()
    pass(30 * MIN)
    wall -= 24 * HOUR
    restart(30_000)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
  })
})

describe('a restart never shortens the wait (W8)', () => {
  it('begins again in full on a new boot identity', async () => {
    await startWait()
    pass(10 * MIN)
    // The new boot's clock reads ahead of the record, inside the window the wall clock allows.
    restart(95 * MIN)
    expect(device.clockMs).toBeGreaterThan(WAIT_MS)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
    pass(WAIT_MS - 1)
    expect((await readWait()).phase).toBe('running')
    pass(1)
    expect((await readWait()).phase).toBe('open')
  })

  it('does not bring back an open window from an earlier boot', async () => {
    await startWait()
    pass(WAIT_MS + 10 * MIN)
    expect((await readWait()).phase).toBe('open')
    device.reboot(device.clockMs)
    expect((await readWait()).phase).toBe('running')
  })

  it('begins again on a clock behind the record in the same boot', async () => {
    await startWait()
    device.clockMs = 10 * MIN
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
  })

  it('keeps saying the wait began again until it ends', async () => {
    await startWait()
    restart(30_000)
    await readWait()
    pass(MIN)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS - MIN, restarted: true })
  })

  describe('with no boot identity from the platform', () => {
    beforeEach(() => {
      device.bootId = ''
    })

    it('still runs and opens within one boot', async () => {
      await startWait()
      pass(WAIT_MS - 1)
      expect((await readWait()).phase).toBe('running')
      wall += 5_000
      pass(1)
      expect((await readWait()).phase).toBe('open')
    })

    it('begins again on a clock behind the record', async () => {
      device.clockMs = 10 * MIN
      await startWait()
      restart(MIN)
      expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
    })

    it('never opens a wait begun 5 h into one boot when read 6 h 05 into the next', async () => {
      device.clockMs = 5 * HOUR
      await startWait()
      restart(6 * HOUR + 5 * MIN, MIN)
      expect(['running', 'none']).toContain((await readWait()).phase)
    })

    it('never opens it either when the wall clock did not move across the restart', async () => {
      device.clockMs = 5 * HOUR
      await startWait()
      device.reboot(6 * HOUR + 5 * MIN)
      expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
    })

    it('ends no sooner than an hour after the read that began it again', async () => {
      device.clockMs = 10 * MIN
      await startWait()
      restart(69 * MIN)
      expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
      pass(WAIT_MS - 1)
      expect((await readWait()).phase).toBe('running')
      pass(1)
      expect((await readWait()).phase).toBe('open')
    })

    it('begins again when the wall clock moves within the boot', async () => {
      await startWait()
      pass(50 * MIN)
      wall += 5 * MIN
      expect(await readWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: true })
    })

    it('makes a wall clock set to the old boot instant run the hour on the new boot clock', async () => {
      device.clockMs = 5 * HOUR
      await startWait()
      const instant = wall - 5 * HOUR
      device.reboot(30 * MIN)
      wall = instant + 30 * MIN
      expect((await readWait()).phase).toBe('running')
    })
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

// Street protection lengthens the wait to what loosening the protection takes, so the words never come
// out sooner than the limit could be raised (I7, I8).
describe('under street protection', () => {
  const SETTING = 'com.voltz.wallet.street'
  const on = () => store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))

  it('runs an hour with the protection off', async () => {
    expect(await securityWaitMs()).toBe(WAIT_MS)
    expect(await startWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: false })
  })

  it('runs 24 hours while the protection is on', async () => {
    on()
    expect(STREET_WAIT_MS).toBe(24 * HOUR)
    expect(await securityWaitMs()).toBe(STREET_WAIT_MS)
    expect(await startWait()).toEqual({ phase: 'running', leftMs: STREET_WAIT_MS, restarted: false })
    pass(2 * HOUR)
    expect(await readWait()).toEqual({ phase: 'running', leftMs: 22 * HOUR, restarted: false })
    pass(22 * HOUR)
    expect(await readWait()).toEqual({ phase: 'open', closesInMs: WINDOW_MS })
  })

  it('runs 24 hours while the setting cannot be read (I10)', async () => {
    store.entries.set(SETTING, 'torn')
    expect(await securityWaitMs()).toBe(STREET_WAIT_MS)
    store.entries.delete(SETTING)
    store.fail(SETTING, 'get')
    expect(await securityWaitMs()).toBe(STREET_WAIT_MS)
  })

  it('lengthens a wait already running, and closes an open window, when the protection turns on', async () => {
    await startWait()
    pass(30 * MIN)
    on()
    expect(await readWait()).toEqual({ phase: 'running', leftMs: STREET_WAIT_MS - 30 * MIN, restarted: false })
    store.entries.delete(SETTING)
    pass(45 * MIN)
    expect(await readWait()).toEqual({ phase: 'open', closesInMs: WAIT_MS + WINDOW_MS - 75 * MIN })
    on()
    expect(await readWait()).toMatchObject({ phase: 'running' })
  })

  // The setting can change while a wait is started. The length shown is the one the phase was decided
  // with, so the setting is read once.
  it('starts a wait with the length of its one read of the setting', async () => {
    const read = jest.mocked(Keychain.getGenericPassword).getMockImplementation()
    let settingReads = 0
    jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
      const answer = await read?.(options)
      if (options?.service === SETTING) {
        settingReads += 1
        on()
      }
      return answer ?? false
    })
    expect(await startWait()).toEqual({ phase: 'running', leftMs: WAIT_MS, restarted: false })
    expect(settingReads).toBe(1)
  })
})
