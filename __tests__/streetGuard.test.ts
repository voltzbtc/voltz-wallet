import {
  APPROVAL_MS,
  StreetBiometricNeeded,
  StreetClockUnreadable,
  StreetNotConfirmed,
  StreetRefused,
  StreetUnreadable,
  admitSend,
  applyPending,
  approvalKey,
  approveSend,
  cancelPending,
  checkSend,
  forgetStreet,
  lowerLimit,
  noteSpend,
  noteUnknownSpend,
  pendingPhase,
  readSent,
  readStreet,
  requestOff,
  requestRaise,
  takeApproval,
  turnOn,
  type StreetApproval,
} from '../src/wallet/streetGuard'
import { LOOSEN_WAIT_MS, WINDOW_MS, type HistoryRead, type Spend } from '../src/wallet/streetLimit'
import { isBiometricUnlockEnabled, unlockWithBiometrics } from '../src/wallet/biometrics'
import { USDB } from '../src/wallet/tokens'
import { setSession } from '../src/wallet/session'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// The app's biometric entry, answered by hand: whether it exists, and what the next prompt answers.
jest.mock('../src/wallet/biometrics', () => ({
  isBiometricUnlockEnabled: jest.fn(),
  unlockWithBiometrics: jest.fn(),
}))

const device: {
  clockMs: number
  clockFails: boolean
  bootId: string
  advance(ms: number): void
  reboot(afterMs?: number): void
} = jest.requireMock('../specs/NativeVoltzPrivacy').device

const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
const PROMPT = { title: 'Confirm it’s you', cancel: 'Cancel' }
const RATES = { USD: 100_000, BRL: 540_000 }
const HOUR = 60 * 60_000
const LIMIT = { currency: 'USD', amount: 100 }

const sats = (n: number): Spend => ({ kind: 'sats', sats: n })
const noHistory = async (): Promise<HistoryRead> => ({ records: [], reachedPastWindow: true })

let store: KeychainStore

beforeEach(() => {
  store = installKeychainStore()
  jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(true)
  jest.mocked(unlockWithBiometrics).mockResolvedValue(true)
})

afterEach(() => {
  jest.restoreAllMocks()
})

async function on(limit = LIMIT): Promise<void> {
  await turnOn(limit, PROMPT)
  jest.mocked(unlockWithBiometrics).mockClear()
}

const check = (spend: Spend | 'everything', history = noHistory, rates: Record<string, number> | null = RATES) =>
  checkSend({ spend, rates, history })

describe('reading the setting', () => {
  it('is off when nothing is stored', async () => {
    expect(await readStreet()).toEqual({ state: 'off' })
  })

  it('never reads a setting it cannot read as off (I10)', async () => {
    store.entries.set(SETTING, '{"v":1,')
    expect(await readStreet()).toEqual({ state: 'unreadable' })
    store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: -1 } }))
    expect(await readStreet()).toEqual({ state: 'unreadable' })
    store.entries.delete(SETTING)
    store.fail(SETTING, 'get')
    expect(await readStreet()).toEqual({ state: 'unreadable' })
  })

  it('asks for every send while the setting cannot be read (I10)', async () => {
    store.fail(SETTING, 'get')
    expect(await check(sats(1))).toEqual({ ask: true, reason: 'unreadable' })
  })
})

describe('turning on', () => {
  it('needs the app biometric, never the PIN in its place (D2)', async () => {
    jest.mocked(isBiometricUnlockEnabled).mockResolvedValue(false)
    await expect(turnOn(LIMIT, PROMPT)).rejects.toBeInstanceOf(StreetBiometricNeeded)
    expect(unlockWithBiometrics).not.toHaveBeenCalled()
    expect(store.entries.has(SETTING)).toBe(false)
  })

  it('writes nothing when the biometric is cancelled', async () => {
    jest.mocked(unlockWithBiometrics).mockResolvedValue(false)
    await expect(turnOn(LIMIT, PROMPT)).rejects.toBeInstanceOf(StreetNotConfirmed)
    expect(store.entries.has(SETTING)).toBe(false)
  })

  it('applies at once after the biometric', async () => {
    await turnOn(LIMIT, PROMPT)
    expect(unlockWithBiometrics).toHaveBeenCalledWith(PROMPT.title, PROMPT.cancel)
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
  })

  it('refuses when already on', async () => {
    await on()
    await expect(turnOn({ currency: 'USD', amount: 1_000 }, PROMPT)).rejects.toEqual(new StreetRefused('on'))
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
  })
})

describe('tightening applies at once', () => {
  it('lowers the limit without the biometric', async () => {
    await on()
    await lowerLimit({ currency: 'USD', amount: 21 })
    expect(unlockWithBiometrics).not.toHaveBeenCalled()
    expect(await readStreet()).toEqual({ state: 'on', limit: { currency: 'USD', amount: 21 } })
  })

  it('refuses to raise through the lowering path', async () => {
    await on()
    await expect(lowerLimit({ currency: 'USD', amount: 210 })).rejects.toEqual(new StreetRefused('notLower'))
    await expect(lowerLimit({ currency: 'BRL', amount: 1 })).rejects.toEqual(new StreetRefused('notLower'))
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
  })

  it('drops a raise still waiting', async () => {
    await on()
    await requestRaise({ currency: 'USD', amount: 210 }, PROMPT)
    await lowerLimit({ currency: 'USD', amount: 21 })
    expect(await readStreet()).toEqual({ state: 'on', limit: { currency: 'USD', amount: 21 } })
  })

  it('refuses while off', async () => {
    await expect(lowerLimit(LIMIT)).rejects.toEqual(new StreetRefused('off'))
  })
})

describe('loosening waits on the boot clock (I5)', () => {
  const RAISED = { currency: 'USD', amount: 210 }

  it('asks the biometric to request a raise, and writes nothing on a cancel', async () => {
    await on()
    jest.mocked(unlockWithBiometrics).mockResolvedValueOnce(false)
    await expect(requestRaise(RAISED, PROMPT)).rejects.toBeInstanceOf(StreetNotConfirmed)
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
  })

  it('refuses a raise that does not raise', async () => {
    await on()
    await expect(requestRaise({ currency: 'USD', amount: 100 }, PROMPT)).rejects.toEqual(new StreetRefused('notHigher'))
  })

  it('keeps the old limit until the wait has run, then applies after the biometric again', async () => {
    await on()
    await requestRaise(RAISED, PROMPT)
    const street = await readStreet()
    expect(street).toMatchObject({ state: 'on', limit: LIMIT, pending: { kind: 'raise', limit: RAISED } })
    if (street.state !== 'on' || !street.pending) {
      throw new Error('no pending')
    }
    expect(pendingPhase(street.pending)).toEqual({ phase: 'running', leftMs: LOOSEN_WAIT_MS, restarted: false })

    device.advance(LOOSEN_WAIT_MS - 1)
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('waiting'))
    expect((await readStreet()) as { limit: unknown }).toMatchObject({ limit: LIMIT })

    device.advance(1)
    jest.mocked(unlockWithBiometrics).mockClear()
    await applyPending(PROMPT)
    expect(unlockWithBiometrics).toHaveBeenCalledTimes(1)
    expect(await readStreet()).toEqual({ state: 'on', limit: RAISED })
  })

  it('does not shorten when the wall clock moves', async () => {
    await on()
    await requestRaise(RAISED, PROMPT)
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * LOOSEN_WAIT_MS)
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('waiting'))
  })

  it('counts the wait from a restart', async () => {
    await on()
    device.advance(30 * HOUR)
    await requestRaise(RAISED, PROMPT)
    device.reboot(HOUR)
    const street = await readStreet()
    if (street.state !== 'on' || !street.pending) {
      throw new Error('no pending')
    }
    expect(pendingPhase(street.pending)).toEqual({ phase: 'running', leftMs: LOOSEN_WAIT_MS - HOUR, restarted: true })
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('waiting'))
    device.advance(LOOSEN_WAIT_MS - HOUR)
    await applyPending(PROMPT)
    expect(await readStreet()).toEqual({ state: 'on', limit: RAISED })
  })

  it('keeps the change waiting when the biometric to apply it is cancelled', async () => {
    await on()
    await requestRaise(RAISED, PROMPT)
    device.advance(LOOSEN_WAIT_MS)
    jest.mocked(unlockWithBiometrics).mockResolvedValueOnce(false)
    await expect(applyPending(PROMPT)).rejects.toBeInstanceOf(StreetNotConfirmed)
    expect(await readStreet()).toMatchObject({ limit: LIMIT, pending: { kind: 'raise' } })
  })

  it('turns off only after the wait', async () => {
    await on()
    await requestOff(PROMPT)
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('waiting'))
    expect(await check(sats(210_000))).toEqual({ ask: true, reason: 'over' })
    device.advance(LOOSEN_WAIT_MS)
    await applyPending(PROMPT)
    expect(await readStreet()).toEqual({ state: 'off' })
    expect(await check(sats(210_000))).toEqual({ ask: false })
  })

  it('cancels a waiting change without the biometric', async () => {
    await on()
    await requestOff(PROMPT)
    jest.mocked(unlockWithBiometrics).mockClear()
    await cancelPending()
    expect(unlockWithBiometrics).not.toHaveBeenCalled()
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('noPending'))
  })

  it('starts the wait again on a new request', async () => {
    await on()
    await requestRaise(RAISED, PROMPT)
    device.advance(LOOSEN_WAIT_MS - HOUR)
    await requestOff(PROMPT)
    device.advance(HOUR)
    await expect(applyPending(PROMPT)).rejects.toEqual(new StreetRefused('waiting'))
  })

  it('cannot date a request without the boot clock', async () => {
    await on()
    device.clockFails = true
    await expect(requestOff(PROMPT)).rejects.toBeInstanceOf(StreetClockUnreadable)
    device.clockFails = false
    expect(await readStreet()).toEqual({ state: 'on', limit: LIMIT })
  })

  it('refuses to change a setting it cannot read', async () => {
    store.entries.set(SETTING, 'torn')
    await expect(requestOff(PROMPT)).rejects.toBeInstanceOf(StreetUnreadable)
    await expect(cancelPending()).rejects.toBeInstanceOf(StreetUnreadable)
    expect(store.entries.get(SETTING)).toBe('torn')
  })
})

describe('checking a send', () => {
  it('lets everything through while off', async () => {
    expect(await check(sats(2_100_000), noHistory, null)).toEqual({ ask: false })
    await noteSpend(sats(21_000))
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('lets a send through under the limit and asks over it', async () => {
    await on()
    expect(await check(sats(100_000))).toEqual({ ask: false })
    expect(await check(sats(100_001))).toEqual({ ask: true, reason: 'over' })
  })

  it('counts the sends of the last 24 hours, so splitting does not get under it (I3)', async () => {
    await on()
    await noteSpend(sats(60_000))
    expect(await check(sats(40_000))).toEqual({ ask: false })
    expect(await check(sats(50_000))).toEqual({ ask: true, reason: 'over' })
  })

  it('counts a send from another wallet on this phone through the ledger', async () => {
    await on()
    await noteSpend({ kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: 90_000_000 })
    // The active wallet's history knows nothing of it.
    expect(await check(sats(21_000))).toEqual({ ask: true, reason: 'over' })
  })

  it('counts a send from another device through the history', async () => {
    await on()
    const history = async (): Promise<HistoryRead> => ({
      records: [{ timestampSec: Date.now() / 1000 - 60, status: 'complete', spend: sats(90_000) }],
      reachedPastWindow: true,
    })
    expect(await check(sats(21_000), history)).toEqual({ ask: true, reason: 'over' })
  })

  it('keeps a send in the sum when the wall clock moves ahead', async () => {
    await on()
    await noteSpend(sats(90_000))
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * WINDOW_MS)
    expect(await check(sats(21_000))).toEqual({ ask: true, reason: 'over' })
  })

  it('lets a send leave the sum after 24 hours on the boot clock', async () => {
    await on()
    await noteSpend(sats(90_000))
    device.advance(WINDOW_MS)
    expect(await check(sats(21_000))).toEqual({ ask: false })
  })

  it('asks when the value or the sum cannot be known (I2)', async () => {
    await on()
    expect(await check(sats(1), noHistory, null)).toEqual({ ask: true, reason: 'unknown' })
    expect(await check({ kind: 'token', tokenIdentifier: 'btkn1unknown', baseUnits: 1 })).toEqual({
      ask: true,
      reason: 'unknown',
    })
    const failing = async (): Promise<HistoryRead> => {
      throw new Error('offline')
    }
    expect(await check(sats(1), failing)).toEqual({ ask: true, reason: 'unknown' })
    const unread = async (): Promise<HistoryRead> => ({
      records: [{ timestampSec: Date.now() / 1000, status: 'pending', spend: null }],
      reachedPastWindow: true,
    })
    expect(await check(sats(1), unread)).toEqual({ ask: true, reason: 'unknown' })
  })

  it('asks when the ledger cannot be read', async () => {
    await on()
    store.fail(LEDGER, 'get')
    expect(await check(sats(1))).toEqual({ ask: true, reason: 'unknown' })
  })

  it('asks when the boot clock cannot be read', async () => {
    await on()
    device.clockFails = true
    expect(await check(sats(1))).toEqual({ ask: true, reason: 'unknown' })
  })

  it('always asks for the emergency exit while on (I9)', async () => {
    expect(await check('everything')).toEqual({ ask: false })
    await on({ currency: 'USD', amount: 1_000_000 })
    expect(await check('everything')).toEqual({ ask: true, reason: 'everything' })
  })
})

describe('reading what was sent, for the settings screen', () => {
  const sent = (history = noHistory, rates: Record<string, number> | null = RATES) => readSent({ rates, history })

  it('says nothing while off, never zero', async () => {
    expect(await sent()).toBeNull()
  })

  it('answers zero only when the window was read and holds nothing', async () => {
    await on()
    expect(await sent()).toBe(0)
  })

  it('sums the window in the limit currency, the larger of the ledger and the history', async () => {
    await on()
    await noteSpend(sats(21_000))
    expect(await sent()).toBeCloseTo(21)
    const history = async (): Promise<HistoryRead> => ({
      records: [{ timestampSec: Date.now() / 1000 - 60, status: 'complete', spend: sats(50_000) }],
      reachedPastWindow: true,
    })
    expect(await sent(history)).toBeCloseTo(50)
  })

  it('is unknown, never zero, when the rates, the history or the ledger cannot say', async () => {
    await on()
    await noteSpend(sats(21_000))
    expect(await sent(noHistory, null)).toBeNull()
    expect(await sent(async () => Promise.reject(new Error('offline')))).toBeNull()
    expect(await sent(async () => ({ records: [], reachedPastWindow: false }))).toBeNull()
    await noteUnknownSpend()
    expect(await sent()).toBeNull()
  })

  it('is unknown when the setting cannot be read', async () => {
    store.entries.set(SETTING, '{"v":1,')
    expect(await sent()).toBeNull()
  })

  // The ledger counts every wallet on this phone, so in the decoy session the figure is the decoy
  // wallet's own history, while the gate goes on summing the ledger (R2).
  describe('in the decoy session', () => {
    beforeEach(() => setSession({ kind: 'decoy', wallet: 'w_d' }))
    afterEach(() => setSession({ kind: 'full' }))
    const decoyHistory = async (): Promise<HistoryRead> => ({
      records: [{ timestampSec: Date.now() / 1000 - 60, status: 'complete', spend: sats(5_000) }],
      reachedPastWindow: true,
    })

    it("shows the wallet's own history alone, never what the ledger holds from other wallets", async () => {
      await on()
      await noteSpend(sats(21_000))
      expect(await sent()).toBe(0)
      expect(await sent(decoyHistory)).toBeCloseTo(5)
      setSession({ kind: 'full' })
      expect(await sent(decoyHistory)).toBeCloseTo(21)
    })

    it('is unknown when the history cannot say, whatever the ledger holds', async () => {
      await on()
      expect(await sent(async () => Promise.reject(new Error('offline')))).toBeNull()
      expect(await sent(async () => ({ records: [], reachedPastWindow: false }))).toBeNull()
      expect(await sent(decoyHistory, null)).toBeNull()
    })

    it('still gates a send on the ledger of every wallet', async () => {
      await on()
      await noteSpend(sats(90_000))
      expect(await sent()).toBe(0)
      expect(await check(sats(20_000))).toEqual({ ask: true, reason: 'over' })
    })
  })
})

describe('admitting a send: the decision, the approval and the note in one turn (I3)', () => {
  const admit = (spend: Spend, more: { key?: string; approval?: StreetApproval; claim?: () => void } = {}) =>
    admitSend({
      spend,
      rates: RATES,
      history: noHistory,
      key: () => more.key ?? 'send',
      approval: more.approval,
      claim: more.claim,
    })
  const ledgerSats = () =>
    (JSON.parse(store.entries.get(LEDGER) ?? '{"e":[]}') as { e: { x: { sats: number } }[] }).e.map(e => e.x.sats)

  it('counts a send admitted at the same time, so splitting does not get under the limit', async () => {
    await on()
    expect(await Promise.all([admit(sats(60_000)), admit(sats(60_000))])).toEqual([
      { admitted: true },
      { admitted: false, reason: 'over' },
    ])
    expect(ledgerSats()).toEqual([60_000])
  })

  it('notes nothing and leaves the approval unspent when it refuses', async () => {
    await on()
    const approval = (await approveSend('other', PROMPT)) ?? undefined
    expect(await admit(sats(150_000), { key: 'mine', approval })).toEqual({ admitted: false, reason: 'over' })
    expect(store.entries.has(LEDGER)).toBe(false)
    expect(takeApproval(approval, 'other')).toBe(true)
  })

  it('spends the approval and notes the send it lets through over the limit', async () => {
    await on()
    const approval = (await approveSend('mine', PROMPT)) ?? undefined
    expect(await admit(sats(150_000), { key: 'mine', approval })).toEqual({ admitted: true })
    expect(ledgerSats()).toEqual([150_000])
    expect(takeApproval(approval, 'mine')).toBe(false)
  })

  it('notes nothing when the claim throws', async () => {
    await on()
    const claim = () => {
      throw new Error('spark send not prepared')
    }
    await expect(admit(sats(1_000), { claim })).rejects.toThrow('spark send not prepared')
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('stops the send when its note cannot be written, unless the caller takes the failure', async () => {
    await on()
    store.fail(LEDGER, 'set')
    await expect(admit(sats(1_000))).rejects.toThrow()
    const failures: unknown[] = []
    expect(
      await admitSend({
        spend: 'everything',
        rates: null,
        history: noHistory,
        key: () => 'exit',
        approval: (await approveSend('exit', PROMPT)) ?? undefined,
        note: sats(1_000),
        noteFailed: cause => failures.push(cause),
      }),
    ).toEqual({ admitted: true })
    expect(failures).toHaveLength(1)
  })

  it('lets everything through and notes nothing while off', async () => {
    expect(await admit(sats(10_000_000))).toEqual({ admitted: true })
    expect(store.entries.has(LEDGER)).toBe(false)
  })
})

describe('the ledger', () => {
  it('refuses the send when its entry cannot be written', async () => {
    await on()
    store.fail(LEDGER, 'set')
    await expect(noteSpend(sats(1))).rejects.toThrow()
  })

  it('refuses the send when the Keychain refuses the read, and keeps what is there', async () => {
    await on()
    await noteSpend(sats(1))
    const before = store.entries.get(LEDGER)
    store.fail(LEDGER, 'get')
    await expect(noteSpend(sats(1))).rejects.toThrow()
    expect(store.entries.get(LEDGER)).toBe(before)
  })

  it('refuses the send without the boot clock', async () => {
    await on()
    device.clockFails = true
    await expect(noteSpend(sats(1))).rejects.toBeInstanceOf(StreetClockUnreadable)
  })

  it('notes sends while the setting cannot be read', async () => {
    store.entries.set(SETTING, 'torn')
    await noteSpend(sats(21_000))
    expect(store.entries.has(LEDGER)).toBe(true)
  })

  it('starts a torn ledger again blind, so the window it held still asks', async () => {
    await on()
    store.entries.set(LEDGER, '{"v":1,"e":[{"s":')
    await noteSpend(sats(1_000))
    expect(await check(sats(1_000))).toEqual({ ask: true, reason: 'unknown' })
    device.advance(WINDOW_MS - 1)
    expect(await check(sats(1_000))).toEqual({ ask: true, reason: 'unknown' })
    device.advance(1)
    expect(await check(sats(1_000))).toEqual({ ask: false })
    await noteSpend(sats(1_000))
    expect(JSON.parse(store.entries.get(LEDGER) ?? '{}').blind).toBeUndefined()
  })

  it('drops the entries a window old when it writes', async () => {
    await on()
    await noteSpend(sats(1))
    device.advance(WINDOW_MS)
    await noteSpend(sats(2))
    expect(JSON.parse(store.entries.get(LEDGER) ?? '{}').e).toHaveLength(1)
  })
})

describe('approving one send (I4, I6)', () => {
  const key = approvalKey('send-1', sats(210_000))

  it('is good once, for its own send', async () => {
    const approval = await approveSend(key, PROMPT)
    expect(approval).not.toBeNull()
    expect(takeApproval(approval ?? undefined, approvalKey('send-2', sats(210_000)))).toBe(false)
    expect(takeApproval(approval ?? undefined, approvalKey('send-1', sats(210_001)))).toBe(false)
    expect(takeApproval(approval ?? undefined, key)).toBe(true)
    expect(takeApproval(approval ?? undefined, key)).toBe(false)
  })

  it('expires after a minute on the boot clock', async () => {
    const approval = (await approveSend(key, PROMPT)) ?? undefined
    device.advance(APPROVAL_MS + 1)
    expect(takeApproval(approval, key)).toBe(false)
  })

  it('is good up to the minute', async () => {
    const approval = (await approveSend(key, PROMPT)) ?? undefined
    device.advance(APPROVAL_MS)
    expect(takeApproval(approval, key)).toBe(true)
  })

  it('is never made without the biometric, and there is no PIN path (I6)', async () => {
    jest.mocked(unlockWithBiometrics).mockResolvedValue(false)
    expect(await approveSend(key, PROMPT)).toBeNull()
    expect(takeApproval(undefined, key)).toBe(false)
    expect(takeApproval(Object.freeze({ street: 'approval' as const }), key)).toBe(false)
  })

  it('is not made without the boot clock', async () => {
    device.clockFails = true
    expect(await approveSend(key, PROMPT)).toBeNull()
  })

  it('binds the token and the amount', () => {
    expect(approvalKey('h', { kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: 21 })).toBe(
      `h|token:${USDB.identifier}:21`,
    )
    expect(approvalKey('h', 'everything')).toBe('h|everything')
  })
})

describe('forgetStreet', () => {
  it('removes the setting and the ledger', async () => {
    await on()
    await noteSpend(sats(1))
    await forgetStreet()
    expect(store.entries.has(SETTING)).toBe(false)
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  // A cut erase may leave a ledger behind an absent setting, which counts nothing, but never a setting
  // that is on over a ledger already gone.
  it('removes the setting before the ledger', async () => {
    await on()
    await noteSpend(sats(1))
    store.fail(LEDGER, 'reset')
    await expect(forgetStreet()).rejects.toThrow()
    expect(store.entries.has(SETTING)).toBe(false)
    expect(store.entries.has(LEDGER)).toBe(true)
  })
})

describe('noteUnknownSpend', () => {
  it('blinds the window, so every later send of it asks', async () => {
    await on()
    await noteUnknownSpend()
    expect(await check(sats(1))).toEqual({ ask: true, reason: 'unknown' })
  })

  it('writes nothing with the protection off', async () => {
    await noteUnknownSpend()
    expect(store.entries.has(LEDGER)).toBe(false)
  })
})
