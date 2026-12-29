import i18n from '../src/i18n'
import {
  CHARGE_EXPIRY_SECS,
  MAX_CHARGE_SATS,
  MAX_INTEGER_DIGITS,
  MAX_WATCHED,
  NOTHING_TYPED,
  WATCH_AFTER_EXPIRY_MS,
  chargePaidBy,
  chargeRefusal,
  chargeSats,
  chargedFigure,
  chargedParts,
  chargesToWatch,
  counterOffers,
  digitsOnScreen,
  hasExpired,
  leastCharged,
  mostCharged,
  msLeft,
  newCharge,
  nextSale,
  pickUnit,
  pressKey,
  putBack,
  rateAfter,
  typeKey,
  typedSats,
  typedValue,
  unitFraction,
  unitOnScreen,
  watchedSince,
  type Charge,
  type ChargePrice,
  type ChargeRecord,
  type ChargeUnit,
  type ClosedPrinter,
  type CounterOffers,
  type LockState,
  type TypedCharge,
} from '../src/wallet/merchant'
import { fiatToSats, formatFiat, setNumberLanguage } from '../src/wallet/fiat'
import { PRICE_MAX_AGE_MS } from '../src/wallet/priceLine'
import type { KeypadKey } from '../src/wallet/amountEntry'

const BRL: ChargeUnit = { kind: 'fiat', currency: 'BRL' }
const JPY: ChargeUnit = { kind: 'fiat', currency: 'JPY' }
const KWD: ChargeUnit = { kind: 'fiat', currency: 'KWD' }
const SATS: ChargeUnit = { kind: 'sats' }
const BTC: ChargeUnit = { kind: 'btc' }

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

describe('bitcoin as the unit (I3, I4)', () => {
  test('takes eight places, and charges the typed figure times 1e8 with no rate', () => {
    expect(unitFraction(BTC)).toBe(8)
    expect(typeKeys(['0', 'decimal', '0', '0', '0', '0', '7', '8', '5', '2', '9'], BTC)).toBe('0.00007852')
    expect(chargeSats('0.00007852', BTC, null)).toBe(7852)
    expect(chargeSats('0.00000001', BTC, null)).toBe(1)
    // Figures a double does not hold: 0.29 times 1e8 is 28999999.999999996.
    expect(chargeSats('0.29', BTC, null)).toBe(29_000_000)
    expect(chargeSats('1.13', BTC, null)).toBe(113_000_000)
  })

  test('takes no rate into account', () => {
    expect(chargeSats('0.00007852', BTC, 267_445.65339)).toBe(7852)
  })

  test('stops at the one limit every unit has, with or without a price', () => {
    for (const rate of [null, 267_445.65339]) {
      expect(typeKeys(['9', 'decimal', ...Array.from({ length: 8 }, () => '9' as KeypadKey)], BTC, '', rate)).toBe('9.99999999')
      expect(typeKeys(['1', '0'], BTC, '', rate)).toBe('1')
    }
    expect(chargeSats('9.99999999', BTC, null)).toBe(MAX_CHARGE_SATS)
    expect(chargeSats('10', BTC, null)).toBeNull()
  })
})

describe('why an amount cannot be charged', () => {
  test('over the limit in any unit, and under one sat in a currency', () => {
    expect(chargeRefusal('1000000000', SATS, null)).toBe('over')
    expect(chargeRefusal('10', BTC, null)).toBe('over')
    expect(chargeRefusal('9999999', BRL, 100_000)).toBe('over')
    expect(chargeRefusal('0.001', KWD, 267_445_000_000)).toBe('under')
  })

  test('nothing is said of an amount that can be charged, of none, of a zero, or before a rate', () => {
    expect(chargeRefusal('999999999', SATS, null)).toBeNull()
    expect(chargeRefusal('21', BRL, 267_445.65339)).toBeNull()
    expect(chargeRefusal('', BRL, 267_445.65339)).toBeNull()
    expect(chargeRefusal('0.0', BRL, 267_445.65339)).toBeNull()
    expect(chargeRefusal('9999999', BRL, null)).toBeNull()
  })
})

describe('the limit in the unit on screen', () => {
  const t = (key: string, opts?: Record<string, unknown>): string => i18n.t(key, opts) as string
  beforeAll(async () => {
    await i18n.changeLanguage('pt-BR')
  })

  test('sats, bitcoin and the currency each name it their own way', () => {
    expect(mostCharged(SATS, null, t)).toBe('999\u00a0999\u00a0999\u00a0sats')
    expect(mostCharged(BTC, null, t)).toBe('9,99999999\u00a0BTC')
    expect(mostCharged(BRL, 500_000, t)).toBe('R$\u00a04.999.999,99')
  })

  test('typed back as drawn, a currency’s limit is charged', () => {
    for (const rate of [100_000, 267_445.65339, 333_333.33, 500_000, 7_457_149.681129]) {
      const drawn = mostCharged(BRL, rate, t).replace(/[^0-9,]/g, '').replace(',', '.')
      expect(chargeSats(drawn, BRL, rate)).not.toBeNull()
    }
  })
})

// `rate` is null both while a price is read and when it is missing, and only the second takes the currency away.
describe('what is typed, and the unit it is in (I5)', () => {
  const READING: ChargePrice = { currency: 'BRL', rate: null, missing: false }
  const MISSING: ChargePrice = { currency: 'BRL', rate: null, missing: true }
  const KNOWN: ChargePrice = { currency: 'BRL', rate: 267_445.65339, missing: false }
  const type = (keys: string, price: ChargePrice, from: TypedCharge = NOTHING_TYPED): TypedCharge =>
    [...keys].reduce(
      (entry, key) => typeKey(entry, key === '.' ? 'decimal' : key === '<' ? 'del' : (key as KeypadKey), price),
      from,
    )
  const onScreen = (entry: TypedCharge, price: ChargePrice): [string, string] => [
    unitOnScreen(entry, price).kind,
    digitsOnScreen(entry, price),
  ]

  test('opens in the currency, and in sats once the price is known to be missing', () => {
    expect(onScreen(NOTHING_TYPED, READING)).toEqual(['fiat', ''])
    expect(onScreen(NOTHING_TYPED, KNOWN)).toEqual(['fiat', ''])
    expect(onScreen(NOTHING_TYPED, MISSING)).toEqual(['sats', ''])
  })

  test('a price that lands turns the screen from nothing, and moves neither digits nor a pick', () => {
    expect(onScreen(type('78', MISSING), KNOWN)).toEqual(['sats', '78'])
    expect(onScreen(pickUnit(NOTHING_TYPED, 'sats', MISSING), KNOWN)).toEqual(['sats', ''])
    expect(onScreen(pickUnit(NOTHING_TYPED, 'btc', MISSING), KNOWN)).toEqual(['btc', ''])
    // Typed and taken back is nothing typed.
    expect(onScreen(type('78<<', MISSING), KNOWN)).toEqual(['fiat', ''])
  })

  test('a price that turns out missing leaves the digits typed in the currency, and in the currency', () => {
    const typed = type('21', READING)
    expect(onScreen(typed, MISSING)).toEqual(['fiat', '21'])
    expect(onScreen(type('<5', MISSING, typed), MISSING)).toEqual(['fiat', '25'])
    expect(onScreen(typed, KNOWN)).toEqual(['fiat', '21'])
    // With the last digit goes the reason to stay in a currency nothing converts.
    expect(onScreen(type('<<', MISSING, typed), MISSING)).toEqual(['sats', ''])
    expect(onScreen(pickUnit(typed, 'sats', MISSING), MISSING)).toEqual(['sats', ''])
    expect(onScreen(nextSale(typed), MISSING)).toEqual(['sats', ''])
    expect(onScreen(pickUnit(NOTHING_TYPED, 'fiat', READING), MISSING)).toEqual(['sats', ''])
    // Digits of another currency are another amount, and hold nothing here.
    expect(onScreen({ ...typed, unit: JPY }, MISSING)).toEqual(['sats', ''])
  })

  test('sats typed where a picked currency has no price stay sats when it comes', () => {
    const picked = pickUnit(NOTHING_TYPED, 'fiat', READING)
    expect(onScreen(type('78', MISSING, picked), KNOWN)).toEqual(['sats', '78'])
    // With nothing typed the pick still stands.
    expect(onScreen(picked, KNOWN)).toEqual(['fiat', ''])
  })

  test('the last digit taken back leaves the unit it was in, or the next digits would be another amount', () => {
    const late = type('78', MISSING)
    expect(onScreen(type('<<', KNOWN, late), KNOWN)).toEqual(['sats', ''])
    expect(onScreen(type('<<500', KNOWN, late), KNOWN)).toEqual(['sats', '500'])
  })

  test('the unit picked outranks the one of the digits, which then count for nothing', () => {
    expect(onScreen({ digits: '21', unit: BRL, picked: 'sats' }, KNOWN)).toEqual(['sats', ''])
  })

  test('digits of another currency count for nothing', () => {
    const euros: ChargePrice = { ...KNOWN, currency: 'EUR' }
    expect(onScreen(type('21', KNOWN), euros)).toEqual(['fiat', ''])
  })

  test('a pick converts the digits through sats', () => {
    const typed = type('21.00', KNOWN)
    expect(onScreen(pickUnit(typed, 'sats', KNOWN), KNOWN)).toEqual(['sats', '7852'])
    expect(onScreen(pickUnit(typed, 'btc', KNOWN), KNOWN)).toEqual(['btc', '0.00007852'])
    const sats = pickUnit(typed, 'sats', KNOWN)
    expect(onScreen(pickUnit(sats, 'btc', KNOWN), KNOWN)).toEqual(['btc', '0.00007852'])
    expect(onScreen(pickUnit(sats, 'fiat', KNOWN), KNOWN)).toEqual(['fiat', '21'])
  })

  test.each([
    ['USD', 110_000, 4],
    ['JPY', 16_000_000, 3],
    ['BRL', 600_000, 0],
  ] as const)('sats under the smallest step of %s keep their count through the switch, and say the least', (currency, rate, most) => {
    const price: ChargePrice = { currency, rate, missing: false }
    const unit: ChargeUnit = { kind: 'fiat', currency }
    for (const count of [1, 3, 4, 21, 7852]) {
      const sats = type(String(count), price, pickUnit(NOTHING_TYPED, 'sats', price))
      const fiat = pickUnit(sats, 'fiat', price)
      const lost = count <= most
      expect([count, fiat.digits === '0', fiat.tooSmall]).toEqual([count, lost, lost ? count : undefined])
      expect(chargeRefusal(fiat.digits, unit, rate, fiat.tooSmall)).toBe(lost ? 'under' : null)
      if (lost) {
        // Nothing is charged for a zero, and the sats come back from it in either unit and through both.
        expect(chargeSats(fiat.digits, unit, rate)).toBeNull()
        const again = pickUnit(fiat, 'fiat', price)
        expect(pickUnit(again, 'sats', price).digits).toBe(String(count))
        const btc = pickUnit(fiat, 'btc', price)
        expect([btc.digits, btc.tooSmall]).toEqual([`0.0000000${count}`, undefined])
        expect(pickUnit(btc, 'sats', price).digits).toBe(String(count))
      }
    }
  })

  test('a key takes the sats behind a zero away with it, and a zero that was typed says nothing', () => {
    const cents: ChargePrice = { currency: 'USD', rate: 110_000, missing: false }
    const USD: ChargeUnit = { kind: 'fiat', currency: 'USD' }
    const zero = pickUnit(type('3', cents, pickUnit(NOTHING_TYPED, 'sats', cents)), 'fiat', cents)
    for (const [key, digits] of [['5', '5'], ['<', ''], ['.', '0.']]) {
      const next = type(key, cents, zero)
      expect([next.digits, next.tooSmall]).toEqual([digits, undefined])
      expect(chargeRefusal(next.digits, USD, cents.rate, next.tooSmall)).toBeNull()
    }
    expect(chargeRefusal('0', USD, cents.rate)).toBeNull()
    // The next sale and an amount put back start with none.
    expect(nextSale(zero).tooSmall).toBeUndefined()
    expect(putBack(zero, '21', USD).tooSmall).toBeUndefined()
  })

  test('the least is the smallest step of the currency, or a sat where the step is worth none', () => {
    const say = (key: string, opts?: Record<string, unknown>) => `${key} ${opts?.amount}`
    expect(leastCharged({ kind: 'fiat', currency: 'USD' }, 110_000, say)).toBe(formatFiat(0.01, 'USD'))
    expect(leastCharged({ kind: 'fiat', currency: 'JPY' }, 16_000_000, say)).toBe(formatFiat(1, 'JPY'))
    expect(leastCharged({ kind: 'fiat', currency: 'KWD' }, 28_000, say)).toBe(formatFiat(0.001, 'KWD'))
    // The step a zero came from is worth sats, whatever became of the price since.
    expect(leastCharged({ kind: 'fiat', currency: 'USD' }, null, say)).toBe(formatFiat(0.01, 'USD'))
    expect(leastCharged({ kind: 'fiat', currency: 'IDR' }, 3_000_000_000, say)).toBe('receive.limitSats 1')
    expect(leastCharged({ kind: 'sats' }, null, say)).toBe('receive.limitSats 1')
  })

  test('a pick of the unit on screen keeps the digits as they are, and is a pick', () => {
    expect(pickUnit(type('21.50', KNOWN), 'fiat', KNOWN)).toEqual({ digits: '21.50', unit: BRL, picked: 'fiat' })
    expect(onScreen(pickUnit(type('78', MISSING), 'sats', MISSING), KNOWN)).toEqual(['sats', '78'])
  })

  test.each([
    ['still read', READING],
    ['missing', MISSING],
  ])('with a price %s, sats and bitcoin convert and a currency clears', (_, price) => {
    const sats = type('7852', price, pickUnit(NOTHING_TYPED, 'sats', price))
    const btc = pickUnit(sats, 'btc', price)
    expect(onScreen(btc, price)).toEqual(['btc', '0.00007852'])
    expect(onScreen(pickUnit(btc, 'sats', price), price)).toEqual(['sats', '7852'])
    expect(pickUnit(sats, 'fiat', price).digits).toBe('')
    expect(pickUnit(btc, 'fiat', price).digits).toBe('')
    expect(pickUnit(type('21', READING), 'sats', READING).digits).toBe('')
  })

  test('a conversion past the limit or past the digits the keys take is shown, says so, and can be taken back', () => {
    const cheap: ChargePrice = { currency: 'IDR', rate: 1_700_000_000, missing: false }
    const most = pickUnit(type('999999999', cheap, pickUnit(NOTHING_TYPED, 'sats', cheap)), 'fiat', cheap)
    expect(most.digits.length).toBeGreaterThan(MAX_INTEGER_DIGITS)
    expect(digitsOnScreen(type('5', cheap, most), cheap)).toBe(most.digits)
    expect(digitsOnScreen(type('<', cheap, most), cheap)).toBe(most.digits.slice(0, -1))
    const over = pickUnit(type('9999999', READING), 'fiat', READING)
    expect(chargeRefusal(pickUnit(over, 'sats', { ...KNOWN, rate: 100_000 }).digits, SATS, null)).toBe('over')
    expect(fiatToSats(9_999_999, 100_000)).toBeGreaterThan(MAX_CHARGE_SATS)
  })

  test('an amount put back reads in the unit it was charged in, whatever was picked', () => {
    for (const from of [NOTHING_TYPED, pickUnit(NOTHING_TYPED, 'btc', KNOWN), pickUnit(NOTHING_TYPED, 'fiat', KNOWN)]) {
      expect(onScreen(putBack(from, '7852', SATS), KNOWN)).toEqual(['sats', '7852'])
      expect(onScreen(putBack(from, '21', BRL), KNOWN)).toEqual(['fiat', '21'])
    }
    // It picks nothing by itself.
    expect(putBack(NOTHING_TYPED, '7852', SATS).picked).toBeNull()
  })

  test('the next sale has nothing typed and the unit that was picked', () => {
    expect(onScreen(nextSale(type('1', KNOWN, pickUnit(NOTHING_TYPED, 'btc', KNOWN))), KNOWN)).toEqual(['btc', ''])
    // Sats typed for want of a price were no choice, so the next sale is in the currency again.
    expect(onScreen(nextSale(type('78', MISSING)), KNOWN)).toEqual(['fiat', ''])
  })
})

test('the figure in its parts is the figure Paid and the paper state, in any language', () => {
  const t = (key: string, opts?: Record<string, unknown>): string => i18n.t(key, opts) as string
  try {
    for (const language of ['pt-BR', 'en-US', 'de', 'pt-PT', 'ja', 'ar', 'he', 'fr-CA']) {
      setNumberLanguage(language)
      for (const currency of ['BRL', 'USD', 'JPY', 'KWD', 'CHF']) {
        const paid = newCharge('lnbc1', 7852, { typed: '1234.5', currency, rate: 1 }, 0)
        const { money, figure } = chargedParts(paid, t)
        expect(`${money!.before}${figure}${money!.after}`).toBe(chargedFigure(paid, t))
        expect(figure).toMatch(/^\d.*\d$/)
      }
    }
  } finally {
    setNumberLanguage('pt-BR')
  }
  expect(chargedParts({ sats: 7852, fiat: null }, t)).toEqual({ figure: '7\u00a0852', money: null, unit: 'sats' })
})

const NOW = 1_796_750_000_000

const charge = (invoice: string, createdAt = NOW): Charge => newCharge(invoice, 7852, null, createdAt)

const record = (over: Partial<ChargeRecord> = {}): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice: 'lnbc78520n1shown',
  amountSat: 7852,
  paymentHash: '21'.repeat(32),
  preimage: null,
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

describe('rateAfter', () => {
  const known = (value: number, readAt: number) => ({ kind: 'known' as const, value, readAt })
  const AGE = PRICE_MAX_AGE_MS

  test('the newest read wins whatever the order of the answers', () => {
    expect(rateAfter(known(1, 1_000), { value: 2, readAt: 2_000 }, 3_000)).toEqual(known(2, 2_000))
    expect(rateAfter(known(2, 2_000), { value: 1, readAt: 1_000 }, 3_000)).toEqual(known(2, 2_000))
    expect(rateAfter({ kind: 'reading' }, { value: 1, readAt: 1_000 }, 3_000)).toEqual(known(1, 1_000))
    expect(rateAfter({ kind: 'none' }, { value: 1, readAt: 1_000 }, 3_000)).toEqual(known(1, 1_000))
  })

  test('a price held from before the clock was set back gives way to the next one', () => {
    expect(rateAfter(known(1, 9_000), { value: 2, readAt: 1_000 }, 2_000)).toEqual(known(2, 1_000))
  })

  test('a read that brought nothing leaves a price only while it counts', () => {
    expect(rateAfter(known(1, 0), null, AGE - 1)).toEqual(known(1, 0))
    expect(rateAfter(known(1, 0), null, AGE)).toEqual({ kind: 'lapsed' })
    expect(rateAfter(known(1, 9_000), null, 2_000)).toEqual({ kind: 'lapsed' })
  })

  test('only a start with no price says there is none, and a price that was known has lapsed', () => {
    expect(rateAfter({ kind: 'reading' }, null, 0)).toEqual({ kind: 'none' })
    expect(rateAfter({ kind: 'none' }, null, 0)).toEqual({ kind: 'none' })
    expect(rateAfter({ kind: 'again' }, null, 0)).toEqual({ kind: 'lapsed' })
    expect(rateAfter({ kind: 'lapsed' }, null, 0)).toEqual({ kind: 'lapsed' })
    expect(rateAfter({ kind: 'lapsed' }, { value: 1, readAt: 1_000 }, 3_000)).toEqual(known(1, 1_000))
  })
})
