import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import { connect } from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { StreetCheckNeeded } from '../src/wallet/errors'
import {
  connectSpark,
  disconnectSpark,
  sparkConfirmLnurlPay,
  sparkConfirmSend,
  sparkConfirmSendHeld,
  sparkParseLnurlPay,
  sparkPrepareLnurlPay,
  sparkPrepareSend,
  sparkRecoverFunds,
  sparkRefundDeposit,
  sparkStreetCheck,
  sparkStreetCheckExit,
  __forgetNameReadsForTests,
} from '../src/wallet/spark'
import { approveSend } from '../src/wallet/streetGuard'
import { unlockWithBiometrics } from '../src/wallet/biometrics'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { quoteOf } from './support/exitFixtures'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'

// Splitting does not get under the limit (I3), also when the confirms run at once: each spend's
// decision on the window's sum and its ledger entry are one step, so a second spend is decided with the
// first already counted.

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
const KEY = '123e4567-e89b-12d3-a456-426614174000'
// 1 BTC = 100 000 USD, so 1 000 sats are a dollar and the 100 USD limit is 100 000 sats.
const RATES = { rates: [{ coin: 'USD', value: 100_000 }] }

type Sdk = Record<
  | 'getInfo'
  | 'parse'
  | 'prepareSendPayment'
  | 'sendPayment'
  | 'prepareLnurlPay'
  | 'lnurlPay'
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

const turnOn = () => store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))

async function prepared(amount: bigint): Promise<string> {
  sdk.prepareSendPayment.mockResolvedValueOnce({
    paymentMethod: { tag: 'Bolt11Invoice', inner: { lightningFeeSats: 0n, sparkTransferFeeSats: undefined } },
    amount,
    tokenIdentifier: undefined,
    conversionEstimate: undefined,
    feePolicy: 0,
  })
  return (await sparkPrepareSend('lnbc1')).handle
}

async function lnurlQuote(amountSats: bigint): Promise<string> {
  sdk.parse.mockResolvedValueOnce({
    tag: 'LightningAddress',
    inner: [{ payRequest: { minSendable: 1000n, maxSendable: 10_000_000_000n, commentAllowed: 0, domain: 'x.io' } }],
  })
  sdk.prepareLnurlPay.mockResolvedValueOnce({
    amountSats,
    feeSats: 0n,
    payRequest: {},
    invoiceDetails: { description: undefined },
    successAction: undefined,
    conversionEstimate: undefined,
    feePolicy: 0,
  })
  const pay = await sparkParseLnurlPay('someone@x.io')
  return (await sparkPrepareLnurlPay(pay.handle, Number(amountSats))).handle
}

const outcome = (work: Promise<unknown>) => work.then(() => 'sent', (e: unknown) => e)

const payment = () => ({
  id: `p${Math.random()}`,
  paymentType: 0,
  status: 0,
  amount: 60_000n,
  fees: 0n,
  timestamp: BigInt(Math.floor(Date.now() / 1000) - 60),
  method: 0,
  details: undefined,
  conversionDetails: undefined,
})

// The history read answers only once both confirms are waiting on it, as a store busy with a sync can,
// so the two decisions are in flight together.
async function together(first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<unknown[]> {
  let release!: () => void
  const held = new Promise<void>(resolve => (release = resolve))
  sdk.listPayments.mockImplementation(async () => {
    await held
    return { payments: [] }
  })
  const both = [outcome(first()), outcome(second())]
  await new Promise(resolve => setTimeout(resolve, 20))
  release()
  return Promise.all(both)
}

const ledgerSats = () =>
  (JSON.parse(store.entries.get(LEDGER) ?? '{"e":[]}') as { e: { x: { sats: number } }[] }).e.map(e => e.x.sats)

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
  sdk.sendPayment.mockResolvedValue({ payment: payment() })
  sdk.lnurlPay.mockResolvedValue({ payment: payment(), successAction: undefined })
  sdk.refundDeposit.mockResolvedValue({ txId: 'refund-tx', txHex: '00' })
  await connectSpark(MNEMONIC)
})

afterEach(() => {
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(null)
})

describe('two spends confirmed at once, each under the limit and together over it (I3)', () => {
  it('sends one and refuses the other, which notes nothing', async () => {
    turnOn()
    const a = await prepared(60_000n)
    const b = await prepared(60_000n)
    const results = await together(
      () => sparkConfirmSend(a),
      () => sparkConfirmSend(b),
    )
    expect(results.filter(r => r === 'sent')).toHaveLength(1)
    expect(results.filter(r => r instanceof StreetCheckNeeded)).toHaveLength(1)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
    expect(ledgerSats()).toEqual([60_000])
  })

  it('keeps the refused send prepared, and its own approval sends it', async () => {
    turnOn()
    const a = await prepared(60_000n)
    const b = await prepared(60_000n)
    const results = await together(
      () => sparkConfirmSend(a),
      () => sparkConfirmSend(b),
    )
    const refused = results[0] instanceof StreetCheckNeeded ? a : b
    const check = await sparkStreetCheck(refused)
    expect(check).toMatchObject({ ask: true, reason: 'over' })
    const approval = await approveSend(check.ask ? check.key : '', { title: 'Confirm', cancel: 'Cancel' })
    await sparkConfirmSend(refused, undefined, undefined, false, { approval: approval ?? undefined })
    expect(sdk.sendPayment).toHaveBeenCalledTimes(2)
    expect(ledgerSats()).toEqual([60_000, 60_000])
  })

  it('holds for a held send beside a plain one', async () => {
    turnOn()
    const a = await prepared(60_000n)
    const b = await prepared(60_000n)
    const results = await together(
      () => sparkConfirmSend(a),
      () => sparkConfirmSendHeld(b, KEY),
    )
    expect(results.filter(r => r instanceof StreetCheckNeeded)).toHaveLength(1)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
    expect(ledgerSats()).toEqual([60_000])
  })

  it('holds for an LNURL pay beside a send', async () => {
    turnOn()
    const a = await lnurlQuote(60_000n)
    const b = await prepared(60_000n)
    const results = await together(
      () => sparkConfirmLnurlPay(a),
      () => sparkConfirmSend(b),
    )
    expect(results.filter(r => r instanceof StreetCheckNeeded)).toHaveLength(1)
    expect(sdk.lnurlPay.mock.calls.length + sdk.sendPayment.mock.calls.length).toBe(1)
    expect(ledgerSats()).toEqual([60_000])
  })

  it('holds for two refunds', async () => {
    turnOn()
    sdk.listUnclaimedDeposits.mockResolvedValue({
      deposits: [
        { txid: 'tx-a', vout: 0, amountSats: 60_000n },
        { txid: 'tx-b', vout: 1, amountSats: 60_000n },
      ],
    })
    const results = await together(
      () => sparkRefundDeposit('tx-a', 0, 'bc1q', 500),
      () => sparkRefundDeposit('tx-b', 1, 'bc1q', 500),
    )
    expect(results.filter(r => r === 'sent')).toHaveLength(1)
    expect(results.filter(r => r instanceof StreetCheckNeeded)).toHaveLength(1)
    expect(sdk.refundDeposit).toHaveBeenCalledTimes(1)
    expect(ledgerSats()).toEqual([60_000])
  })

  it('refuses the second in sequence too, as the control', async () => {
    turnOn()
    const a = await prepared(60_000n)
    const b = await prepared(60_000n)
    expect(await outcome(sparkConfirmSend(a))).toBe('sent')
    expect(await outcome(sparkConfirmSend(b))).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })
})

describe('an exit and a send confirmed at once (I3)', () => {
  // The exit's ledger note answers only once the send is waiting, so a send decided outside the exit's
  // turn would read a ledger without the exit and go.
  it('decides the send with the approved exit already noted', async () => {
    turnOn()
    const quote = quoteOf()
    const check = await sparkStreetCheckExit(quote)
    const approval = await approveSend(check.ask ? check.key : '', { title: 'Confirm', cancel: 'Cancel' })
    const b = await prepared(60_000n)
    let release!: () => void
    const held = new Promise<void>(resolve => (release = resolve))
    const write = jest.mocked(Keychain.setGenericPassword).getMockImplementation()!
    jest.mocked(Keychain.setGenericPassword).mockImplementation(async (username, password, options) => {
      if (options?.service === LEDGER) {
        await held
      }
      return write(username, password, options)
    })
    const exit = outcome(sparkRecoverFunds(quote, undefined, { approval: approval ?? undefined }))
    const send = outcome(sparkConfirmSend(b))
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    expect(await exit).toBe('sent')
    expect(await send).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.recoverFunds).toHaveBeenCalledTimes(1)
    expect(sdk.sendPayment).not.toHaveBeenCalled()
    expect(ledgerSats()).toEqual([100_000])
  })
})
