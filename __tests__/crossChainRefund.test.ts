import { connect, SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import {
  connectSpark,
  disconnectSpark,
  sparkGetLinkedPayment,
  sparkGetPayment,
  sparkListHistory,
  sparkReadHistoryForExport,
  sparkSubscribeToPayments,
  sparkSyncState,
  SYNC_WAIT_MS,
} from '../src/wallet/spark'
import { directionLabel, historyStatusText, rowStatusText } from '../src/wallet/history'
import { historyCsv } from '../src/wallet/historyCsv'
import type { HistoryItem } from '../src/wallet/payment'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'addEventListener' | 'getInfo' | 'getPayment' | 'listPayments', jest.Mock>
  }
).__sdkInstance

type Listener = { onEvent: (event: unknown) => Promise<void> }

// The mock's enums, as the binding numbers them.
const [SEND, RECEIVE] = [0, 1]
const [PENDING, COMPLETED, , , REFUNDED] = [0, 1, 2, 3, 4]

const HASH = '9f2c4e0b7d1a3c5e8f60a2b4c6d8e0f1a3b5c7d9e1f3a5b7c9d1e3f5a7b9a81b'
const OTHER = '1111111111111111111111111111111111111111111111111111111111111111'
const TRANSFER = '0193f1c2-7b2e-7c51-9a2e-5d1f0c4b8a77'
const USDB_META = { identifier: USDB.identifier, ticker: 'USDB', decimals: 6, name: 'USDB' }
const SENT_AT = 1_766_311_500n
const BACK_AT = 1_766_327_520n

type Stored = { id: string; paymentType: number; timestamp: bigint; details?: { tag: string; inner: Record<string, unknown> } }

const orchestra = (status: number, refundTxHash: string | undefined, extra: object = {}) => ({
  tag: 'Orchestra',
  inner: {
    orderId: 'ord_1',
    quoteId: 'q_1',
    chain: 'ethereum',
    chainId: '1',
    asset: 'USDT',
    recipientAddress: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    assetAmountIn: 21_000_000n,
    estimatedOut: 20_900_000n,
    deliveredAmount: undefined,
    externalTxHash: undefined,
    refundTxHash,
    status,
    feeAmount: 0n,
    assetDecimals: 6,
    ...extra,
  },
})

const sendToken = (info: object = orchestra(REFUNDED, `0x${HASH.toUpperCase()}`)): Stored => ({
  id: 'aa11:0',
  paymentType: SEND,
  status: 0,
  method: 3,
  amount: 21_000_000n,
  fees: 0n,
  timestamp: SENT_AT,
  details: { tag: 'Token', inner: { metadata: USDB_META, txHash: 'aa11', txType: 'Transfer', conversionInfo: info } },
} as Stored)
const refundToken = (hash = HASH, txHash: string | undefined = hash): Stored => ({
  id: `${hash}:1`,
  paymentType: RECEIVE,
  status: 0,
  method: 3,
  amount: 21_000_000n,
  fees: 0n,
  timestamp: BACK_AT,
  details: { tag: 'Token', inner: { metadata: USDB_META, txHash, txType: 'Transfer', conversionInfo: undefined } },
} as Stored)
const sendSats = (refundTxHash: string | undefined = TRANSFER, status = REFUNDED): Stored => ({
  id: 'send-sats',
  paymentType: SEND,
  status: 0,
  method: 2,
  amount: 30_000n,
  fees: 0n,
  timestamp: SENT_AT,
  details: { tag: 'Spark', inner: { conversionInfo: orchestra(status, refundTxHash) } },
} as Stored)
const refundSats = (id = TRANSFER): Stored => ({
  id,
  paymentType: RECEIVE,
  status: 0,
  method: 2,
  amount: 30_000n,
  fees: 0n,
  timestamp: BACK_AT,
  details: { tag: 'Spark', inner: { conversionInfo: undefined } },
} as Stored)

const AMM_LEG = { tag: 'Amm', inner: { poolId: 'p', conversionId: 'c', status: REFUNDED, purpose: { tag: 'SelfTransfer' } } }

// The SDK's store as listPayments reads it: by type, asset and lower bound, newest first unless asked, then the
// page. Only the reads of sends can be made to fail or wait.
let store: Stored[] = []
let sendsRead: () => Promise<void> = async () => undefined
function serve(): void {
  sdk.listPayments.mockImplementation(
    async (req: {
      typeFilter?: number[]
      assetFilter?: { tag: string; inner?: { tokenIdentifier?: string } }
      fromTimestamp?: bigint
      toTimestamp?: bigint
      offset?: number
      limit?: number
      sortAscending?: boolean
    }) => {
      if (req.typeFilter?.includes(SEND)) {
        await sendsRead()
      }
      const rows = store
        .filter(p => !req.typeFilter || req.typeFilter.includes(p.paymentType))
        .filter(p => req.assetFilter?.tag !== 'Bitcoin' || p.details?.tag !== 'Token')
        .filter(
          p =>
            req.assetFilter?.tag !== 'Token' ||
            (p.details?.tag === 'Token' &&
              (p.details.inner.metadata as { identifier: string }).identifier === req.assetFilter.inner?.tokenIdentifier),
        )
        .filter(p => req.fromTimestamp === undefined || p.timestamp >= req.fromTimestamp)
        .filter(p => req.toTimestamp === undefined || p.timestamp < req.toTimestamp)
        .sort((a, b) => (req.sortAscending ? Number(a.timestamp - b.timestamp) : Number(b.timestamp - a.timestamp)))
      const from = req.offset ?? 0
      return { payments: rows.slice(from, from + (req.limit ?? rows.length)) }
    },
  )
  sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
    const payment = store.find(p => p.id === paymentId)
    if (!payment) {
      throw new Error('not found')
    }
    return { payment }
  })
}

const listeners = () => sdk.addEventListener.mock.calls.map(([l]) => l as Listener)
async function hear(event: object): Promise<void> {
  for (const listener of listeners()) {
    await listener.onEvent(event)
  }
}

// Keys and their options, so a test reads what the screen would say without a language.
const t = (key: string, opts?: Record<string, unknown>) => (opts ? `${key} ${JSON.stringify(opts)}` : key)
const byId = (items: HistoryItem[], id: string) => items.find(item => item.id === id)!
const sendReads = () => sdk.listPayments.mock.calls.filter(([req]) => req.typeFilter?.includes(SEND)).length

beforeEach(async () => {
  jest.clearAllMocks()
  jest.mocked(connect).mockResolvedValue(sdk as never)
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  sdk.getInfo.mockResolvedValue({ identityPubkey: '02aa', balanceSats: 0n, tokenBalances: new Map() })
  store = []
  sendsRead = async () => undefined
  serve()
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon')
})

afterEach(() => {
  jest.useRealTimers()
})

// I1. A receive is a refund only when an Orchestra send's refundTxHash, normalized, is one of its keys.
describe('a receive is named a refund by the hash alone', () => {
  test.each([
    ['a token refund by its txHash, the send writing 0x and capitals', sendToken(), refundToken(HASH, HASH)],
    ['a token refund by its id alone', sendToken(), refundToken(HASH, undefined)],
    ['a Spark refund by its transfer id', sendSats(), refundSats()],
    ['a Spark refund the send names in capitals', sendSats(TRANSFER.toUpperCase()), refundSats()],
  ])('%s', async (_, send, refund) => {
    store = [send, refund]

    const items = await sparkListHistory()

    const row = byId(items, refund.id)
    expect(row.direction).toBe('received')
    expect(row.refundOf).toEqual({ send: { paymentId: send.id, walletId: 'primary' }, chain: 'ethereum' })
    expect(directionLabel(row, t)).toBe('history.returned')
    expect(rowStatusText(row, t)).toBe('history.refundFromSend {"chain":"Ethereum"}')
    expect(historyStatusText(row, t)).toBe('history.completed')
  })

  test.each([
    ['another hash, same amount and second', sendToken(), refundToken(OTHER)],
    ['a send with no hash', sendToken(orchestra(REFUNDED, undefined)), refundToken()],
    ['a send still pending', sendToken(orchestra(PENDING, undefined)), refundToken()],
    ['a send completed with a hash field set', sendToken(orchestra(COMPLETED, HASH, { deliveredAmount: 20_900_000n })), refundToken()],
    ['a send whose conversion is the pool\'s', sendToken({ tag: 'Amm', inner: { status: REFUNDED, refundTxHash: HASH } }), refundToken()],
  ])('not by %s', async (_, send, refund) => {
    store = [send, refund]

    const row = byId(await sparkListHistory(), refund.id)

    expect(row.refundOf).toBeUndefined()
    expect(directionLabel(row, t)).toBe('history.received')
    expect(rowStatusText(row, t)).toBe('history.completed')
  })

  test('the pool\'s own refund stays the pool\'s', async () => {
    const poolLeg = {
      ...refundToken(),
      details: {
        tag: 'Token',
        inner: {
          metadata: USDB_META,
          txHash: HASH,
          conversionInfo: { tag: 'Amm', inner: { poolId: 'p', conversionId: 'c', status: REFUNDED, purpose: { tag: 'SelfTransfer' } } },
        },
      },
    }
    store = [sendToken(), poolLeg]

    const row = byId(await sparkListHistory(), poolLeg.id)

    expect(row.refundOf).toBeUndefined()
  })
})

// I4. A refunded send is returned only once its refund is a payment of this wallet.
describe('a refunded send', () => {
  test.each([
    ['token', sendToken(), refundToken()],
    ['Spark', sendSats(), refundSats()],
  ])('with its %s refund in the wallet reads returned and links to it', async (_, send, refund) => {
    store = [send, refund]

    const row = byId(await sparkListHistory(), send.id)

    expect(row.status).toBe('failed')
    expect(row.crossChainSend?.refund?.found).toEqual({ paymentId: refund.id, walletId: 'primary' })
    expect(historyStatusText(row, t)).toBe('history.returned')
  })

  test.each([
    ['token', sendToken()],
    ['Spark', sendSats()],
  ])('with no %s refund in a synced wallet reads as a refund in progress, not in the wallet', async (_, send) => {
    store = [send, refundToken(OTHER), refundSats('another-transfer')]
    await hear({ tag: SdkEvent_Tags.Synced })

    const row = byId(await sparkListHistory(), send.id)

    expect(row.crossChainSend?.refund).toEqual({ txHash: expect.any(String), absent: true })
    expect(historyStatusText(row, t)).toBe('history.conversionRefundPending')
  })

  // Traps.md 20: an empty answer read before the first sync can lack what the network holds.
  test('with no refund before the first sync claims nothing yet, and a synced read that finds it reads returned', async () => {
    store = [sendToken()]

    const before = byId(await sparkListHistory(), 'aa11:0')

    expect(before.crossChainSend?.refund).toEqual({ txHash: `0x${HASH.toUpperCase()}`, waiting: true })
    expect(historyStatusText(before, t)).toBe('history.conversionRefundPending')

    store = [sendToken(), refundToken()]
    await hear({ tag: SdkEvent_Tags.Synced })
    const after = byId(await sparkListHistory(), 'aa11:0')

    expect(after.crossChainSend?.refund?.found?.paymentId).toBe(`${HASH}:1`)
    expect(historyStatusText(after, t)).toBe('history.returned')
  })

  test('with no refund on a connection past the wait without a sync claims nothing', async () => {
    store = [sendSats()]
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + SYNC_WAIT_MS)
    try {
      expect(sparkSyncState()).toBe('stale')

      const row = byId(await sparkListHistory(), 'send-sats')

      expect(row.crossChainSend?.refund).toEqual({ txHash: TRANSFER })
      expect(historyStatusText(row, t)).toBe('history.conversionRefundPending')
    } finally {
      clock.mockRestore()
    }
  })

  // A conversion's own leg carries its conversionInfo and is never a cross-chain refund, whatever its hash.
  test.each([
    ['token', sendToken(), { ...refundToken(), details: { tag: 'Token', inner: { metadata: USDB_META, txHash: HASH, conversionInfo: AMM_LEG } } }],
    ['Spark', sendSats(), { ...refundSats(), details: { tag: 'Spark', inner: { conversionInfo: AMM_LEG } } }],
  ])('is not returned by a %s conversion leg its hash names, read off its page', async (_, send, leg) => {
    store = [send, leg as Stored]
    await hear({ tag: SdkEvent_Tags.Synced })

    const row = await sparkGetPayment(send.id)

    expect(row.crossChainSend?.refund?.found).toBeUndefined()
    expect(row.crossChainSend?.refund?.absent).toBe(true)
    expect(historyStatusText(row, t)).toBe('history.conversionRefundPending')
  })

  test('found off the page it is listed on, by its own read', async () => {
    store = [sendToken(), refundToken()]

    const [row] = await sparkListHistory(1, undefined, 1)

    expect(row.id).toBe('aa11:0')
    expect(row.crossChainSend?.refund?.found?.paymentId).toBe(`${HASH}:1`)
  })

  test('with no hash stays in progress and not in the wallet, whatever came back', async () => {
    store = [sendToken(orchestra(REFUNDED, undefined)), refundToken()]

    const row = byId(await sparkListHistory(), 'aa11:0')

    expect(row.crossChainSend?.refund).toEqual({ absent: true })
    expect(historyStatusText(row, t)).toBe('history.conversionRefundPending')
  })

  test('the detail read names the refund as the list does', async () => {
    store = [sendToken(), refundToken()]

    const send = await sparkGetPayment('aa11:0')
    const refund = await sparkGetPayment(`${HASH}:1`)

    expect(send.crossChainSend?.refund?.found?.paymentId).toBe(`${HASH}:1`)
    expect(refund.refundOf?.send.paymentId).toBe('aa11:0')
  })
})

// I2. An open cross-chain send never makes a real receive anything but a receive.
describe('a genuine receive while a cross-chain send is open', () => {
  test('reads received in the row, the detail and the export', async () => {
    const open = sendToken(orchestra(PENDING, undefined))
    // Another send the provider refunded, whose refund has not come, so an index with an entry is read.
    const refunded = { ...sendSats(), timestamp: SENT_AT - 60n }
    const genuine = refundToken(OTHER)
    store = [open, refunded, genuine]
    await hear({ tag: SdkEvent_Tags.Synced })

    const row = byId(await sparkListHistory(), genuine.id)
    const detail = await sparkGetPayment(genuine.id)
    const read = await sparkReadHistoryForExport()

    for (const item of [row, detail, read.state === 'read' ? byId(read.items, genuine.id) : null]) {
      expect(item).not.toBeNull()
      expect(item!.refundOf).toBeUndefined()
      expect(directionLabel(item!, t)).toBe('history.received')
      expect(rowStatusText(item!, t)).toBe('history.completed')
    }
  })
})

// I6. A read that fails leaves every row as it read without the index.
describe('an index read that fails', () => {
  test('leaves a refund a plain receive and a refunded send in progress, with no row either way', async () => {
    store = [sendToken(), refundToken()]
    // The page itself reads; every read of sends or of receives behind it fails.
    sdk.listPayments.mockImplementation(async (req: { typeFilter?: number[] }) => {
      if (req.typeFilter) {
        throw new Error('storage')
      }
      return { payments: store }
    })

    const items = await sparkListHistory()

    const refund = byId(items, `${HASH}:1`)
    expect(refund.refundOf).toBeUndefined()
    expect(directionLabel(refund, t)).toBe('history.received')
    expect(rowStatusText(refund, t)).toBe('history.completed')
    const send = byId(items, 'aa11:0')
    expect(send.crossChainSend?.refund).toEqual({ txHash: `0x${HASH.toUpperCase()}` })
    expect(historyStatusText(send, t)).toBe('history.conversionRefundPending')
  })

  test('is tried again on the next read', async () => {
    store = [sendToken(), refundToken()]
    let fail = true
    sendsRead = async () => {
      if (fail) {
        throw new Error('storage')
      }
    }
    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf).toBeUndefined()
    fail = false

    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
  })
})

// R1. An index slower than the wait leaves the rows as they read, and the lists read again once it lands.
test('an index that lands late draws the rows as they read, then tells the open lists', async () => {
  jest.useFakeTimers()
  store = [sendToken(), refundToken()]
  let land!: () => void
  sendsRead = () => new Promise<void>(resolve => (land = resolve))
  const changed = jest.fn()
  const off = await sparkSubscribeToPayments(changed)

  const listed = sparkListHistory()
  await jest.advanceTimersByTimeAsync(1_500)
  const first = await listed
  expect(byId(first, `${HASH}:1`).refundOf).toBeUndefined()
  expect(changed).not.toHaveBeenCalled()

  sendsRead = async () => undefined
  land()
  await jest.advanceTimersByTimeAsync(0)
  expect(changed).toHaveBeenCalled()
  expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
  off()
})

// The index is built once and kept: a send's own event adds to it, and the first Synced rebuilds it once.
describe('the index after it is built', () => {
  test('takes a send the provider refunded from its event, with no new read', async () => {
    store = [sendToken(orchestra(PENDING, undefined)), refundToken()]
    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf).toBeUndefined()
    const reads = sendReads()

    store = [sendToken(), refundToken()]
    await hear({ tag: SdkEvent_Tags.PaymentMetadataUpdated, inner: { payment: sendToken() } })

    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
    expect(sendReads()).toBe(reads)
  })

  test('is read again after the first Synced, and not after the next', async () => {
    store = [refundToken()]
    await sparkListHistory()
    expect(sendReads()).toBe(1)

    store = [sendToken(), refundToken()]
    await hear({ tag: SdkEvent_Tags.Synced })
    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
    expect(sendReads()).toBe(2)

    await hear({ tag: SdkEvent_Tags.Synced })
    await sparkListHistory()
    expect(sendReads()).toBe(2)
  })

  test('reads every page of sends, with no cap', async () => {
    const others = Array.from({ length: 250 }, (_, i) => ({ ...sendSats(undefined, PENDING), id: `s${i}`, timestamp: SENT_AT + BigInt(i + 1) }))
    store = [...others, sendToken(), refundToken()]

    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
    expect(sendReads()).toBe(3)
  })

  test('a page with nothing that could be a refund reads no sends', async () => {
    store = [{ id: 'ln', paymentType: RECEIVE, timestamp: BACK_AT, details: { tag: 'Lightning', inner: {} } } as Stored]

    await sparkListHistory()

    expect(sendReads()).toBe(0)
  })
})

// I5 and R4. A link opens only the payment it names, in the wallet it was read on.
describe('a link', () => {
  test('opens the payment it names', async () => {
    store = [sendToken(), refundToken()]
    const send = byId(await sparkListHistory(), 'aa11:0')

    const opened = await sparkGetLinkedPayment(send.crossChainSend!.refund!.found!)

    expect(opened?.id).toBe(`${HASH}:1`)
    expect(opened?.refundOf?.send).toEqual({ paymentId: 'aa11:0', walletId: 'primary' })
  })

  test('read on another wallet opens nothing and reads nothing', async () => {
    store = [sendToken(), refundToken()]
    sdk.getPayment.mockClear()

    expect(await sparkGetLinkedPayment({ paymentId: `${HASH}:1`, walletId: 'other' })).toBeNull()
    expect(sdk.getPayment).not.toHaveBeenCalled()
  })

  test('whose wallet is switched while it reads opens nothing', async () => {
    store = [sendToken(), refundToken()]
    const read = sdk.getPayment.getMockImplementation()!
    sdk.getPayment.mockImplementationOnce(async (req: { paymentId: string }) => {
      await connectSpark('abandon abandon abandon', 'other')
      return read(req)
    })

    expect(await sparkGetLinkedPayment({ paymentId: `${HASH}:1`, walletId: 'primary' })).toBeNull()
  })

  test('a list read across a wallet switch draws its rows as they read, with no link', async () => {
    // Newest first, a page of two: a token refund whose send is off the page, then a Spark send whose
    // refund is off it too, so the list reads the receives behind it, and the switch lands in that read.
    store = [{ ...refundToken(), timestamp: BACK_AT + 2n }, { ...sendSats(), timestamp: BACK_AT + 1n }, refundSats(), sendToken()]
    const read = sdk.listPayments.getMockImplementation()!
    let switched = false
    sdk.listPayments.mockImplementation(async (req: { typeFilter?: number[] }) => {
      if (!switched && req.typeFilter?.length === 1 && req.typeFilter[0] === RECEIVE) {
        switched = true
        await connectSpark('abandon abandon abandon', 'other')
      }
      return read(req)
    })

    const items = await sparkListHistory(2)

    expect(switched).toBe(true)
    expect(byId(items, `${HASH}:1`).refundOf).toBeUndefined()
    expect(byId(items, 'send-sats').crossChainSend?.refund).toEqual({ txHash: TRANSFER })
  })

  test('an index of one connection is never read on the next', async () => {
    store = [sendToken(), refundToken()]
    await sparkListHistory()
    await disconnectSpark()
    await connectSpark('abandon abandon abandon', 'other')
    store = [refundToken()]

    expect(byId(await sparkListHistory(), `${HASH}:1`).refundOf).toBeUndefined()
  })
})

// Q2. The export holds every payment, so each refund and its send name each other with no read of their own.
test('the export names a refund and its send as the list does', async () => {
  store = [sendToken(), refundToken(), sendSats(), refundSats('another-transfer')]
  await hear({ tag: SdkEvent_Tags.Synced })
  sdk.listPayments.mockClear()

  const read = await sparkReadHistoryForExport()

  expect(read.state).toBe('read')
  const items = read.state === 'read' ? read.items : []
  expect(byId(items, `${HASH}:1`).refundOf?.send.paymentId).toBe('aa11:0')
  expect(byId(items, 'aa11:0').crossChainSend?.refund?.found?.paymentId).toBe(`${HASH}:1`)
  expect(byId(items, 'send-sats').crossChainSend?.refund?.absent).toBe(true)
  expect(byId(items, 'another-transfer').refundOf).toBeUndefined()
  expect(sdk.listPayments).toHaveBeenCalledTimes(1)
})

// Q3. The file states a refunded send against its refund from the export's own links. What came back
// whole writes nothing, and what did not is one cost row.
describe('the export file of a refunded send', () => {
  const markers = {
    quotedOutgoing: 'q',
    unknownOutgoing: 'u',
    conversionInPayment: 'c',
    refundOfSend: (chain: string) => `refund ${chain}`,
    refundedSend: (chain: string) => `refunded ${chain}`,
    notReturned: (chain: string) => `kept ${chain}`,
  }
  const fileOf = async (): Promise<string[]> => {
    await hear({ tag: SdkEvent_Tags.Synced })
    const read = await sparkReadHistoryForExport()
    if (read.state !== 'read') {
      throw new Error(read.state)
    }
    return historyCsv(read.items, markers).split('\r\n').slice(1, -1)
  }

  test.each([
    ['token', sendToken(), refundToken()],
    ['Spark', sendSats(), refundSats()],
  ])('a %s refund returned whole writes neither row', async (_, send, refund) => {
    store = [send, refund]
    expect(await fileOf()).toEqual([])
  })

  // The binding's token details carry every key, so the send names its transfer as on a device.
  const named = (p: Stored): Stored => ({ ...p, details: { ...p.details!, inner: { ...p.details!.inner, invoiceDetails: undefined } } })

  test('a token refund short of the send writes what did not come back, as a cost on its day', async () => {
    store = [named(sendToken()), { ...refundToken(), amount: 20_500_000n } as Stored]
    expect(await fileOf()).toEqual(['2025-12-21 14:32:00,0.5,USDB,,,,,,,cost,kept ethereum,aa11'])
  })
})
