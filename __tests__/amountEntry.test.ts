import { entryText, pressAmountKey, stripZeros, type EntryRules, type KeypadKey } from '../src/wallet/amountEntry'
import { setNumberLanguage } from '../src/wallet/fiat'

const DIGITS: KeypadKey[] = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']
const FREE: EntryRules = { places: Infinity }

const type = (keys: string, rules: EntryRules, from = ''): string =>
  [...keys].reduce((entry, key) => pressAmountKey(entry, key === '.' ? 'decimal' : (key as KeypadKey), rules), from)

describe('a digit', () => {
  test('goes to the end of the entry', () => {
    expect(type('210', { places: 0 })).toBe('210')
    expect(type('21.05', { places: 2 })).toBe('21.05')
  })

  test('takes the place of a lone zero, and a zero after it adds nothing', () => {
    expect(type('05', FREE)).toBe('5')
    expect(type('000', FREE)).toBe('0')
    expect(type('0.05', FREE)).toBe('0.05')
    expect(type('10', FREE)).toBe('10')
  })

  test('is refused past the places the unit takes, and only after the mark', () => {
    expect(type('1.239', { places: 2 })).toBe('1.23')
    expect(type('1.5', { places: 0 }, '1.')).toBe('1.')
    expect(type('123456', { places: 2 })).toBe('123456')
  })

  test('is taken without end where the places are not counted', () => {
    expect(type(`0.${'1'.repeat(30)}`, FREE)).toBe(`0.${'1'.repeat(30)}`)
    expect(type('9'.repeat(30), FREE)).toBe('9'.repeat(30))
  })

  test('is refused past the whole digits, which leave the places alone', () => {
    const rules = { places: 2, wholeDigits: 3 }
    expect(type('1234', rules)).toBe('123')
    expect(type('1234.567', rules)).toBe('123.56')
    expect(type('0', { places: 0, wholeDigits: 1 })).toBe('0')
    expect(type('07', { places: 0, wholeDigits: 1 })).toBe('7')
  })
})

describe('the decimal mark', () => {
  test('is kept as a dot, once', () => {
    expect(type('1..5.', FREE)).toBe('1.5')
    expect(pressAmountKey('1.', 'decimal', FREE)).toBe('1.')
  })

  test('typed first reads as zero and a mark', () => {
    expect(type('.5', FREE)).toBe('0.5')
    expect(type('0.', FREE)).toBe('0.')
  })

  test('is refused where the unit has no places, first or after a digit', () => {
    expect(type('.', { places: 0 })).toBe('')
    expect(type('1.5', { places: 0 })).toBe('15')
  })
})

describe('delete', () => {
  test('takes the last character, the mark included, down to nothing', () => {
    expect(pressAmountKey('1.5', 'del', FREE)).toBe('1.')
    expect(pressAmountKey('1.', 'del', FREE)).toBe('1')
    expect(pressAmountKey('1', 'del', FREE)).toBe('')
    expect(pressAmountKey('', 'del', FREE)).toBe('')
  })

  test('still works on an entry longer than the rules take, which no digit makes longer', () => {
    const rules = { places: 2, wholeDigits: 9 }
    for (const long of ['1234567890', '1.2345']) {
      expect(DIGITS.map(key => pressAmountKey(long, key, rules))).toEqual(DIGITS.map(() => long))
      expect(pressAmountKey(long, 'del', rules)).toBe(long.slice(0, -1))
    }
  })
})

// parseFloat and Number both read what was typed, whatever the order of the keys.
test('no order of keys makes an entry that does not read as a number', () => {
  const keys: KeypadKey[] = [...DIGITS, 'decimal', 'del']
  let entry = ''
  let seed = 7
  for (let i = 0; i < 5000; i += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648
    entry = pressAmountKey(entry, keys[Math.floor((seed / 2147483648) * keys.length)]!, { places: 8, wholeDigits: 9 })
    expect(entry).toMatch(/^$|^(?:0|[1-9]\d{0,8})(?:\.\d{0,8})?$/)
  }
})

describe('the entry as it reads', () => {
  afterEach(() => setNumberLanguage('en'))

  test('takes the separators of the language, with the mark as it is typed', () => {
    setNumberLanguage('pt-BR')
    expect(entryText('1234567.8', false)).toBe('1.234.567,8')
    expect(entryText('21.', false)).toBe('21,')
    expect(entryText('0.000042', false)).toBe('0,000042')
  })

  test('groups sats their own way in every language', () => {
    setNumberLanguage('pt-BR')
    expect(entryText('7852', true)).toBe('7\u00a0852')
  })

  test('reads 0 with nothing typed', () => {
    expect(entryText('', false)).toBe('0')
    expect(entryText('', true)).toBe('0')
  })
})

test('a converted figure keeps no place it does not need, and a whole one keeps its zeros', () => {
  expect(stripZeros('21.00')).toBe('21')
  expect(stripZeros('21.50')).toBe('21.5')
  expect(stripZeros('2100')).toBe('2100')
})
