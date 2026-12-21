import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import { connect, PaymentType, SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import '../src/i18n'
import { ReceivedOverlayHost } from '../src/components/ReceivedOverlayHost'
import {
  CONVERSION_INFO_WAIT_MS,
  CROSS_CHAIN_REFUND_NAMED_WITHIN_MS,
  REFUND_NAMED_WITHIN_MS,
  connectSpark,
  disconnectSpark,
  sparkSubscribeToPayments,
  sparkSubscribeToReceives,
  type ReceiveUpdate,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'
import { receiveDepositId } from '../src/wallet/sparkConvert'
import { bech32m } from '@scure/base'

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
jest.mock('../src/components/ReceivedOverlay', () => {
  const react = require('react')
  const rn = require('react-native')
  return {
    ReceivedOverlay: ({ amount }: { amount: { value: number; unit: string } }) =>
      react.createElement(rn.Text, null, `overlay ${amount.value} ${amount.unit}`),
  }
})

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<
      | 'addEventListener'
      | 'removeEventListener'
      | 'getPayment'
      | 'refundPendingConversions'
      | 'listFiatRates'
      | 'listPayments',
      jest.Mock
    >
  }
).__sdkInstance

type Listener = { onEvent: (event: unknown) => Promise<void> }

const ID = 'c5a2e1f0-0000-7000-8000-000000000001'
// How often a transfer held back is read again.
const REFUND_READ = 10_000
const amm = (purpose: string, status = 0) => ({
  tag: 'Amm',
  inner: { poolId: 'pool', conversionId: 'c1', status, purpose: { tag: purpose } },
})
const bareSats = (inner: object = {}) => ({
  id: ID,
  paymentType: PaymentType.Receive,
  status: 0,
  amount: 31_473n,
  fees: 0n,
  timestamp: 1n,
  details: { tag: 'Spark', inner },
})
const bareToken = (inner: object = {}) => ({
  ...bareSats(),
  amount: 25_337_999n,
  details: { tag: 'Token', inner: { metadata: { identifier: USDB.identifier, ticker: 'USDB', decimals: 6 }, ...inner } },
})
// The invoice the SDK makes for a conversion's delivery, with no memo and no amount.
const DELIVERY_INVOICE = bech32m.encode(
  'spark',
  bech32m.toWords(
    Uint8Array.from([0x0a, 33, 0x02, ...Array(32).fill(7), 0x12, 22, 0x08, 1, 0x12, 16, ...Array(16).fill(9), 0x22, 0]),
  ),
  false,
)
// 1000 sats, from the SDK's own tests (crates/spark/src/address/mod.rs, 0.32.0).
const AMOUNT_INVOICE =
  'sparkrt1pgss8cf4gru7ece2ryn8ym3vm3yz8leeend2589m7svq2mgv0xncfyx8zf8ssqgjzqqe5pmwfwyh9u4u6wgrepzk7j6j5prdv4kk7v3pqdur4y4c5nlcyr7lksm4mhrhdzakas9yt8gz4levtnfe49sgkqknywstpzxd8hk8qcgvp7x22q3qxz8gqudyp7rmuglc2axjqnlzz7d047gndmxff6ud02fvdgasdsq2en2aah6g52rq4qq7peler4s4d85s7prhm6sqzqj7gvc9nlzucy4yfh206fyqpk9zez'
const invoiced = (invoice: string, description?: string) => ({ invoiceDetails: { invoice, description } })
const succeeded = (payment: object) => ({ tag: SdkEvent_Tags.PaymentSucceeded, inner: { payment } })

let listener: Listener

beforeEach(async () => {
  jest.clearAllMocks()
  jest.mocked(connect).mockResolvedValue(sdk as never)
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  sdk.addEventListener.mockImplementation(async (l: Listener) => {
    listener = l
    return 'listener_1'
  })
  sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
    if (paymentId === receiveDepositId(ID)) {
      throw new Error('not found')
    }
    return { payment: bareSats() }
  })
  sdk.refundPendingConversions.mockReset().mockResolvedValue({ refunded: 0, skipped: 0, failed: 0 })
  sdk.listPayments.mockReset().mockResolvedValue({ payments: [] })
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon')
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

// The transfer's own reads, apart from those of the deposit dollar mode may have made of it.
const transferReads = () => sdk.getPayment.mock.calls.filter(([{ paymentId }]) => paymentId === ID).length

async function subscribe(): Promise<{ updates: ReceiveUpdate[]; off: () => void }> {
  const updates: ReceiveUpdate[] = []
  const off = await sparkSubscribeToReceives(update => updates.push(update))
  return { updates, off }
}

describe('a bare receive that settled is read again before it is announced', () => {
  test.each([
    ['sats', bareSats()],
    ['token', bareToken()],
  ])('a bare %s receive says nothing during the wait', async (_, payment) => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(payment))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS - 1)
    expect(updates).toEqual([])
    expect(sdk.getPayment).not.toHaveBeenCalled()
  })

  test.each([
    ['SelfTransfer', 'SelfTransfer'],
    ['AutoConversion', 'AutoConversion'],
  ])('a leg that turns out a %s conversion announces nothing', async (_, purpose) => {
    sdk.getPayment.mockResolvedValue({ payment: bareSats({ conversionInfo: amm(purpose) }) })
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(sdk.getPayment).toHaveBeenCalledWith({ paymentId: ID })
    expect(updates).toEqual([])
  })

  // The delivery of 0.32.0 pays an invoice the SDK made, and another install sees it before its info.
  test.each([
    ['sats', bareSats(invoiced(DELIVERY_INVOICE)), bareSats({ ...invoiced(DELIVERY_INVOICE), conversionInfo: amm('SelfTransfer') })],
    ['a token', bareToken(invoiced(DELIVERY_INVOICE)), bareToken({ ...invoiced(DELIVERY_INVOICE), conversionInfo: amm('AutoConversion', 1) })],
  ])('an invoiced delivery in %s announces nothing, neither on its way nor settled (I6)', async (_, bare, tagged) => {
    sdk.getPayment.mockResolvedValue({ payment: tagged })
    const { updates } = await subscribe()
    await listener.onEvent({ tag: SdkEvent_Tags.PaymentPending, inner: { payment: { ...bare, status: 1 } } })
    await listener.onEvent(succeeded(bare))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(transferReads()).toBe(1)
    expect(updates).toEqual([])
  })

  test('an invoiced receive with no memo and no amount is announced once it stays bare', async () => {
    sdk.getPayment.mockResolvedValue({ payment: bareSats(invoiced(DELIVERY_INVOICE)) })
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats(invoiced(DELIVERY_INVOICE))))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
  })

  // The provider sends a refund as a plain transfer, and the SDK names it once the order says so.
  test.each(['SelfTransfer', 'AutoConversion', 'OngoingPayment'])(
    'the refund of a %s conversion announces nothing, bare first or named at once (I5)',
    async purpose => {
      const refund = bareSats({ conversionInfo: amm(purpose, 4) })
      sdk.getPayment.mockResolvedValue({ payment: refund })
      const { updates } = await subscribe()
      await listener.onEvent(succeeded(bareSats()))
      await listener.onEvent(succeeded({ ...refund, id: 'named' }))
      await listener.onEvent({ tag: SdkEvent_Tags.PaymentPending, inner: { payment: { ...refund, id: 'coming', status: 1 } } })
      await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
      expect(updates).toEqual([])
    },
  )

  test('a transfer that stays bare is announced once the wait ends', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([{ id: ID, stage: 'received', sat: 31_473, rail: 'spark' }])
  })

  test('every announcement names the wallet the subscription was made on', async () => {
    const seen: Array<string | null | undefined> = []
    await sparkSubscribeToReceives((_update, walletId) => seen.push(walletId))
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    const plain = { ...bareSats(), id: 'other-pay', details: { tag: 'Lightning', inner: {} } }
    await listener.onEvent(succeeded(plain))
    expect(seen).toEqual(['primary', 'primary'])
  })

  test('a token that stays bare is announced in its own unit', async () => {
    sdk.getPayment.mockResolvedValue({ payment: bareToken() })
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareToken()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({ stage: 'received', asset: { ticker: 'USDB', amount: '25.337999' } })
  })

  test('a read that fails still announces, since History holds the record', async () => {
    sdk.getPayment.mockRejectedValue(new Error('storage'))
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([{ id: ID, stage: 'received', sat: 31_473, rail: 'spark' }])
  })
})

// The provider returns a deposit as a plain transfer, which the SDK names when it reads the order. Its pass over
// the conversions with no end yet reads them all and says how many are left.
describe('a bare receive while a conversion is open', () => {
  const [PENDING, COMPLETED, REFUND_NEEDED, REFUNDED] = [0, 1, 3, 4]
  const named = () => bareSats({ conversionInfo: amm('SelfTransfer', REFUNDED) })
  const own = (info?: object) => ({ ...bareSats(info), id: receiveDepositId(ID), paymentType: PaymentType.Send })
  const OPEN = { refunded: 0, skipped: 1, failed: 0 }
  const NONE = { refunded: 0, skipped: 0, failed: 0 }

  // What the wallet's records say at each moment after the transfer settled.
  const records = (at: (ms: number) => { open?: object; transfer?: object; own?: object }) => {
    const start = Date.now()
    const now = () => at(Date.now() - start)
    sdk.refundPendingConversions.mockImplementation(async () => now().open ?? NONE)
    sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
      const { transfer, own: deposit } = now()
      if (paymentId === ID) {
        return { payment: transfer ?? bareSats() }
      }
      if (paymentId !== receiveDepositId(ID) || deposit === undefined) {
        throw new Error('not found')
      }
      return { payment: deposit }
    })
  }
  const arrive = async (ms: number, payment: object = bareSats()) => {
    const { updates, off } = await subscribe()
    await listener.onEvent(succeeded(payment))
    await jest.advanceTimersByTimeAsync(ms)
    return { updates, off }
  }
  const ALL = CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS + 60_000

  test.each([
    ['still running', OPEN],
    ['that failed with nothing back yet', { refunded: 0, skipped: 0, failed: 1 }],
  ])('a refund named late, of a conversion %s, is never announced (I5)', async (_, open) => {
    records(ms => (ms >= 75_000 ? { transfer: named() } : { open }))
    const { updates } = await arrive(ALL)
    expect(updates).toEqual([])
  })

  test('a refund named by the pass itself is never announced (I5)', async () => {
    let refunded = false
    records(() => (refunded ? { transfer: named() } : {}))
    sdk.refundPendingConversions.mockImplementation(async () => {
      refunded = true
      return { refunded: 1, skipped: 0, failed: 0 }
    })
    const { updates } = await arrive(ALL)
    expect(updates).toEqual([])
  })

  test('a token refund named late is never announced (I5)', async () => {
    const late = bareToken({ conversionInfo: amm('AutoConversion', REFUNDED) })
    records(ms => (ms >= 75_000 ? { transfer: late } : { open: OPEN, transfer: bareToken() }))
    const { updates } = await arrive(ALL, bareToken())
    expect(updates).toEqual([])
  })

  // Naming a refund raises no event an open list hears, so the recheck that learns of it tells the list.
  describe('an open list is told when a refund is named', () => {
    // Subscribed before the receives, so the events the tests send reach the receive listener alone.
    const openList = async () => {
      const onChange = jest.fn()
      await sparkSubscribeToPayments(onChange)
      return onChange
    }

    // The refund it names is another transfer's, so this one is still announced.
    test('by the pass the recheck runs', async () => {
      const onChange = await openList()
      records(ms => (ms >= 30_000 ? { open: { refunded: 1, skipped: 0, failed: 0 } } : { open: OPEN }))
      const { updates } = await arrive(ALL)
      expect(updates).toHaveLength(1)
      expect(onChange).toHaveBeenCalledTimes(1)
    })

    test('by the SDK between two rounds', async () => {
      const onChange = await openList()
      records(ms => (ms >= 75_000 ? { transfer: named() } : { open: OPEN }))
      await arrive(ALL)
      expect(onChange).toHaveBeenCalledTimes(1)
    })

    test('and not when nothing was named', async () => {
      const onChange = await openList()
      records(ms => (ms >= 30_000 ? {} : { open: OPEN }))
      const { updates } = await arrive(ALL)
      expect(updates).toHaveLength(1)
      expect(onChange).not.toHaveBeenCalled()
    })

    test('and not once the list was closed', async () => {
      const onChange = jest.fn()
      const close = await sparkSubscribeToPayments(onChange)
      close()
      records(ms => (ms >= 75_000 ? { transfer: named() } : { open: OPEN }))
      await arrive(ALL)
      expect(onChange).not.toHaveBeenCalled()
    })
  })

  test('a transfer from someone is announced as soon as nothing is open', async () => {
    records(ms => (ms >= 20_000 ? {} : { open: OPEN }))
    const { updates } = await arrive(20_000)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    expect(updates).toMatchObject([{ id: ID, stage: 'received', sat: 31_473 }])
  })

  test('a transfer from someone is announced, once, when the conversion never ends', async () => {
    records(() => ({ open: OPEN }))
    const { updates } = await arrive(CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS - 1)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(60_000)
    expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
  })

  // Dollar mode converts what arrived, and the pass counts that conversion with the others.
  describe('the conversion dollar mode makes of the transfer itself', () => {
    test.each([
      ['with its info', own({ conversionInfo: amm('AutoConversion', PENDING) })],
      ['before its info', own()],
      ['waiting for its own refund', own({ conversionInfo: amm('AutoConversion', REFUND_NEEDED) })],
    ])('does not hold it, %s', async (_, deposit) => {
      records(() => ({ open: OPEN, own: deposit }))
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toHaveLength(1)
    })

    test('does not hold it when another install makes it, which this one does not count', async () => {
      records(() => ({ own: own() }))
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toHaveLength(1)
    })

    test('does not answer for another that is open', async () => {
      records(() => ({ open: { refunded: 0, skipped: 2, failed: 0 }, own: own() }))
      const { updates } = await arrive(60_000)
      expect(updates).toEqual([])
    })

    // The one left in the count is then another conversion.
    test.each([
      ['ended before the pass', own({ conversionInfo: amm('AutoConversion', COMPLETED) })],
      ['was refunded before the pass', own({ conversionInfo: amm('AutoConversion', REFUNDED) })],
    ])('is not taken off the count once it %s', async (_, deposit) => {
      records(() => ({ open: OPEN, own: deposit }))
      const { updates } = await arrive(60_000)
      expect(updates).toEqual([])
    })

    test.each([
      ['started during the pass', undefined, own()],
      ['ended during the pass', own(), own({ conversionInfo: amm('AutoConversion', COMPLETED) })],
    ])('waits a round more when it %s', async (_, before, after) => {
      let passes = 0
      records(() => ({ own: passes === 0 ? before : after }))
      sdk.refundPendingConversions.mockImplementation(async () => {
        passes += 1
        return passes === 1 ? OPEN : NONE
      })
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      expect(updates).toHaveLength(1)
    })
  })

  test.each([
    ['fails', async () => Promise.reject(new Error('offline'))],
    ['never answers', () => new Promise<never>(() => undefined)],
  ])('a pass that %s holds the transfer, which is still announced when the time is over', async (_, pass) => {
    records(() => ({}))
    sdk.refundPendingConversions.mockImplementation(pass)
    const { updates } = await arrive(CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS - 1)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    expect(updates).toHaveLength(1)
  })

  test('a pass with no answer is the only one', async () => {
    records(() => ({}))
    sdk.refundPendingConversions.mockImplementation(() => new Promise<never>(() => undefined))
    await arrive(ALL)
    expect(sdk.refundPendingConversions).toHaveBeenCalledTimes(1)
  })

  test('a pass that failed once is asked again', async () => {
    records(() => ({}))
    sdk.refundPendingConversions.mockRejectedValueOnce(new Error('offline'))
    const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    expect(updates).toHaveLength(1)
  })

  test('nothing is asked once the active wallet moved, with the connection still up', async () => {
    records(() => ({ open: OPEN }))
    const { updates } = await arrive(30_000)
    jest.mocked(getActiveWalletId).mockResolvedValue('other')
    const [passes, reads] = [sdk.refundPendingConversions.mock.calls.length, sdk.getPayment.mock.calls.length]
    await jest.advanceTimersByTimeAsync(ALL)
    expect(sdk.refundPendingConversions).toHaveBeenCalledTimes(passes)
    expect(sdk.getPayment).toHaveBeenCalledTimes(reads)
    expect(updates).toEqual([])
  })

  test('a wallet that moved while the last read was out is not told', async () => {
    records(() => ({}))
    sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
      if (paymentId === ID) {
        jest.mocked(getActiveWalletId).mockResolvedValue('other')
      }
      return { payment: bareSats() }
    })
    const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
  })

  // Every read of the deposit and every pass, counted, so that none starts once the notice has no wallet.
  const asked = () => [sdk.refundPendingConversions.mock.calls.length, sdk.getPayment.mock.calls.length]
  const leave = {
    'ending the subscription': async (off: () => void) => off(),
    'a disconnect': async () => {
      await disconnectSpark()
    },
  }

  test.each(Object.keys(leave) as (keyof typeof leave)[])(
    'no pass starts after %s while the deposit read was out (F3)',
    async how => {
      records(() => ({ open: OPEN }))
      const { updates, off } = await arrive(30_000)
      let answer!: (value: object) => void
      sdk.getPayment.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      const before = asked()
      await leave[how](off)
      answer({ payment: own({ conversionInfo: amm('AutoConversion', PENDING) }) })
      await jest.advanceTimersByTimeAsync(ALL)
      expect(asked()).toEqual(before)
      expect(updates).toEqual([])
    },
  )

  test.each(Object.keys(leave) as (keyof typeof leave)[])(
    'no second deposit read starts after %s while the pass was out (F3)',
    async how => {
      // Its own deposit and one more, so that the transfer is still held when the pass goes out.
      const TWO = { refunded: 0, skipped: 2, failed: 0 }
      records(() => ({ open: TWO, own: own({ conversionInfo: amm('AutoConversion', PENDING) }) }))
      const { updates, off } = await arrive(30_000)
      let answer!: (value: object) => void
      sdk.refundPendingConversions.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      const before = asked()
      await leave[how](off)
      answer(TWO)
      await jest.advanceTimersByTimeAsync(ALL)
      expect(asked()).toEqual(before)
      expect(updates).toEqual([])
    },
  )

  test('ending the subscription ends the wait, and no read starts after a pass that was out', async () => {
    records(() => ({ open: OPEN }))
    const { updates, off } = await arrive(30_000)
    let answer!: (value: object) => void
    sdk.refundPendingConversions.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    const reads = transferReads()
    off()
    answer(NONE)
    await jest.advanceTimersByTimeAsync(ALL)
    expect(jest.getTimerCount()).toBe(0)
    expect(updates).toEqual([])
    expect(transferReads()).toBe(reads)
  })
})

// The provider refunds a cross-chain send as a plain transfer, and the SDK writes the refund's hash on the send
// alone, so the sends of the wallet are what name it.
describe('a bare receive while a cross-chain send of this wallet is open', () => {
  const [PENDING, COMPLETED, FAILED, REFUND_NEEDED, REFUNDED] = [0, 1, 2, 3, 4]
  const HASH = 'ab'.repeat(32)
  const AT = 1_000_000n
  const send = (id: string, status: number, refundTxHash?: string) => ({
    id,
    paymentType: PaymentType.Send,
    status: 0,
    amount: 30_000n,
    fees: 0n,
    timestamp: AT - 60n,
    details: {
      tag: 'Spark',
      inner: { conversionInfo: { tag: 'Orchestra', inner: { chain: 'tron', asset: 'USDT', status, refundTxHash } } },
    },
  })
  const plainSend = (id: string) => ({ ...send(id, COMPLETED), details: { tag: 'Spark', inner: {} } })
  const many = (count: number, status = COMPLETED) => Array.from({ length: count }, (_, i) => send(`s${i}`, status))
  const sparkTransfer = () => ({ ...bareSats(), timestamp: AT })
  const tokenTransfer = () => ({ ...bareToken({ txHash: HASH }), id: `${HASH}:1`, timestamp: AT })

  // The wallet's sends at each moment after the transfer settled, read a page at a time, within the bounds
  // asked for as the SDK applies them (from inclusive, to exclusive).
  type ListRequest = { offset: number; limit: number; fromTimestamp?: bigint; toTimestamp?: bigint }
  const within = ({ fromTimestamp, toTimestamp }: ListRequest) => (p: { timestamp: bigint }) =>
    (fromTimestamp === undefined || p.timestamp >= fromTimestamp) && (toTimestamp === undefined || p.timestamp < toTimestamp)
  const sends = (at: (ms: number) => { timestamp: bigint }[]) => {
    const start = Date.now()
    sdk.listPayments.mockImplementation(async (req: ListRequest) => ({
      payments: at(Date.now() - start).filter(within(req)).slice(req.offset, req.offset + req.limit),
    }))
  }
  const arrive = async (ms: number, transfer: { id: string } = sparkTransfer()) => {
    sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
      if (paymentId !== transfer.id) {
        throw new Error('not found')
      }
      return { payment: transfer }
    })
    const { updates, off } = await subscribe()
    await listener.onEvent(succeeded(transfer))
    await jest.advanceTimersByTimeAsync(ms)
    return { updates, off }
  }
  const WINDOW = CONVERSION_INFO_WAIT_MS + CROSS_CHAIN_REFUND_NAMED_WITHIN_MS
  const ALL = WINDOW + 60_000

  describe('a transfer a send names as its refund is never announced (X1)', () => {
    test.each([
      ['a sats refund, by its id', sparkTransfer, ID],
      ['a token refund, by its hash', tokenTransfer, HASH],
      ['a sats refund named with 0x and in upper case', sparkTransfer, `0x${ID.toUpperCase()}`],
      ['a token refund named with 0x and in upper case', tokenTransfer, `0X${HASH.toUpperCase()}`],
    ])('%s', async (_, transfer, refundTxHash) => {
      sends(() => [plainSend('p1'), send('s1', REFUNDED, refundTxHash)])
      const { updates } = await arrive(ALL, transfer())
      expect(updates).toEqual([])
    })

    test.each([
      ['Pending', PENDING, undefined],
      ['RefundNeeded', REFUND_NEEDED, undefined],
      ['Refunded with no hash yet', REFUNDED, undefined],
    ])('named only once the send, %s before, turned Refunded late in the window', async (_, status, hash) => {
      sends(ms => [send('s1', ms >= 8 * 60_000 ? REFUNDED : status, ms >= 8 * 60_000 ? ID : hash)])
      const { updates } = await arrive(ALL)
      expect(updates).toEqual([])
    })
  })

  describe('an open send holds a bare transfer for its own window (X2)', () => {
    test('one that completes lets the transfer through, once, at the next round', async () => {
      sends(ms => [send('s1', ms >= 120_000 ? COMPLETED : PENDING)])
      const { updates } = await arrive(120_000)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
      await jest.advanceTimersByTimeAsync(ALL)
      expect(updates).toHaveLength(1)
    })

    test.each([
      ['Pending', PENDING],
      ['RefundNeeded', REFUND_NEEDED],
      ['Refunded with no hash', REFUNDED],
    ])('one %s for the whole window lets it through once, at the end', async (_, status) => {
      sends(() => [send('s1', status)])
      const { updates } = await arrive(WINDOW - 1)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(1)
      expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
      await jest.advanceTimersByTimeAsync(60_000)
      expect(updates).toHaveLength(1)
    })

    test('one refunded with this transfer at 5 min, past the AMM window, is never announced', async () => {
      sends(ms => [ms >= 5 * 60_000 ? send('s1', REFUNDED, ID) : send('s1', PENDING)])
      const { updates } = await arrive(ALL)
      expect(updates).toEqual([])
    })
  })

  describe('a send that cannot be giving it back holds nothing (X3)', () => {
    test.each([
      ['Completed', COMPLETED],
      ['Failed', FAILED],
    ])('a %s cross-chain send', async (_, status) => {
      sends(() => [plainSend('p1'), send('s1', status)])
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toMatchObject([{ id: ID, stage: 'received', sat: 31_473 }])
    })

    test('a Refunded send that names another transfer', async () => {
      sends(() => [send('s1', REFUNDED, 'ff'.repeat(32))])
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toHaveLength(1)
    })
  })

  test('the list asked is the sends from 24 h before the transfer on, with no upper bound', async () => {
    await arrive(CONVERSION_INFO_WAIT_MS)
    expect(sdk.listPayments).toHaveBeenCalledWith(
      expect.objectContaining({ typeFilter: [PaymentType.Send], fromTimestamp: AT - 86_400n, offset: 0, limit: 100 }),
    )
    for (const [req] of sdk.listPayments.mock.calls) {
      expect(req.toTimestamp).toBeUndefined()
    }
  })

  // A token send carries the sending phone's clock and its refund the provider's, so a phone running 5 min ahead
  // stamps the send after its own refund.
  describe('a send stamped after its own refund still names and holds it (X1)', () => {
    const ahead = (status: number, refundTxHash?: string) => ({ ...send('s1', status, refundTxHash), timestamp: AT + 300n })

    test('Refunded with this transfer, it is never announced', async () => {
      sends(() => [ahead(REFUNDED, HASH)])
      const { updates } = await arrive(ALL, tokenTransfer())
      expect(updates).toEqual([])
    })

    test('still Pending, it holds the transfer', async () => {
      sends(() => [ahead(PENDING)])
      const { updates } = await arrive(WINDOW - 1, tokenTransfer())
      expect(updates).toEqual([])
    })
  })

  // The price of reading with no upper bound. A payment held by a conversion meanwhile, and a cross-chain send
  // started 20 s after it arrived, which holds it while open.
  describe('a send started after the transfer holds it while open', () => {
    const later = (at: (ms: number) => number) => {
      const start = Date.now()
      sdk.refundPendingConversions.mockImplementation(async () =>
        Date.now() - start < 60_000 ? { refunded: 0, skipped: 1, failed: 0 } : { refunded: 0, skipped: 0, failed: 0 },
      )
      sends(ms => (ms >= 20_000 ? [{ ...send('later', at(ms)), timestamp: AT + 20n }] : []))
    }

    test('and lets it through once, at the next round after the send completes', async () => {
      later(ms => (ms >= 180_000 ? COMPLETED : PENDING))
      const { updates } = await arrive(180_000)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
      await jest.advanceTimersByTimeAsync(ALL)
      expect(updates).toHaveLength(1)
    })

    test('and lets it through once, at the end of the window, while it stays Pending', async () => {
      later(() => PENDING)
      const { updates } = await arrive(WINDOW - 1)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(1)
      expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
      await jest.advanceTimersByTimeAsync(60_000)
      expect(updates).toHaveLength(1)
    })
  })

  describe('the send list is read to its end, and a read with no end says nothing (X5)', () => {
    test('a send on the second page names the transfer', async () => {
      sends(() => [...many(100), send('s100', REFUNDED, ID)])
      const { updates } = await arrive(ALL)
      expect(updates).toEqual([])
    })

    test('a read that fails holds, and the transfer is announced once a later round answers', async () => {
      sdk.listPayments.mockRejectedValueOnce(new Error('storage'))
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      expect(updates).toHaveLength(1)
    })

    test.each([
      ['never answers', () => sdk.listPayments.mockImplementation(() => new Promise<never>(() => undefined))],
      ['runs past the page cap', () => sends(() => many(600))],
    ])('a read that %s holds only within the AMM window', async (_, setUp) => {
      setUp()
      const { updates } = await arrive(CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS - 1)
      expect(updates).toEqual([])
      await jest.advanceTimersByTimeAsync(1)
      expect(updates).toHaveLength(1)
    })
  })

  // Each page answers in 4 s and the list runs past the cap, so the last round gives up on a read in flight.
  test('a read given up on asks no further page', async () => {
    sdk.listPayments.mockImplementation(
      ({ offset, limit }: ListRequest) =>
        new Promise(resolve => setTimeout(() => resolve({ payments: many(600, PENDING).slice(offset, offset + limit) }), 4_000)),
    )
    const { updates } = await arrive(0)
    for (let waited = 0; updates.length === 0 && waited < ALL; waited += 1_000) {
      await jest.advanceTimersByTimeAsync(1_000)
    }
    expect(updates).toHaveLength(1)
    const pages = sdk.listPayments.mock.calls.length
    await jest.advanceTimersByTimeAsync(60_000)
    expect(sdk.listPayments).toHaveBeenCalledTimes(pages)
  })

  test('a wallet that moved while the send list was out is not told', async () => {
    sdk.listPayments.mockImplementation(async () => {
      jest.mocked(getActiveWalletId).mockResolvedValue('other')
      return { payments: [] }
    })
    const { updates } = await arrive(ALL)
    expect(updates).toEqual([])
  })

  const leave = {
    'ending the subscription': async (off: () => void) => off(),
    'a disconnect': async () => {
      await disconnectSpark()
    },
  }

  test.each(Object.keys(leave) as (keyof typeof leave)[])(
    'no page of the send list is read after %s while a page was out (X4)',
    async how => {
      sends(() => many(150, PENDING))
      const { updates, off } = await arrive(30_000)
      let answer!: (value: object) => void
      sdk.listPayments.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
      await jest.advanceTimersByTimeAsync(REFUND_READ)
      const pages = sdk.listPayments.mock.calls.length
      await leave[how](off)
      answer({ payments: many(100, PENDING) })
      await jest.advanceTimersByTimeAsync(ALL)
      expect(sdk.listPayments).toHaveBeenCalledTimes(pages)
      expect(updates).toEqual([])
    },
  )
})

describe('what says who paid is announced at once', () => {
  test.each([
    ['an invoiced transfer with an amount', bareSats(invoiced(AMOUNT_INVOICE))],
    ['an invoiced transfer with a description', bareSats(invoiced(DELIVERY_INVOICE, 'Coffee'))],
    ['an invoiced token with a description', bareToken(invoiced(DELIVERY_INVOICE, 'Coffee'))],
    ['an HTLC', bareSats({ htlcDetails: { paymentHash: 'ab' } })],
    ['a cross-chain receive', bareToken({ conversionInfo: { tag: 'Orchestra', inner: { chain: 'tron', asset: 'USDT' } } })],
    ['a Lightning receive', { ...bareSats(), details: { tag: 'Lightning', inner: { destinationPubkey: '02x' } } }],
    ['a deposit', { ...bareSats(), details: { tag: 'Deposit', inner: { txId: 'tx' } } }],
  ])('%s', async (_, payment) => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(payment))
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({ stage: 'received' })
    expect(sdk.getPayment).not.toHaveBeenCalled()
  })
})

describe('one payment, one wallet', () => {
  test('repeated events of one payment announce it once and read it once', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toHaveLength(1)
    expect(transferReads()).toBe(1)
  })

  test('two payments are two announcements', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await listener.onEvent(succeeded({ ...bareSats(), id: 'other', amount: 7n }))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toHaveLength(2)
  })

  test('a repeated Lightning event is not a second overlay', async () => {
    const lightning = { ...bareSats(), details: { tag: 'Lightning', inner: { destinationPubkey: '02x' } } }
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(lightning))
    await listener.onEvent(succeeded(lightning))
    expect(updates).toHaveLength(1)
  })

  test('the memory of what was announced keeps the latest payments', async () => {
    const lightning = (id: string) => ({
      ...bareSats(),
      id,
      details: { tag: 'Lightning', inner: { destinationPubkey: '02x' } },
    })
    const { updates } = await subscribe()
    for (let i = 0; i < 65; i++) {
      await listener.onEvent(succeeded(lightning(`p${i}`)))
    }
    await listener.onEvent(succeeded(lightning('p64')))
    expect(updates).toHaveLength(65)
  })

  test('a move of the active wallet during the wait announces nothing', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    jest.mocked(getActiveWalletId).mockResolvedValue('second')
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
  })

  test('a registry that cannot be read during the wait announces nothing', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    jest.mocked(getActiveWalletId).mockRejectedValue(new Error('read'))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
  })

  // Each round asks the registry first, and once more before it announces.
  test.each([
    ['as a round starts', () => jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('read'))],
    [
      'just before it announces',
      () => jest.mocked(getActiveWalletId).mockResolvedValueOnce('primary').mockRejectedValueOnce(new Error('read')),
    ],
  ])('a registry that cannot be read once, %s, is asked again and the payment announced', async (_, fail) => {
    fail()
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
    await jest.advanceTimersByTimeAsync(REFUND_NAMED_WITHIN_MS)
    expect(updates).toHaveLength(1)
  })

  test('a registry never read announces nothing, and stops asking when the time is over', async () => {
    jest.mocked(getActiveWalletId).mockRejectedValue(new Error('read'))
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS + 60_000)
    expect(updates).toEqual([])
    expect(jest.getTimerCount()).toBe(0)
  })

  test('a disconnect during the wait announces nothing and reads nothing', async () => {
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await disconnectSpark()
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(sdk.getPayment).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  test('a reconnect that lands while the read is in flight announces nothing', async () => {
    let answer: (value: { payment: object }) => void = () => undefined
    sdk.getPayment.mockImplementation(({ paymentId }: { paymentId: string }) =>
      paymentId === ID ? new Promise(resolve => (answer = resolve)) : Promise.reject(new Error('not found')),
    )
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(transferReads()).toBe(1)
    await disconnectSpark()
    await connectSpark('abandon abandon abandon')
    answer({ payment: bareSats() })
    await jest.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([])
  })

  test('ending the subscription drops the wait', async () => {
    const { updates, off } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    off()
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(sdk.getPayment).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})

describe('on the screen, through the real boundary', () => {
  const overlay = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
    tree.root
      .findAllByType(Text)
      .map(text => [text.props.children].flat().join(''))
      .filter(text => text.startsWith('overlay'))

  async function mountHost(): Promise<ReactTestRenderer.ReactTestRenderer> {
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ReceivedOverlayHost />)
      await jest.advanceTimersByTimeAsync(0)
    })
    return tree
  }

  const settle = (payment: object) =>
    ReactTestRenderer.act(async () => {
      await listener.onEvent(succeeded(payment))
      await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    })

  test('a conversion whose leg settles bare leaves no received overlay', async () => {
    sdk.getPayment.mockResolvedValue({ payment: bareSats({ conversionInfo: amm('SelfTransfer') }) })
    const tree = await mountHost()
    await settle(bareSats())
    expect(overlay(tree)).toEqual([])
  })

  test('a bare transfer from someone shows its overlay once the wait ends', async () => {
    const tree = await mountHost()
    await settle(bareSats())
    expect(overlay(tree)).toEqual(['overlay 31473 sats'])
  })
})
