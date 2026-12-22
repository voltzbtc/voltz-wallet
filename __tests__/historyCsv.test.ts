import { CSV_HEADER, csvField, exportedRowCount, exportStatus, historyCsv, historyCsvName } from '../src/wallet/historyCsv'
import type { HistoryConversionSide, HistoryItem } from '../src/wallet/payment'
import { formatBaseUnitsExact } from '../src/wallet/sparkConvert'
import { DEPIX, USDB } from '../src/wallet/tokens'

const MARKERS = {
  quotedOutgoing: 'outgoing as quoted',
  unknownOutgoing: 'outgoing unknown',
  conversionInPayment: 'conversion within',
  refundOfSend: (chain: string) => `refund of a send to ${chain}`,
  refundedSend: (chain: string) => `send to ${chain} refunded`,
  notReturned: (chain: string) => `not returned from a send to ${chain}`,
}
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

  // The phone's calendar is set through the local getters, since Jest's process.env does not reach the
  // runtime's time zone. 23:59 UTC on 7 December is already the 8th at UTC+9 and still the 7th at UTC-8.
  test.each([
    [9, 'voltz-history-2026-12-08.csv'],
    [-8, 'voltz-history-2026-12-07.csv'],
    [14, 'voltz-history-2026-12-08.csv'],
  ])('is named for the day on the phone calendar at UTC offset %i hours, with nothing personal', (offset, name) => {
    const shifted = (date: Date): Date => new Date(date.getTime() + offset * 3_600_000)
    jest.spyOn(Date.prototype, 'getFullYear').mockImplementation(function (this: Date) {
      return shifted(this).getUTCFullYear()
    })
    jest.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) {
      return shifted(this).getUTCMonth()
    })
    jest.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) {
      return shifted(this).getUTCDate()
    })
    try {
      expect(historyCsvName(Date.UTC(2026, 11, 7, 23, 59))).toBe(name)
    } finally {
      jest.restoreAllMocks()
    }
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

  // The 0.05 USDB on the side that arrived is the pool's fee, inside the rate between the two transfers.
  test('with its quote is one row with both pairs, no pool fee, and a description that the outgoing side is quoted', () => {
    const [row] = rows([
      { ...converted, note: 'Savings', conversion: { ...converted.conversion!, from: { ticker: null, amount: '26000', quoted: true } } },
    ])
    expect(row.slice(1, 7)).toEqual(['0.00026000', 'BTC', '25.337999', 'USDB', '', ''])
    expect(field(row, 'Description')).toBe('Savings; outgoing as quoted')
  })

  test('without its quote carries only the received pair and says the outgoing side is unknown', () => {
    const [row] = rows([converted])
    expect(row.slice(1, 7)).toEqual(['', '', '25.337999', 'USDB', '', ''])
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

// One transfer as the SDK reports it, in base units: sats for bitcoin, 6 places for USDB.
type Currency = 'BTC' | 'USDB'
type Transfer = { leg: 'send' | 'receive'; currency: Currency; amount: bigint; fees: bigint }
const sendLeg = (currency: Currency, amount: bigint, fees = 0n): Transfer => ({ leg: 'send', currency, amount, fees })
const receiveLeg = (currency: Currency, amount: bigint): Transfer => ({ leg: 'receive', currency, amount, fees: 0n })

// A side of a step as the SDK's build_amm_conversion writes it: the transfer's amount, and the
// transfer's fee plus the pool's fee when the pool's fee sits on that side.
function side(transfer: Transfer, poolFee = 0n): HistoryConversionSide {
  const fee = transfer.fees + poolFee
  const decimals = transfer.currency === 'BTC' ? 0 : 6
  return {
    ticker: transfer.currency === 'BTC' ? null : 'USDB',
    ...(transfer.currency === 'BTC' ? {} : { assetId: USDB.identifier }),
    amount: formatBaseUnitsExact(transfer.amount, decimals),
    ...(fee > 0n ? { fee: formatBaseUnitsExact(fee, decimals) } : {}),
  }
}

const POOL_FEE = 50_000n
const DOLLAR_OUT = sendLeg('USDB', 1_265_000n)
const DOLLAR_IN = receiveLeg('BTC', 1_003n)
const PAID = sendLeg('BTC', 1_000n, 3n)
// A send of sats the wallet funded by converting USDB (dollar mode): the parent is the send, and the
// AMM step rides on it.
const dollarSend: HistoryItem = {
  ...base,
  id: 'dollar-send',
  amountSat: 1_000,
  feesSat: 3,
  paymentHash: 'ph',
  conversion: { status: 'complete', automatic: false, from: side(DOLLAR_OUT, 10_000n), to: side(DOLLAR_IN) },
}
const STABLE_IN = receiveLeg('BTC', 1_000n)
const STABLE_OUT = sendLeg('BTC', 1_000n)
const STABLE_USDB = receiveLeg('USDB', 790_000n)
// A receive of sats that stable balance then converted to USDB.
const stableReceive: HistoryItem = {
  ...base,
  id: 'stable-receive',
  direction: 'received',
  amountSat: 1_000,
  feesSat: 0,
  txId: 'tx-in',
  conversion: { status: 'complete', automatic: false, from: side(STABLE_OUT), to: side(STABLE_USDB, 10_000n) },
}

describe('a payment that ran a conversion', () => {
  test('a send funded by a conversion is the conversion first, then the send, at the same time', () => {
    const [step, send] = rows([{ ...dollarSend, note: 'Pizza' }])
    expect(step.slice(1, 7)).toEqual(['1.265', 'USDB', '0.00001003', 'BTC', '', ''])
    expect([field(step, 'Description'), field(step, 'TxHash')]).toEqual(['Pizza; conversion within', ''])
    expect(send.slice(1, 7)).toEqual(['0.00001000', 'BTC', '', '', '0.00000003', 'BTC'])
    expect([field(send, 'Description'), field(send, 'TxHash')]).toEqual(['Pizza', 'ph'])
    expect(field(step, 'Date')).toBe(field(send, 'Date'))
  })

  test('a receive stable balance converted is the receive first, then the conversion', () => {
    const [receive, step] = rows([{ ...stableReceive, description: 'Invoice 7' }])
    expect(receive.slice(1, 7)).toEqual(['', '', '0.00001000', 'BTC', '', ''])
    expect([field(receive, 'Description'), field(receive, 'TxHash')]).toEqual(['Invoice 7', 'tx-in'])
    expect(step.slice(1, 7)).toEqual(['0.00001000', 'BTC', '0.79', 'USDB', '', ''])
    expect([field(step, 'Description'), field(step, 'TxHash')]).toEqual(['Invoice 7; conversion within', ''])
    expect(field(step, 'Date')).toBe(field(receive, 'Date'))
    const [, bare] = rows([stableReceive])
    expect(field(bare, 'Description')).toBe('conversion within')
  })

  test('a step that did not deliver writes nothing, and the payment keeps its own row', () => {
    for (const status of ['pending', 'failed', 'refundPending', 'refunded'] as const) {
      for (const item of [dollarSend, stableReceive]) {
        const held = { ...item, conversion: { ...item.conversion!, status } }
        expect(exportStatus(held)).toBe('complete')
        expect(rows([held])).toHaveLength(1)
        expect(field(rows([held])[0], 'Description')).toBe('')
      }
    }
  })

  test('a payment still pending writes neither row and counts once as pending', () => {
    const items = [
      { ...dollarSend, status: 'pending' as const },
      { ...stableReceive, status: 'pending' as const, conversion: { ...stableReceive.conversion!, status: 'pending' as const } },
    ]
    expect(items.map(exportStatus)).toEqual(['pending', 'pending'])
    expect(rows(items)).toEqual([])
  })

  test('a send that failed after its conversion delivered writes the conversion alone', () => {
    const failed: HistoryItem = { ...dollarSend, status: 'failed' }
    expect(exportStatus(failed)).toBe('complete')
    const written = rows([failed])
    expect(written).toHaveLength(1)
    expect(written[0].slice(1, 5)).toEqual(['1.265', 'USDB', '0.00001003', 'BTC'])
    const undelivered = { ...failed, conversion: { ...failed.conversion!, status: 'refunded' as const } }
    expect(exportStatus(undelivered)).toBe('left')
  })
})

// The count the sheet shows is the rows the file holds, not the items that passed the status check.
describe('exportedRowCount', () => {
  // The leg of a conversion that left, listed until the SDK links it away: complete, but the trade is
  // stated once, on the leg that arrived.
  const unlinkedLeg: HistoryItem = {
    ...base,
    id: 'leg',
    direction: 'converted',
    amountSat: 1_000,
    feesSat: 0,
    conversion: {
      status: 'complete',
      automatic: false,
      to: { ticker: 'USDB', assetId: USDB.identifier, amount: '0.79' },
    },
  }

  test('equals the rows historyCsv writes, for items that write none, one and two', () => {
    const items = [unlinkedLeg, base, dollarSend, stableReceive, { ...base, id: 'w', status: 'pending' as const }]
    expect(exportStatus(unlinkedLeg)).toBe('complete')
    expect(exportedRowCount(items)).toBe(rows(items).length)
    expect(exportedRowCount(items)).toBe(5)
    expect(exportedRowCount([unlinkedLeg])).toBe(0)
  })
})

// RFC 4180, read back as a spreadsheet or a tax tool reads the file, quotes and line breaks included.
function parseCsv(text: string): string[][] {
  const records: string[][] = []
  let record: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"'
        i++
      } else if (c === '"') {
        quoted = false
      } else {
        value += c
      }
    } else if (c === '"') {
      quoted = true
    } else if (c === ',') {
      record.push(value)
      value = ''
    } else if (c === '\r' && text[i + 1] === '\n') {
      records.push([...record, value])
      record = []
      value = ''
      i++
    } else {
      value += c
    }
  }
  if (quoted || value !== '' || record.length > 0) {
    throw new Error('the file does not end on a whole record')
  }
  return records
}

const PLACES: Record<string, number> = { BTC: 8, USDB: 6 }

function unitsOf(amount: string, currency: string): bigint {
  const places = PLACES[currency]
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount)
  if (places === undefined || !match || (match[2] ?? '').length > places) {
    throw new Error(`not an amount Koinly can book: ${amount} ${currency}`)
  }
  return BigInt(match[1] + (match[2] ?? '').padEnd(places, '0'))
}

// What Koinly books per currency: Received minus Sent minus Fee, row by row, from the file's text.
function koinlyBalance(text: string): Map<string, bigint> {
  const [header, ...records] = parseCsv(text)
  expect(header).toEqual([...CSV_HEADER])
  const balance = new Map<string, bigint>()
  const book = (record: string[], amount: string, currency: string, sign: bigint) => {
    const value = record[header.indexOf(amount)]
    if (value !== '') {
      const name = record[header.indexOf(currency)]
      balance.set(name, (balance.get(name) ?? 0n) + sign * unitsOf(value, name))
    }
  }
  for (const record of records) {
    expect(record).toHaveLength(CSV_HEADER.length)
    book(record, 'Received Amount', 'Received Currency', 1n)
    book(record, 'Sent Amount', 'Sent Currency', -1n)
    book(record, 'Fee Amount', 'Fee Currency', -1n)
  }
  return balance
}

// What the transfers moved, apart from the file: a send leg debits its amount and fees, a receive leg
// credits its amount, and the pool's fee moves nothing on top of either.
function moved(transfers: Transfer[]): Map<string, bigint> {
  const balance = new Map<string, bigint>()
  for (const { leg, currency, amount, fees } of transfers) {
    const change = leg === 'send' ? -(amount + fees) : amount
    balance.set(currency, (balance.get(currency) ?? 0n) + change)
  }
  return balance
}

// For every currency, the file's Received minus Sent minus Fee is what the transfers moved (I12).
describe('the balance Koinly reads back from the file', () => {
  type Shape = { items: HistoryItem[]; transfers: Transfer[]; only?: Currency[] }

  const btcToUsdb = (sendFees: bigint): Shape => {
    const out = sendLeg('BTC', 60_557n, sendFees)
    const arrived = receiveLeg('USDB', 47_493_695n)
    return {
      items: [
        {
          ...base,
          direction: 'converted',
          amountSat: 47_493_695,
          feesSat: 0,
          asset: usdb('47493695'),
          conversion: { status: 'complete', automatic: false, from: side(out), to: side(arrived, POOL_FEE) },
        },
      ],
      transfers: [out, arrived],
    }
  }

  const usdbToBtc = (): Shape => {
    const out = sendLeg('USDB', 47_493_695n)
    const arrived = receiveLeg('BTC', 60_557n)
    return {
      items: [
        {
          ...base,
          direction: 'converted',
          amountSat: 60_557,
          feesSat: 0,
          conversion: { status: 'complete', automatic: false, from: side(out, POOL_FEE), to: side(arrived) },
        },
      ],
      transfers: [out, arrived],
    }
  }

  const quotedFromBtc = (): Shape => {
    const out = sendLeg('BTC', 26_000n)
    const arrived = receiveLeg('USDB', 25_337_999n)
    return {
      items: [
        {
          ...base,
          direction: 'converted',
          amountSat: 25_337_999,
          feesSat: 0,
          asset: usdb('25337999'),
          conversion: {
            status: 'complete',
            automatic: false,
            from: { ticker: null, amount: '26000', quoted: true },
            to: side(arrived, POOL_FEE),
          },
        },
      ],
      transfers: [out, arrived],
    }
  }

  const quotedFromUsdb = (): Shape => {
    const out = sendLeg('USDB', 25_000_000n)
    const arrived = receiveLeg('BTC', 26_000n)
    return {
      items: [
        {
          ...base,
          direction: 'converted',
          amountSat: 26_000,
          feesSat: 0,
          conversion: {
            status: 'complete',
            automatic: false,
            from: { ticker: 'USDB', assetId: USDB.identifier, amount: '25', quoted: true },
            to: side(arrived),
            quotedFee: { ticker: 'USDB', amount: '0.05' },
          },
        },
      ],
      transfers: [out, arrived],
    }
  }

  const unknownOutgoing = (): Shape => {
    const arrived = receiveLeg('USDB', 25_337_999n)
    return {
      items: [
        {
          ...base,
          direction: 'converted',
          amountSat: 25_337_999,
          feesSat: 0,
          asset: usdb('25337999'),
          conversion: { status: 'complete', automatic: false, from: { ticker: null }, to: side(arrived, POOL_FEE) },
        },
      ],
      transfers: [arrived],
      only: ['USDB'],
    }
  }

  const shapes: [string, Shape][] = [
    ['a plain send with a fee', { items: [base], transfers: [sendLeg('BTC', 21_000n, 3n)] }],
    [
      'a plain receive',
      { items: [{ ...base, direction: 'received', amountSat: 50_000, feesSat: 2 }], transfers: [receiveLeg('BTC', 50_000n)] },
    ],
    ['Convert BTC to USDB, the pool fee on the USDB side', btcToUsdb(0n)],
    ['Convert BTC to USDB with a fee on the sats transfer too', btcToUsdb(2n)],
    ['Convert USDB to BTC, the pool fee on the USDB side', usdbToBtc()],
    ['a dollar-mode send of sats funded by USDB', { items: [dollarSend], transfers: [DOLLAR_OUT, DOLLAR_IN, PAID] }],
    [
      'a stable-balance receive of sats converted to USDB',
      { items: [stableReceive], transfers: [STABLE_IN, STABLE_OUT, STABLE_USDB] },
    ],
    [
      'a dollar-mode send that failed after its conversion delivered',
      { items: [{ ...dollarSend, status: 'failed' }], transfers: [DOLLAR_OUT, DOLLAR_IN] },
    ],
    ['an old Convert from BTC with a quoted outgoing side', quotedFromBtc()],
    ['an old Convert from USDB with a quoted outgoing side and a quoted fee', quotedFromUsdb()],
    ['an old Convert with an unknown outgoing side, the side that arrived only', unknownOutgoing()],
    [
      'a send whose step is still pending, its own row only',
      { items: [{ ...dollarSend, conversion: { ...dollarSend.conversion!, status: 'pending' } }], transfers: [PAID] },
    ],
    [
      'a send whose step was refunded, its own row only',
      { items: [{ ...dollarSend, conversion: { ...dollarSend.conversion!, status: 'refunded' } }], transfers: [PAID] },
    ],
  ]

  test.each(shapes)('%s', (_, { items, transfers, only }) => {
    const file = koinlyBalance(historyCsv(items, MARKERS))
    const want = moved(transfers)
    const currencies = only ?? [...new Set([...file.keys(), ...want.keys()])]
    const read = (balance: Map<string, bigint>) => Object.fromEntries(currencies.map(c => [c, balance.get(c) ?? 0n]))
    expect(read(file)).toEqual(read(want))
  })

  test('the reader books a fee and a quoted field the way Koinly does', () => {
    const text = `${HEADER}\r\n2026-12-07 12:34:56,1,USDB,0.00000005,BTC,0.1,USDB,,,,"a, ""b""\r\nc",\r\n`
    expect(koinlyBalance(text)).toEqual(new Map([['BTC', 5n], ['USDB', -1_100_000n]]))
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

  // `direction === 'converted'` is what keeps a failed conversion's step out; a converted row never
  // carries a step of its own, so nothing else would.
  test('a converted row that failed stays out even when it names a delivered step', () => {
    const failed: HistoryItem = {
      ...base,
      direction: 'converted',
      status: 'failed',
      conversion: {
        status: 'complete',
        automatic: false,
        from: side(DOLLAR_OUT, 10_000n),
        to: side(DOLLAR_IN),
      },
    }
    expect(exportStatus(failed)).toBe('left')
    expect(rows([failed])).toEqual([])
  })

  // A parent that is neither a send nor complete has no row of its own, so what is written is the step
  // alone. Nothing in the SDK's history makes a received payment fail after its conversion delivered;
  // this holds what the file would do if one ever did.
  test('a received payment that is not complete writes only its delivered step', () => {
    const failed: HistoryItem = { ...stableReceive, status: 'failed' }
    expect(exportStatus(failed)).toBe('complete')
    const written = rows([failed])
    expect(written).toHaveLength(1)
    expect(written[0].slice(1, 5)).toEqual(['0.00001000', 'BTC', '0.79', 'USDB'])
    expect(field(written[0], 'Description')).toBe('conversion within')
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

// A send to another network the provider refunded, and its refund, as the export read links them. The send
// is failed and names its refund, and the refund is a plain receive that names the send.
describe('a refunded send to another network and its refund', () => {
  const BACK = AT + 3_600
  const found = { txHash: 'refund-hash', found: { paymentId: 'refund', walletId: 'w' } }
  const refundedSend = (extra: Partial<HistoryItem> = {}): HistoryItem => ({
    ...base,
    id: 'send',
    status: 'failed',
    amountSat: 30_000,
    feesSat: 0,
    transferRef: 'send-transfer',
    delivery: 'refunded',
    crossChainSend: { chain: 'ethereum', asset: 'USDT', estimatedOut: '20', refund: found },
    ...extra,
  })
  const refund = (extra: Partial<HistoryItem> = {}): HistoryItem => ({
    ...base,
    id: 'refund',
    direction: 'received',
    amountSat: 30_000,
    feesSat: 0,
    timestamp: BACK,
    transferRef: 'refund-transfer',
    refundOf: { send: { paymentId: 'send', walletId: 'w' }, chain: 'ethereum' },
    ...extra,
  })
  const usdbSend = (units: string, fee?: string) =>
    refundedSend({ amountSat: 0, asset: usdb(units, fee === undefined ? {} : { fee }) })
  const usdbRefund = (units: string) => refund({ amountSat: 0, asset: usdb(units) })

  // What the pair moved, as transfers apart from the file.
  const pairMoved = (send: Transfer, back: Transfer) => moved([send, back])

  describe('in one asset, set against all the send took out (I1, I2)', () => {
    test.each([
      ['bitcoin', refundedSend(), refund(), sendLeg('BTC', 30_000n), receiveLeg('BTC', 30_000n)],
      [
        'bitcoin with a fee',
        refundedSend({ feesSat: 5 }),
        refund({ amountSat: 30_005 }),
        sendLeg('BTC', 30_000n, 5n),
        receiveLeg('BTC', 30_005n),
      ],
      ['USDB', usdbSend('21000000'), usdbRefund('21000000'), sendLeg('USDB', 21_000_000n), receiveLeg('USDB', 21_000_000n)],
      [
        'USDB with a fee',
        usdbSend('21000000', '0.000001'),
        usdbRefund('21000001'),
        sendLeg('USDB', 21_000_000n, 1n),
        receiveLeg('USDB', 21_000_001n),
      ],
    ])('returned whole in %s, writes neither row', (_, send, back, out, came) => {
      const items = [send, back]
      expect(items.map(exportStatus)).toEqual(['complete', 'complete'])
      expect(rows(items)).toEqual([])
      expect(exportedRowCount(items)).toBe(0)
      expect(koinlyBalance(historyCsv(items, MARKERS))).toEqual(new Map())
      expect([...pairMoved(out, came).values()]).toEqual([0n])
    })

    test.each([
      ['bitcoin, 1 sat short', refundedSend(), refund({ amountSat: 29_999 }), '0.00000001', 'BTC', sendLeg('BTC', 30_000n), receiveLeg('BTC', 29_999n)],
      [
        'bitcoin with a fee',
        refundedSend({ feesSat: 7 }),
        refund({ amountSat: 29_000 }),
        '0.00001007',
        'BTC',
        sendLeg('BTC', 30_000n, 7n),
        receiveLeg('BTC', 29_000n),
      ],
      [
        'bitcoin, the amount back but not the fee',
        refundedSend({ feesSat: 7 }),
        refund(),
        '0.00000007',
        'BTC',
        sendLeg('BTC', 30_000n, 7n),
        receiveLeg('BTC', 30_000n),
      ],
      ['USDB, 1 base unit short', usdbSend('21000000'), usdbRefund('20999999'), '0.000001', 'USDB', sendLeg('USDB', 21_000_000n), receiveLeg('USDB', 20_999_999n)],
      [
        'USDB with a fee',
        usdbSend('21000000', '0.5'),
        usdbRefund('20000000'),
        '1.5',
        'USDB',
        sendLeg('USDB', 21_000_000n, 500_000n),
        receiveLeg('USDB', 20_000_000n),
      ],
      [
        'USDB past 2^53 base units',
        usdbSend('9007199254740993000'),
        usdbRefund('9007199254740992999'),
        '0.000001',
        'USDB',
        sendLeg('USDB', 9_007_199_254_740_993_000n),
        receiveLeg('USDB', 9_007_199_254_740_992_999n),
      ],
    ])('short in %s, writes one cost row of what did not come back', (_, send, back, amount, currency, out, came) => {
      const items = [send, back]
      const written = rows(items)
      expect(written).toHaveLength(1)
      const [row] = written
      expect([field(row, 'Sent Amount'), field(row, 'Sent Currency')]).toEqual([amount, currency])
      for (const name of ['Received Amount', 'Received Currency', 'Fee Amount', 'Fee Currency'] as const) {
        expect(field(row, name)).toBe('')
      }
      expect(field(row, 'Date')).toBe('2026-12-07 13:34:56')
      expect(field(row, 'Tag')).toBe('cost')
      expect(field(row, 'TxHash')).toBe('send-transfer')
      expect(field(row, 'Description')).toBe('not returned from a send to ethereum')
      expect(exportedRowCount(items)).toBe(1)
      expect(koinlyBalance(historyCsv(items, MARKERS))).toEqual(pairMoved(out, came))
    })

    test("the cost row carries the send's note, then what it is", () => {
      const [row] = rows([refundedSend({ note: 'Rent' }), refund({ amountSat: 29_000, note: 'back' })])
      expect(field(row, 'Description')).toBe('Rent; not returned from a send to ethereum')
    })

    test('a send funded by a conversion keeps its step, and the pair still nets', () => {
      const send = refundedSend({ amountSat: 1_000, feesSat: 3, conversion: dollarSend.conversion })
      const written = rows([send, refund({ amountSat: 1_003 })])
      expect(written).toHaveLength(1)
      expect(field(written[0], 'Description')).toBe('conversion within')
      expect(field(written[0], 'Tag')).toBe('')
    })
  })

  // Only one asset on both sides, and a refund no larger than what left, nets (I5).
  describe('across assets, or with more back than left, both rows stay', () => {
    const unknownToken = (units: string) =>
      refund({ amountSat: 0, asset: { assetId: 'btkn1other', ticker: 'USDB', amount: 'x', baseUnits: units, decimals: 6 } })

    test.each([
      ['a refund larger than the send', refundedSend(), refund({ amountSat: 30_001 }), ['0.00030000', 'BTC', '', ''], ['', '', '0.00030001', 'BTC']],
      ['a bitcoin send refunded in USDB', refundedSend(), usdbRefund('21000000'), ['0.00030000', 'BTC', '', ''], ['', '', '21', 'USDB']],
      ['a USDB send refunded in another token', usdbSend('21000000'), unknownToken('20000000'), ['21', 'USDB', '', ''], ['', '', '20', 'btkn1other']],
    ])('%s', (_, send, back, sent, received) => {
      const items = [send, back]
      const [first, second] = rows(items)
      expect(rows(items)).toHaveLength(2)
      expect(first.slice(1, 5)).toEqual(sent)
      expect([field(first, 'Date'), field(first, 'TxHash'), field(first, 'Description')]).toEqual([
        '2026-12-07 12:34:56',
        'send-transfer',
        'send to ethereum refunded',
      ])
      expect(second.slice(1, 5)).toEqual(received)
      expect([field(second, 'Date'), field(second, 'TxHash'), field(second, 'Description')]).toEqual([
        '2026-12-07 13:34:56',
        'refund-transfer',
        'refund of a send to ethereum',
      ])
      expect([field(first, 'Tag'), field(second, 'Tag')]).toEqual(['', ''])
      expect(exportedRowCount(items)).toBe(2)
    })

    test('a send row that nets nothing keeps its fee beside it', () => {
      const [first] = rows([refundedSend({ feesSat: 4 }), refund({ amountSat: 30_005 })])
      expect([field(first, 'Fee Amount'), field(first, 'Fee Currency')]).toEqual(['0.00000004', 'BTC'])
    })
  })

  describe('with one side missing, each row as it was', () => {
    test('a send whose refund is not in the file writes nothing of its own, as before', () => {
      expect(exportStatus(refundedSend())).toBe('complete')
      expect(rows([refundedSend()])).toEqual([])
      expect(rows([refundedSend(), refund({ status: 'pending' })])).toEqual([])
      expect(exportedRowCount([refundedSend(), refund({ status: 'pending' })])).toBe(0)
      expect(exportStatus(refund({ status: 'pending' }))).toBe('pending')
    })

    test('a refunded send whose refund was not found stays out, as before', () => {
      for (const refunded of [{ txHash: 'h', absent: true as const }, { txHash: 'h', waiting: true as const }, { txHash: 'h' }]) {
        const send = refundedSend({ crossChainSend: { chain: 'ethereum', asset: 'USDT', estimatedOut: '20', refund: refunded } })
        expect(exportStatus(send)).toBe('left')
      }
    })

    test('a refund whose send is not in the file keeps its row and says it is a refund', () => {
      const [row] = rows([refund({ amountSat: 29_000 })])
      expect(row.slice(1, 5)).toEqual(['', '', '0.00029000', 'BTC'])
      expect([field(row, 'Tag'), field(row, 'Description'), field(row, 'TxHash')]).toEqual([
        '',
        'refund of a send to ethereum',
        'refund-transfer',
      ])
    })

    test('a link on one side alone pairs nothing', () => {
      const elsewhere = { txHash: 'h', found: { paymentId: 'another', walletId: 'w' } }
      const send = refundedSend({ crossChainSend: { chain: 'ethereum', asset: 'USDT', estimatedOut: '20', refund: elsewhere } })
      const written = rows([send, refund()])
      expect(written).toHaveLength(1)
      expect(written[0].slice(1, 5)).toEqual(['', '', '0.00030000', 'BTC'])
      expect(field(written[0], 'Description')).toBe('refund of a send to ethereum')
    })
  })

  // No refund reads as income, so the only tag the file writes is cost, on a row that only sends (I6).
  test('no refund row carries a tag, and cost sits only on a row that sends', () => {
    const files = [
      [refundedSend(), refund({ amountSat: 29_000 })],
      [refundedSend(), refund({ amountSat: 30_001 })],
      [refundedSend(), usdbRefund('21000000')],
      [refund()],
      [usdbSend('21000000', '0.5'), usdbRefund('20000000')],
    ]
    const written = files.flatMap(rows)
    expect(written.map(row => field(row, 'Tag')).sort()).toEqual(['', '', '', '', '', 'cost', 'cost'])
    for (const row of written) {
      if (field(row, 'Received Amount') !== '') {
        expect(field(row, 'Tag')).toBe('')
      }
      if (field(row, 'Tag') !== '') {
        expect([field(row, 'Tag'), field(row, 'Received Amount')]).toEqual(['cost', ''])
        expect(field(row, 'Sent Amount')).not.toBe('')
      }
    }
  })

  // Every other row is the text it was, and the pair's rows sit at their own times (I3).
  test('a file mixing a pair with other rows changes only the pair', () => {
    const others: HistoryItem[] = [
      { ...base, id: 'early', timestamp: AT - 60, txId: 'tx0', note: 'Coffee' },
      { ...dollarSend, timestamp: AT + 60 },
      { ...stableReceive, timestamp: BACK + 60 },
      { ...base, id: 'late', direction: 'received', timestamp: BACK + 120, paymentHash: 'ph-late' },
    ]
    const before = historyCsv(others, MARKERS).split('\r\n')
    const whole = historyCsv([...others, refundedSend(), refund()], MARKERS).split('\r\n')
    const short = historyCsv([...others, refundedSend(), refund({ amountSat: 29_000 })], MARKERS).split('\r\n')
    expect(whole).toEqual(before)
    const cost = short.findIndex(line => line.includes(',cost,'))
    expect(short.filter((_, i) => i !== cost)).toEqual(before)
    expect(short[cost - 1]).toBe(before[cost - 1])
    expect(short[cost - 1].startsWith('2026-12-07 12:35:56')).toBe(true)
    expect(short[cost].startsWith('2026-12-07 13:34:56')).toBe(true)
    expect(short[cost + 1].startsWith('2026-12-07 13:35:56')).toBe(true)
  })

  // The sheet counts and shares only the completed items, so the pair has to form among them (I4).
  test('the completed items alone write the same file and count', () => {
    const items = [
      base,
      refundedSend(),
      refund({ amountSat: 29_000 }),
      refundedSend({ id: 'send-2', crossChainSend: { chain: 'base', asset: 'USDC', estimatedOut: '1', refund: { txHash: 'x', found: { paymentId: 'refund-2', walletId: 'w' } } } }),
      refund({ id: 'refund-2', refundOf: { send: { paymentId: 'send-2', walletId: 'w' }, chain: 'base' } }),
      refund({ id: 'orphan', refundOf: { send: { paymentId: 'gone', walletId: 'w' }, chain: 'base' } }),
      refundedSend({ id: 'send-3', crossChainSend: { chain: 'base', asset: 'USDC', estimatedOut: '1', refund: { txHash: 'y', found: { paymentId: 'refund-3', walletId: 'w' } } } }),
      refund({ id: 'refund-3', status: 'pending', refundOf: { send: { paymentId: 'send-3', walletId: 'w' }, chain: 'base' } }),
    ]
    const complete = items.filter(item => exportStatus(item) === 'complete')
    expect(historyCsv(complete, MARKERS)).toBe(historyCsv(items, MARKERS))
    expect(exportedRowCount(complete)).toBe(rows(items).length)
    expect(exportedRowCount(items)).toBe(3)
  })
})
