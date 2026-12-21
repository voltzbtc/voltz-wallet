import RNFS from 'react-native-fs'
import { ConversionType_Tags, SdkError, connect } from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { SpendNotNoted, StreetCheckNeeded, classifyWalletError } from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import {
  connectSpark,
  disconnectSpark,
  sparkConfirmConvert,
  sparkConfirmLnurlPay,
  sparkConfirmSend,
  sparkConfirmSendHeld,
  sparkParseLnurlPay,
  sparkPrepareConvert,
  sparkPrepareLnurlPay,
  sparkPrepareSend,
  sparkRecoverFunds,
  sparkRefundDeposit,
  sparkRetryHeldSend,
  sparkStreetCheck,
  sparkStreetCheckExit,
  sparkStreetCheckRefund,
  sparkStreetSent,
  __forgetNameReadsForTests,
} from '../src/wallet/spark'
import { approveSend, type StreetApproval } from '../src/wallet/streetGuard'
import { unlockWithBiometrics } from '../src/wallet/biometrics'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { DESTINATION, planOf, quoteOf } from './support/exitFixtures'

// Street protection is held in spark.ts, where every spend reaches the SDK: whatever a screen asked
// before, the confirm refuses a send the protection asks for unless an approval made for it comes along.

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
  unlockWithBiometrics: jest.fn(async () => true),
}))

const PUB = `02${'b'.repeat(64)}`
const MNEMONIC = `${'abandon '.repeat(11)}about`
const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
const PROMPT = { title: 'Confirm', cancel: 'Cancel' }
// 1 BTC = 100 000 USD, so 1 000 sats are a dollar and the 100 USD limit is 100 000 sats.
const RATES = { rates: [{ coin: 'USD', value: 100_000 }] }

type Sdk = Record<
  | 'getInfo'
  | 'parse'
  | 'prepareSendPayment'
  | 'sendPayment'
  | 'prepareLnurlPay'
  | 'lnurlPay'
  | 'getPayment'
  | 'refundDeposit'
  | 'listUnclaimedDeposits'
  | 'recoverFunds'
  | 'listFiatRates'
  | 'listPayments',
  jest.Mock
>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk })
  .__sdkInstance

let store: KeychainStore

const turnOn = (amount = 100, currency = 'USD') =>
  store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: currency, a: amount } }))

const bolt11 = (amount: bigint, fee = 0n) => ({
  paymentMethod: { tag: 'Bolt11Invoice', inner: { lightningFeeSats: fee, sparkTransferFeeSats: undefined } },
  amount,
  tokenIdentifier: undefined,
  conversionEstimate: undefined,
  feePolicy: 0,
})

async function prepared(amount: bigint, fee = 0n): Promise<string> {
  sdk.prepareSendPayment.mockResolvedValueOnce(bolt11(amount, fee))
  return (await sparkPrepareSend('lnbc1')).handle
}

async function approvalFor(key: string): Promise<StreetApproval> {
  const approval = await approveSend(key, PROMPT)
  if (approval === null) {
    throw new Error('no approval')
  }
  return approval
}

const refusal = (work: Promise<unknown>) => work.then(() => null, (e: unknown) => e)

const payment = (over: Record<string, unknown>) => ({
  id: `p${Math.random()}`,
  paymentType: 0,
  status: 0,
  amount: 0n,
  fees: 0n,
  timestamp: BigInt(Math.floor(Date.now() / 1000) - 60),
  method: 0,
  details: undefined,
  conversionDetails: undefined,
  ...over,
})

beforeEach(async () => {
  __setEmergencyExitLiveForTests(true)
  await disconnectSpark()
  jest.clearAllMocks()
  __forgetNameReadsForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  jest.mocked(unlockWithBiometrics).mockResolvedValue(true)
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.getInfo.mockResolvedValue({ identityPubkey: PUB, balanceSats: 0n, tokenBalances: new Map() })
  sdk.listFiatRates.mockResolvedValue(RATES)
  sdk.listPayments.mockResolvedValue({ payments: [] })
  await forgetExitPlan('primary')
  await connectSpark(MNEMONIC)
})

afterEach(() => {
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(null)
})

describe('the sum the settings screen shows', () => {
  it('answers the window in the limit currency from the history', async () => {
    turnOn()
    sdk.listPayments.mockResolvedValue({ payments: [payment({ amount: 20_000n, fees: 1_000n })] })
    expect(await sparkStreetSent()).toBeCloseTo(21)
  })

  it('is unknown, never zero, when the history or the rates do not answer, or nothing is connected', async () => {
    turnOn()
    sdk.listPayments.mockRejectedValueOnce(new Error('offline'))
    expect(await sparkStreetSent()).toBeNull()
    sdk.listFiatRates.mockRejectedValueOnce(new Error('offline'))
    sdk.listPayments.mockResolvedValueOnce({ payments: [payment({ amount: 20_000n })] })
    expect(await sparkStreetSent()).toBeNull()
    await disconnectSpark()
    expect(await sparkStreetSent()).toBeNull()
  })
})

describe('a send (I1)', () => {
  it('goes out with the protection off, whatever it takes, and reads no rate', async () => {
    const handle = await prepared(10_000_000n)
    await sparkConfirmSend(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
    expect(sdk.listFiatRates).not.toHaveBeenCalled()
  })

  it('under the limit goes out with no approval', async () => {
    turnOn()
    const handle = await prepared(50_000n, 1_000n)
    expect(await sparkStreetCheck(handle)).toEqual({ ask: false })
    await sparkConfirmSend(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('over the limit without an approval reaches no SDK call and keeps the prepared send', async () => {
    turnOn()
    const handle = await prepared(99_500n, 1_000n)
    const check = await sparkStreetCheck(handle)
    expect(check).toEqual({ ask: true, reason: 'over', key: `${handle}|sats:100500` })
    const refused = await refusal(sparkConfirmSend(handle))
    expect(refused).toBeInstanceOf(StreetCheckNeeded)
    expect((refused as StreetCheckNeeded).reason).toBe('over')
    expect(classifyWalletError(refused)).toBe('streetCheck')
    expect(sdk.sendPayment).not.toHaveBeenCalled()
    expect(store.entries.has(LEDGER)).toBe(false)
    // The same handle, now with the approval the screen asked for.
    const approval = await approvalFor(check.ask ? check.key : '')
    await sparkConfirmSend(handle, undefined, undefined, false, { approval })
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('never spends one approval twice', async () => {
    turnOn()
    const first = await prepared(150_000n)
    const check = await sparkStreetCheck(first)
    const approval = await approvalFor(check.ask ? check.key : '')
    await sparkConfirmSend(first, undefined, undefined, false, { approval })
    const second = await prepared(150_000n)
    expect(await refusal(sparkConfirmSend(second, undefined, undefined, false, { approval }))).toBeInstanceOf(
      StreetCheckNeeded,
    )
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('refuses an approval made for another fee of the same send (I4)', async () => {
    turnOn()
    sdk.prepareSendPayment.mockResolvedValueOnce({
      paymentMethod: {
        tag: 'BitcoinAddress',
        inner: {
          feeQuote: {
            speedFast: { l1BroadcastFeeSat: 9_000n, userFeeSat: 0n },
            speedMedium: { l1BroadcastFeeSat: 5_000n, userFeeSat: 0n },
            speedSlow: { l1BroadcastFeeSat: 1_000n, userFeeSat: 0n },
          },
        },
      },
      amount: 150_000n,
      tokenIdentifier: undefined,
      conversionEstimate: undefined,
      feePolicy: 0,
    })
    const { handle } = await sparkPrepareSend('bc1q')
    const slow = await sparkStreetCheck(handle, 'slow')
    const approval = await approvalFor(slow.ask ? slow.key : '')
    expect(await refusal(sparkConfirmSend(handle, 'fast', undefined, false, { approval }))).toBeInstanceOf(
      StreetCheckNeeded,
    )
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })

  it('values a token send in the token, its fee included', async () => {
    turnOn(10)
    sdk.prepareSendPayment.mockResolvedValueOnce({
      paymentMethod: { tag: 'SparkAddress', inner: { address: 'sp1', fee: 500_000n, tokenIdentifier: USDB.identifier } },
      amount: 9_600_000n,
      tokenIdentifier: USDB.identifier,
      conversionEstimate: undefined,
      feePolicy: 0,
    })
    const { handle } = await sparkPrepareSend('sp1', 9_600_000, USDB.identifier)
    expect(await sparkStreetCheck(handle)).toEqual({
      ask: true,
      reason: 'over',
      key: `${handle}|token:${USDB.identifier}:10100000`,
    })
  })

  // The two shapes sparkPrepareCrossChainSend can get back. A sats send the SDK funds by selling USDB
  // keeps amountIn in sats, the provider's invoice; only a token named on the send makes it the token
  // debit, and the app names USDB only on a route that takes it, with no conversion ahead.
  describe('a cross-chain send', () => {
    const crossChain = (amountIn: bigint, transferFee: bigint, over: Record<string, unknown>) => ({
      paymentMethod: {
        tag: 'CrossChainAddress',
        inner: { amountIn, estimatedOut: 1n, feeAmount: 0n, sourceTransferFeeSats: transferFee, expiresAt: '' },
      },
      amount: amountIn,
      tokenIdentifier: undefined,
      conversionEstimate: undefined,
      feePolicy: 0,
      ...over,
    })
    const sellingUsdb = {
      conversionEstimate: {
        options: {
          conversionType: { tag: ConversionType_Tags.ToBitcoin, inner: { fromTokenIdentifier: USDB.identifier } },
        },
        amountIn: 104_000_000n,
        amountOut: 101_500n,
        fee: 0n,
      },
    }

    it('funded by selling USDB counts amountIn and the transfer fee in sats', async () => {
      turnOn()
      sdk.prepareSendPayment.mockResolvedValueOnce(crossChain(99_000n, 2_000n, sellingUsdb))
      const { handle } = await sparkPrepareSend('0xabc')
      expect(await sparkStreetCheck(handle)).toEqual({ ask: true, reason: 'over', key: `${handle}|sats:101000` })
      sdk.prepareSendPayment.mockResolvedValueOnce(crossChain(97_000n, 2_000n, sellingUsdb))
      expect(await sparkStreetCheck((await sparkPrepareSend('0xabc')).handle)).toEqual({ ask: false })
    })

    it('paid in USDB counts amountIn in USDB base units', async () => {
      turnOn()
      sdk.prepareSendPayment.mockResolvedValueOnce(
        crossChain(101_000_000n, 0n, { tokenIdentifier: USDB.identifier }),
      )
      const { handle } = await sparkPrepareSend('0xabc')
      expect(await sparkStreetCheck(handle)).toEqual({
        ask: true,
        reason: 'over',
        key: `${handle}|token:${USDB.identifier}:101000000`,
      })
    })
  })
})

describe('what cannot be known asks (I2)', () => {
  it('asks when the rates cannot be read', async () => {
    turnOn()
    sdk.listFiatRates.mockRejectedValue(new Error('offline'))
    const handle = await prepared(1_000n)
    expect(await sparkStreetCheck(handle)).toMatchObject({ ask: true, reason: 'unknown' })
    expect(await refusal(sparkConfirmSend(handle))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })

  it('asks when the history read fails', async () => {
    turnOn()
    sdk.listPayments.mockRejectedValue(new Error('store'))
    const handle = await prepared(1_000n)
    expect(await sparkStreetCheck(handle)).toMatchObject({ ask: true, reason: 'unknown' })
  })

  it('asks when every page of the history comes back full', async () => {
    turnOn()
    sdk.listPayments.mockImplementation(async () => ({
      payments: Array.from({ length: 100 }, () => payment({ amount: 1n })),
    }))
    const handle = await prepared(1_000n)
    expect(await sparkStreetCheck(handle)).toMatchObject({ ask: true, reason: 'unknown' })
    expect(sdk.listPayments.mock.calls[0][0]).toMatchObject({ typeFilter: [0], limit: 100, offset: 0 })
  })

  it('asks for a token send in the window whose record has no metadata', async () => {
    turnOn()
    sdk.listPayments.mockResolvedValue({ payments: [payment({ method: 2, amount: 5n })] })
    const handle = await prepared(1_000n)
    expect(await sparkStreetCheck(handle)).toMatchObject({ ask: true, reason: 'unknown' })
  })

  it('counts a send another device made in the window, and leaves a conversion leg out', async () => {
    turnOn()
    const leg = payment({
      amount: 500_000n,
      details: { tag: 'Spark', inner: { conversionInfo: { tag: 'Amm', inner: { purpose: undefined } } } },
    })
    sdk.listPayments.mockResolvedValue({ payments: [leg] })
    expect(await sparkStreetCheck(await prepared(60_000n))).toEqual({ ask: false })
    sdk.listPayments.mockResolvedValue({ payments: [payment({ amount: 60_000n, fees: 0n })] })
    expect(await sparkStreetCheck(await prepared(60_000n))).toMatchObject({ ask: true, reason: 'over' })
  })

  // ConversionStatus: 0 Pending, 1 Completed, 2 Failed, 3 RefundNeeded, 4 Refunded.
  it.each([0, 1, 2, 3, 4])('leaves a conversion leg out at conversion status %s, whatever its purpose and asset (I7)', async status => {
    turnOn()
    const purposes = [undefined, { tag: 'SelfTransfer' }, { tag: 'AutoConversion' }, { tag: 'OngoingPayment' }]
    const legs = purposes.flatMap(purpose => {
      const conversionInfo = { tag: 'Amm', inner: { poolId: 'orchestra:q1', status, purpose } }
      return [
        payment({ amount: 500_000n, details: { tag: 'Spark', inner: { conversionInfo } } }),
        payment({
          amount: 500_000_000n,
          method: 2,
          details: {
            tag: 'Token',
            inner: { metadata: { identifier: USDB.identifier, ticker: 'USDB', decimals: 6 }, conversionInfo },
          },
        }),
      ]
    })
    sdk.listPayments.mockResolvedValue({ payments: legs })
    expect(await sparkStreetSent()).toBe(0)
    expect(await sparkStreetCheck(await prepared(60_000n))).toEqual({ ask: false })
  })

  it('asks for every send while the setting cannot be read (I10)', async () => {
    store.entries.set(SETTING, '{"v":1,')
    const handle = await prepared(1n)
    expect(await sparkStreetCheck(handle)).toMatchObject({ ask: true, reason: 'unreadable' })
    expect(await refusal(sparkConfirmSend(handle))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })
})

describe('splitting (I3)', () => {
  it('the second of two sends whose sum passes the limit asks', async () => {
    turnOn()
    await sparkConfirmSend(await prepared(60_000n))
    const second = await prepared(60_000n)
    expect(await refusal(sparkConfirmSend(second))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('a ledger that cannot be written sends nothing', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    expect(await refusal(sparkConfirmSend(await prepared(1_000n)))).toBeInstanceOf(Error)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })

  it('a held send whose ledger write failed is not held, so no retry sends it', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const handle = await prepared(1_000n)
    const key = '123e4567-e89b-12d3-a456-426614174000'
    expect(await refusal(sparkConfirmSendHeld(handle, key))).toBeInstanceOf(Error)
    expect(await refusal(sparkRetryHeldSend(handle, key))).toEqual(new Error('spark send not held'))
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })

  // A note that fails comes after the send was taken out of its handle, and nothing reached the SDK, so
  // the send goes back under its handle and the same confirm goes once the Keychain takes the note.
  it('a send whose ledger note failed is confirmed again on its handle once the note is written', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const handle = await prepared(1_000n)
    const key = '123e4567-e89b-12d3-a456-426614174000'
    expect(await refusal(sparkConfirmSendHeld(handle, key))).toBeInstanceOf(SpendNotNoted)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
    store.failing.delete(LEDGER)
    expect(await sparkConfirmSendHeld(handle, key)).toBe('complete')
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
    expect(await refusal(sparkConfirmSendHeld(handle, key))).toEqual(new Error('spark send not prepared'))
  })

  it('an unkeyed send whose ledger note failed goes on the same handle as well', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const handle = await prepared(1_000n)
    expect(await refusal(sparkConfirmSend(handle))).toBeInstanceOf(SpendNotNoted)
    store.failing.delete(LEDGER)
    expect(await sparkConfirmSend(handle)).toBe('complete')
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })
})

describe('the other spends (I1)', () => {
  async function lnurlQuote(amountSats: bigint): Promise<string> {
    sdk.parse.mockResolvedValueOnce({
      tag: 'LightningAddress',
      inner: [{ payRequest: { minSendable: 1000n, maxSendable: 10_000_000_000n, commentAllowed: 0, domain: 'x.io' } }],
    })
    sdk.prepareLnurlPay.mockResolvedValueOnce({
      amountSats,
      feeSats: 100n,
      payRequest: {},
      invoiceDetails: { description: undefined },
      successAction: undefined,
      conversionEstimate: undefined,
      feePolicy: 0,
    })
    const pay = await sparkParseLnurlPay('someone@x.io')
    return (await sparkPrepareLnurlPay(pay.handle, Number(amountSats))).handle
  }

  it('an LNURL pay whose ledger note failed is confirmed again on its handle', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const handle = await lnurlQuote(1_000n)
    expect(await refusal(sparkConfirmLnurlPay(handle))).toBeInstanceOf(SpendNotNoted)
    expect(sdk.lnurlPay).not.toHaveBeenCalled()
    store.failing.delete(LEDGER)
    await sparkConfirmLnurlPay(handle)
    expect(sdk.lnurlPay).toHaveBeenCalledTimes(1)
  })

  it('an LNURL pay over the limit needs its approval', async () => {
    turnOn()
    const handle = await lnurlQuote(150_000n)
    expect(await refusal(sparkConfirmLnurlPay(handle))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.lnurlPay).not.toHaveBeenCalled()
    const check = await sparkStreetCheck(handle)
    expect(check).toMatchObject({ ask: true, key: `${handle}|sats:150100` })
    await sparkConfirmLnurlPay(handle, undefined, { approval: await approvalFor(check.ask ? check.key : '') })
    expect(sdk.lnurlPay).toHaveBeenCalledTimes(1)
  })

  it('a refund over the limit needs its approval, valued at the deposit', async () => {
    turnOn()
    sdk.listUnclaimedDeposits.mockResolvedValue({ deposits: [{ txid: 'tx', vout: 1, amountSats: 200_000n }] })
    expect(await refusal(sparkRefundDeposit('tx', 1, 'bc1q', 500))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.refundDeposit).not.toHaveBeenCalled()
    const check = await sparkStreetCheckRefund('tx', 1, 'bc1q', 500)
    expect(check).toEqual({ ask: true, reason: 'over', key: 'refund|tx:1|bc1q|500|sats:200000' })
    await sparkRefundDeposit('tx', 1, 'bc1q', 500, { approval: await approvalFor(check.ask ? check.key : '') })
    expect(sdk.refundDeposit).toHaveBeenCalledTimes(1)
  })

  it('a refund of a deposit nobody lists asks', async () => {
    turnOn(1_000_000)
    sdk.listUnclaimedDeposits.mockResolvedValue({ deposits: [] })
    expect(await sparkStreetCheckRefund('tx', 1, 'bc1q', 500)).toMatchObject({ ask: true, reason: 'unknown' })
  })

  it('an exit always asks while on, however high the limit (I9)', async () => {
    turnOn(1_000_000_000)
    const quote = quoteOf()
    const check = await sparkStreetCheckExit(quote)
    expect(check).toMatchObject({ ask: true, reason: 'everything' })
    expect(await refusal(sparkRecoverFunds(quote))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.recoverFunds).not.toHaveBeenCalled()
    await sparkRecoverFunds(quote, undefined, { approval: await approvalFor(check.ask ? check.key : '') })
    expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
  })

  it('an approved exit goes on when its ledger note cannot be written, and a send does not', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const quote = quoteOf()
      const check = await sparkStreetCheckExit(quote)
      await sparkRecoverFunds(quote, undefined, { approval: await approvalFor(check.ask ? check.key : '') })
      expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
      expect(store.entries.has(LEDGER)).toBe(false)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('exit not noted'))

      const handle = await prepared(150_000n)
      const send = await sparkStreetCheck(handle)
      const approval = await approvalFor(send.ask ? send.key : '')
      const refused = await refusal(sparkConfirmSend(handle, undefined, undefined, false, { approval }))
      expect(refused).toBeInstanceOf(SpendNotNoted)
      expect((refused as Error).message).toContain(`keychain set failed for ${LEDGER}`)
      expect(sdk.sendPayment).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('an exit without an approval is refused before any ledger write is tried', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    expect(await refusal(sparkRecoverFunds(quoteOf()))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.recoverFunds).not.toHaveBeenCalled()
  })

  it('an exit goes on with the protection off', async () => {
    await sparkRecoverFunds(quoteOf())
    expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
  })

  it('a rebuild of an exit under way, to the same address, is not asked again', async () => {
    turnOn()
    await saveExitPlan(planOf({ walletId: 'primary' }))
    await sparkRecoverFunds(quoteOf({ destination: DESTINATION }))
    expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
    expect(await refusal(sparkRecoverFunds(quoteOf({ destination: 'bc1qother' })))).toBeInstanceOf(
      StreetCheckNeeded,
    )
    expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
  })
})

describe('converting (D3)', () => {
  it('never asks, even with a zero limit', async () => {
    turnOn(0)
    const { handle } = await sparkPrepareConvert(undefined, USDB.identifier, 1_000)
    await sparkConfirmConvert(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })
})

describe('the held send retry', () => {
  it('sends again the send that passed, with no second approval', async () => {
    turnOn()
    const handle = await prepared(150_000n)
    const check = await sparkStreetCheck(handle)
    const approval = await approvalFor(check.ask ? check.key : '')
    const key = '123e4567-e89b-12d3-a456-426614174000'
    sdk.sendPayment.mockRejectedValueOnce(new Error('network'))
    expect(await refusal(sparkConfirmSendHeld(handle, key, undefined, false, { approval }))).toEqual(
      new Error('network'),
    )
    sdk.getPayment.mockRejectedValueOnce(
      new SdkError.StorageError('Underlying implementation error: Query returned no rows'),
    )
    expect(await sparkRetryHeldSend(handle, key)).toHaveProperty('status')
    expect(sdk.sendPayment).toHaveBeenCalledTimes(2)
  })

  it('holds nothing for a send the protection refused', async () => {
    turnOn()
    const handle = await prepared(150_000n)
    const key = '123e4567-e89b-12d3-a456-426614174000'
    expect(await refusal(sparkConfirmSendHeld(handle, key))).toBeInstanceOf(StreetCheckNeeded)
    expect(await refusal(sparkRetryHeldSend(handle, key))).toEqual(new Error('spark send not held'))
    expect(sdk.sendPayment).not.toHaveBeenCalled()
  })
})
