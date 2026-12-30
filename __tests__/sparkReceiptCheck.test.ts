import RNFS from 'react-native-fs'
import {
  BitcoinNetwork,
  ConversionStatus,
  PaymentStatus,
  PaymentType,
  SdkEvent_Tags,
  SparkHtlcStatus,
  connect,
} from '@breeztech/breez-sdk-spark-react-native'
import { needsLookup, verdictOf, type ReceiptFacts, type ReceiptInvoice } from '../src/wallet/receiptCheck'
import {
  ReceiptWalletNotActive,
  connectSpark,
  disconnectSpark,
  sparkAskPaymentHash,
  sparkFindByPaymentHash,
  sparkGetPayment,
  sparkReadPaymentOfHash,
  sparkReadReceiptInvoice,
  sparkWatchReceipt,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { HASH, INVOICE, PREIMAGE } from './support/receiptProof'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
// The session's active wallet: the decoy session answers its one wallet here, whatever the SDK is on.
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'w_a'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Record<string, jest.Mock> }
).__sdkInstance
const READS = ['parse', 'listPayments', 'fetchHtlcPayments', 'getPayment'] as const

const OTHER_HASH = '21'.repeat(32)
const MADE_AT = 1_796_750_100
const now = () => BigInt(Math.floor(Date.now() / 1000))

const htlc = (over: Record<string, unknown> = {}) => ({
  paymentHash: HASH,
  preimage: PREIMAGE,
  expiryTime: 0n,
  status: SparkHtlcStatus.PreimageShared,
  ...over,
})
const receive = (over: Record<string, unknown> = {}, ofHtlc: Record<string, unknown> = {}) => ({
  id: 'r1',
  paymentType: PaymentType.Receive,
  status: PaymentStatus.Completed,
  amount: 21_000n,
  fees: 0n,
  timestamp: BigInt(MADE_AT),
  method: 0,
  details: { tag: 'Lightning', inner: { invoice: INVOICE, htlcDetails: htlc(ofHtlc) } },
  ...over,
})
const held = (over: Record<string, unknown> = {}, ofHtlc: Record<string, unknown> = {}) => ({
  id: 'r1',
  paymentType: PaymentType.Receive,
  amountSats: 21_000n,
  timestamp: BigInt(MADE_AT),
  htlcDetails: htlc(ofHtlc),
  ...over,
})
const parsedAs = (over: Record<string, unknown> = {}) => ({
  tag: 'Bolt11Invoice',
  inner: [
    {
      invoice: { bolt11: INVOICE },
      paymentHash: HASH,
      network: BitcoinNetwork.Bitcoin,
      amountMsat: 21_000_000n,
      timestamp: BigInt(MADE_AT - 60),
      expiry: 600n,
      ...over,
    },
  ],
})

// What the wallet and the operators hold, read as the screen reads it.
async function check(): Promise<ReturnType<typeof verdictOf>> {
  const invoice = (await sparkReadReceiptInvoice(INVOICE)).answer ?? 'unreadable'
  const { paymentHash } = invoice as ReceiptInvoice
  const facts: ReceiptFacts = {
    connected: true,
    preimage: PREIMAGE,
    invoice,
    list: (await sparkFindByPaymentHash(paymentHash)).answer,
    lookup: null,
    found: [],
  }
  return verdictOf(needsLookup(facts) ? { ...facts, lookup: (await sparkAskPaymentHash(paymentHash)).answer } : facts)
}

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  jest.mocked(getActiveWalletId).mockResolvedValue('w_a')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.parse.mockResolvedValue(parsedAs())
  sdk.listPayments.mockResolvedValue({ payments: [] })
  sdk.fetchHtlcPayments.mockResolvedValue({ payments: [] })
  sdk.getPayment.mockResolvedValue({ payment: receive() })
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon', 'w_a')
  READS.forEach(name => sdk[name].mockClear())
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('the invoice of a receipt', () => {
  test('gives its hash, network, amount and time', async () => {
    await expect(sparkReadReceiptInvoice(INVOICE)).resolves.toEqual({
      walletId: 'w_a',
      answer: { invoice: INVOICE, paymentHash: HASH, mainnet: true, amountMsat: 21_000_000n, madeAt: MADE_AT - 60 },
    })
    expect(sdk.parse.mock.calls).toEqual([[INVOICE]])
  })

  test('with no amount has none, which is not zero', async () => {
    sdk.parse.mockResolvedValue(parsedAs({ amountMsat: undefined }))
    expect((await sparkReadReceiptInvoice(INVOICE)).answer?.amountMsat).toBeNull()
  })

  test.each([BitcoinNetwork.Testnet3, BitcoinNetwork.Testnet4, BitcoinNetwork.Signet, BitcoinNetwork.Regtest])(
    'on network %s is not of the main one',
    async network => {
      sdk.parse.mockResolvedValue(parsedAs({ network }))
      expect((await sparkReadReceiptInvoice(INVOICE)).answer?.mainnet).toBe(false)
      expect((await check()).state).toBe('testnet')
    },
  )

  test('that the SDK refuses, or takes for something else, does not read', async () => {
    sdk.parse.mockRejectedValueOnce(new Error('InvalidInput'))
    expect((await sparkReadReceiptInvoice(INVOICE)).answer).toBeNull()
    sdk.parse.mockResolvedValueOnce({ tag: 'SparkAddress', inner: [{}] })
    expect((await sparkReadReceiptInvoice(INVOICE)).answer).toBeNull()
    sdk.parse.mockResolvedValueOnce(parsedAs({ paymentHash: '' }))
    expect((await sparkReadReceiptInvoice(INVOICE)).answer).toBeNull()
  })

  // An address, a name or a URL would send a request, and so can text the SDK reads as nothing of its own.
  test.each([
    'yourname@usevoltz.app',
    '$cashtag',
    'lnurl1dp68gurn8ghj7',
    'bitcoin:bc1qexample',
    `${INVOICE}@evil.com`,
    ...['1', 'b', 'i', 'o', '.', ' '].map(letter => INVOICE.slice(0, 40) + letter + INVOICE.slice(40)),
    'lnbc20u',
    'lnbc210u1',
    'lnbc210x1p4ngg7ypp5',
    'lnxy210u1p4ngg7ypp5',
    '',
  ])(
    '%s never reaches the SDK',
    async text => {
      expect((await sparkReadReceiptInvoice(text)).answer).toBeNull()
      expect(sdk.parse).not.toHaveBeenCalled()
    },
  )
})

describe('the wallet\'s payments of a hash', () => {
  test('are read whole, in one read with no limit, page, filter or time', async () => {
    await sparkFindByPaymentHash(HASH)
    expect(sdk.listPayments).toHaveBeenCalledTimes(1)
    expect(Object.values(sdk.listPayments.mock.calls[0][0]).filter(value => value !== undefined)).toEqual([])
  })

  test('are both ways and in every status, with the record\'s amount, time and invoice', async () => {
    sdk.listPayments.mockResolvedValue({
      payments: [
        receive(),
        receive({ id: 'r2', status: PaymentStatus.Pending, amount: 1n, timestamp: 0n }, { status: SparkHtlcStatus.WaitingForPreimage }),
        receive({ id: 's1', paymentType: PaymentType.Send, status: PaymentStatus.Failed }, { status: SparkHtlcStatus.Returned }),
      ],
    })
    const common = { invoice: INVOICE, amountSat: 21_000, madeAt: MADE_AT }
    await expect(sparkFindByPaymentHash(HASH)).resolves.toEqual({
      walletId: 'w_a',
      answer: [
        { id: 'r1', direction: 'received', status: 'complete', htlc: 'shared', ...common },
        { id: 'r2', direction: 'received', status: 'pending', htlc: 'held', ...common, amountSat: 1, madeAt: null },
        { id: 's1', direction: 'sent', status: 'failed', htlc: 'returned', ...common },
      ],
    })
  })

  test('are matched by the hash alone, in either case, over Lightning and a direct Spark HTLC', async () => {
    sdk.listPayments.mockResolvedValue({
      payments: [
        receive({ id: 'other' }, { paymentHash: OTHER_HASH }),
        receive({ id: 'spark', details: { tag: 'Spark', inner: { htlcDetails: htlc() } } }),
        receive({ id: 'upper' }, { paymentHash: HASH.toUpperCase() }),
        receive({ id: 'plain', details: { tag: 'Spark', inner: {} } }),
        receive({ id: 'token', details: { tag: 'Token', inner: { txHash: HASH } } }),
        receive({ id: 'unfilled', status: PaymentStatus.Pending, details: undefined }),
        receive({ id: 'hashless', details: { tag: 'Lightning', inner: { invoice: INVOICE } } }),
      ],
    })
    const { answer } = await sparkFindByPaymentHash(HASH.toUpperCase())
    expect(answer.map(p => p.id)).toEqual(['spark', 'upper'])
    expect(answer[0].invoice).toBeNull()
  })

  test('reject when the record cannot be read, and never answer empty', async () => {
    sdk.listPayments.mockRejectedValue(new Error('database is locked'))
    await expect(sparkFindByPaymentHash(HASH)).rejects.toThrow('database is locked')
  })

  // The history reads the same record as pending, which is what this one is held apart from.
  test('count a receive as completed while dollar mode still converts it', async () => {
    const converting = receive({ timestamp: now(), conversionDetails: { status: ConversionStatus.Pending, conversions: [] } })
    sdk.listPayments.mockResolvedValue({ payments: [converting] })
    sdk.getPayment.mockResolvedValue({ payment: converting })
    expect((await sparkGetPayment('r1')).status).toBe('pending')
    expect((await sparkFindByPaymentHash(HASH)).answer[0].status).toBe('complete')
    expect((await sparkReadPaymentOfHash('r1', HASH)).answer?.status).toBe('complete')
    expect((await check()).state).toBe('received')
  })
})

describe('the question to the operators', () => {
  test('carries the hash and nothing else', async () => {
    await sparkAskPaymentHash(HASH)
    expect(sdk.fetchHtlcPayments.mock.calls).toEqual([[{ paymentHash: HASH }]])
  })

  test('answers both ways, with the amount and the state of each', async () => {
    sdk.fetchHtlcPayments.mockResolvedValue({
      payments: [
        held(),
        held({ id: 's1', paymentType: PaymentType.Send, amountSats: 21_021n }, { status: SparkHtlcStatus.Returned }),
        held({ id: 'r2', timestamp: 0n }, { status: SparkHtlcStatus.WaitingForPreimage, paymentHash: HASH.toUpperCase() }),
      ],
    })
    await expect(sparkAskPaymentHash(HASH)).resolves.toEqual({
      walletId: 'w_a',
      answer: [
        { id: 'r1', direction: 'received', amountSat: 21_000, madeAt: MADE_AT, htlc: 'shared' },
        { id: 's1', direction: 'sent', amountSat: 21_021, madeAt: MADE_AT, htlc: 'returned' },
        { id: 'r2', direction: 'received', amountSat: 21_000, madeAt: null, htlc: 'held' },
      ],
    })
  })

  test('is empty only when the operators said so', async () => {
    expect((await sparkAskPaymentHash(HASH)).answer).toEqual([])
    sdk.fetchHtlcPayments.mockRejectedValue(new Error('timeout'))
    await expect(sparkAskPaymentHash(HASH)).rejects.toThrow('timeout')
  })

  test.each([
    ['no list', {}],
    ['another hash', { payments: [held({}, { paymentHash: OTHER_HASH })] }],
    ['a state it does not know', { payments: [held({}, { status: 9 })] }],
    ['a direction it does not know', { payments: [held({ paymentType: 9 })] }],
    ['no HTLC', { payments: [held({ htlcDetails: undefined })] }],
    ['one good item and one that does not read', { payments: [held(), held({}, { paymentHash: '' })] }],
  ])('rejects an answer with %s', async (_, answer) => {
    sdk.fetchHtlcPayments.mockResolvedValue(answer)
    await expect(sparkAskPaymentHash(HASH)).rejects.toThrow()
  })
})

describe('the record of a payment the operators named', () => {
  test('is read by its id', async () => {
    const { answer } = await sparkReadPaymentOfHash('r1', HASH)
    expect(answer).toMatchObject({ id: 'r1', direction: 'received', status: 'complete', amountSat: 21_000, madeAt: MADE_AT })
    expect(sdk.getPayment.mock.calls).toEqual([[{ paymentId: 'r1' }]])
  })

  test('is none when it is of another hash, and rejects when it cannot be read', async () => {
    sdk.getPayment.mockResolvedValue({ payment: receive({}, { paymentHash: OTHER_HASH }) })
    expect((await sparkReadPaymentOfHash('r1', HASH)).answer).toBeNull()
    sdk.getPayment.mockRejectedValue(new Error('not found'))
    await expect(sparkReadPaymentOfHash('r1', HASH)).rejects.toThrow('not found')
  })
})

describe('the wallet that is asked', () => {
  const reads: [string, (typeof READS)[number], () => Promise<unknown>, unknown][] = [
    ['the invoice', 'parse', () => sparkReadReceiptInvoice(INVOICE), parsedAs()],
    ['the record', 'listPayments', () => sparkFindByPaymentHash(HASH), { payments: [receive()] }],
    ['the operators', 'fetchHtlcPayments', () => sparkAskPaymentHash(HASH), { payments: [held()] }],
    ['one payment', 'getPayment', () => sparkReadPaymentOfHash('r1', HASH), { payment: receive() }],
  ]

  // A switch in the drawer that did not reconnect, and the decoy session with the SDK still on the wallet before it.
  test.each(reads)('%s is not read while another wallet is the active one', async (_, name, read) => {
    jest.mocked(getActiveWalletId).mockResolvedValue('w_decoy')
    await expect(read()).rejects.toBeInstanceOf(ReceiptWalletNotActive)
    expect(sdk[name]).not.toHaveBeenCalled()
  })

  test.each(reads)('%s read across a change of the active wallet is refused', async (_, name, read, answer) => {
    sdk[name].mockImplementation(async () => {
      jest.mocked(getActiveWalletId).mockResolvedValue('w_b')
      return answer
    })
    await expect(read()).rejects.toBeInstanceOf(ReceiptWalletNotActive)
    expect(sdk[name]).toHaveBeenCalledTimes(1)
  })

  test.each(reads)('%s read across a new connection is refused, to the same wallet or not', async (_, name, read, answer) => {
    sdk[name].mockImplementation(async () => {
      await disconnectSpark()
      await connectSpark('abandon abandon abandon', 'w_a')
      return answer
    })
    await expect(read()).rejects.toBeInstanceOf(ReceiptWalletNotActive)
  })

  test.each(reads)('%s is not read on a connection that moved while the active wallet was asked', async (_, name, read) => {
    jest.mocked(getActiveWalletId).mockImplementationOnce(async () => {
      await disconnectSpark()
      return 'w_a'
    })
    await expect(read()).rejects.toBeInstanceOf(ReceiptWalletNotActive)
    expect(sdk[name]).not.toHaveBeenCalled()
  })

  test.each(reads)('%s with nothing connected rejects', async (_, name, read) => {
    await disconnectSpark()
    await expect(read()).rejects.toThrow('spark not connected')
    expect(sdk[name]).not.toHaveBeenCalled()
  })
})

describe('the reads and the verdict together', () => {
  test('call nothing of the SDK but the four reads', async () => {
    const others = Object.keys(sdk).filter(name => typeof sdk[name] === 'function' && !(READS as readonly string[]).includes(name))
    expect(others).toContain('sendPayment')
    others.forEach(name => sdk[name].mockClear())
    await check()
    await sparkReadPaymentOfHash('r1', HASH)
    expect(others.filter(name => sdk[name].mock.calls.length > 0)).toEqual([])
    expect(READS.map(name => sdk[name].mock.calls.length)).toEqual([1, 1, 1, 1])
    // The proof stays on the phone, and so does the invoice but for the SDK's own read of it on the device.
    const told = JSON.stringify([sdk.listPayments, sdk.fetchHtlcPayments, sdk.getPayment].map(call => call.mock.calls))
    expect(told).not.toContain(PREIMAGE)
    expect(told).not.toContain(INVOICE)
  })

  test('ask nobody about a payment the record holds as completed', async () => {
    sdk.listPayments.mockResolvedValue({ payments: [receive()] })
    expect((await check()).state).toBe('received')
    expect(sdk.fetchHtlcPayments).not.toHaveBeenCalled()
  })

  // The SDK reads an invoice whose amount was changed as it reads the true one.
  test('show what came in for an invoice changed to a larger amount', async () => {
    sdk.parse.mockResolvedValue(parsedAs({ amountMsat: 1_000_000_000n }))
    sdk.listPayments.mockResolvedValue({
      payments: [receive({ details: { tag: 'Lightning', inner: { invoice: 'lnbc210u1thetrueone', htlcDetails: htlc() } } })],
    })
    expect(await check()).toMatchObject({ state: 'otherAmount', payment: { id: 'r1', amountSat: 21_000 } })
  })

  test('make nothing of a receive of 1 sat held under the hash, in the record or at the operators', async () => {
    const waiting = { status: SparkHtlcStatus.WaitingForPreimage, preimage: undefined }
    sdk.parse.mockResolvedValue(parsedAs({ amountMsat: 1_000_000_000n }))
    sdk.listPayments.mockResolvedValue({ payments: [receive({ status: PaymentStatus.Pending, amount: 1n }, waiting)] })
    sdk.fetchHtlcPayments.mockResolvedValue({ payments: [held({ amountSats: 1n }, waiting)] })
    expect(await check()).toEqual({ state: 'cannotTell', reason: 'notUpdated' })
    sdk.listPayments.mockResolvedValue({ payments: [] })
    expect(await check()).toEqual({ state: 'cannotTell', reason: 'notUpdated' })
  })

  test('say a receipt is of no payment of this wallet once both answered with nothing', async () => {
    expect(await check()).toEqual({ state: 'notHere' })
  })
})

describe('the watch of a receipt that can still change', () => {
  type Handler = { onEvent: (event: unknown) => unknown }
  async function watching() {
    const onChange = jest.fn()
    sdk.addEventListener.mockClear()
    const stop = await sparkWatchReceipt(onChange)
    expect(sdk.addEventListener).toHaveBeenCalledTimes(1)
    const [handler] = sdk.addEventListener.mock.calls[0] as [Handler]
    return { onChange, stop, emit: (event: unknown) => handler.onEvent(event) }
  }
  const synced = { tag: SdkEvent_Tags.Synced }
  const succeeded = (paymentType: PaymentType) => ({
    tag: SdkEvent_Tags.PaymentSucceeded,
    inner: { payment: receive({ paymentType }) },
  })

  test('hears every sync, not the first alone, and every receive that succeeds', async () => {
    const { onChange, emit } = await watching()
    await emit(synced)
    await emit(synced)
    await emit(succeeded(PaymentType.Receive))
    expect(onChange.mock.calls).toEqual([[], [], []])
  })

  test('hears no send and nothing pending', async () => {
    const { onChange, emit } = await watching()
    await emit(succeeded(PaymentType.Send))
    await emit({ ...succeeded(PaymentType.Receive), tag: SdkEvent_Tags.PaymentPending })
    expect(onChange).not.toHaveBeenCalled()
  })

  test('hears nothing once stopped', async () => {
    const { onChange, stop, emit } = await watching()
    stop()
    await emit(synced)
    expect(onChange).not.toHaveBeenCalled()
  })

  test('hears nothing of a connection that was replaced', async () => {
    const { onChange, emit } = await watching()
    await disconnectSpark()
    await emit(synced)
    expect(onChange).not.toHaveBeenCalled()
  })

  test('rejects with nothing connected', async () => {
    await disconnectSpark()
    await expect(sparkWatchReceipt(jest.fn())).rejects.toThrow()
  })
})
