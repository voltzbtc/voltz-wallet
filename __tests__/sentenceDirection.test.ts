import fs from 'fs'
import path from 'path'
import i18n from 'i18next'
import '../src/i18n'
import { holdAmountsInLine, holdDirection, holdNumbers, joinPhones, openLineRTL, opensRTL } from '../src/i18n/direction'
import { LANGUAGES, isRTL } from '../src/i18n/languages'
import ar from '../src/i18n/locales/ar.json'
import he from '../src/i18n/locales/he.json'
import ur from '../src/i18n/locales/ur.json'
import { configureFiatFormats, formatFiat, setLocalCurrency } from '../src/wallet/fiat'
import { formatSats } from '../src/wallet/amount'

const ISOLATES = /[⁦-⁩]/g
const RLM = '\u200F'
// Held whole, in its own direction.
const wholeRTL = (amount: string) => `\u2067${amount}\u2069`
const wholeLTR = (amount: string) => `\u2066${amount}\u2069`

afterEach(async () => {
  setLocalCurrency([])
  configureFiatFormats([], 'en-US')
  await i18n.changeLanguage('en-US')
})

// A figure placed in a translated sentence is out of Figure's reach, so i18next holds it where it
// fills the placeholder in. Measured with CoreText and ICU's bidi: `R$` read `$R` in a right-to-left
// paragraph, and a minus beside digits landed on their far side.
describe.each(['ar', 'he', 'ur'])('in %s', language => {
  beforeEach(async () => {
    await i18n.changeLanguage(language)
  })

  test('money in a sentence keeps its pieces', () => {
    const price = formatFiat(421_691.66, 'BRL')
    // As a control, this figure is one the bidi algorithm takes apart.
    expect(holdDirection(price)).not.toBe(price)
    const line = i18n.t('home.bitcoinPrice', { price })
    expect(line).toContain(holdDirection(price))
    expect(line.replace(ISOLATES, '')).toBe(i18n.t('home.bitcoinPrice', { price: '\u0000' }).replace('\u0000', price))
  })

  test('every money placeholder is held, a limit and a fee included', () => {
    const min = formatFiat(-12, 'USD')
    expect(i18n.t('receive.range', { min, max: min })).toContain(holdDirection(min))
    expect(i18n.t('send.plusFee', { fee: min })).toContain(holdDirection(min))
  })

  // The approximate lines carry money too, under the same placeholder name as every other figure.
  test('an approximate figure is held as any other money', () => {
    const amount = formatFiat(12.5, 'BRL')
    for (const key of ['receive.approxFiat', 'send.approxFiat', 'send.approxAmount']) {
      expect(i18n.t(key, { amount })).toContain(holdDirection(amount))
    }
  })

  test('a figure its caller already held is not held twice', () => {
    const held = holdDirection(formatFiat(421_691.66, 'BRL'))
    expect(i18n.t('home.bitcoinPrice', { price: held })).toContain(held)
    const isolates = (text: string) => text.match(ISOLATES)?.length ?? 0
    expect(isolates(i18n.t('home.bitcoinPrice', { price: held }))).toBe(isolates(held))
  })

  test('sats, whose figure holds together, are left alone', () => {
    const amount = formatSats(47_112)
    expect(i18n.t('home.sats', { amount })).not.toMatch(ISOLATES)
  })

  // These leave the app through Share and mail, where an invisible isolate or mark breaks a paste.
  test('a value that is not money is never touched', () => {
    const unseen = /[\u200F\u2066-\u2069]/
    expect(i18n.t('useDomain.stepLine', { label: 'TXT', value: 'v=spf1 -all' })).not.toMatch(unseen)
    expect(i18n.t('withdrawal.receiptRef', { ref: 'ref-1a2b' })).not.toMatch(unseen)
    expect(i18n.t('recover.mailBody', { pubkey: '02ab12cd', reference: 'ref-9' })).not.toMatch(unseen)
    expect(i18n.t('recover.mailSubject')).not.toMatch(unseen)
  })
})

const COINS = [
  { id: 'EUR', symbol: '€', fractionSize: 2 },
  { id: 'JPY', symbol: '¥', fractionSize: 0 },
  { id: 'CHF', symbol: 'CHF', fractionSize: 2 },
  // As the SDK's feed writes them, some with a full stop in front and some without.
  { id: 'SAR', symbol: '.\u0631.\u0633', fractionSize: 2 },
  { id: 'KWD', symbol: '.\u062F.\u0643', fractionSize: 3 },
  { id: 'AED', symbol: '\u062F.\u0625', fractionSize: 2 },
  { id: 'AFN', symbol: '\u060B', fractionSize: 2 },
  { id: 'CNY', symbol: '元', fractionSize: 2 },
  { id: 'AMD', symbol: 'դր.', fractionSize: 2 },
]

// The lines of a locale file by their keys.
function linesOf(file: object, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(file).flatMap(([key, value]) =>
      typeof value === 'string' ? [[prefix + key, value]] : Object.entries(linesOf(value, `${prefix}${key}.`)),
    ),
  )
}

async function speak(language: string): Promise<void> {
  await i18n.changeLanguage(language)
  configureFiatFormats(COINS as Parameters<typeof configureFiatFormats>[0], language)
}

// Measured with java.text.Bidi and CoreText over every money line of the three languages, in the
// direction each platform gives the paragraph (docs/i18n.md). The balance reads `US$ 48,628.89`, and the
// line below it has to agree.
describe('an amount in a line that runs the other way', () => {
  test.each(['ar', 'he'])('in %s a line with no letter of the language holds it whole', async language => {
    await speak(language)
    for (const currency of ['USD', 'BRL', 'EUR', 'JPY', 'CHF', 'SAR']) {
      const price = formatFiat(48_628.89, currency)
      expect(i18n.t('home.priceOfOneBitcoin', { price })).toBe(`1\u00A0BTC = ${wholeRTL(holdDirection(price))}`)
      const amount = `${formatSats(1234)} sats`
      expect(i18n.t('notice.withFiat', { amount, fiat: price })).toBe(`${amount} (≈ ${wholeRTL(holdDirection(price))})`)
    }
  })

  // The amount is held by the direction the line takes, so it stands as it does after a name of the language.
  test.each(['ar', 'he'])('in %s a sentence that a Latin name opens holds its amount as any other does', async language => {
    await speak(language)
    const native = language === 'ar' ? 'اسم' : 'שם'
    for (const currency of ['USD', 'EUR', 'CHF', 'SAR']) {
      const sold = (name: string) => i18n.t('store.namePrice', { name, price: formatFiat(21, currency) })
      expect(sold('alice@usevoltz.app')).toBe(RLM + sold(native).replace(native, 'alice@usevoltz.app'))
    }
    expect(i18n.t('store.namePrice', { name: 'Alice', price: formatFiat(21, 'USD') })).not.toMatch(/\u2067/)
  })

  // Every line of the locale files, so one added later is covered. The other values are sats.
  test.each([
    ['ar', ar],
    ['he', he],
    ['ur', ur],
  ])('in %s no line that reads left to right leaves an amount loose', async (language, file) => {
    await speak(language)
    const keys = Object.keys(linesOf(file))
    const price = formatFiat(48_628.89, 'EUR')
    let turned = 0
    for (const key of keys) {
      const line = i18n.t(key, { price, limit: price, sent: price, fiat: price, amount: `${formatSats(1234)} sats`, name: 'Alice' })
      if (line.includes(price) && (language === 'ur' ? /[\u0600-\u06FF]/.test(line) : !opensRTL(line))) {
        turned += 1
        expect([key, line]).toEqual([key, expect.stringContaining(language === 'ur' ? wholeLTR(price) : wholeRTL(price))])
      }
    }
    expect(turned).toBeGreaterThanOrEqual(language === 'ur' ? 3 : 2)
  })

  // After an Arabic letter the digits do not take the sign with them, and a loose `€12.50` reads `12.50€`.
  test('in ur a bare sign is held to its digits beside Urdu, and left alone where no Urdu stands', async () => {
    await speak('ur')
    const price = formatFiat(12.5, 'EUR')
    expect(price).toBe('€12.50')
    expect(i18n.t('home.bitcoinPrice', { price })).toContain(wholeLTR(price))
    expect(i18n.t('street.bioOffFace', { limit: price })).toContain(wholeLTR(price))
    expect(i18n.t('home.priceOfOneBitcoin', { price })).toBe(`1\u00A0BTC = ${price}`)
    expect(i18n.t('send.approxFiat', { amount: price })).toBe(`≈ ${price}`)
  })

  // Loose, the symbol's full stop goes to the other side of the digits, where it reads as a decimal mark.
  test.each(['SAR', 'KWD', 'AED'])('in ur an amount in %s is held whole where the line runs left to right', async currency => {
    await speak('ur')
    const price = formatFiat(48_628.89, currency)
    expect(price.startsWith(`${COINS.find(coin => coin.id === currency)?.symbol}\u00A048,628.89`)).toBe(true)
    expect(i18n.t('home.priceOfOneBitcoin', { price })).toBe(`1\u00A0BTC = ${wholeRTL(price)}`)
    const amount = `${formatSats(1234)} sats`
    expect(i18n.t('notice.withFiat', { amount, fiat: price })).toBe(`${amount} (≈ ${wholeRTL(price)})`)
    // In a line that runs its own way it reads right as it stands.
    expect(i18n.t('home.bitcoinPrice', { price })).not.toMatch(ISOLATES)
    expect(i18n.t('send.approxFiat', { amount: price })).toBe(`≈ ${price}`)
  })

  test('in ur an amount that opens another is not cut out of it', async () => {
    await speak('ur')
    const [min, max] = [formatFiat(1, 'JPY'), formatFiat(12, 'JPY')]
    expect([min, max]).toEqual(['¥1', '¥12'])
    const line = i18n.t('receive.range', { min, max })
    expect(line).toContain(wholeLTR(max))
    expect(line.split(wholeLTR(min))).toHaveLength(2)
    expect(line.match(ISOLATES)).toHaveLength(4)
  })

  // A word has no sign to hold it, so beside `Face ID` a loose one goes with those words.
  test.each(['CHF', 'CNY', 'AMD'])('the symbol of %s, a word, stays with its digits in a line that runs right to left', async currency => {
    await speak('ar')
    const limit = formatFiat(21, currency)
    const line = i18n.t('street.offWaitingFace', { when: 'غداً', limit })
    expect(line).toContain(`${RLM}${wholeRTL(limit)}`)
    expect(i18n.t('street.offWaitingFace', { when: 'غداً', limit: formatFiat(21, 'EUR') })).not.toMatch(ISOLATES)
  })

  // The sign is the one strong character of the line, and an isolate would hide it from the paragraph.
  test('in ur a sign that runs right to left itself stays loose', async () => {
    await speak('ur')
    const amount = formatFiat(12.5, 'AFN')
    expect(amount).toBe('\u060B12.50')
    expect(i18n.t('send.approxFiat', { amount })).toBe(`≈ ${amount}`)
    expect(i18n.t('home.bitcoinPrice', { price: amount })).not.toMatch(ISOLATES)
  })

  test('a line that already reads right keeps every character', async () => {
    await speak('ar')
    const amount = formatFiat(12.5, 'USD')
    // No letter but the amount's own mark says which way this line runs, so it stays in sight.
    expect(i18n.t('send.approxFiat', { amount })).toBe(`≈ ${holdDirection(amount)}`)
    expect(i18n.t('home.bitcoinPrice', { price: amount })).not.toMatch(/\u2067/)
  })

  test.each(['ar', 'he', 'ur'])('in %s sats and tokens carry no mark, whatever opens the line', async language => {
    await speak(language)
    for (const key of ['convert.rateSats', 'receive.sats', 'merchant.approxSats']) {
      expect(i18n.t(key, { ticker: 'USDB', amount: formatSats(1234) })).not.toMatch(ISOLATES)
    }
    expect(i18n.t('stable.usdbBalance', { ticker: 'USDB', amount: '0' })).toBe('0\u00A0USDB')
  })

  test('a line passes through Figure and through a second sentence unchanged', async () => {
    await speak('he')
    const price = formatFiat(48_628.89, 'USD')
    const line = i18n.t('home.priceOfOneBitcoin', { price })
    expect(holdDirection(line)).toBe(line)
    expect(holdAmountsInLine(line, { amount: line })).toBe(line)
  })
})

test.each(LANGUAGES.map(language => language.code).filter(code => !isRTL(code)))(
  'in %s money is placed as it is',
  async language => {
    await speak(language)
    for (const currency of ['BRL', 'USD', 'EUR', 'CHF']) {
      const price = formatFiat(421_691.66, currency)
      expect(i18n.t('home.priceOfOneBitcoin', { price })).toBe(`1\u00A0BTC = ${price}`)
      expect(i18n.t('home.bitcoinPrice', { price })).toContain(price)
      expect(i18n.t('street.bioOffFace', { limit: price })).not.toMatch(ISOLATES)
      expect(i18n.t('store.namePrice', { name: 'سارة', price })).not.toMatch(ISOLATES)
    }
  },
)

const NATIVE_LETTER = /(?=\p{L})[\u0590-\u08FF]/u
const MONEY = ['amount', 'price', 'min', 'max', 'fee', 'sats', 'change', 'fiat', 'limit', 'limitNow', 'sent']
const isPush = (key: string) => key.startsWith('push.')
const CSV_CELL = /^history\.export\.(quotedOutgoing|unknownOutgoing|conversionInPayment|refundOfSend|refundedSend|notReturned)$/
// Shared, and copied from its first character by whoever gets it.
const INVITATION = /^receive\.lnShareMessage(Link)?$/

// Each line of a file with its placeholders filled every way: a name in Latin letters, one in the language's own
// and a number, each beside money that reads one way, the other and by a word.
function everyFilled(file: object): { key: string; template: string; values: Record<string, string> }[] {
  const names = ['Alice', 'سارة', 'דנה', '21']
  const money = [...['USD', 'EUR', 'CHF', 'SAR'].map(currency => formatFiat(48_628.89, currency)), `${formatSats(1234)} sats`]
  return Object.entries(linesOf(file)).flatMap(([key, template]) => {
    const asked = [...template.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]!)
    return (asked.length > 0 ? names : ['']).flatMap(name =>
      (asked.some(placeholder => MONEY.includes(placeholder)) ? money : ['']).map(amount => ({
        key,
        template,
        values: Object.fromEntries(asked.map(placeholder => [placeholder, MONEY.includes(placeholder) ? amount : name])),
      })),
    )
  })
}

// The line with each amount in sats held where it stands, with its unit and the sign before it, and so the figures
// that a template writes before a ticker. One that the template holds stays as it is.
const unitsHeld = (line: string) =>
  line.replace(
    /(?<![\u2068\d.,])(?:[≈+] )?(?:1\u00A0234 sats(?:\u00A0(?:sats?|Alice|سارة|דנה|21))?|10?\u00A0[A-Za-z]+)/g,
    amount => `\u2068${amount}\u2069`,
  )

// A phone gives a paragraph the direction of its first strong letter, so a sentence that opens with a Latin word
// or value would have its pieces and its lines the wrong way round.
describe('a line of a right-to-left language', () => {
  const FILES: [string, object][] = [
    ['ar', ar],
    ['he', he],
    ['ur', ur],
  ]

  test.each(FILES)('in %s opens right to left when it has a letter of its own, and is as it was otherwise', async (language, file) => {
    await speak(language)
    const wrong: unknown[] = []
    const opened = new Set<string>()
    for (const { key, template, values } of everyFilled(file)) {
      const line = i18n.t(key, values)
      const filled = i18n.t(key, { ...values, applyPostProcessor: false })
      const own = NATIVE_LETTER.test(template) && !isPush(key) && !CSV_CELL.test(key) && !INVITATION.test(key)
      const loose = own || opensRTL(filled) ? unitsHeld(filled) : filled
      const turned = own && !opensRTL(loose)
      if (line !== holdAmountsInLine(turned ? RLM + loose : loose, values)) {
        wrong.push([key, line])
      }
      // Each paragraph takes a direction of its own.
      if (own && !line.split('\n').every(paragraph => paragraph === '' || opensRTL(paragraph))) {
        wrong.push([key, line])
      }
      if (own && !opensRTL(filled)) {
        opened.add(key)
      }
    }
    expect(wrong).toEqual([])
    expect(opened.size).toBeGreaterThan(50)
  })

  // The letters and marks are the value's, or stand for no letter, and the line is laid out as it was.
  test('stays as it is when the letters are those of its values', async () => {
    await speak('ur')
    const riyals = formatFiat(21, 'SAR')
    expect(i18n.t('home.priceOfOneBitcoin', { price: riyals })).toBe(`1\u00A0BTC = ${wholeRTL(riyals)}`)
    expect(i18n.t('decoy.walletWithId', { name: 'Voltz سارة', id: 'ab12' })).toBe('Voltz سارة (ab12)')
    // Its comma is an Arabic one.
    expect(i18n.t('common.twoLabels', { first: 'Alice', second: 'سارة' })).toBe('Alice، سارة')
    await speak('he')
    expect(i18n.t('home.priceOfOneBitcoin', { price: formatFiat(21, 'EUR') })).toMatch(/^1/)
  })

  test('is judged by what stands outside its isolates', () => {
    expect(openLineRTL('\u2068דנה\u2069 Voltz', '\u2068דנה\u2069 Voltz')).toBe('\u2068דנה\u2069 Voltz')
    expect(openLineRTL('\u2068Alice\u2069 Voltz שלום', '\u2068{{name}}\u2069 Voltz שלום')).toBe(`${RLM}\u2068Alice\u2069 Voltz שלום`)
  })

  // The wording of a push is signed for the gateway, whatever language the app is in.
  test.each(FILES)('in %s carries no mark in the wording of a push', (language, file) => {
    const push = Object.entries(linesOf(file)).filter(([key]) => isPush(key))
    expect(push.length).toBeGreaterThan(20)
    for (const [key, template] of push) {
      expect([key, i18n.t(key, { lng: language })]).toEqual([key, template])
    }
  })

  // Read from the call that writes the file, so a cell added to it is covered.
  test.each(FILES)('in %s carries no mark in a cell of the CSV', async language => {
    await speak(language)
    const sheet = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'HistoryExportSheet.tsx'), 'utf8')
    const cells = [...sheet.split('historyCsv(rows, {')[1]!.split('})\n')[0]!.matchAll(/t\('([\w.]+)'/g)].map(match => match[1]!)
    expect(cells.length).toBeGreaterThanOrEqual(6)
    for (const key of cells) {
      expect([key, i18n.t(key, { chain: 'Polygon' })]).toEqual([key, expect.not.stringMatching(/[\u200F\u2066-\u2069]/)])
    }
  })
})

test.each(LANGUAGES.map(language => language.code).filter(code => !isRTL(code)))('in %s every line is as written', async language => {
  await speak(language)
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n', 'locales', `${language}.json`), 'utf8'))
  const changed = everyFilled(file).filter(
    ({ key, template, values }) => i18n.t(key, values) !== template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!),
  )
  expect(changed).toEqual([])
})

// Loose, the last group comes first in a right-to-left line, on CoreText.
describe('a number in groups, in a line the person typed', () => {
  test.each([
    ['רחוב הרצל 21, ', '03 123 4567'],
    ['רחוב הרצל 21, ', '(03) 123-4567'],
    ['رقم 21، ', '+966 11 212 3456'],
    ['رقم 21، ', '+966(11)2123456'],
    ['رقم 21، ', '011-212-3456'],
    ['رقم 21، ', '+966112123456'],
    ['ע.מ. ', '51-212121-0'],
  ])('%s%s keeps its groups in order', (before, number) => {
    expect(holdNumbers(before + number)).toBe(before + wholeLTR(number))
    expect(holdNumbers(`${number}, ${before}`)).toBe(`${wholeLTR(number)}, ${before}`)
  })

  test('one with a single group, and groups that may be two numbers, stay as typed', () => {
    for (const line of ['רחוב הרצל 21', 'רחוב הרצל 21 (קומה 2)', 'רחוב הרצל 21 23', 'شارع 21 2121212', 'رقم ٠١١ ٢١٢ ٣٤٥٦', '21, 22', '']) {
      expect(holdNumbers(line)).toBe(line)
      expect(joinPhones(line)).toBe(line)
    }
  })

  // The run opens with the house number, which is no phone.
  test.each([
    ['רחוב הרצל 21 ', '03 212 1212', ''],
    ['רחוב הרצל 21 ', '(03) 212 1212', ' קומה 2'],
    ['רחוב הרצל 21 ', '03-2121212/3', ''],
    ['רחוב הרצל 21 ', '03 212 1212 / 052 212 1212', ''],
    ['רחוב הרצל 21/', '052 212 1212', ''],
    ['רחוב הרצל 21/', '(03) 212 1212', ''],
    ['شارع 21 ', '+966 11 212 1212', ''],
    ['شارع الحمرا 21 ', '03/212121', ''],
    ['شارع الحمرا 21 - ', '01/212121', ''],
  ])('a phone right after a house number is held to its end, apart from it: %s%s', (before, phone, after) => {
    expect(holdNumbers(before + phone + after)).toBe(before + wholeLTR(phone) + after)
  })

  test('a month after a slash opens no phone', () => {
    expect(holdNumbers('יום 10/02 21')).toBe(`יום ${wholeLTR('10/02')} 21`)
  })

  test('a tax number and a phone with only a space between them are held one by one', () => {
    expect(holdNumbers('עוסק 21.212/21 03 212 1212')).toBe(`עוסק ${wholeLTR('21.212/21')} ${wholeLTR('03 212 1212')}`)
  })

  test('the groups of each phone are joined, and nothing else of the line is', () => {
    const joined = (line: string) => joinPhones(line).replaceAll('\u00A0', '~')
    expect(joined('Rua 21, (21) 92121 2121, sala 21')).toBe('Rua 21, (21)~92121~2121, sala 21')
    expect(joined('Rua 21 (21) 2121-2121')).toBe('Rua 21 (21)~2121-2121')
    expect(joined('(11) 2121-2121 / (11) 92121-2121')).toBe('(11)~2121-2121 / (11)~92121-2121')
    expect(joined('(11) 2121-2121/(11) 92121-2121')).toBe('(11)~2121-2121/(11)~92121-2121')
    expect(joined('+49 30 212121 +44 (20) 2121 2121')).toBe('+49~30~212121 +44~(20)~2121~2121')
    expect(joined('01 21 21 21 21 - 06 21 21 21 21')).toBe('01~21~21~21~21 - 06~21~21~21~21')
    expect(joined('21.212/0001-21 21 2121-2121')).toBe('21.212/0001-21 21 2121-2121')
    // Its zeros stand inside a number, and open none.
    expect(joined('Rua 2100 21')).toBe('Rua 2100 21')
  })
})
