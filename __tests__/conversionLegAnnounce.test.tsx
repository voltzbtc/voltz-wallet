import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import { connect, PaymentType, SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import '../src/i18n'
import { ReceivedOverlayHost } from '../src/components/ReceivedOverlayHost'
import {
  CONVERSION_INFO_WAIT_MS,
  REFUND_NAMED_WITHIN_MS,
  connectSpark,
  disconnectSpark,
  sparkSubscribeToReceives,
  type ReceiveUpdate,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'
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
    __sdkInstance: Record<'addEventListener' | 'removeEventListener' | 'getPayment' | 'listPayments' | 'listFiatRates', jest.Mock>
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
  sdk.getPayment.mockImplementation(async () => ({ payment: bareSats() }))
  sdk.listPayments.mockReset().mockResolvedValue({ payments: [] })
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon')
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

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
    expect(sdk.getPayment).toHaveBeenCalledTimes(1)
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

// The provider returns a deposit as a plain transfer, and past the first minute the SDK reads the order that
// names it only every 150 s, so three seconds say nothing while a conversion is open.
describe('a bare receive while a conversion is open', () => {
  const [PENDING, COMPLETED, , REFUND_NEEDED, REFUNDED] = [0, 1, 2, 3, 4]
  const HOUR = 3_600
  const NOW = 1_800_000_000
  const deposit = (status: number, over: object = {}, inner: object = {}) => ({
    ...bareSats({ conversionInfo: amm('SelfTransfer', status), ...inner }),
    id: 'deposit',
    paymentType: PaymentType.Send,
    amount: 31_500n,
    timestamp: BigInt(NOW - 60),
    ...over,
  })
  const tokenDeposit = (status: number, amount: bigint) => ({
    ...bareToken({ conversionInfo: amm('AutoConversion', status) }),
    id: 'deposit',
    paymentType: PaymentType.Send,
    amount,
    timestamp: BigInt(NOW - 60),
  })
  const received = (inner: object = {}) => ({ ...bareSats(inner), timestamp: BigInt(NOW) })
  const refunded = () => received({ conversionInfo: amm('SelfTransfer', REFUNDED) })

  // What the wallet's records say at each moment after the transfer settled.
  const records = (at: (ms: number) => { transfer?: object; deposit?: object }, listed: object[]) => {
    const start = Date.now()
    sdk.listPayments.mockResolvedValue({ payments: listed })
    sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
      const now = at(Date.now() - start)
      return { payment: paymentId === ID ? now.transfer ?? received() : now.deposit ?? listed[0] }
    })
  }
  const arrive = async (payment: object, ms: number) => {
    const { updates, off } = await subscribe()
    await listener.onEvent(succeeded(payment))
    await jest.advanceTimersByTimeAsync(ms)
    return { updates, off }
  }
  const ALL = CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS + 60_000

  test.each([
    ['4 s', 4_000, PENDING],
    ['75 s', 75_000, PENDING],
    ['one round of the SDK', 155_000, PENDING],
    ['75 s, with the order already failed', 75_000, REFUND_NEEDED],
  ])('a refund named after %s is never announced (I5)', async (_, named, status) => {
    records(ms => (ms >= named ? { transfer: refunded(), deposit: deposit(REFUNDED) } : {}), [deposit(status)])
    const { updates } = await arrive(received(), ALL)
    expect(updates).toEqual([])
  })

  test('a token refund named late is never announced (I5)', async () => {
    const late = { ...bareToken({ conversionInfo: amm('AutoConversion', REFUNDED) }), timestamp: BigInt(NOW) }
    const bare = { ...bareToken(), timestamp: BigInt(NOW) }
    records(ms => ({ transfer: ms >= 75_000 ? late : bare }), [tokenDeposit(PENDING, 25_337_999n)])
    const { updates } = await arrive(bare, ALL)
    expect(updates).toEqual([])
  })

  test('a conversion given back with no transfer named is taken for this one (I5)', async () => {
    records(ms => (ms >= 75_000 ? { deposit: deposit(REFUNDED) } : {}), [deposit(PENDING)])
    const { updates } = await arrive(received(), ALL)
    expect(updates).toEqual([])
  })

  test('a transfer from someone is announced as soon as the conversion delivers', async () => {
    records(ms => (ms >= 20_000 ? { deposit: deposit(COMPLETED) } : {}), [deposit(PENDING)])
    const { updates } = await arrive(received(), 20_000)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    expect(updates).toMatchObject([{ id: ID, stage: 'received', sat: 31_473 }])
  })

  test('a transfer from someone is announced, once, when the conversion stays open past the SDK round', async () => {
    records(() => ({}), [deposit(PENDING)])
    const { updates } = await arrive(received(), CONVERSION_INFO_WAIT_MS + REFUND_NAMED_WITHIN_MS - 1)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(60_000)
    expect(updates).toMatchObject([{ id: ID, stage: 'received' }])
  })

  test('a deposit that cannot be read keeps the wait, and the transfer is still announced at its end', async () => {
    sdk.listPayments.mockResolvedValue({ payments: [deposit(PENDING)] })
    sdk.getPayment.mockImplementation(async ({ paymentId }: { paymentId: string }) => {
      if (paymentId !== ID) {
        throw new Error('storage')
      }
      return { payment: received() }
    })
    const { updates } = await arrive(received(), 60_000)
    expect(updates).toEqual([])
    await jest.advanceTimersByTimeAsync(ALL)
    expect(updates).toHaveLength(1)
  })

  test.each([
    ['in another asset', tokenDeposit(PENDING, 99_000_000n)],
    ['of less than what arrived', deposit(PENDING, { amount: 31_472n })],
    ['already delivered', deposit(COMPLETED)],
    ['already given back', deposit(REFUNDED)],
    ['that is a plain send', { ...deposit(PENDING), details: { tag: 'Spark', inner: {} } }],
  ])('a deposit %s holds nothing back', async (_, listed) => {
    records(() => ({}), [listed])
    const { updates } = await arrive(received(), CONVERSION_INFO_WAIT_MS)
    expect(updates).toHaveLength(1)
  })

  test('deposits are looked for past the first page, and only as far back as the SDK follows an order', async () => {
    const rows = [...Array.from({ length: 100 }, (_, i) => ({ ...deposit(COMPLETED), id: `s${i}` })), deposit(PENDING)]
    records(() => ({}), rows)
    sdk.listPayments.mockImplementation(async ({ offset, limit }: { offset: number; limit: number }) => ({
      payments: rows.slice(offset, offset + limit),
    }))
    const { updates } = await arrive(received(), CONVERSION_INFO_WAIT_MS)
    expect(updates).toEqual([])
    const { fromTimestamp, typeFilter } = sdk.listPayments.mock.calls[0][0]
    expect(typeFilter).toEqual([PaymentType.Send])
    expect(Number(fromTimestamp)).toBeLessThanOrEqual(NOW - 24 * HOUR)
    expect(Number(fromTimestamp)).toBeGreaterThan(NOW - 48 * HOUR)
  })

  test('a list that cannot be read announces, since History holds the record', async () => {
    records(() => ({}), [])
    sdk.listPayments.mockRejectedValue(new Error('storage'))
    const { updates } = await arrive(received(), CONVERSION_INFO_WAIT_MS)
    expect(updates).toHaveLength(1)
  })

  test('ending the subscription ends the wait, also while a read is out', async () => {
    records(() => ({}), [deposit(PENDING)])
    const { updates, off } = await arrive(received(), 30_000)
    let answer!: (value: object) => void
    sdk.getPayment.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    await jest.advanceTimersByTimeAsync(REFUND_READ)
    off()
    answer({ payment: received() })
    await jest.advanceTimersByTimeAsync(0)
    const reads = sdk.getPayment.mock.calls.length
    await jest.advanceTimersByTimeAsync(ALL)
    expect(updates).toEqual([])
    expect(sdk.getPayment).toHaveBeenCalledTimes(reads)
  })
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
    expect(sdk.getPayment).toHaveBeenCalledTimes(1)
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
    sdk.getPayment.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const { updates } = await subscribe()
    await listener.onEvent(succeeded(bareSats()))
    await jest.advanceTimersByTimeAsync(CONVERSION_INFO_WAIT_MS)
    expect(sdk.getPayment).toHaveBeenCalledTimes(1)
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
