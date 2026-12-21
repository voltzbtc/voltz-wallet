import RNFS from 'react-native-fs'
import {
  AmountAdjustmentReason,
  ConversionType_Tags,
  FeePolicy,
  connect,
} from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { BatchInDoubt, SpendHeldByExit, StreetCheckNeeded, classifyWalletError } from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import { endBatchSend, forgetBatchInDoubt, noteBatchInFlight } from '../src/wallet/batchInDoubt'
import {
  connectSpark,
  disconnectSpark,
  sparkConfirmLnurlPay,
  sparkConfirmSend,
  sparkDiscardSendQuote,
  sparkParseLnurlPay,
  sparkPrepareLnurlPay,
  sparkPrepareSend,
  sparkSendTakesKey,
  __forgetNameReadsForTests,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { planOf } from './support/exitFixtures'

// A Lightning payment the person funds from USDB with the dollar mode off: the request is sats, the SDK
// sells USDB ahead of it, and every guard of a bitcoin send holds it the same (BRIEF 399-A, I1 I4 I5 I6).

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => 'usevoltz.app',
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon '.repeat(11) + 'about'),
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
jest.mock('../src/wallet/lnurlDomainPref', () => ({
  ...jest.requireActual('../src/wallet/lnurlDomainPref'),
  domainFor: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/biometrics', () => ({
  isBiometricUnlockEnabled: jest.fn(async () => true),
  unlockWithBiometrics: jest.fn(async () => false),
}))

const PUB = `02${'b'.repeat(64)}`
const MNEMONIC = `${'abandon '.repeat(11)}about`
const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
// 1 BTC = 100 000 USD, so 1 000 sats are a dollar and the 100 USD limit is 100 000 sats.
const RATES = { rates: [{ coin: 'USD', value: 100_000 }] }

type Sdk = Record<
  'getInfo' | 'parse' | 'prepareSendPayment' | 'sendPayment' | 'prepareLnurlPay' | 'lnurlPay' | 'listFiatRates' | 'listPayments',
  jest.Mock
>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk })
  .__sdkInstance

let store: KeychainStore

const lnurlDetails = {
  callback: 'https://example.com/cb',
  minSendable: 1_000_000n,
  maxSendable: 100_000_000n,
  metadataStr: '[["text/plain","Pay alice"]]',
  commentAllowed: 0,
  domain: 'example.com',
  url: 'https://example.com/.well-known/lnurlp/alice',
  address: 'alice@example.com',
}

const estimate = (adjustment?: AmountAdjustmentReason) => ({
  amountIn: 21_100_000n,
  amountOut: 21_060n,
  fee: 84_000n,
  amountAdjustment: adjustment,
  options: { conversionType: { tag: ConversionType_Tags.ToBitcoin, inner: { fromTokenIdentifier: USDB.identifier } } },
})

const invoiceAnswer = (amount: bigint, fee: bigint, adjustment?: AmountAdjustmentReason) => ({
  paymentMethod: { tag: 'Bolt11Invoice', inner: { lightningFeeSats: fee, sparkTransferFeeSats: undefined } },
  amount,
  tokenIdentifier: undefined,
  conversionEstimate: estimate(adjustment),
  feePolicy: FeePolicy.FeesExcluded,
})

const lnurlAnswer = (amount: bigint, fee: bigint) => ({
  amountSats: amount,
  feeSats: fee,
  invoiceDetails: { amountMsat: amount * 1000n },
  conversionEstimate: estimate(),
  feePolicy: FeePolicy.FeesExcluded,
})

const refusal = (work: Promise<unknown>) => work.then(() => null, (e: unknown) => e)

async function dollarInvoice(amount: bigint, fee: bigint): Promise<string> {
  sdk.prepareSendPayment.mockResolvedValueOnce(invoiceAnswer(amount, fee))
  return (await sparkPrepareSend('lnbc1', Number(amount), undefined, false, false, true)).handle
}

beforeEach(async () => {
  __setEmergencyExitLiveForTests(true)
  await disconnectSpark()
  jest.clearAllMocks()
  __forgetNameReadsForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.getInfo.mockResolvedValue({ identityPubkey: PUB, balanceSats: 0n, tokenBalances: new Map() })
  sdk.listFiatRates.mockResolvedValue(RATES)
  sdk.listPayments.mockResolvedValue({ payments: [] })
  sdk.sendPayment.mockResolvedValue({ payment: { id: 'p1', status: 0, paymentType: 0, amount: 0n, fees: 0n } })
  sdk.lnurlPay.mockResolvedValue({ payment: { id: 'p2', status: 0, paymentType: 0, amount: 0n, fees: 0n } })
  await forgetExitPlan('primary')
  await forgetBatchInDoubt('primary')
  await connectSpark(MNEMONIC)
})

afterEach(() => {
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(null)
})

describe('the request (I1)', () => {
  it('pays an amountless invoice in sats, with no token, fees excluded and the 1 % sale', async () => {
    sdk.prepareSendPayment.mockResolvedValueOnce(invoiceAnswer(21_000n, 50n))
    const quote = await sparkPrepareSend('lnbc1', 21_000, undefined, false, false, true)
    const asked = sdk.prepareSendPayment.mock.calls[0][0]
    expect(asked.amount).toBe(21_000n)
    expect(asked.tokenIdentifier).toBeUndefined()
    expect(asked.feePolicy).toBeUndefined()
    expect(asked.conversionOptions.conversionType.tag).toBe(ConversionType_Tags.ToBitcoin)
    expect(asked.conversionOptions.conversionType.inner.fromTokenIdentifier).toBe(USDB.identifier)
    expect(asked.conversionOptions.maxSlippageBps).toBe(100)
    expect(quote).toMatchObject({ amount: 21_000, fee: 50, fromDollars: true, tokenIdentifier: undefined })
    expect(quote.feesIncluded).toBeUndefined()
    expect(quote.conversion).toMatchObject({ amountIn: 21_100_000, approximate: true })
    expect(quote.conversion?.adjustment).toBeUndefined()
  })

  it('names no amount on a fixed invoice, which carries its own', async () => {
    sdk.prepareSendPayment.mockResolvedValueOnce(invoiceAnswer(21_000n, 50n))
    await sparkPrepareSend('lnbc210u1', undefined, undefined, false, false, true)
    const asked = sdk.prepareSendPayment.mock.calls[0][0]
    expect(asked.amount).toBeUndefined()
    expect(asked.tokenIdentifier).toBeUndefined()
    expect(asked.feePolicy).toBeUndefined()
  })

  it('pays a lightning address in sats the same way', async () => {
    sdk.parse.mockResolvedValue({ tag: 'LightningAddress', inner: [{ address: 'alice@example.com', payRequest: lnurlDetails }] })
    const ln = await sparkParseLnurlPay('alice@example.com')
    sdk.prepareLnurlPay.mockResolvedValueOnce(lnurlAnswer(21_000n, 50n))
    const quote = await sparkPrepareLnurlPay(ln.handle, 21_000, undefined, false, false, true)
    const asked = sdk.prepareLnurlPay.mock.calls[0][0]
    expect(asked.amount).toBe(21_000n)
    expect(asked.tokenIdentifier).toBeUndefined()
    expect(asked.feePolicy).toBeUndefined()
    expect(asked.conversionOptions.maxSlippageBps).toBe(100)
    expect(quote).toMatchObject({ amount: 21_000, fee: 50, fromDollars: true })
    expect(quote.feesIncluded).toBeUndefined()
  })

  it('takes no idempotency key, which the SDK refuses beside a conversion', async () => {
    const handle = await dollarInvoice(21_000n, 50n)
    expect(sparkSendTakesKey(handle)).toBe(false)
  })
})

describe('the minimum (I9)', () => {
  it.each([
    [AmountAdjustmentReason.FlooredToMinLimit, 'flooredToMin'],
    [AmountAdjustmentReason.IncreasedToAvoidDust, 'wholeBalance'],
    [undefined, undefined],
  ])('reads the estimate adjustment %s as %s', async (reason, named) => {
    sdk.prepareSendPayment.mockResolvedValueOnce(invoiceAnswer(210n, 5n, reason))
    const quote = await sparkPrepareSend('lnbc1', 210, undefined, false, false, true)
    expect(quote.conversion?.adjustment).toBe(named)
  })
})

describe('street protection (I4)', () => {
  it('counts the sats that leave, amount and fee, and refuses past the limit without an approval', async () => {
    store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))
    const handle = await dollarInvoice(99_500n, 1_000n)
    const refused = await refusal(sparkConfirmSend(handle))
    expect(refused).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('lets one under the limit through', async () => {
    store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))
    const handle = await dollarInvoice(21_000n, 50n)
    await sparkConfirmSend(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })
})

describe('the exit hold (I5)', () => {
  it('refuses the send while a plan is alive, and nothing is sent', async () => {
    const handle = await dollarInvoice(21_000n, 50n)
    await saveExitPlan(planOf({ walletId: 'primary' }))
    const refused = await refusal(sparkConfirmSend(handle))
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect(classifyWalletError(refused)).toBe('exitHeld')
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })
})

describe('a batch under way (I6)', () => {
  const record = {
    walletId: 'primary',
    at: Math.floor(Date.now() / 1000),
    tokenIdentifier: USDB.identifier,
    total: 1_000_000n,
    lines: [{ address: 'spark1x', amount: 1_000_000n }],
  }

  it('refuses an invoice paid from dollars, keeps the handle and notes nothing', async () => {
    store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))
    const handle = await dollarInvoice(21_000n, 50n)
    const ticket = await noteBatchInFlight(record)
    try {
      expect(await refusal(sparkConfirmSend(handle))).toBeInstanceOf(BatchInDoubt)
      expect(sdk.sendPayment).not.toHaveBeenCalled()
      expect(store.entries.has(LEDGER)).toBe(false)
    } finally {
      endBatchSend(ticket)
    }
    await sparkConfirmSend(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('refuses a lightning address paid from dollars', async () => {
    sdk.parse.mockResolvedValue({ tag: 'LightningAddress', inner: [{ address: 'alice@example.com', payRequest: lnurlDetails }] })
    const ln = await sparkParseLnurlPay('alice@example.com')
    sdk.prepareLnurlPay.mockResolvedValueOnce(lnurlAnswer(21_000n, 50n))
    const { handle } = await sparkPrepareLnurlPay(ln.handle, 21_000, undefined, false, false, true)
    const ticket = await noteBatchInFlight(record)
    try {
      expect(await refusal(sparkConfirmLnurlPay(handle))).toBeInstanceOf(BatchInDoubt)
      expect(sdk.lnurlPay).not.toHaveBeenCalled()
    } finally {
      endBatchSend(ticket)
    }
  })

  it('leaves a bitcoin send alone', async () => {
    sdk.prepareSendPayment.mockResolvedValueOnce({ ...invoiceAnswer(21_000n, 50n), conversionEstimate: undefined })
    const { handle } = await sparkPrepareSend('lnbc1', 21_000)
    const ticket = await noteBatchInFlight(record)
    try {
      await sparkConfirmSend(handle)
      expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
    } finally {
      endBatchSend(ticket)
    }
  })
})

describe('letting a quote go (I8)', () => {
  it('drops an LNURL pay handle too, so it can no longer be confirmed', async () => {
    sdk.parse.mockResolvedValue({ tag: 'LightningAddress', inner: [{ address: 'alice@example.com', payRequest: lnurlDetails }] })
    const ln = await sparkParseLnurlPay('alice@example.com')
    sdk.prepareLnurlPay.mockResolvedValueOnce(lnurlAnswer(21_000n, 50n))
    const { handle } = await sparkPrepareLnurlPay(ln.handle, 21_000)
    sparkDiscardSendQuote(handle)
    await expect(sparkConfirmLnurlPay(handle)).rejects.toThrow('lnurl-pay not prepared')
    expect(sdk.lnurlPay).not.toHaveBeenCalled()
  })
})
