import {
  Bolt11InvoiceDescription,
  connect,
  defaultConfig,
  PaymentDetailsFilter,
  PaymentStatus,
  PaymentType,
  ReceivePaymentMethod,
  SdkEvent_Tags,
  type SdkEvent,
} from '@breeztech/breez-sdk-spark-react-native'
import * as exitHold from '../src/wallet/exitHold'
import {
  chargeRecordOf,
  connectSpark,
  sparkCreateCharge,
  sparkFindChargeRecords,
  sparkWatchCharges,
} from '../src/wallet/spark'
import { CHARGE_DESCRIPTION, CHARGE_EXPIRY_SECS, type ChargeRecord } from '../src/wallet/merchant'
import { ReceiveHeldByExit } from '../src/wallet/errors'

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'receivePayment' | 'listPayments' | 'getPayment' | 'addEventListener', jest.Mock>
  }
).__sdkInstance

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const fieldsOf = (value: unknown): Record<string, unknown> =>
  (value as { fields: Record<string, unknown> }).fields

const HASH = '21'.repeat(32)
const PREIMAGE = 'c0'.repeat(32)
const MADE_AT = 1_796_750_100

const lightning = (invoice: string, over: Record<string, unknown> = {}) => ({
  id: `p-${invoice}`,
  paymentType: PaymentType.Receive,
  status: PaymentStatus.Completed,
  amount: 7852n,
  fees: 0n,
  timestamp: BigInt(MADE_AT),
  method: 0,
  details: { tag: 'Lightning', inner: { invoice, htlcDetails: { paymentHash: HASH, preimage: PREIMAGE, status: 2 } } },
  ...over,
})

beforeEach(async () => {
  jest.clearAllMocks()
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await connectSpark(MNEMONIC)
})

afterEach(() => {
  jest.restoreAllMocks()
})

// An invoice with a Spark route hint is paid by a plain transfer whose record names no invoice
// (docs/merchant-mode.md), so the config keeps the hint off whatever the SDK's default becomes.
test('the config keeps the Spark route hint off even when the SDK default turns it on', async () => {
  const original = jest.mocked(defaultConfig).getMockImplementation()!
  jest.mocked(defaultConfig).mockImplementationOnce(network => ({
    ...original(network),
    preferSparkOverLightning: true,
  }))
  await connectSpark(MNEMONIC, 'config-probe')
  const calls = jest.mocked(connect).mock.calls
  expect((calls[calls.length - 1][0] as { config: { preferSparkOverLightning: boolean } }).config.preferSparkOverLightning).toBe(false)
  await connectSpark(MNEMONIC, 'primary')
})

test('a charge is a BOLT11 invoice for the sats, valid 600 s, with the neutral description (I9)', async () => {
  sdk.receivePayment.mockResolvedValue({ paymentRequest: 'lnbc78520n1charge', fee: 0n })

  expect(await sparkCreateCharge(7852)).toBe('lnbc78520n1charge')

  const arg = sdk.receivePayment.mock.calls[0][0]
  expect(arg.paymentMethod).toBeInstanceOf(ReceivePaymentMethod.Bolt11Invoice)
  expect(fieldsOf(arg.paymentMethod)).toEqual({
    description: new Bolt11InvoiceDescription.Memo({ memo: CHARGE_DESCRIPTION }),
    amountSats: 7852n,
    expirySecs: CHARGE_EXPIRY_SECS,
    paymentHash: undefined,
    receiverIdentityPublicKey: undefined,
    preimage: undefined,
  })
  expect(CHARGE_EXPIRY_SECS).toBe(600)
})

test('no charge is made while the wallet exit holds it', async () => {
  jest.spyOn(exitHold, 'exitHoldOnSigner').mockResolvedValue('exit')
  await expect(sparkCreateCharge(7852)).rejects.toBeInstanceOf(ReceiveHeldByExit)
  expect(sdk.receivePayment).not.toHaveBeenCalled()
})

describe('what a record says of a charge', () => {
  test('a completed Lightning receive names its invoice', () => {
    expect(chargeRecordOf(lightning('lnbc1a') as never)).toEqual({
      direction: 'receive',
      completed: true,
      invoice: 'lnbc1a',
      amountSat: 7852,
      paymentHash: HASH,
      preimage: PREIMAGE,
      madeAt: MADE_AT,
    })
  })

  // Paid waits on the record alone, so what only the receipt reads can be missing without a throw.
  test.each([
    ['no HTLC details', { inner: { invoice: 'lnbc1a' } }],
    ['an empty hash', { inner: { invoice: 'lnbc1a', htlcDetails: { paymentHash: '', status: 2 } } }],
  ])('a receive with %s still completes its invoice, with no hash', (_, details) => {
    expect(chargeRecordOf(lightning('lnbc1a', { details: { tag: 'Lightning', ...details } }) as never)).toEqual({
      direction: 'receive',
      completed: true,
      invoice: 'lnbc1a',
      amountSat: 7852,
      paymentHash: null,
      preimage: null,
      madeAt: MADE_AT,
    })
  })

  test.each([[undefined], [0n]])('a receive made at %s has no time and still completes its invoice', timestamp => {
    const record = chargeRecordOf(lightning('lnbc1a', { timestamp }) as never)
    expect(record.madeAt).toBeNull()
    expect(record).toMatchObject({ completed: true, invoice: 'lnbc1a' })
  })

  // The SDK's pending record of a charge carries the preimage before the money is in.
  test.each([PaymentStatus.Pending, PaymentStatus.Failed])('one of status %s is not completed and hands on no preimage', status => {
    const record = chargeRecordOf(lightning('lnbc1a', { status }) as never)
    expect(record.completed).toBe(false)
    expect(record.preimage).toBeNull()
  })

  test.each([[undefined], ['']])('a receive whose preimage reads %p still completes its invoice, with none', preimage => {
    const details = { tag: 'Lightning', inner: { invoice: 'lnbc1a', htlcDetails: { paymentHash: HASH, preimage, status: 2 } } }
    const record = chargeRecordOf(lightning('lnbc1a', { details }) as never)
    expect(record).toMatchObject({ completed: true, invoice: 'lnbc1a', paymentHash: HASH, preimage: null })
  })

  test('a Spark transfer names no invoice', () => {
    const spark = lightning('x', { details: { tag: 'Spark', inner: { invoiceDetails: undefined } } })
    expect(chargeRecordOf(spark as never)).toMatchObject({ invoice: null, paymentHash: null, preimage: null })
  })

  test('a send is a send', () => {
    expect(chargeRecordOf(lightning('lnbc1a', { paymentType: PaymentType.Send }) as never).direction).toBe('send')
  })
})

describe('watching charges', () => {
  const listen = async (): Promise<{ emit: (e: SdkEvent) => void; heard: ChargeRecord[]; stop: () => void }> => {
    let handler: { onEvent: (e: SdkEvent) => void } | undefined
    sdk.addEventListener.mockImplementation(async (h: { onEvent: (e: SdkEvent) => void }) => {
      handler = h
      return 'charges'
    })
    const heard: ChargeRecord[] = []
    const stop = await sparkWatchCharges(r => heard.push(r))
    return { emit: e => handler!.onEvent(e), heard, stop }
  }
  const flush = () => new Promise(resolve => setImmediate(resolve))

  test('a succeeded receive is read again and handed on as the stored record says', async () => {
    const { emit, heard } = await listen()
    sdk.getPayment.mockResolvedValue({ payment: lightning('lnbc1shown') })

    emit({
      tag: SdkEvent_Tags.PaymentSucceeded,
      inner: { payment: lightning('lnbc1shown') },
    } as unknown as SdkEvent)
    await flush()

    expect(sdk.getPayment).toHaveBeenCalledWith({ paymentId: 'p-lnbc1shown' })
    expect(heard).toEqual([
      {
        direction: 'receive',
        completed: true,
        invoice: 'lnbc1shown',
        amountSat: 7852,
        paymentHash: HASH,
        preimage: PREIMAGE,
        madeAt: MADE_AT,
      },
    ])
  })

  test('a pending receive and a send are not handed on', async () => {
    const { emit, heard } = await listen()
    emit({
      tag: SdkEvent_Tags.PaymentPending,
      inner: { payment: lightning('lnbc1shown', { status: PaymentStatus.Pending }) },
    } as unknown as SdkEvent)
    emit({
      tag: SdkEvent_Tags.PaymentSucceeded,
      inner: { payment: lightning('lnbc1shown', { paymentType: PaymentType.Send }) },
    } as unknown as SdkEvent)
    await flush()
    expect(sdk.getPayment).not.toHaveBeenCalled()
    expect(heard).toEqual([])
  })

  test('a read that fails hands on nothing, and a stopped watch hands on nothing', async () => {
    const { emit, heard, stop } = await listen()
    sdk.getPayment.mockRejectedValueOnce(new Error('offline'))
    emit({ tag: SdkEvent_Tags.PaymentSucceeded, inner: { payment: lightning('lnbc1a') } } as unknown as SdkEvent)
    await flush()
    expect(heard).toEqual([])

    sdk.getPayment.mockResolvedValue({ payment: lightning('lnbc1a') })
    stop()
    emit({ tag: SdkEvent_Tags.PaymentSucceeded, inner: { payment: lightning('lnbc1a') } } as unknown as SdkEvent)
    await flush()
    expect(heard).toEqual([])
  })
})

describe('reading the history for charges', () => {
  test('asks for completed Lightning receives from a minute before the oldest charge', async () => {
    sdk.listPayments.mockResolvedValue({ payments: [lightning('lnbc1a')] })

    expect(await sparkFindChargeRecords(1_796_750_000)).toEqual([
      {
        direction: 'receive',
        completed: true,
        invoice: 'lnbc1a',
        amountSat: 7852,
        paymentHash: HASH,
        preimage: PREIMAGE,
        madeAt: MADE_AT,
      },
    ])
    const req = sdk.listPayments.mock.calls[0][0]
    expect(req.typeFilter).toEqual([PaymentType.Receive])
    expect(req.statusFilter).toEqual([PaymentStatus.Completed])
    expect(req.paymentDetailsFilter).toHaveLength(1)
    expect(req.paymentDetailsFilter[0]).toBeInstanceOf(PaymentDetailsFilter.Lightning)
    expect(req.fromTimestamp).toBe(1_796_749_940n)
  })

  test('reads every page', async () => {
    const page = Array.from({ length: 100 }, (_, i) => lightning(`lnbc1p${i}`))
    sdk.listPayments.mockResolvedValueOnce({ payments: page }).mockResolvedValueOnce({ payments: [lightning('lnbc1last')] })

    const records = await sparkFindChargeRecords(1_796_750_000)
    expect(records).toHaveLength(101)
    expect(sdk.listPayments.mock.calls[1][0].offset).toBe(100)
  })

  test('a read that fails rejects, which proves nothing', async () => {
    sdk.listPayments.mockRejectedValue(new Error('offline'))
    await expect(sparkFindChargeRecords(1_796_750_000)).rejects.toThrow('offline')
  })
})
