import { BitcoinNetwork, connect } from '@breeztech/breez-sdk-spark-react-native'
import RNFS from 'react-native-fs'

import {
  __forgetNameReadsForTests,
  connectSpark,
  sparkClassify,
  sparkInspectDestination,
  sparkParseLnurlPay,
} from '../src/wallet/spark'
import { __setBip353DnsFirstForTests, NAME_DNS_LIMIT_MS } from '../src/wallet/bip353'

// A name is read from its BIP-353 record first, proved on the device, and from the SDK's parse of the
// name only after that. These cases hold the order the reads run in, the order the legs pay in, and
// what reaches the SDK: the name, or exactly the text the verifier proved for it.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: { parse: jest.Mock } }
).__sdkInstance
type DnssecMock = typeof import('../specs/__mocks__/NativeVoltzDnssec')
const { dnssecDevice } = jest.requireMock<DnssecMock>('../specs/NativeVoltzDnssec')

const NAME = 'alice@voltz.app'
const SPARK = 'spark1alicerecord'
const INVOICE = 'lnbc1alicerecord'
const ADDRESS = 'bc1qalicerecord'
const SILENT = 'sp1qalicerecord'
const OFFER = 'lno1alicerecord'
const noSource = { bip21Uri: undefined, bip353Address: undefined }

type Leg = 'spark' | 'bolt11' | 'expiredBolt11' | 'onchain' | 'silent' | 'offer' | 'testnetSpark' | 'testnetOnchain' | 'testnetBolt11' | 'testnetSilent' | 'sparkInvoice'

// The SDK's parse of a record's text, as parse_bip_21 answers it: each method with its network and a
// source that names no name, since the text is a bare URI.
function methodOf(leg: Leg): unknown {
  const live = { timestamp: 0n, expiry: 99_999_999_999n }
  switch (leg) {
    case 'spark':
      return { tag: 'SparkAddress', inner: [{ address: SPARK, identityPublicKey: '02', network: BitcoinNetwork.Bitcoin, source: noSource }] }
    case 'testnetSpark':
      return { tag: 'SparkAddress', inner: [{ address: 'sparkrt1x', identityPublicKey: '02', network: BitcoinNetwork.Regtest, source: noSource }] }
    case 'sparkInvoice':
      return { tag: 'SparkInvoice', inner: [{ invoice: 'spark1invoice', identityPublicKey: '02', network: BitcoinNetwork.Bitcoin }] }
    case 'bolt11':
      return { tag: 'Bolt11Invoice', inner: [{ invoice: { bolt11: INVOICE, source: noSource }, network: BitcoinNetwork.Bitcoin, ...live }] }
    case 'testnetBolt11':
      return { tag: 'Bolt11Invoice', inner: [{ invoice: { bolt11: 'lntb1alicerecord', source: noSource }, network: BitcoinNetwork.Testnet3, ...live }] }
    case 'expiredBolt11':
      return { tag: 'Bolt11Invoice', inner: [{ invoice: { bolt11: 'lnbc1old', source: noSource }, network: BitcoinNetwork.Bitcoin, timestamp: 0n, expiry: 1n }] }
    case 'onchain':
      return { tag: 'BitcoinAddress', inner: [{ address: ADDRESS, network: BitcoinNetwork.Bitcoin, source: noSource }] }
    case 'testnetOnchain':
      return { tag: 'BitcoinAddress', inner: [{ address: 'tb1qx', network: BitcoinNetwork.Testnet3, source: noSource }] }
    case 'silent':
      return { tag: 'SilentPaymentAddress', inner: [{ address: SILENT, network: BitcoinNetwork.Bitcoin, source: noSource }] }
    case 'testnetSilent':
      return { tag: 'SilentPaymentAddress', inner: [{ address: 'tsp1qalicerecord', network: BitcoinNetwork.Testnet3, source: noSource }] }
    case 'offer':
      return { tag: 'Bolt12Offer', inner: [{ offer: { offer: OFFER, source: noSource } }] }
  }
}

// A record that names an amount carries it as BIP-21's `amount=` in bitcoin, which the SDK's parse
// answers in sats.
const recordText = (legs: Leg[], amountSat?: bigint) =>
  `bitcoin:?${[...legs, ...(amountSat === undefined ? [] : [`amount=${Number(amountSat) / 1e8}`])].join('&')}`
const bip21Of = (text: string, legs: Leg[], amountSat?: bigint) => ({
  tag: 'Bip21',
  inner: [{ uri: text, amountSat, assetId: undefined, extras: [], label: undefined, message: undefined, paymentMethods: legs.map(methodOf) }],
})

const lnurl = {
  tag: 'LightningAddress',
  inner: [
    {
      address: NAME,
      payRequest: {
        callback: 'https://voltz.app/cb',
        minSendable: 1000n,
        maxSendable: 1_000_000n,
        metadataStr: '[]',
        commentAllowed: 0,
        domain: 'voltz.app',
        address: NAME,
      },
    },
  ],
}
const offline = Object.assign(new Error('SdkError.InvalidInput'), { tag: 'InvalidInput', inner: ['invalid input'] })

// What happened, in order: a resolver GET, a bridge call, an SDK parse and of what.
let events: string[]

function verifierProves(text: string, verdict: Partial<{ validFrom: number; expires: number; maxCacheTtl: number }> = {}) {
  dnssecDevice.linked(
    (_user, _domain, answers) =>
      JSON.stringify(answers === '' ? { queries: ['0a0b'], proof: null } : { queries: ['0a0b'], proof: 'c0de' }),
    () => {
      const now = Math.floor(Date.now() / 1000)
      return JSON.stringify({ record: text, validFrom: now - 10, expires: now + 86_400, maxCacheTtl: 3_600, ...verdict })
    },
  )
}

// The SDK's parse: a record's text reads as its BIP-21, and the name as `name` says.
function sdkReads(records: Record<string, unknown>, name: () => Promise<unknown>) {
  sdk.parse.mockImplementation(async (text: string) => {
    events.push(`parse ${text}`)
    if (text in records) {
      const answer = records[text]
      if (answer instanceof Error) {
        throw answer
      }
      return answer
    }
    return name()
  })
}

function recordPaysWith(legs: Leg[], name: () => Promise<unknown>, amountSat?: bigint) {
  const text = recordText(legs, amountSat)
  verifierProves(text)
  sdkReads({ [text]: bip21Of(text, legs, amountSat) }, name)
  return text
}

const realFetch = global.fetch

beforeEach(async () => {
  jest.clearAllMocks()
  __forgetNameReadsForTests()
  __setBip353DnsFirstForTests(null)
  events = []
  global.fetch = jest.fn(async (url: string) => {
    events.push(`doh ${url}`)
    // Answer bytes that hold a record of their own, which nothing may pay: only the verifier's text counts.
    return new Response(Buffer.from('bitcoin:?spark=spark1unproved'), { status: 200 })
  }) as unknown as typeof fetch
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.parse.mockResolvedValue({ tag: 'Bolt11Invoice' })
  await connectSpark('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')
  dnssecDevice.calls = []
})

afterEach(() => {
  global.fetch = realFetch
  __setBip353DnsFirstForTests(null)
})

const parsedTexts = () => sdk.parse.mock.calls.map(([text]) => text as string)

describe('the order of the reads', () => {
  // The lightning address is never asked before the record's read has ended (B5).
  test('the SDK reads the name only after the record is proved and read', async () => {
    recordPaysWith(['spark'], async () => lnurl)

    expect(await sparkClassify(NAME)).toBe('lightningAddress')
    const nameAt = events.indexOf(`parse ${NAME}`)
    const lastDoh = events.reduce((last, event, at) => (event.startsWith('doh ') ? at : last), -1)
    expect(lastDoh).toBeGreaterThan(-1)
    expect(nameAt).toBeGreaterThan(lastDoh)
    expect(nameAt).toBeGreaterThan(events.indexOf(`parse ${recordText(['spark'])}`))
    expect(dnssecDevice.calls.map(call => call.method)).toEqual(['step', 'step', 'verify'])
  })

  test('a live invoice in the record pays with no read of the name', async () => {
    recordPaysWith(['spark', 'bolt11', 'onchain'], async () => lnurl)

    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'bolt11', resolved: INVOICE, bip353Name: NAME })
    expect(parsedTexts()).not.toContain(NAME)
  })

  test('the record is proved once for Classify, the review and the LNURL step', async () => {
    recordPaysWith(['spark'], async () => lnurl)

    expect(await sparkClassify(NAME)).toBe('lightningAddress')
    expect((await sparkInspectDestination(NAME)).kind).toBe('lightningAddress')
    expect((await sparkParseLnurlPay(NAME)).payee).toBe(NAME)
    expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(1)
    expect(parsedTexts().filter(text => text === NAME)).toHaveLength(1)
  })
})

describe('the order of the legs', () => {
  // Paying by Spark hands the receiver this wallet's Spark identity, so it waits for both Lightning legs.
  test('the lightning address pays before the record Spark address', async () => {
    recordPaysWith(['spark', 'silent', 'onchain'], async () => lnurl)
    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
  })

  test('a live invoice pays before the Spark address', async () => {
    recordPaysWith(['spark', 'bolt11'], async () => {
      throw offline
    })
    expect((await sparkInspectDestination(NAME)).kind).toBe('bolt11')
  })

  // The review's line says the payment goes over Spark and claims nothing of what else the record lists,
  // so it holds here, where a silent payment and an on-chain address sit beside the Spark address.
  test('the Spark address pays when neither Lightning leg does, and the review says it goes over Spark', async () => {
    recordPaysWith(['spark', 'silent', 'onchain'], async () => {
      throw offline
    })
    expect(await sparkInspectDestination(NAME)).toEqual({
      kind: 'sparkAddress',
      resolved: SPARK,
      requestedAmount: undefined,
      bip353Name: NAME,
      paysRecordSpark: true,
    })
    expect(await sparkClassify(NAME)).toBe('sparkAddress')
  })

  // Bech32m is one case, so a record that lists its Spark address in capitals pays it in lower case.
  test('a Spark address the record lists in capitals is paid in lower case', async () => {
    const text = `bitcoin:?spark=${SPARK.toUpperCase()}`
    const upper = bip21Of(text, ['spark'])
    const listed = upper.inner[0].paymentMethods[0] as { inner: [{ address: string }] }
    listed.inner[0].address = SPARK.toUpperCase()
    verifierProves(text)
    sdkReads({ [text]: upper }, async () => {
      throw offline
    })
    expect(await sparkInspectDestination(NAME)).toMatchObject({ kind: 'sparkAddress', resolved: SPARK })
  })

  test('the Spark address pays when the name read runs past its limit', async () => {
    jest.useFakeTimers()
    try {
      recordPaysWith(['spark'], () => new Promise(() => undefined))
      const inspected = sparkInspectDestination(NAME)
      await jest.advanceTimersByTimeAsync(10_000)
      expect(await inspected).toMatchObject({ kind: 'sparkAddress', resolved: SPARK, paysRecordSpark: true })
    } finally {
      jest.useRealTimers()
    }
  })

  test('then a silent payment, then the address on-chain', async () => {
    const fails = async () => {
      throw offline
    }
    recordPaysWith(['silent', 'onchain'], fails)
    expect(await sparkInspectDestination(NAME)).toEqual({
      kind: 'silentPaymentAddress',
      resolved: SILENT,
      requestedAmount: undefined,
      bip353Name: NAME,
    })

    __forgetNameReadsForTests()
    recordPaysWith(['onchain'], fails)
    expect(await sparkInspectDestination(NAME)).toEqual({
      kind: 'bitcoinAddress',
      resolved: ADDRESS,
      requestedAmount: undefined,
      bip353Name: NAME,
    })
  })

  // On-chain beside an offer is paid only with the line that says why (B2).
  test('on-chain beside an offer says the offer was passed over', async () => {
    recordPaysWith(['onchain', 'offer'], async () => {
      throw offline
    })
    expect(await sparkInspectDestination(NAME)).toMatchObject({ kind: 'bitcoinAddress', skippedOffer: true, bip353Name: NAME })
  })
})

// A build without the verifier reads a name through the SDK alone, which asks the lightning address
// first and answers the name's record only when it does not pay. The legs of that record go in the
// same order, and each carries the name from its own source.
describe('the order of the legs of the record the SDK read for a name', () => {
  const fromName = (leg: Leg) => {
    const method = methodOf(leg) as { tag: string; inner: [Record<string, { source?: unknown } | unknown>] }
    const details = method.inner[0]
    const holder = (method.tag === 'Bolt11Invoice' ? details.invoice : details) as { source: unknown }
    holder.source = { bip21Uri: undefined, bip353Address: NAME }
    return method
  }
  // The URI names its Spark address first, which a pasted BIP-21 would pay before its invoice.
  const sdkRecord = (legs: Leg[]) => ({
    tag: 'Bip21',
    inner: [
      {
        uri: `bitcoin:?spark=${SPARK}&lightning=${INVOICE}&sp=${SILENT}`,
        amountSat: undefined,
        assetId: undefined,
        extras: [],
        label: undefined,
        message: undefined,
        paymentMethods: legs.map(fromName),
      },
    ],
  })

  test.each<[Leg[], object]>([
    [['spark', 'bolt11', 'silent', 'onchain'], { kind: 'bolt11', resolved: INVOICE, bip353Name: NAME }],
    [['spark', 'silent', 'onchain'], { kind: 'sparkAddress', resolved: SPARK, bip353Name: NAME, paysRecordSpark: true }],
    [['silent', 'onchain'], { kind: 'silentPaymentAddress', resolved: SILENT, bip353Name: NAME }],
    [['onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS, bip353Name: NAME }],
  ])('%j pays as %j', async (legs, leg) => {
    sdkReads({}, async () => sdkRecord(legs))
    expect(await sparkInspectDestination(NAME)).toMatchObject(leg)
    expect(parsedTexts()).toEqual([NAME])
  })

  test('the lightning address the SDK answers pays before anything its record lists', async () => {
    sdkReads({}, async () => lnurl)
    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
  })
})

// A record's amount pays with the keypad skipped, so the leg chosen carries exactly that many sats.
describe('an amount the record names', () => {
  const fails = async () => {
    throw offline
  }

  test.each<[Leg[], object]>([
    [['spark', 'silent', 'onchain'], { kind: 'sparkAddress', resolved: SPARK, paysRecordSpark: true }],
    [['silent', 'onchain'], { kind: 'silentPaymentAddress', resolved: SILENT }],
    [['onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS }],
  ])('%j carries it as the requested amount', async (legs, leg) => {
    const text = recordPaysWith(legs, fails, 12_345n)
    expect(text).toContain('amount=0.00012345')

    expect(await sparkInspectDestination(NAME)).toEqual({ ...leg, requestedAmount: 12_345, bip353Name: NAME })
  })
})

// What a record lists that this wallet must not pay is never chosen from it (B11).
describe('a leg the record lists and the wallet passes over', () => {
  const fails = async () => {
    throw offline
  }

  test.each<[Leg[], object]>([
    [['testnetSpark', 'onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS }],
    [['testnetBolt11', 'onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS }],
    [['testnetSilent', 'onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS }],
    [['sparkInvoice', 'onchain'], { kind: 'bitcoinAddress', resolved: ADDRESS }],
    [['testnetOnchain'], { kind: 'wrongNetwork' }],
    [['testnetSpark'], { kind: 'wrongNetwork' }],
    [['offer'], { kind: 'offerOnly', bip353Name: NAME }],
    [['sparkInvoice'], { kind: 'nameUnpayable', bip353Name: NAME }],
  ])('%j reads as %j', async (legs, expected) => {
    recordPaysWith(legs, fails)
    const info = await sparkInspectDestination(NAME)
    expect(info).toMatchObject(expected)
    expect(info.paysRecordSpark).toBeUndefined()
  })

  test('an invoice that ran out is passed over in silence, never as an expired invoice', async () => {
    recordPaysWith(['expiredBolt11', 'onchain'], fails)
    const info = await sparkInspectDestination(NAME)
    expect(info).toEqual({ kind: 'bitcoinAddress', resolved: ADDRESS, requestedAmount: undefined, bip353Name: NAME })
    expect(info.expiredInvoice).toBeUndefined()
    expect(parsedTexts()).toContain(NAME)
  })
})

// The SDK is handed the name, or exactly the text the verifier proved for it (B1, B6, B7).
describe('what reaches the SDK', () => {
  const onlyNameOr = (proved?: string) =>
    expect(parsedTexts().every(text => text === NAME || text === proved)).toBe(true)

  test('a proof the verifier refuses hands the SDK the name alone', async () => {
    dnssecDevice.linked(
      (_u, _d, answers) => JSON.stringify(answers === '' ? { queries: ['0a0b'], proof: null } : { queries: ['0a0b'], proof: 'c0de' }),
      () => '{"error":"invalid"}',
    )
    sdkReads({}, async () => lnurl)

    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
    onlyNameOr()
  })

  test('a build without the verifier hands the SDK the name alone, and asks no resolver', async () => {
    sdkReads({}, async () => lnurl)

    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
    onlyNameOr()
    expect(events.some(event => event.startsWith('doh '))).toBe(false)
  })

  test('the text paid is the verifier text, never what the resolver answered', async () => {
    const proved = recordPaysWith(['spark'], async () => {
      throw offline
    })

    expect((await sparkInspectDestination(NAME)).resolved).toBe(SPARK)
    onlyNameOr(proved)
    expect(parsedTexts()).not.toContain('bitcoin:?spark=spark1unproved')
  })

  test('a failed name read after a refused proof keeps the refusal of today', async () => {
    dnssecDevice.linked(() => '{"error":"noSuchName"}', () => '{"error":"noRecord"}')
    sdkReads({}, async () => {
      throw offline
    })

    expect(await sparkClassify(NAME)).toBe('other')
    onlyNameOr()
  })

  test('a record the SDK cannot read is unverified once the name read fails, and lets the address pay', async () => {
    const text = 'bitcoin:?req-unknown=1'
    verifierProves(text)
    const unread = Object.assign(new Error('SdkError.InvalidInput'), { tag: 'InvalidInput', inner: ['Bip-21 error: unknown required parameter'] })
    sdkReads({ [text]: unread }, async () => {
      throw offline
    })
    expect(await sparkClassify(NAME)).toBe('nameUnverified')

    __forgetNameReadsForTests()
    sdkReads({ [text]: unread }, async () => lnurl)
    expect(await sparkClassify(NAME)).toBe('lightningAddress')
  })

  test('an SDK that fails to read the record for another reason leaves the name read as with no record', async () => {
    const text = recordText(['spark'])
    verifierProves(text)
    const torn = Object.assign(new Error('SdkError.Generic'), { tag: 'Generic', inner: ['SDK is not connected'] })
    sdkReads({ [text]: torn }, async () => {
      throw offline
    })
    const kind = await sparkClassify(NAME)
    expect(kind).not.toBe('nameUnverified')

    __forgetNameReadsForTests()
    dnssecDevice.reset()
    expect(await sparkClassify(NAME)).toBe(kind)
  })

  test('the switch off proves nothing and hands the SDK the name', async () => {
    __setBip353DnsFirstForTests(false)
    recordPaysWith(['bolt11'], async () => lnurl)

    expect(await sparkClassify(NAME)).toBe('lightningAddress')
    expect(dnssecDevice.calls).toEqual([])
    onlyNameOr()
  })
})

// The name a leg is paid to is the read's own text, ₿ and case included, and only a proved record
// carries it (B3).
describe('the name a leg carries', () => {
  test('is the text read, as typed', async () => {
    recordPaysWith(['bolt11'], async () => lnurl)
    expect((await sparkInspectDestination('  ₿Alice@Voltz.app ')).bip353Name).toBe('₿Alice@Voltz.app')
  })

  test('is absent on the lightning address read after a record with no invoice', async () => {
    recordPaysWith(['spark'], async () => lnurl)
    expect((await sparkInspectDestination(NAME)).bip353Name).toBeUndefined()
  })
})

// No proof, a missing record or a resolver out of reach never refuses a name on its own (B4).
test('a missing record with the network down refuses as a build without the verifier does', async () => {
  sdkReads({}, async () => {
    throw offline
  })
  const without = await sparkClassify(NAME)

  __forgetNameReadsForTests()
  dnssecDevice.linked(() => '{"error":"noSuchName"}', () => '{"error":"noRecord"}')
  expect(await sparkClassify(NAME)).toBe(without)
})

// A proved record lives in memory alone, and no longer than its chain allows or 60 s (B8).
describe('a kept record', () => {
  test('goes once its chain TTL passes', async () => {
    jest.useFakeTimers()
    try {
      const text = recordText(['bolt11'])
      verifierProves(text, { maxCacheTtl: 5 })
      sdkReads({ [text]: bip21Of(text, ['bolt11']) }, async () => lnurl)

      await sparkClassify(NAME)
      jest.setSystemTime(Date.now() + 4_999)
      await sparkClassify(NAME)
      expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(1)
      jest.setSystemTime(Date.now() + 1)
      await sparkClassify(NAME)
      expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(2)
    } finally {
      jest.useRealTimers()
    }
  })

  test('goes at 60 s whatever its TTL, and at its proof expiry before that', async () => {
    jest.useFakeTimers()
    try {
      const text = recordText(['bolt11'])
      verifierProves(text)
      sdkReads({ [text]: bip21Of(text, ['bolt11']) }, async () => lnurl)
      await sparkClassify(NAME)
      jest.setSystemTime(Date.now() + 60_000)
      await sparkClassify(NAME)
      expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(2)

      __forgetNameReadsForTests()
      dnssecDevice.calls = []
      verifierProves(text, { expires: Math.floor(Date.now() / 1000) + 2 })
      await sparkClassify(NAME)
      jest.setSystemTime(Date.now() + 2_000)
      await sparkClassify(NAME)
      expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(2)
    } finally {
      jest.useRealTimers()
    }
  })

  // The ask that started the read waits for the name's own read, which can outlast the record's TTL, and
  // a second ask can join just before the limit; neither pays by the record once the limit has passed.
  test.each([
    ['past its chain TTL, is not paid by any ask', 5, { kind: 'other' }],
    ['within its chain TTL, is paid', 10, { kind: 'sparkAddress', resolved: SPARK, paysRecordSpark: true }],
  ])('a record whose name read ends %s', async (_when, ttl, expected) => {
    jest.useFakeTimers()
    try {
      const text = recordText(['spark'])
      verifierProves(text, { maxCacheTtl: ttl })
      sdkReads(
        { [text]: bip21Of(text, ['spark']) },
        () => new Promise((_resolve, reject) => setTimeout(() => reject(offline), 7_000)),
      )
      const first = sparkInspectDestination(NAME)
      await jest.advanceTimersByTimeAsync(4_900)
      const second = sparkInspectDestination(NAME)
      await jest.advanceTimersByTimeAsync(2_100)
      expect(await first).toMatchObject(expected)
      expect(await second).toMatchObject(expected)
      expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(1)
    } finally {
      jest.useRealTimers()
    }
  })

  test('is never written to storage', async () => {
    const writers = ['writeFile', 'appendFile', 'moveFile', 'copyFile', 'write'] as const
    const spies = writers
      .filter(name => typeof (RNFS as Record<string, unknown>)[name] === 'function')
      .map(name => jest.spyOn(RNFS as unknown as Record<string, () => Promise<void>>, name))
    recordPaysWith(['bolt11'], async () => lnurl)
    await sparkInspectDestination(NAME)
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
  })
})

// A proof that lands after its limit changes no leg already chosen (B10).
test('a proof past its limit is dropped, and the lightning address it waited for stays chosen', async () => {
  jest.useFakeTimers()
  try {
    recordPaysWith(['bolt11'], async () => lnurl)
    let answer!: (response: Response) => void
    global.fetch = jest.fn(
      () => new Promise<Response>(resolve => (answer = resolve)),
    ) as unknown as typeof fetch

    const first = sparkInspectDestination(NAME)
    await jest.advanceTimersByTimeAsync(NAME_DNS_LIMIT_MS)
    expect(await first).toEqual({ kind: 'lightningAddress' })

    answer(new Response(Buffer.from('00', 'hex'), { status: 200 }))
    await jest.advanceTimersByTimeAsync(0)
    expect(await sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
    expect(dnssecDevice.calls.filter(call => call.method === 'verify')).toHaveLength(0)
  } finally {
    jest.useRealTimers()
  }
})

// The verifier's artifacts publish only from main, so every build today runs without it. Every name
// measured on 01/12 then reads as it did before the device proved records, and no resolver is asked.
describe('a build without the verifier', () => {
  const measured = (
    jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __measuredParses: Record<string, unknown> }
  ).__measuredParses

  test.each(Object.keys(measured))('reads %s as the switch off does', async name => {
    sdk.parse.mockImplementation(async (text: string) => {
      const answer = measured[text]
      if (answer instanceof Error) {
        throw answer
      }
      return answer
    })
    __setBip353DnsFirstForTests(false)
    const before = [await sparkInspectDestination(name), await sparkClassify(name)]

    __forgetNameReadsForTests()
    sdk.parse.mockClear()
    __setBip353DnsFirstForTests(null)
    expect([await sparkInspectDestination(name), await sparkClassify(name)]).toEqual(before)
    // A failed read is not kept, so a name the SDK refused is parsed again for the second ask.
    expect(new Set(parsedTexts())).toEqual(new Set([name]))
    expect(events.some(event => event.startsWith('doh '))).toBe(false)
  })

  test('with no module at all reads a name as the SDK does', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../specs/NativeVoltzDnssec', () => ({ __esModule: true, default: null }))
      const binding = await import('@breeztech/breez-sdk-spark-react-native')
      const isolated = (binding as unknown as { __sdkInstance: { parse: jest.Mock } }).__sdkInstance
      jest.mocked(binding.connect).mockResolvedValue(isolated as never)
      isolated.parse.mockImplementation(async () => lnurl)
      const spark = await import('../src/wallet/spark')
      await spark.connectSpark('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about')

      expect(await spark.sparkInspectDestination(NAME)).toEqual({ kind: 'lightningAddress' })
      expect(isolated.parse.mock.calls.map(([text]) => text)).toEqual([NAME])
      expect(events.some(event => event.startsWith('doh '))).toBe(false)
    })
  })
})
