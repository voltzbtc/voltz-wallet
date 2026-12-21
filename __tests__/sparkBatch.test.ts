import fs from 'fs'
import { join } from 'path'
import RNFS from 'react-native-fs'
import { bech32m } from '@scure/base'
import {
  SdkError,
  SdkEvent_Tags,
  connect,
  PaymentStatus,
} from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import {
  BatchInDoubt,
  BatchLinesRefused,
  BatchMismatch,
  BatchNotReady,
  BatchOutcomeUnknown,
  SpendHeldByExit,
  StreetCheckNeeded,
} from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import {
  clearBatch,
  forgetBatchInDoubt,
  readBatchInDoubt,
} from '../src/wallet/batchInDoubt'
import { leftOnDisk } from './support/batchRecord'
import { forgetPendingSends, readPendingSends } from '../src/wallet/pendingSends'
import {
  connectSpark,
  disconnectSpark,
  sparkFindBatch,
  sparkPrepareSendBatch,
  sparkRecoveryRefused,
  sparkSendBatch,
  sparkStreetCheckBatch,
  sparkTokenBalance,
  __forgetNameReadsForTests,
} from '../src/wallet/spark'
import { ALLOWANCE_REASON, classifyPullOutcome } from '../src/wallet/allowance'
import { approveSend } from '../src/wallet/streetGuard'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import { planOf } from './support/exitFixtures'
import { SDK_ERROR_TAGS, sdkError } from './support/sdkErrors'
import NativeVoltzDurable from '../specs/NativeVoltzDurable'

// The batch path in spark.ts, over the SDK mock: what reaches prepareSendBatch and sendBatch, what is
// written before, and what the answer is called.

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

type Sdk = Record<
  | 'getInfo'
  | 'prepareSendBatch'
  | 'sendBatch'
  | 'listPayments'
  | 'listFiatRates'
  | 'addEventListener',
  jest.Mock
>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk })
  .__sdkInstance

const MNEMONIC = `${'abandon '.repeat(11)}about`
const Durable = NativeVoltzDurable as NonNullable<typeof NativeVoltzDurable>
const TOKEN = USDB.identifier
const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
const PROMPT = { title: 'Confirm', cancel: 'Cancel' }
const RECORD = '/mock/Documents/batch-in-doubt-primary.json'

// Mainnet addresses shaped as real ones, from the SDK's regtest fixture (address/mod.rs) under the
// mainnet prefix and from a second key.
const REGTEST = 'sparkrt1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dc0nltx'
const A1 = bech32m.encode('spark', bech32m.decode(REGTEST, false).words, false)
const A2 = bech32m.encode(
  'spark',
  bech32m.toWords(Uint8Array.from([0x0a, 0x21, 0x03, ...new Array(32).fill(7)])),
  false,
)

const ORDERS = [
  { address: A1, amount: 1_500_000n },
  { address: A2, amount: 2_000_000n },
]
const TOTAL = 3_500_000n

const resolved = (orders = ORDERS, token = TOKEN) => ({
  recipients: orders.map(o => ({
    destination: { tag: 'SparkAddress', inner: { address: o.address } },
    amount: o.amount,
    tokenIdentifier: token,
  })),
  totals: [{ tokenIdentifier: token, amount: orders.reduce((a, o) => a + o.amount, 0n) }],
})

const tokenPayment = (
  id: string,
  txHash: string,
  amount: bigint,
  status: number = PaymentStatus.Completed,
) => ({
  id,
  paymentType: 0,
  status,
  amount,
  fees: 0n,
  timestamp: BigInt(Math.floor(Date.now() / 1000)),
  method: 2,
  details: {
    tag: 'Token',
    inner: { metadata: { identifier: TOKEN }, txHash, conversionInfo: undefined },
  },
})

const sent = (statuses: number[], txHash = 'tx1') =>
  ORDERS.map((o, i) => tokenPayment(`${txHash}:${i}`, txHash, o.amount, statuses[i]))

let store: KeychainStore

const holding = (balance: bigint, lastSyncError: unknown = undefined) =>
  sdk.getInfo.mockResolvedValue({
    identityPubkey: '02aa',
    balanceSats: 0n,
    tokenBalances: new Map([
      [TOKEN, { balance, tokenMetadata: { identifier: TOKEN, decimals: 6 } }],
    ]),
    lastSyncError,
  })

async function synced(): Promise<void> {
  const listener = sdk.addEventListener.mock.calls.at(-1)?.[0] as {
    onEvent: (e: unknown) => Promise<void>
  }
  await listener.onEvent({ tag: SdkEvent_Tags.Synced })
}

async function prepared(orders = ORDERS): Promise<string> {
  sdk.prepareSendBatch.mockResolvedValueOnce(resolved(orders))
  return (await sparkPrepareSendBatch(TOKEN, orders)).handle
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (e: unknown) => e,
  )

beforeEach(async () => {
  __setEmergencyExitLiveForTests(true)
  await disconnectSpark()
  jest.clearAllMocks()
  __forgetNameReadsForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  store = installKeychainStore()
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  holding(10_000_000n)
  sdk.listFiatRates.mockResolvedValue({ rates: [{ coin: 'USD', value: 100_000 }] })
  sdk.listPayments.mockResolvedValue({ payments: [] })
  sdk.sendBatch.mockImplementation(async () => ({ payments: sent([0, 0]) }))
  await forgetExitPlan('primary')
  await forgetPendingSends('primary')
  await connectSpark(MNEMONIC)
  await synced()
})

afterEach(() => {
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(null)
})

describe('the prepare', () => {
  it('sends every line with the token, the address as checked and the exact amount (I7)', async () => {
    sdk.prepareSendBatch.mockResolvedValueOnce(resolved())
    const quote = await sparkPrepareSendBatch(TOKEN, ORDERS)
    expect(quote).toEqual({
      handle: expect.stringMatching(/^spark_batch_/),
      total: TOTAL,
      count: 2,
      // The orders the handle pays, which is all a review may show (I14).
      lines: ORDERS,
    })
    expect(sdk.prepareSendBatch).toHaveBeenCalledWith({
      recipients: [
        { paymentRequest: A1, amount: 1_500_000n, tokenIdentifier: TOKEN },
        { paymentRequest: A2, amount: 2_000_000n, tokenIdentifier: TOKEN },
      ],
    })
  })

  it('refuses before the SDK a list with no token, another network, a zero, or past 100 lines (I7, I8, I9)', async () => {
    const hundred = Array.from({ length: 100 }, () => ORDERS[0])
    for (const [token, orders] of [
      ['', ORDERS],
      [TOKEN, [{ address: REGTEST, amount: 1n }]],
      [TOKEN, [{ address: `${A1}x`, amount: 1n }]],
      [TOKEN, [{ address: A1, amount: 0n }]],
      [TOKEN, [{ address: A1, amount: 2n ** 128n }]],
      [TOKEN, []],
      [TOKEN, [...hundred, ORDERS[0]]],
    ] as const) {
      await expect(sparkPrepareSendBatch(token, orders)).rejects.toThrow('batch list not valid')
    }
    expect(sdk.prepareSendBatch).not.toHaveBeenCalled()
    sdk.prepareSendBatch.mockResolvedValueOnce(resolved(hundred))
    await expect(sparkPrepareSendBatch(TOKEN, hundred)).resolves.toMatchObject({ count: 100 })
  })

  it('refuses an answer that differs from the list, and keeps no handle (I5)', async () => {
    const answer = resolved()
    answer.recipients[1].destination = {
      tag: 'SparkInvoice',
      inner: { invoiceDetails: {} },
    } as never
    sdk.prepareSendBatch.mockResolvedValueOnce(answer)
    const refused = await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))
    expect(refused).toBeInstanceOf(BatchMismatch)
    expect(refused).toMatchObject({ kind: 'invoice', lines: [1] })

    sdk.prepareSendBatch.mockResolvedValueOnce({
      ...resolved(),
      totals: [{ tokenIdentifier: TOKEN, amount: TOTAL + 1n }],
    })
    expect(await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))).toMatchObject({ kind: 'total' })
    expect(sdk.sendBatch).not.toHaveBeenCalled()
  })

  it('names the lines a prepare refuses by their text', async () => {
    sdk.prepareSendBatch.mockRejectedValueOnce(
      new SdkError.InvalidInput(`Amount is required for address ${A2}`),
    )
    const refused = await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))
    expect(refused).toBeInstanceOf(BatchLinesRefused)
    expect((refused as BatchLinesRefused).lines).toEqual([1])
  })

  it('prepares nothing while an exit is alive or its plan unreadable (I3)', async () => {
    await saveExitPlan(planOf({ walletId: 'primary' }))
    const live = await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))
    expect(live).toBeInstanceOf(SpendHeldByExit)
    expect((live as SpendHeldByExit).hold).toBe('exit')

    // A plan on disk that the platform refuses to read may be a live one.
    const real = RNFS.readFile.bind(RNFS)
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, encoding?: string) =>
        path.includes('exit-plan-') ? Promise.reject(new Error('EACCES')) : real(path, encoding),
      )
    expect(await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))).toMatchObject({ hold: 'unread' })
    expect(sdk.prepareSendBatch).not.toHaveBeenCalled()
  })
})

describe('the send', () => {
  it('writes the record before sendBatch, and sends the prepared answer itself (I2, I7)', async () => {
    const handle = await prepared()
    const answer = sdk.prepareSendBatch.mock.results[0].value
    let atSend: unknown = null
    sdk.sendBatch.mockImplementationOnce(async () => {
      atSend = await readBatchInDoubt('primary')
      return { payments: sent([0, 0]) }
    })

    expect(await sparkSendBatch(handle)).toEqual({ status: 'complete', count: 2 })

    expect(atSend).toMatchObject({
      kind: 'doubt',
      record: { walletId: 'primary', tokenIdentifier: TOKEN, total: TOTAL },
    })
    expect(sdk.sendBatch).toHaveBeenCalledWith({ prepareResponse: await answer })
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  })

  it('sends nothing when the record cannot be written (I2)', async () => {
    const handle = await prepared()
    const real = RNFS.writeFile.bind(RNFS)
    jest
      .spyOn(RNFS, 'writeFile')
      .mockImplementation((path: string, text: string, encoding?: string) =>
        path.includes('batch-in-doubt-')
          ? Promise.reject(new Error('ENOSPC'))
          : real(path, text, encoding),
      )
    await expect(sparkSendBatch(handle)).rejects.toThrow('ENOSPC')
    expect(sdk.sendBatch).not.toHaveBeenCalled()
  })

  it('leaves no doubt behind a record that landed and then failed its sync (I2)', async () => {
    const handle = await prepared()
    jest.spyOn(Durable, 'syncDirectory').mockRejectedValueOnce(new Error('EIO'))
    await expect(sparkSendBatch(handle)).rejects.toThrow('EIO')
    expect(sdk.sendBatch).not.toHaveBeenCalled()
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  })

  it('calls sendBatch once, and keeps the batch in doubt after an error that proves nothing (I1, I2)', async () => {
    const handle = await prepared()
    sdk.sendBatch.mockRejectedValueOnce(new SdkError.Generic('insufficient funds'))

    const refused = await refusal(sparkSendBatch(handle))

    expect(refused).toBeInstanceOf(BatchOutcomeUnknown)
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
    // The error carries the record on disk itself, so a screen clears it with one Start over (I16).
    expect(await readBatchInDoubt('primary')).toEqual({
      kind: 'doubt',
      record: (refused as BatchOutcomeUnknown).record,
    })
    // The handle is spent and the wallet holds a batch in doubt: nothing sends it again, nor anything new.
    expect(await refusal(sparkSendBatch(handle))).toEqual(new Error('spark batch not prepared'))
    expect(await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))).toBeInstanceOf(BatchInDoubt)
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
    expect(sdk.prepareSendBatch).toHaveBeenCalledTimes(1)
  })

  it('takes an InvalidInput for a refusal only in the words of the send itself (I1)', async () => {
    for (const words of ['Not found', 'Invalid amount', 'insufficient funds']) {
      await forgetBatchInDoubt('primary')
      const handle = await prepared()
      sdk.sendBatch.mockRejectedValueOnce(new SdkError.InvalidInput(words))
      expect([words, await refusal(sparkSendBatch(handle))]).toEqual([
        words,
        expect.any(BatchOutcomeUnknown),
      ])
      expect(await readBatchInDoubt('primary')).toMatchObject({ kind: 'doubt' })
    }
    // A plain object with the tag is not the SDK's error.
    await forgetBatchInDoubt('primary')
    const plain = await prepared()
    sdk.sendBatch.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['Invalid spark address'] })
    expect(await refusal(sparkSendBatch(plain))).toBeInstanceOf(BatchOutcomeUnknown)

    for (const words of [
      'Invalid spark address',
      `A batch cannot send sats yet, so address ${A1} needs a token identifier`,
    ]) {
      await forgetBatchInDoubt('primary')
      const handle = await prepared()
      const proven = new SdkError.InvalidInput(words)
      sdk.sendBatch.mockRejectedValueOnce(proven)
      expect(await refusal(sparkSendBatch(handle))).toBe(proven)
      expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    }
  })

  // What each decider does with every variant, the held send's own being in sendSpark.test.tsx. The words
  // and the reason are the ones that do clear, so only the variant can keep the record.
  describe.each(SDK_ERROR_TAGS)('a %s (I8)', tag => {
    it('clears a batch, a pull or a kept recovery only where that variant is the proof', async () => {
      const handle = await prepared()
      sdk.sendBatch.mockRejectedValueOnce(sdkError(tag, ['Invalid spark address']))
      await refusal(sparkSendBatch(handle))
      const batch = (await readBatchInDoubt('primary')).kind === 'none'

      const stale = { reason: ALLOWANCE_REASON.PreparedPullStale, details: 'refused', docsUrl: '' }
      const pull = classifyPullOutcome({ error: sdkError(tag, stale) }, 'first', false).kind !== 'checking'

      expect({ batch, pull, recovery: sparkRecoveryRefused(sdkError(tag, ['bad'])) }).toEqual({
        batch: tag === 'InvalidInput',
        pull: tag === 'TokenAllowance',
        recovery: tag === 'InvalidInput',
      })
    })
  })

  // A variant a later SDK adds has to be named in the list before it can ship unread.
  it('the list of variants names every one the installed binding declares', () => {
    const typings = fs.readFileSync(
      join(
        __dirname,
        '../node_modules/@breeztech/breez-sdk-spark-react-native/lib/typescript/module/src/generated/breez_sdk_spark.d.ts',
      ),
      'utf8',
    )
    const block = /export declare enum SdkError_Tags \{([^}]*)\}/.exec(typings)
    const declared = [...(block?.[1] ?? '').matchAll(/(\w+) = "/g)].map(([, name]) => name)
    expect(declared.length).toBeGreaterThan(20)
    expect(declared.filter(name => !SDK_ERROR_TAGS.some(known => known === name))).toEqual([])
  })

  it('signs nothing once an exit is alive, and clears the record it wrote (I3)', async () => {
    const handle = await prepared()
    await saveExitPlan(planOf({ walletId: 'primary' }))

    expect(await refusal(sparkSendBatch(handle))).toBeInstanceOf(SpendHeldByExit)
    expect(sdk.sendBatch).not.toHaveBeenCalled()
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
  })

  it('pays nothing while another batch of the wallet is in doubt, even one torn (I2)', async () => {
    const handle = await prepared()
    await RNFS.writeFile(RECORD, '{"version":1,"wal', 'utf8')
    expect(await refusal(sparkSendBatch(handle))).toBeInstanceOf(BatchInDoubt)
    expect(await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))).toBeInstanceOf(BatchInDoubt)
    expect(sdk.sendBatch).not.toHaveBeenCalled()
  })

  it('calls it paid only when every line is Completed, and notes each pending line (I6)', async () => {
    sdk.sendBatch.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Completed, PaymentStatus.Pending]),
    })
    expect(await sparkSendBatch(await prepared())).toEqual({ status: 'pending', count: 2 })
    expect(await readPendingSends('primary')).toEqual({ kind: 'ok', ids: ['tx1:1'] })

    sdk.sendBatch.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Pending, PaymentStatus.Pending], 'tx2'),
    })
    expect(await sparkSendBatch(await prepared())).toEqual({ status: 'pending', count: 2 })
    expect(await readPendingSends('primary')).toEqual({
      kind: 'ok',
      ids: ['tx1:1', 'tx2:0', 'tx2:1'],
    })

    sdk.sendBatch.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Completed, PaymentStatus.Failed], 'tx3'),
    })
    expect(await sparkSendBatch(await prepared())).toEqual({ status: 'failed', count: 2 })

    sdk.sendBatch.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Completed, PaymentStatus.Completed], 'tx4'),
    })
    expect(await sparkSendBatch(await prepared())).toEqual({ status: 'complete', count: 2 })
    expect(await readPendingSends('primary')).toEqual({
      kind: 'ok',
      ids: ['tx1:1', 'tx2:0', 'tx2:1'],
    })
  })

  // A send the SDK has not answered may still go out, so its record stays, through Start over and through
  // a search that finds an earlier batch of the same list, and nothing else is paid beside it, even once
  // the record is gone from disk (I17).
  it('refuses to clear the record or prepare again while the send is under way', async () => {
    const handle = await prepared()
    let answer!: (value: { payments: ReturnType<typeof sent> }) => void
    sdk.sendBatch.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    const send = sparkSendBatch(handle)
    for (let i = 0; i < 50 && sdk.sendBatch.mock.calls.length === 0; i++) {
      await new Promise(resolve => setImmediate(resolve))
    }
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
    const held = await readBatchInDoubt('primary')
    if (held.kind !== 'doubt') {
      throw new Error('no record under the send')
    }

    try {
      expect(await clearBatch('primary', held.record)).toBe(false)
      // The send is not in the history yet; an earlier batch of the same list is.
      sdk.listPayments.mockResolvedValueOnce({ payments: sent([0, 0], 'txEarlier') })
      expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
      expect(await readBatchInDoubt('primary')).toEqual(held)
      await forgetBatchInDoubt('primary')
      expect(await refusal(sparkPrepareSendBatch(TOKEN, ORDERS))).toBeInstanceOf(BatchInDoubt)
      expect(sdk.prepareSendBatch).toHaveBeenCalledTimes(1)
    } finally {
      // The send ends either way, so no later test starts beside it.
      answer({ payments: sent([0, 0]) })
    }
    expect(await send).toEqual({ status: 'complete', count: 2 })
    sdk.prepareSendBatch.mockResolvedValueOnce(resolved())
    await expect(sparkPrepareSendBatch(TOKEN, ORDERS)).resolves.toMatchObject({ count: 2 })
    await leftOnDisk({ ...held.record, at: held.record.at + 1 })
    expect(await clearBatch('primary', { ...held.record, at: held.record.at + 1 })).toBe(true)
  })

  it('keeps the batch in doubt when the answer holds fewer payments than lines (I6)', async () => {
    sdk.sendBatch.mockResolvedValueOnce({ payments: [tokenPayment('tx1:0', 'tx1', 1_500_000n)] })
    const refused = await refusal(sparkSendBatch(await prepared()))
    expect(refused).toBeInstanceOf(BatchOutcomeUnknown)
    expect(await readBatchInDoubt('primary')).toEqual({
      kind: 'doubt',
      record: (refused as BatchOutcomeUnknown).record,
    })
  })
})

describe('the balance it is paid from (I11)', () => {
  it('pays only from a synced balance that covers the total, and keeps the handle otherwise', async () => {
    const handle = await prepared()
    holding(TOTAL - 1n)
    expect(await refusal(sparkSendBatch(handle))).toMatchObject({ reason: 'over' })

    holding(TOTAL, { tag: 'Generic', inner: { message: 'down' } })
    const stale = await refusal(sparkSendBatch(handle))
    expect(stale).toBeInstanceOf(BatchNotReady)
    expect((stale as BatchNotReady).reason).toBe('notSynced')
    expect(sdk.sendBatch).not.toHaveBeenCalled()
    expect(store.entries.has(LEDGER)).toBe(false)
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })

    // A sync heard after the failure makes the figure current again.
    holding(TOTAL)
    await synced()
    expect(await sparkSendBatch(handle)).toEqual({ status: 'complete', count: 2 })
  })

  it('waits for the first sync of the connection', async () => {
    await disconnectSpark()
    await connectSpark(MNEMONIC)
    const handle = await prepared()
    expect(await sparkTokenBalance(TOKEN)).toEqual({ balance: 10_000_000n, sync: 'waiting' })
    expect(await refusal(sparkSendBatch(handle))).toMatchObject({ reason: 'notSynced' })
    expect(sdk.sendBatch).not.toHaveBeenCalled()
  })

  it('reads a balance past 2^53 base units exactly', async () => {
    holding(2n ** 60n + 1n)
    expect((await sparkTokenBalance(TOKEN)).balance).toBe(2n ** 60n + 1n)
  })
})

describe('street protection (I10)', () => {
  const turnOn = (amount: number) =>
    store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: amount } }))

  it('asks above the limit for the token total, and sends nothing without the approval', async () => {
    turnOn(3)
    const handle = await prepared()
    const check = await sparkStreetCheckBatch(handle)
    expect(check).toEqual({ ask: true, reason: 'over', key: `${handle}|token:${TOKEN}:3500000` })

    const refused = await refusal(sparkSendBatch(handle))
    expect(refused).toBeInstanceOf(StreetCheckNeeded)
    expect(sdk.sendBatch).not.toHaveBeenCalled()
    expect(store.entries.has(LEDGER)).toBe(false)
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })

    const approval = await approveSend(check.ask ? check.key : '', PROMPT)
    expect(await sparkSendBatch(handle, { approval: approval ?? undefined })).toEqual({
      status: 'complete',
      count: 2,
    })
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
    expect(store.entries.has(LEDGER)).toBe(true)
  })

  it('lets a batch under the limit through with no approval', async () => {
    turnOn(10)
    const handle = await prepared()
    expect(await sparkStreetCheckBatch(handle)).toEqual({ ask: false })
    await sparkSendBatch(handle)
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
  })
})

describe('the wallet it belongs to (I12)', () => {
  it("keys the record by the connected wallet and never reads another wallet's", async () => {
    await leftOnDisk({
      walletId: 'w_a',
      at: 1,
      tokenIdentifier: TOKEN,
      total: 1n,
      lines: [{ address: A1, amount: 1n }],
    })
    jest.mocked(getActiveWalletId).mockResolvedValue('w_other')

    expect(await sparkFindBatch('w_a')).toEqual({ state: 'unknown' })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'none' })
    const handle = await prepared()
    sdk.sendBatch.mockRejectedValueOnce(new SdkError.Generic('timeout'))
    await refusal(sparkSendBatch(handle))

    expect(await readBatchInDoubt('primary')).toMatchObject({
      kind: 'doubt',
      record: { walletId: 'primary' },
    })
    expect(await readBatchInDoubt('w_other')).toEqual({ kind: 'none' })
    expect(await readBatchInDoubt('w_a')).toMatchObject({
      kind: 'doubt',
      record: { walletId: 'w_a' },
    })
    expect(sdk.listPayments).not.toHaveBeenCalled()
  })
})

describe('resolving a batch in doubt', () => {
  async function inDoubt(): Promise<void> {
    const handle = await prepared()
    sdk.sendBatch.mockRejectedValueOnce(new SdkError.Generic('timeout'))
    expect(await refusal(sparkSendBatch(handle))).toBeInstanceOf(BatchOutcomeUnknown)
  }

  it('finds the batch by token, count and amounts in line order, and clears the record', async () => {
    await inDoubt()
    const [first, second] = sent([PaymentStatus.Completed, PaymentStatus.Completed], 'txB')
    sdk.listPayments.mockResolvedValueOnce({
      payments: [second, tokenPayment('x:0', 'other', 9n), first],
    })

    expect(await sparkFindBatch('primary')).toEqual({
      state: 'found',
      status: 'complete',
      count: 2,
    })
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    expect(sdk.sendBatch).toHaveBeenCalledTimes(1)
  })

  it('notes a found batch that is still pending', async () => {
    await inDoubt()
    sdk.listPayments.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Pending, PaymentStatus.Pending], 'txP'),
    })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'found', status: 'pending', count: 2 })
    expect(await readPendingSends('primary')).toEqual({ kind: 'ok', ids: ['txP:0', 'txP:1'] })
  })

  it('stays in doubt for another order, another count, another token, or two matches', async () => {
    await inDoubt()
    const swapped = sent([0, 0], 'txS').map((p, i) => ({ ...p, id: `txS:${1 - i}` }))
    const other = sent([0, 0], 'txT').map(p => ({
      ...p,
      details: {
        ...p.details,
        inner: { ...p.details.inner, metadata: { identifier: 'btkn1other' } },
      },
    }))
    for (const payments of [swapped, sent([0, 0], 'txC').slice(0, 1), other]) {
      sdk.listPayments.mockResolvedValueOnce({ payments })
      expect(await sparkFindBatch('primary')).toEqual({ state: 'notFound' })
    }
    sdk.listPayments.mockResolvedValueOnce({
      payments: [...sent([0, 0], 'tx1'), ...sent([0, 0], 'tx2')],
    })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    expect(await readBatchInDoubt('primary')).toMatchObject({ kind: 'doubt' })
  })

  it('never takes a failed transaction of the same amounts for the batch in doubt', async () => {
    await inDoubt()
    sdk.listPayments.mockResolvedValueOnce({
      payments: sent([PaymentStatus.Failed, PaymentStatus.Failed], 'txF'),
    })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'notFound' })
    expect(await readBatchInDoubt('primary')).toMatchObject({ kind: 'doubt' })

    sdk.listPayments.mockResolvedValueOnce({
      payments: [
        ...sent([PaymentStatus.Failed, PaymentStatus.Failed], 'txF'),
        ...sent([PaymentStatus.Failed, PaymentStatus.Failed], 'txG'),
      ],
    })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'notFound' })

    // The failed one may be the doubtful batch, cancelled, and the other an earlier batch of the list.
    sdk.listPayments.mockResolvedValueOnce({
      payments: [
        ...sent([PaymentStatus.Failed, PaymentStatus.Failed], 'txF'),
        ...sent([PaymentStatus.Completed, PaymentStatus.Completed], 'txB'),
      ],
    })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    expect(await readBatchInDoubt('primary')).toMatchObject({ kind: 'doubt' })
  })

  it('answers found when another search cleared the same record first', async () => {
    await inDoubt()
    const read = await readBatchInDoubt('primary')
    if (read.kind !== 'doubt') {
      throw new Error('no record')
    }
    sdk.listPayments.mockImplementationOnce(async () => {
      expect(await clearBatch('primary', read.record)).toBe(true)
      return { payments: sent([PaymentStatus.Completed, PaymentStatus.Pending], 'txB') }
    })

    expect(await sparkFindBatch('primary')).toEqual({ state: 'found', status: 'pending', count: 2 })
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    expect(await readPendingSends('primary')).toEqual({ kind: 'ok', ids: ['txB:1'] })
  })

  it('leaves in doubt a batch noted while an older search was reading the history', async () => {
    await inDoubt()
    const older = await readBatchInDoubt('primary')
    if (older.kind !== 'doubt') {
      throw new Error('no record')
    }
    const later = { ...older.record, at: older.record.at + 30 }
    sdk.listPayments.mockImplementationOnce(async () => {
      // Start over, then a new batch's record, while the search waits on the history.
      expect(await clearBatch('primary', older.record)).toBe(true)
      await leftOnDisk(later)
      return { payments: sent([PaymentStatus.Completed, PaymentStatus.Completed], 'txB') }
    })

    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: later })
  })

  it('reads nothing before a sync, and says unknown for a read that failed or never ended', async () => {
    await inDoubt()
    await disconnectSpark()
    await connectSpark(MNEMONIC)
    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    expect(sdk.listPayments).not.toHaveBeenCalled()

    await synced()
    sdk.listPayments.mockRejectedValueOnce(new Error('offline'))
    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    const full = Array.from({ length: 100 }, (_, i) => tokenPayment(`f${i}:0`, `f${i}`, 1n))
    sdk.listPayments.mockResolvedValue({ payments: full })
    expect(await sparkFindBatch('primary')).toEqual({ state: 'unknown' })
    expect(await readBatchInDoubt('primary')).toMatchObject({ kind: 'doubt' })
  })

  it('reads from ten minutes before the send', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_765_000_000_000)
    await inDoubt()
    await sparkFindBatch('primary')
    expect(sdk.listPayments).toHaveBeenCalledWith(
      expect.objectContaining({ fromTimestamp: 1_765_000_000n - 600n }),
    )
  })
})
