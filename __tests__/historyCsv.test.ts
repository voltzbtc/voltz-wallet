import { CSV_HEADER, csvField, exportStatus, historyCsv, historyCsvName } from '../src/wallet/historyCsv'
import type { HistoryItem } from '../src/wallet/payment'
import { DEPIX, USDB } from '../src/wallet/tokens'

const MARKERS = { quotedOutgoing: 'outgoing as quoted', unknownOutgoing: 'outgoing unknown' }
const HEADER =
  'Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Net Worth Amount,Net Worth Currency,Tag,Description,TxHash'

// 2026-12-07 12:34:56 UTC.
const AT = Date.UTC(2026, 11, 7, 12, 34, 56) / 1000

const base: HistoryItem = {
  id: 'p',
  direction: 'sent',
  status: 'complete',
  amountSat: 21_000,
  feesSat: 3,
  timestamp: AT,
  asset: null,
}

const usdb = (baseUnits: string, extra: Partial<NonNullable<HistoryItem['asset']>> = {}) => ({
  assetId: USDB.identifier,
  ticker: 'USDB',
  amount: 'display only',
  baseUnits,
  decimals: 6,
  ...extra,
})

// The data rows of the file, each split into its 12 fields (no field here holds a comma).
function rows(items: HistoryItem[]): string[][] {
  const text = historyCsv(items, MARKERS)
  return text
    .split('\r\n')
    .slice(1, -1)
    .map(line => line.split(','))
}

const field = (row: string[], name: (typeof CSV_HEADER)[number]): string => row[CSV_HEADER.indexOf(name)]

describe('the file', () => {
  test("has Koinly's 12 columns in order, CRLF line ends and no BOM", () => {
    const text = historyCsv([base], MARKERS)
    expect(text.startsWith(`${HEADER}\r\n`)).toBe(true)
    expect(text.charCodeAt(0)).not.toBe(0xfeff)
    expect(text.endsWith('\r\n')).toBe(true)
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
  })

  test('dates each row in UTC as YYYY-MM-DD HH:mm:ss', () => {
    expect(field(rows([base])[0], 'Date')).toBe('2026-12-07 12:34:56')
  })

  test('is named for the day in UTC, with nothing personal', () => {
    expect(historyCsvName(Date.UTC(2026, 11, 7, 23, 59))).toBe('voltz-history-2026-12-07.csv')
  })

  test('puts rows oldest first and leaves Tag and the Net Worth pair empty', () => {
    const [first, second] = rows([{ ...base, id: 'b', timestamp: AT + 60 }, { ...base, id: 'a' }])
    expect(field(first, 'Date')).toBe('2026-12-07 12:34:56')
    expect(field(second, 'Date')).toBe('2026-12-07 12:35:56')
    for (const name of ['Net Worth Amount', 'Net Worth Currency', 'Tag'] as const) {
      expect(field(first, name)).toBe('')
    }
  })
})

// Bitcoin in BTC with 8 places, a token in its own decimals from exact base units (I6).
describe('amounts', () => {
  test('a bitcoin send is BTC with 8 places, its fee beside it, never sats', () => {
    const [row] = rows([{ ...base, txId: 'tx1' }])
    expect([field(row, 'Sent Amount'), field(row, 'Sent Currency')]).toEqual(['0.00021000', 'BTC'])
    expect([field(row, 'Fee Amount'), field(row, 'Fee Currency')]).toEqual(['0.00000003', 'BTC'])
    expect(field(row, 'Received Amount')).toBe('')
    expect(field(row, 'TxHash')).toBe('tx1')
  })

  test('a receive fills Received and carries no fee, since its amount is what arrived', () => {
    const [row] = rows([{ ...base, direction: 'received', amountSat: 100_000_000, feesSat: 5 }])
    expect([field(row, 'Received Amount'), field(row, 'Received Currency')]).toEqual(['1.00000000', 'BTC'])
    expect([field(row, 'Fee Amount'), field(row, 'Fee Currency'), field(row, 'Sent Amount')]).toEqual(['', '', ''])
  })

  test('10 USDB is the decimal 10 from its base units, never the display amount or sats', () => {
    const [row] = rows([{ ...base, direction: 'received', amountSat: 10_000_000, asset: usdb('10000000') }])
    expect([field(row, 'Received Amount'), field(row, 'Received Currency')]).toEqual(['10', 'USDB'])
  })

  test('DePix uses its 8 decimals, and a token fee is in the token', () => {
    const depix = { assetId: DEPIX.identifier, ticker: 'DePix', amount: 'x', baseUnits: '2100000001', decimals: 8, fee: '0.01' }
    const [row] = rows([{ ...base, asset: depix }])
    expect([field(row, 'Sent Amount'), field(row, 'Sent Currency')]).toEqual(['21.00000001', 'DePix'])
    expect([field(row, 'Fee Amount'), field(row, 'Fee Currency')]).toEqual(['0.01', 'DePix'])
  })

  test('a token above 2^53 base units is exact', () => {
    const huge = '9007199254740993123'
    const [row] = rows([{ ...base, direction: 'received', asset: usdb(huge) }])
    expect(field(row, 'Received Amount')).toBe('9007199254740.993123')
  })

  test('a token the app does not know goes under its identifier, never its name', () => {
    const fake = { assetId: 'btkn1fake', ticker: 'USDB', amount: '5', baseUnits: '500', decimals: 2 }
    const [row] = rows([{ ...base, direction: 'received', asset: fake }])
    expect([field(row, 'Received Amount'), field(row, 'Received Currency')]).toEqual(['5', 'btkn1fake'])
  })
})

// What the SDK gave on a conversion, and nothing more (I5).
describe('a conversion', () => {
  const arrived = { ticker: 'USDB', assetId: USDB.identifier, amount: '25.337999', fee: '0.05' }
  const converted: HistoryItem = {
    ...base,
    direction: 'converted',
    amountSat: 25_337_999,
    feesSat: 0,
    asset: usdb('25337999', { fee: '0.05' }),
    conversion: { status: 'complete', automatic: false, to: arrived },
  }

  test('with its quote is one row with both pairs, its fee, and a description that the outgoing side is quoted', () => {
    const [row] = rows([
      { ...converted, note: 'Savings', conversion: { ...converted.conversion!, from: { ticker: null, amount: '26000', quoted: true } } },
    ])
    expect(row.slice(1, 7)).toEqual(['0.00026000', 'BTC', '25.337999', 'USDB', '0.05', 'USDB'])
    expect(field(row, 'Description')).toBe('Savings; outgoing as quoted')
  })

  test('without its quote carries only the received pair and says the outgoing side is unknown', () => {
    const [row] = rows([converted])
    expect(row.slice(1, 5)).toEqual(['', '', '25.337999', 'USDB'])
    expect(field(row, 'Description')).toBe('outgoing unknown')
  })

  test('reported by the SDK on both sides states both, with no marker', () => {
    const [row] = rows([
      { ...converted, conversion: { ...converted.conversion!, from: { ticker: null, amount: '26000' } } },
    ])
    expect(row.slice(1, 5)).toEqual(['0.00026000', 'BTC', '25.337999', 'USDB'])
    expect(field(row, 'Description')).toBe('')
  })

  test('selling a token names it by identifier, and a token side with no identifier counts as unknown', () => {
    const btcIn = { ...base, direction: 'converted' as const, amountSat: 26_000, feesSat: 0, asset: null }
    const sold = { status: 'complete' as const, automatic: false, to: { ticker: null, amount: '26000' } }
    const [named] = rows([
      { ...btcIn, conversion: { ...sold, from: { ticker: 'USDB', assetId: USDB.identifier, amount: '25', quoted: true } } },
    ])
    expect(named.slice(1, 5)).toEqual(['25', 'USDB', '0.00026000', 'BTC'])
    const [nameless] = rows([{ ...btcIn, conversion: { ...sold, from: { ticker: 'USDB', amount: '25', quoted: true } } }])
    expect(nameless.slice(1, 5)).toEqual(['', '', '0.00026000', 'BTC'])
    expect(field(nameless, 'Description')).toBe('outgoing unknown')
  })

  test('the leg that left is not a second row of the same trade', () => {
    const left: HistoryItem = {
      ...base,
      id: 'leg-out',
      direction: 'converted',
      amountSat: 26_000,
      conversion: { status: 'complete', automatic: true, from: { ticker: null, amount: '26000' }, to: arrived },
    }
    expect(rows([left, converted])).toHaveLength(1)
  })
})

// Pending and failed never enter as completed (I10).
describe('status', () => {
  test('only complete rows go in, and the caller can count the pending ones', () => {
    const items: HistoryItem[] = [
      { ...base, id: 'done' },
      { ...base, id: 'waiting', status: 'pending' },
      { ...base, id: 'gone', status: 'failed' },
    ]
    expect(rows(items)).toHaveLength(1)
    expect(items.map(exportStatus)).toEqual(['complete', 'pending', 'left'])
  })

  test('a conversion still running is pending and one that did not deliver stays out', () => {
    const conv = (status: 'pending' | 'refundPending' | 'failed' | 'refunded'): HistoryItem => ({
      ...base,
      direction: 'converted',
      conversion: { status, automatic: false, to: { ticker: null, amount: '21000' } },
    })
    expect(['pending', 'refundPending', 'failed', 'refunded'].map(s => exportStatus(conv(s as never)))).toEqual([
      'pending',
      'pending',
      'left',
      'left',
    ])
    expect(rows([conv('pending'), conv('failed')])).toEqual([])
  })

  test("a pool's refund stays out with the failed leg it returns", () => {
    expect(exportStatus({ ...base, direction: 'received', poolRefund: true })).toBe('left')
  })
})

// No formula runs and no character breaks a column (I7).
describe('text fields', () => {
  test.each([
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ['@SUM(A1:A2)', `"'@SUM(A1:A2)"`],
    ['-1+1', `"'-1+1"`],
    ['+1', `"'+1"`],
    ['\tlead', `"'\tlead"`],
    ['\rlead', `"'\rlead"`],
    ['a, b', '"a, b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    ['plain', 'plain'],
  ])('%j is written as %j', (value, written) => {
    expect(csvField(value)).toBe(written)
  })

  test('a note and an invoice description each stay in their one column', () => {
    const note = '=cmd|"/C calc"!A0, then\r\nmore'
    const text = historyCsv(
      [
        { ...base, id: 'n', note },
        { ...base, id: 'd', description: '@evil, "quoted"' },
      ],
      MARKERS,
    )
    const [, first, second] = text.split(/\r\n(?=2026)/)
    expect(first.endsWith(`,"'${note.replace(/"/g, '""')}",`)).toBe(true)
    expect(second).toContain(`,"'@evil, ""quoted""",`)
  })

  test('the note comes before the invoice description', () => {
    const [row] = rows([{ ...base, note: 'Pizza', description: 'Invoice 12' }])
    expect(field(row, 'Description')).toBe('Pizza')
    const [plain] = rows([{ ...base, description: 'Invoice 12' }])
    expect(field(plain, 'Description')).toBe('Invoice 12')
  })

  test('TxHash is the txid, else the payment hash, else the transfer', () => {
    expect(field(rows([{ ...base, paymentHash: 'ph', transferRef: 'tr' }])[0], 'TxHash')).toBe('ph')
    expect(field(rows([{ ...base, transferRef: 'tr' }])[0], 'TxHash')).toBe('tr')
  })
})
