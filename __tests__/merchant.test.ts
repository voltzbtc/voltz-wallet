import i18n from '../src/i18n'
import {
  CHARGE_EXPIRY_SECS,
  MAX_CHARGE_SATS,
  MAX_INTEGER_DIGITS,
  MAX_WATCHED,
  WATCH_AFTER_EXPIRY_MS,
  chargePaidBy,
  chargeSats,
  chargedFigure,
  chargesToWatch,
  counterOffers,
  hasExpired,
  msLeft,
  newCharge,
  pressKey,
  typedSats,
  typedValue,
  watchedSince,
  type Charge,
  type ChargeRecord,
  type ChargeUnit,
  type ClosedPrinter,
  type CounterOffers,
  type LockState,
} from '../src/wallet/merchant'
import type { KeypadKey } from '../src/wallet/amountEntry'

const BRL: ChargeUnit = { kind: 'fiat', currency: 'BRL' }
const JPY: ChargeUnit = { kind: 'fiat', currency: 'JPY' }
const KWD: ChargeUnit = { kind: 'fiat', currency: 'KWD' }
const SATS: ChargeUnit = { kind: 'sats' }

const typeKeys = (keys: KeypadKey[], unit: ChargeUnit, from = '', rate: number | null = null): string =>
  keys.reduce((typed, key) => pressKey(typed, key, unit, rate), from)

describe('the keypad', () => {
  test('types digits and one decimal mark, as many decimals as the currency takes', () => {
    expect(typeKeys(['2', '1', 'decimal', '5', '0'], BRL)).toBe('21.50')
    // A third decimal of BRL is dropped, a second mark too.
    expect(typeKeys(['2', '1', 'decimal', '5', '0', '9', 'decimal'], BRL)).toBe('21.50')
    expect(typeKeys(['1', 'decimal', '2', '3', '4', '5'], KWD)).toBe('1.234')
  })

  test('takes no mark where the unit has no decimals', () => {
    expect(typeKeys(['2', '1', 'decimal', '0'], JPY)).toBe('210')
    expect(typeKeys(['2', '1', 'decimal', '0'], SATS)).toBe('210')
  })

  test('a mark first reads as 0, and a leading zero gives way to the next digit', () => {
    expect(typeKeys(['decimal', '5'], BRL)).toBe('0.5')
    expect(typeKeys(['0', '0', '7'], BRL)).toBe('7')
    expect(typeKeys(['0', 'decimal', '0', '5'], BRL)).toBe('0.05')
  })

  test('stops at MAX_INTEGER_DIGITS before the mark', () => {
    const nines = Array.from({ length: MAX_INTEGER_DIGITS + 3 }, () => '9' as KeypadKey)
    expect(typeKeys(nines, SATS)).toBe('9'.repeat(MAX_INTEGER_DIGITS))
    expect(typeKeys([...nines, 'decimal', '5'], BRL)).toBe(`${'9'.repeat(MAX_INTEGER_DIGITS)}.5`)
  })

  test('delete takes the last character, down to nothing, and nothing stays nothing', () => {
    expect(typeKeys(['del'], BRL, '21.5')).toBe('21.')
    expect(typeKeys(['del', 'del', 'del', 'del'], BRL, '21.5')).toBe('')
    expect(typeKeys(['del'], BRL, '')).toBe('')
  })

  test('the typed value reads a trailing mark and nothing typed as numbers', () => {
    expect(typedValue('')).toBe(0)
    expect(typedValue('21.')).toBe(21)
    expect(typedValue('0.05')).toBe(0.05)
  })
})

// One sat per unit of currency keeps the figures readable: a typed amount is its own count of sats.
const ONE_SAT = 100_000_000

describe('the most a charge takes', () => {
  test('is the largest amount the keypad types in sats', () => {
    const nines = Array.from({ length: MAX_INTEGER_DIGITS + 3 }, () => '9' as KeypadKey)
    expect(Number(typeKeys(nines, SATS))).toBe(MAX_CHARGE_SATS)
    expect(chargeSats(typeKeys(nines, SATS), SATS, null)).toBe(MAX_CHARGE_SATS)
  })

  test('is charged itself, and one sat more is not, in either unit', () => {
    expect(chargeSats(`${MAX_CHARGE_SATS}`, BRL, ONE_SAT)).toBe(MAX_CHARGE_SATS)
    expect(chargeSats(`${MAX_CHARGE_SATS + 1}`, BRL, ONE_SAT)).toBeNull()
    expect(chargeSats(`${MAX_CHARGE_SATS}`, SATS, null)).toBe(MAX_CHARGE_SATS)
    expect(chargeSats(`${MAX_CHARGE_SATS + 1}`, SATS, null)).toBeNull()
  })

  test('refuses the digit that would pass it at a known rate, and leaves the amount as it was', () => {
    // Ten sats per unit, so the ceiling falls one digit before the keypad's own.
    const rate = ONE_SAT / 10
    expect(typeKeys(['9'], BRL, '99999999', rate)).toBe('99999999')
    expect(typeKeys(['decimal', '9'], BRL, '99999999', rate)).toBe('99999999.9')
    // Half a sat over rounds up past it.
    expect(typeKeys(['decimal', '9', '5'], BRL, '99999999', rate)).toBe('99999999.9')
    expect(typeKeys(['1', 'decimal', '5'], BRL, '2', rate)).toBe('21.5')
  })

  test('holds no key before a rate is known, beyond the digits the keypad takes', () => {
    const nines = Array.from({ length: MAX_INTEGER_DIGITS + 3 }, () => '9' as KeypadKey)
    expect(typeKeys(nines, BRL)).toBe('9'.repeat(MAX_INTEGER_DIGITS))
  })

  test('never holds delete, also from an amount already past it', () => {
    const past = '9'.repeat(MAX_INTEGER_DIGITS)
    expect(chargeSats(past, BRL, 1000)).toBeNull()
    expect(typeKeys(['del'], BRL, past, 1000)).toBe(past.slice(0, -1))
    expect(typeKeys(['5'], BRL, '9999999', 1000)).toBe('9999999')
  })

  test('leaves the conversion of what is typed without a limit', () => {
    expect(typedSats('999999999', BRL, 265_920)).toBe(Math.round((999_999_999 / 265_920) * 1e8))
    expect(typedSats('999999999', BRL, 265_920)).toBeGreaterThan(MAX_CHARGE_SATS)
    expect(typedSats('', BRL, 265_920)).toBe(0)
    expect(typedSats('21', BRL, null)).toBeNull()
    expect(typedSats('21', SATS, null)).toBe(21)
  })
})

describe('what a charge asks for (I4)', () => {
  // Rates as the SDK gives them, fiat per BTC.
  test.each([
    ['BRL, 2 decimals', BRL, '21.00', 267_445.65339, Math.round((21 / 267_445.65339) * 1e8)],
    ['JPY, 0 decimals', JPY, '3150', 7_457_149.681129, Math.round((3150 / 7_457_149.681129) * 1e8)],
    ['KWD, 3 decimals', KWD, '6.125', 14_250.5, Math.round((6.125 / 14_250.5) * 1e8)],
  ])('%s converts at the rate with no margin', (_, unit, typed, rate, sats) => {
    expect(chargeSats(typed, unit, rate)).toBe(sats)
  })

  test('the BRL mock figure of the design is 7.852 sats', () => {
    expect(chargeSats('21.00', BRL, 267_445.65339)).toBe(7852)
  })

  test('sats are charged as typed', () => {
    expect(chargeSats('7852', SATS, null)).toBe(7852)
  })

  test('nothing typed, zero, or an amount that rounds to no sat cannot be charged', () => {
    expect(chargeSats('', BRL, 267_445.65)).toBeNull()
    expect(chargeSats('0.00', BRL, 267_445.65)).toBeNull()
    // A thousandth of a dinar at this rate is far below one sat.
    expect(chargeSats('0.001', KWD, 267_445_000_000)).toBeNull()
    expect(chargeSats('0', SATS, null)).toBeNull()
  })

  test('a currency amount without a rate cannot be charged', () => {
    expect(chargeSats('21', BRL, null)).toBeNull()
    expect(chargeSats('21', BRL, 0)).toBeNull()
    expect(chargeSats('21', BRL, Number.NaN)).toBeNull()
  })
})

const NOW = 1_796_750_000_000

const charge = (invoice: string, createdAt = NOW): Charge => newCharge(invoice, 7852, null, createdAt)

const record = (over: Partial<ChargeRecord> = {}): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice: 'lnbc78520n1shown',
  amountSat: 7852,
  paymentHash: '21'.repeat(32),
  madeAt: NOW / 1000 + 100,
  ...over,
})

describe('which receive pays a charge (I3)', () => {
  const shown = charge('lnbc78520n1shown')

  test('a completed Lightning receive of the same invoice pays it, whatever the case of the invoice', () => {
    expect(chargePaidBy([shown], record())).toBe(shown)
    expect(chargePaidBy([shown], record({ invoice: 'LNBC78520N1SHOWN' }))).toBe(shown)
  })

  test('a pending receive of the same invoice pays nothing yet', () => {
    expect(chargePaidBy([shown], record({ completed: false }))).toBeNull()
  })

  test('a receive of another invoice, or of no invoice, pays nothing', () => {
    expect(chargePaidBy([shown], record({ invoice: 'lnbc78520n1other' }))).toBeNull()
    // A Spark transfer of the same amount names no invoice.
    expect(chargePaidBy([shown], record({ invoice: null }))).toBeNull()
  })

  test('a record with no hash or no time still pays its charge', () => {
    expect(chargePaidBy([shown], record({ paymentHash: null, madeAt: null }))).toBe(shown)
  })

  test('a send of the same invoice pays nothing', () => {
    expect(chargePaidBy([shown], record({ direction: 'send' }))).toBeNull()
  })

  test('an earlier charge still watched is the one paid when its invoice lands', () => {
    const earlier = charge('lnbc1earlier', NOW - 700_000)
    expect(chargePaidBy([earlier, shown], record({ invoice: 'lnbc1earlier' }))).toBe(earlier)
  })
})

describe('the figure a charge was made for', () => {
  const t = i18n.t.bind(i18n)
  const made = (typed: string, currency: string, rate: number): Charge =>
    newCharge('lnbc1', 7852, { typed, currency, rate }, NOW)

  beforeAll(async () => {
    await i18n.changeLanguage('en-US')
  })

  test('is the typed amount in its own currency, with that currency’s decimals', () => {
    expect(chargedFigure(made('21.5', 'BRL', 623_456.78), t)).toBe('R$21.50')
    expect(chargedFigure(made('2100', 'JPY', 14_210_000), t)).toBe('JPY\u00a02,100')
    expect(chargedFigure(made('1.234', 'KWD', 28_121.021), t)).toBe('KWD\u00a01.234')
  })

  test('is the sats of a charge made in sats', () => {
    expect(chargedFigure(charge('lnbc1'), t)).toBe('7\u00a0852\u00a0sats')
  })
})

describe('time', () => {
  test('a charge expires CHARGE_EXPIRY_SECS after it was made', () => {
    const c = charge('lnbc1')
    expect(c.expiresAt - c.createdAt).toBe(CHARGE_EXPIRY_SECS * 1000)
    expect(msLeft(c, NOW + 1000)).toBe(599_000)
    expect(hasExpired(c, c.expiresAt - 1)).toBe(false)
    expect(hasExpired(c, c.expiresAt)).toBe(true)
    expect(msLeft(c, c.expiresAt + 5000)).toBe(0)
  })

  test('charges are watched until an hour past their expiry, the newest MAX_WATCHED at most', () => {
    const old = charge('lnbc1old', NOW - CHARGE_EXPIRY_SECS * 1000 - WATCH_AFTER_EXPIRY_MS)
    const recent = charge('lnbc1recent', NOW - CHARGE_EXPIRY_SECS * 1000 - WATCH_AFTER_EXPIRY_MS + 1)
    expect(chargesToWatch([old, recent], NOW).map(c => c.invoice)).toEqual(['lnbc1recent'])

    const many = Array.from({ length: MAX_WATCHED + 2 }, (_, i) => charge(`lnbc1n${i}`, NOW - i * 1000))
    const kept = chargesToWatch(many, NOW)
    expect(kept).toHaveLength(MAX_WATCHED)
    expect(kept.map(c => c.invoice)).not.toContain(`lnbc1n${MAX_WATCHED + 1}`)
    expect(kept[kept.length - 1].invoice).toBe('lnbc1n0')
  })

  test('the history is read from the oldest charge watched', () => {
    expect(watchedSince([])).toBeNull()
    expect(watchedSince([charge('a', NOW), charge('b', NOW - 90_500)])).toBe(Math.floor((NOW - 90_500) / 1000))
  })
})

describe('what the counter is offered', () => {
  const LOCKS: LockState[] = ['none', 'pinned', 'locked', 'guided', 'unknown']
  const PRINTERS: ClosedPrinter[] = ['reading', 'none', 'ready']
  const cells = [true, false].flatMap(phoneScreens =>
    LOCKS.flatMap(lock => PRINTERS.map(printer => ({ phoneScreens, lock, printer }))),
  )
  // Written out by cell rather than worked out by the same rule: every cell not named here offers nothing.
  const OFFERED: Record<string, CounterOffers> = {
    'true none reading': { print: null, send: true },
    'true none none': { print: 'open', send: true },
    'true none ready': { print: 'closed', send: true },
    'true pinned ready': { print: 'closed', send: false },
    'true locked ready': { print: 'closed', send: false },
    'true guided ready': { print: 'closed', send: false },
    'true unknown ready': { print: 'closed', send: false },
    'false none ready': { print: 'closed', send: false },
    'false pinned ready': { print: 'closed', send: false },
    'false locked ready': { print: 'closed', send: false },
    'false guided ready': { print: 'closed', send: false },
    'false unknown ready': { print: 'closed', send: false },
  }

  test('the table names cells that exist', () => {
    const names = cells.map(({ phoneScreens, lock, printer }) => `${phoneScreens} ${lock} ${printer}`)
    expect(names).toHaveLength(30)
    expect(names).toEqual(expect.arrayContaining(Object.keys(OFFERED)))
  })

  test.each(cells)(
    'phone screens $phoneScreens, lock $lock, printer $printer',
    ({ phoneScreens, lock, printer }) => {
      expect(counterOffers({ phoneScreens }, lock, printer)).toEqual(
        OFFERED[`${phoneScreens} ${lock} ${printer}`] ?? { print: null, send: false },
      )
    },
  )
})
