import { bech32m } from '@scure/base'
import {
  BATCH_MAX_LINES,
  addressIssue,
  batchPayGate,
  checkLine,
  checkList,
  matchResolved,
  parseBatchText,
  readAmount,
  type ResolvedBatch,
} from '../src/wallet/batch'

// The regtest address the SDK's own test parses (spark-wallet address/mod.rs, test_parse_specific_
// regtest_address), its payload carried to the other prefixes so each fixture holds a real key.
const REGTEST = 'sparkrt1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dc0nltx'
const LEGACY_REGTEST = 'sprt1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dj6mrhu'
const words = bech32m.decode(REGTEST, false).words
const reencode = (prefix: string, w: number[] = words) => bech32m.encode(prefix, w, false)
const MAINNET = reencode('spark')
const LEGACY_MAINNET = reencode('sp')
// The SDK's sats invoice fixture (test_parse_specific_sats_invoice), longer than 90 characters.
const REGTEST_INVOICE =
  'sparkrt1pgss8cf4gru7ece2ryn8ym3vm3yz8leeend2589m7svq2mgv0xncfyx8zf8ssqgjzqqe5pmwfwyh9u4u6wgrepzk7j6j5prdv4kk7v3pqdur4y4c5nlcyr7lksm4mhrhdzakas9yt8gz4levtnfe49sgkqknywstpzxd8hk8qcgvp7x22q3qxz8gqudyp7rmuglc2axjqnlzz7d047gndmxff6ud02fvdgasdsq2en2aah6g52rq4qq7peler4s4d85s7prhm6sqzqj7gvc9nlzucy4yfh206fyqpk9zez'
const MAINNET_INVOICE = reencode('spark', bech32m.decode(REGTEST_INVOICE, false).words)
// A second mainnet address, from another key, for lists with more than one person.
const OTHER_KEY = Uint8Array.from([0x0a, 0x21, 0x03, ...new Array(32).fill(7)])
const MAINNET_2 = bech32m.encode('spark', bech32m.toWords(OTHER_KEY), false)

const USDB = { identifier: 'btkn1usdb', decimals: 6 }
const DEPIX = { identifier: 'btkn1depix', decimals: 8 }

describe('a line address (I8)', () => {
  test('takes a mainnet Spark address, current and legacy prefix', () => {
    expect(MAINNET.startsWith('spark1')).toBe(true)
    expect(addressIssue(MAINNET)).toBeNull()
    expect(addressIssue(LEGACY_MAINNET)).toBeNull()
    expect(addressIssue(MAINNET_2)).toBeNull()
  })

  test('refuses an address of another network, current and legacy prefix', () => {
    expect(addressIssue(REGTEST)).toBe('otherNetwork')
    expect(addressIssue(LEGACY_REGTEST)).toBe('otherNetwork')
    for (const prefix of ['sparkt', 'spt', 'sparks', 'sps']) {
      expect(addressIssue(reencode(prefix))).toBe('otherNetwork')
    }
  })

  test('refuses what is not a Spark address, or is unreadable', () => {
    const typo = MAINNET.slice(0, -1) + (MAINNET.endsWith('q') ? 'p' : 'q')
    for (const text of [
      typo,
      reencode('sparkx'),
      'alice@usevoltz.app',
      'lnbc10u1pjexample',
      'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
      // A taproot address is bech32m too, under its own prefix.
      'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297',
      '',
      'spark1',
    ]) {
      expect([text, addressIssue(text)]).toEqual([text, 'notSpark'])
    }
  })

  test('refuses a mainnet payload that holds no compressed key', () => {
    const noKey = Uint8Array.from([0x0a, 0x21, 0x04, ...new Array(32).fill(1)])
    expect(addressIssue(bech32m.encode('spark', bech32m.toWords(noKey), false))).toBe('notSpark')
    const short = Uint8Array.from([0x0a, 0x20, 0x02, ...new Array(31).fill(1)])
    expect(addressIssue(bech32m.encode('spark', bech32m.toWords(short), false))).toBe('notSpark')
  })

  test('marks an invoice, which a batch cannot pay, past the 90 character limit', () => {
    expect(MAINNET_INVOICE.length).toBeGreaterThan(90)
    expect(addressIssue(MAINNET_INVOICE)).toBe('refused')
    expect(addressIssue(REGTEST_INVOICE)).toBe('otherNetwork')
  })

  test('an address typed in capitals is read lowercased, the string the SDK receives', () => {
    const line = checkLine(`  ${MAINNET.toUpperCase()} `, '1', USDB)
    expect(line).toEqual({ address: MAINNET, amountText: '1', amount: 1_000_000n, issue: null })
  })
})

describe('an amount in base units (I4)', () => {
  test('either decimal mark, exact for 6 and 8 decimals', () => {
    expect(readAmount('1,50', 6)).toEqual({ amount: 1_500_000n })
    expect(readAmount('1.50', 6)).toEqual({ amount: 1_500_000n })
    expect(readAmount('0.00000001', 8)).toEqual({ amount: 1n })
    expect(readAmount('0,00000001', 8)).toEqual({ amount: 1n })
    expect(readAmount('21', 8)).toEqual({ amount: 2_100_000_000n })
    expect(readAmount('.5', 6)).toEqual({ amount: 500_000n })
    expect(readAmount('5.', 6)).toEqual({ amount: 5_000_000n })
    // A grouping mark read as a decimal mark only shrinks the amount.
    expect(readAmount('1.000', 6)).toEqual({ amount: 1_000_000n })
  })

  test('refuses a place past the decimals, never rounding, though trailing zeros are no place', () => {
    expect(readAmount('0.0000001', 6)).toEqual({ issue: 'tooManyPlaces' })
    expect(readAmount('0.000000001', 8)).toEqual({ issue: 'tooManyPlaces' })
    expect(readAmount('1.2345675', 6)).toEqual({ issue: 'tooManyPlaces' })
    expect(readAmount('1.50000000', 6)).toEqual({ amount: 1_500_000n })
  })

  test('refuses zero, a sign, two marks, a mark twice, letters and other forms', () => {
    expect(readAmount('0', 6)).toEqual({ issue: 'zero' })
    expect(readAmount('0,000000', 6)).toEqual({ issue: 'zero' })
    expect(readAmount('', 6)).toEqual({ issue: 'noAmount' })
    for (const text of [
      '-1',
      '+1',
      '1.234,50',
      '1,234.50',
      '1,234,567',
      '1.2.3',
      'abc',
      '1e3',
      '1 000',
      '1 000',
      '.',
      ',',
      '$5',
      '5 USDB',
      '٣',
    ]) {
      expect([text, readAmount(text, 6)]).toEqual([text, { issue: 'badAmount' }])
    }
  })

  test('refuses 2^128 base units and more, and takes the largest below', () => {
    const max = 2n ** 128n - 1n
    expect(readAmount(max.toString(), 0)).toEqual({ amount: max })
    expect(readAmount((2n ** 128n).toString(), 0)).toEqual({ issue: 'badAmount' })
    // 2^128 is just under 3.41e38, so with 8 decimals the limit falls in the whole part.
    expect(readAmount('3402823669209384634633746074317.68211456', 8)).toEqual({
      issue: 'badAmount',
    })
    expect(readAmount('3402823669209384634633746074317.68211455', 8)).toEqual({ amount: max })
  })
})

describe('a pasted list', () => {
  test('splits at the first run of tab, semicolon, comma or space, and strips quotes', () => {
    const text = [
      `${MAINNET}\t1,50`,
      `${MAINNET_2};2.25`,
      `"${MAINNET}","3,10"`,
      `${MAINNET_2}   4`,
      '',
      `  ${LEGACY_MAINNET} ,  5  `,
      '   ',
    ].join('\r\n')
    expect(parseBatchText(text, USDB).map(l => [l.address, l.amount, l.issue])).toEqual([
      [MAINNET, 1_500_000n, null],
      [MAINNET_2, 2_250_000n, null],
      [MAINNET, 3_100_000n, null],
      [MAINNET_2, 4_000_000n, null],
      [LEGACY_MAINNET, 5_000_000n, null],
    ])
  })

  test('refuses a comma in an unquoted amount after a comma, a CSV column as likely as a decimal', () => {
    expect(parseBatchText(`${MAINNET},1,50`, USDB)[0].issue).toBe('badAmount')
    expect(parseBatchText(`${MAINNET},5,7`, USDB)[0].issue).toBe('badAmount')
    expect(parseBatchText(`${MAINNET},1.50`, USDB)[0].amount).toBe(1_500_000n)
    expect(parseBatchText(`${MAINNET};1,50`, USDB)[0].amount).toBe(1_500_000n)
  })

  test('marks each line with its own issue', () => {
    const lines = parseBatchText(
      [
        MAINNET,
        `${REGTEST} 1`,
        `alice@usevoltz.app 1`,
        `${MAINNET} 0`,
        `${MAINNET} 1.0000001`,
        `${MAINNET} 1x`,
        `${MAINNET_INVOICE} 1`,
        `${MAINNET} 1 extra`,
      ].join('\n'),
      USDB,
    )
    expect(lines.map(l => l.issue)).toEqual([
      'noAmount',
      'otherNetwork',
      'notSpark',
      'zero',
      'tooManyPlaces',
      'badAmount',
      'refused',
      'badAmount',
    ])
    // An address issue keeps the amount read; an amount issue leaves none.
    expect(lines.map(l => l.amount)).toEqual([
      null,
      1_000_000n,
      1_000_000n,
      null,
      null,
      null,
      1_000_000n,
      null,
    ])
  })
})

describe('the list as a whole', () => {
  const line = (address: string, amount: string) => checkLine(address, amount, DEPIX)

  test('warns of a repeated address with its count, and still allows it', () => {
    const list = checkList([line(MAINNET, '1'), line(MAINNET_2, '2'), line(MAINNET, '3')])
    expect(list.repeats.get(MAINNET)).toBe(2)
    expect(list.repeats.get(MAINNET_2)).toBe(1)
    expect(list.ready).toBe(true)
    expect(list.total).toBe(600_000_000n)
  })

  test('is not ready empty, or with any invalid line, whose amount stays out of the total', () => {
    expect(checkList([]).ready).toBe(false)
    const list = checkList([line(MAINNET, '1'), line(REGTEST, '2')])
    expect(list).toMatchObject({ invalid: 1, ready: false, total: 100_000_000n })
  })

  test(`takes ${BATCH_MAX_LINES} lines and refuses one more (I9)`, () => {
    const full = Array.from({ length: BATCH_MAX_LINES }, () => line(MAINNET, '1'))
    expect(checkList(full)).toMatchObject({ over: 0, ready: true })
    expect(checkList([...full, line(MAINNET, '1')])).toMatchObject({ over: 1, ready: false })
    expect(checkList([...full, ...full])).toMatchObject({ over: BATCH_MAX_LINES, ready: false })
  })
})

describe('the review matches what the SDK resolved (I5)', () => {
  const orders = [
    { address: MAINNET, amount: 1_500_000n },
    { address: MAINNET_2, amount: 2_000_000n },
  ]
  const address = (a: string) => ({ tag: 'SparkAddress', inner: { address: a } })
  const good = (): ResolvedBatch => ({
    recipients: orders.map(o => ({
      destination: address(o.address),
      amount: o.amount,
      tokenIdentifier: USDB.identifier,
    })),
    totals: [{ tokenIdentifier: USDB.identifier, amount: 3_500_000n }],
  })
  type Editable = { recipients: any[]; totals: any[] }
  const changed = (edit: (r: Editable) => void): ResolvedBatch => {
    const r = good() as unknown as Editable
    edit(r)
    return r as unknown as ResolvedBatch
  }

  test('matches the same list', () => {
    expect(matchResolved(good(), USDB.identifier, orders)).toBeNull()
  })

  const cases: [string, (r: Editable) => void, number[]][] = [
    [
      'count',
      r => {
        r.recipients.pop()
      },
      [],
    ],
    [
      'invoice',
      r => {
        r.recipients[1].destination = { tag: 'SparkInvoice', inner: { invoiceDetails: {} } }
      },
      [1],
    ],
    [
      'destination',
      r => {
        r.recipients[0].destination = address(LEGACY_MAINNET)
      },
      [0],
    ],
    [
      'destination',
      r => {
        r.recipients[0].destination = { tag: 'SparkAddress', inner: {} }
      },
      [0],
    ],
    [
      'token',
      r => {
        r.recipients[1].tokenIdentifier = 'btkn1other'
      },
      [1],
    ],
    [
      'token',
      r => {
        r.recipients[0].tokenIdentifier = undefined
      },
      [0],
    ],
    [
      'amount',
      r => {
        r.recipients[1].amount = 2_000_001n
      },
      [1],
    ],
    [
      'total',
      r => {
        r.totals[0].amount = 3_500_001n
      },
      [],
    ],
    [
      'total',
      r => {
        r.totals[0].tokenIdentifier = 'btkn1other'
      },
      [],
    ],
    [
      'total',
      r => {
        r.totals.push({ tokenIdentifier: USDB.identifier, amount: 0n })
      },
      [],
    ],
    [
      'total',
      r => {
        r.totals = []
      },
      [],
    ],
    // With two lines swapped, each address meets the other's line.
    [
      'destination',
      r => {
        r.recipients.reverse()
      },
      [0, 1],
    ],
  ]
  test.each(cases)('refuses a %s mismatch', (kind, edit, lines) => {
    expect(matchResolved(changed(edit), USDB.identifier, orders)).toEqual({ kind, lines })
  })
})

describe('the pay gate (I11)', () => {
  test('pays only from a synced balance that covers the total', () => {
    expect(batchPayGate(10n, 10n, 'synced')).toBe('ok')
    expect(batchPayGate(11n, 10n, 'synced')).toBe('over')
    expect(batchPayGate(1n, 10n, 'stale')).toBe('notSynced')
    expect(batchPayGate(1n, 10n, 'waiting')).toBe('notSynced')
    expect(batchPayGate(1n, null, 'synced')).toBe('notSynced')
  })
})
