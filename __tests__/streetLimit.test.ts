import {
  LOOSEN_WAIT_MS,
  WINDOW_MS,
  blindInWindow,
  decide,
  historyInWindow,
  leastElapsed,
  ledgerInWindow,
  sentInWindow,
  spendValue,
  suggestedLimit,
  parseLimitInput,
  limitInputText,
  tightens,
  totalValue,
  waitPhase,
  type LedgerEntry,
  type OutgoingRecord,
  type Spend,
} from '../src/wallet/streetLimit'
import { DEPIX, USDB } from '../src/wallet/tokens'

// The frozen rates of the mock figures: BTC at $100,000, R$ 5.40 to the dollar.
const RATES = { USD: 100_000, BRL: 540_000, EUR: 92_000, JPY: 15_000_000, VND: 2_540_000_000 }
const HOUR = 60 * 60_000

const sats = (n: number): Spend => ({ kind: 'sats', sats: n })
const usdb = (dollars: number): Spend => ({ kind: 'token', tokenIdentifier: USDB.identifier, baseUnits: dollars * 1e6 })

describe('spendValue', () => {
  it('values sats at the rate of the currency', () => {
    expect(spendValue(sats(21_000), 'USD', RATES)).toBeCloseTo(21)
    expect(spendValue(sats(210_021), 'BRL', RATES)).toBeCloseTo(1134.1134)
  })

  it('values a pegged token through its peg, in base units', () => {
    expect(spendValue(usdb(21), 'USD', RATES)).toBe(21)
    expect(spendValue(usdb(21), 'BRL', RATES)).toBeCloseTo(113.4)
    const depix: Spend = { kind: 'token', tokenIdentifier: DEPIX.identifier, baseUnits: 2_100_000_000 }
    expect(spendValue(depix, 'BRL', {})).toBe(21)
  })

  it('cannot value what has no rate, no peg or no whole amount', () => {
    expect(spendValue(sats(21_000), 'GBP', RATES)).toBeNull()
    expect(spendValue(sats(21_000), 'USD', { USD: 0 })).toBeNull()
    expect(spendValue(sats(-1), 'USD', RATES)).toBeNull()
    expect(spendValue(sats(2.5), 'USD', RATES)).toBeNull()
    expect(spendValue(sats(Number.NaN), 'USD', RATES)).toBeNull()
    expect(spendValue({ kind: 'token', tokenIdentifier: 'btkn1unknown', baseUnits: 21 }, 'USD', RATES)).toBeNull()
    expect(spendValue(usdb(21), 'BRL', { BRL: 540_000 })).toBeNull()
    expect(spendValue({ ...usdb(21), baseUnits: 0.5 } as Spend, 'USD', RATES)).toBeNull()
  })

  it('counts a zero send as zero', () => {
    expect(spendValue(sats(0), 'USD', RATES)).toBe(0)
  })
})

describe('suggestedLimit (D5)', () => {
  it('is 100 dollars in the display currency, cut to two significant digits', () => {
    expect(suggestedLimit('USD', RATES)).toBe(100)
    expect(suggestedLimit('BRL', RATES)).toBe(540)
    expect(suggestedLimit('EUR', RATES)).toBe(92)
    expect(suggestedLimit('JPY', RATES)).toBe(15_000)
    expect(suggestedLimit('VND', RATES)).toBe(2_500_000)
  })

  it('offers nothing without both rates', () => {
    expect(suggestedLimit('BRL', { BRL: 540_000 })).toBeNull()
    expect(suggestedLimit('GBP', RATES)).toBeNull()
  })
})

describe('leastElapsed on the boot clock', () => {
  it('is the clock difference in the same named boot', () => {
    expect(leastElapsed({ boot: 'b1', at: 1_000 }, { boot: 'b1', ms: 5_000 })).toEqual({ ms: 4_000, otherBoot: false })
  })

  it('is at least the whole current boot for a stamp from another named boot', () => {
    expect(leastElapsed({ boot: 'b1', at: 1_000 }, { boot: 'b2', ms: 300 })).toEqual({ ms: 300, otherBoot: true })
  })

  it('never takes one missing name for another boot', () => {
    // The stamp's boot was named and the read of this one failed: the clock difference is all that is known.
    expect(leastElapsed({ boot: 'b1', at: 20 * HOUR }, { boot: '', ms: 30 * HOUR })).toEqual({
      ms: 10 * HOUR,
      otherBoot: false,
    })
    expect(leastElapsed({ boot: '', at: 20 * HOUR }, { boot: 'b1', ms: 30 * HOUR }).ms).toBe(10 * HOUR)
  })

  it('takes a stamp ahead of an unnamed clock as an earlier boot', () => {
    expect(leastElapsed({ boot: '', at: 9_000 }, { boot: '', ms: 300 })).toEqual({ ms: 300, otherBoot: true })
  })

  it('counts a stamp ahead of the clock in its own named boot as just made', () => {
    expect(leastElapsed({ boot: 'b1', at: 9_000 }, { boot: 'b1', ms: 300 })).toEqual({ ms: 0, otherBoot: false })
  })
})

describe('the ledger window', () => {
  const entry = (boot: string, at: number): LedgerEntry => ({ boot, at, spend: sats(21_000) })

  it('keeps a send until it is certainly a full window old', () => {
    const e = entry('b1', 1_000)
    expect(ledgerInWindow([e], { boot: 'b1', ms: 1_000 + WINDOW_MS - 1 })).toEqual([e])
    expect(ledgerInWindow([e], { boot: 'b1', ms: 1_000 + WINDOW_MS })).toEqual([])
  })

  it('keeps a send from before a restart until the new boot is a full window old', () => {
    const e = entry('b1', 50 * HOUR)
    expect(ledgerInWindow([e], { boot: 'b2', ms: 23 * HOUR })).toEqual([e])
    expect(ledgerInWindow([e], { boot: 'b2', ms: 24 * HOUR })).toEqual([])
  })

  it('reads no wall clock, so setting it ages nothing', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2030, 0, 1))
    try {
      const e = entry('b1', 1_000)
      expect(ledgerInWindow([e], { boot: 'b1', ms: 2 * HOUR })).toEqual([e])
    } finally {
      now.mockRestore()
    }
  })

  it('stays blind for a window after a torn ledger', () => {
    expect(blindInWindow(undefined, { boot: 'b1', ms: 10 })).toBe(false)
    expect(blindInWindow({ boot: 'b1', at: 10 }, { boot: 'b1', ms: 10 + WINDOW_MS - 1 })).toBe(true)
    expect(blindInWindow({ boot: 'b1', at: 10 }, { boot: 'b1', ms: 10 + WINDOW_MS })).toBe(false)
  })
})

describe('historyInWindow', () => {
  const NOW = 1_800_000_000_000
  const rec = (hoursAgo: number, spend: Spend | null, status: OutgoingRecord['status'] = 'complete'): OutgoingRecord => ({
    timestampSec: (NOW - hoursAgo * HOUR) / 1000,
    status,
    spend,
  })

  it('counts complete and pending sends of the window, and no failed one', () => {
    const read = { records: [rec(1, sats(1)), rec(2, sats(2), 'pending'), rec(3, sats(4), 'failed'), rec(30, sats(8))], reachedPastWindow: false }
    expect(historyInWindow(read, NOW)).toEqual([sats(1), sats(2)])
  })

  it('cannot say when a page full of the window never reached past it', () => {
    expect(historyInWindow({ records: [rec(1, sats(1)), rec(2, sats(2))], reachedPastWindow: false }, NOW)).toBeNull()
    expect(historyInWindow({ records: [rec(1, sats(1)), rec(2, sats(2))], reachedPastWindow: true }, NOW)).toEqual([
      sats(1),
      sats(2),
    ])
    expect(historyInWindow({ records: [], reachedPastWindow: true }, NOW)).toEqual([])
  })

  it('cannot say when a send of the window has no readable amount', () => {
    expect(historyInWindow({ records: [rec(1, null)], reachedPastWindow: true }, NOW)).toBeNull()
    // Outside the window it does not matter.
    expect(historyInWindow({ records: [rec(1, sats(1)), rec(30, null)], reachedPastWindow: true }, NOW)).toEqual([sats(1)])
  })

  it('counts a send dated ahead of the clock', () => {
    expect(historyInWindow({ records: [rec(-5, sats(3))], reachedPastWindow: true }, NOW)).toEqual([sats(3)])
  })

  it('cannot say when a timestamp is not a number', () => {
    const bad = { timestampSec: Number.NaN, status: 'complete' as const, spend: sats(1) }
    expect(historyInWindow({ records: [bad], reachedPastWindow: true }, NOW)).toBeNull()
  })
})

describe('what was sent in the window', () => {
  it('takes the larger of the ledger and the history, never their sum', () => {
    expect(sentInWindow([sats(21_000)], [sats(21_000)], 'USD', RATES)).toBeCloseTo(21)
    expect(sentInWindow([sats(21_000)], [sats(21_000), usdb(21)], 'USD', RATES)).toBeCloseTo(42)
    expect(sentInWindow([sats(84_000)], [sats(21_000)], 'USD', RATES)).toBeCloseTo(84)
  })

  it('cannot say when either part cannot', () => {
    expect(sentInWindow(null, [], 'USD', RATES)).toBeNull()
    expect(sentInWindow([], null, 'USD', RATES)).toBeNull()
    expect(sentInWindow([{ kind: 'token', tokenIdentifier: 'btkn1x', baseUnits: 1 }], [], 'USD', RATES)).toBeNull()
    expect(sentInWindow([sats(1)], [], 'USD', {})).toBeNull()
  })

  it('totals nothing as zero', () => {
    expect(totalValue([], 'USD', {})).toBe(0)
  })
})

describe('decide', () => {
  const limit = { currency: 'USD', amount: 100 }

  it('lets a send through up to the limit, and asks past it', () => {
    expect(decide({ limit, value: 79, sent: 21 })).toEqual({ ask: false })
    expect(decide({ limit, value: 79.01, sent: 21 })).toEqual({ ask: true, reason: 'over' })
  })

  it('asks for a split send whose sum passes the limit (I3)', () => {
    const first = spendValue(sats(60_000), 'USD', RATES)
    expect(decide({ limit, value: first, sent: 0 })).toEqual({ ask: false })
    const second = spendValue(sats(50_000), 'USD', RATES)
    expect(decide({ limit, value: second, sent: first })).toEqual({ ask: true, reason: 'over' })
  })

  it('asks when the value or the sum is unknown (I2)', () => {
    expect(decide({ limit, value: null, sent: 0 })).toEqual({ ask: true, reason: 'unknown' })
    expect(decide({ limit, value: 1, sent: null })).toEqual({ ask: true, reason: 'unknown' })
  })

  it('does not ask over a floating point remainder', () => {
    expect(decide({ limit: { currency: 'USD', amount: 0.3 }, value: 0.2, sent: 0.1 })).toEqual({ ask: false })
  })

  it('asks for any send at a limit of zero', () => {
    expect(decide({ limit: { currency: 'USD', amount: 0 }, value: 0.01, sent: 0 })).toEqual({ ask: true, reason: 'over' })
  })
})

describe('tightens', () => {
  const current = { currency: 'USD', amount: 100 }

  it('is a lower or equal limit in the same currency', () => {
    expect(tightens(current, { currency: 'USD', amount: 21 })).toBe(true)
    expect(tightens(current, { currency: 'USD', amount: 100 })).toBe(true)
    expect(tightens(current, { currency: 'USD', amount: 210 })).toBe(false)
  })

  it('takes any other currency as a raise', () => {
    expect(tightens(current, { currency: 'BRL', amount: 1 })).toBe(false)
  })
})

describe('waitPhase (I5)', () => {
  it('runs for the whole wait on the boot clock, then is ready', () => {
    const requested = { boot: 'b1', at: 1_000 }
    expect(waitPhase(requested, { boot: 'b1', ms: 1_000 })).toEqual({ phase: 'running', leftMs: LOOSEN_WAIT_MS, restarted: false })
    expect(waitPhase(requested, { boot: 'b1', ms: 1_000 + LOOSEN_WAIT_MS - 1 })).toEqual({
      phase: 'running',
      leftMs: 1,
      restarted: false,
    })
    expect(waitPhase(requested, { boot: 'b1', ms: 1_000 + LOOSEN_WAIT_MS })).toEqual({ phase: 'ready' })
  })

  it('counts the wait from a restart', () => {
    const requested = { boot: 'b1', at: 30 * HOUR }
    expect(waitPhase(requested, { boot: 'b2', ms: HOUR })).toEqual({
      phase: 'running',
      leftMs: LOOSEN_WAIT_MS - HOUR,
      restarted: true,
    })
    expect(waitPhase(requested, { boot: 'b2', ms: LOOSEN_WAIT_MS })).toEqual({ phase: 'ready' })
  })

  it('is the 24 hours of D1', () => {
    expect(LOOSEN_WAIT_MS).toBe(24 * HOUR)
    expect(WINDOW_MS).toBe(24 * HOUR)
  })
})

describe('the limit as typed', () => {
  it('reads digits with the language decimal mark', () => {
    expect(parseLimitInput('100', '.', 2)).toBe(100)
    expect(parseLimitInput(' 21,5 ', ',', 2)).toBe(21.5)
    expect(parseLimitInput('0', '.', 2)).toBe(0)
  })

  it('refuses what it would have to guess', () => {
    expect(parseLimitInput('', '.', 2)).toBeNull()
    expect(parseLimitInput('1.000', ',', 2)).toBeNull()
    expect(parseLimitInput('1,000.5', '.', 2)).toBeNull()
    expect(parseLimitInput('1.5', '.', 0)).toBeNull()
    expect(parseLimitInput('1.234', '.', 2)).toBeNull()
    expect(parseLimitInput('-5', '.', 2)).toBeNull()
    expect(parseLimitInput('1e3', '.', 2)).toBeNull()
    expect(parseLimitInput('5.', '.', 2)).toBeNull()
  })

  it('shows a limit so that it reads back as the same amount', () => {
    expect(limitInputText(540, ',', 2)).toBe('540')
    expect(limitInputText(21.5, ',', 2)).toBe('21,5')
    expect(limitInputText(15_000, '.', 0)).toBe('15000')
    expect(limitInputText(3.7000000000000002, '.', 2)).toBe('3.7')
    for (const [amount, mark] of [[92, '.'], [0.25, ','], [1_000_000, '.']] as const) {
      expect(parseLimitInput(limitInputText(amount, mark, 2), mark, 2)).toBe(amount)
    }
  })
})
