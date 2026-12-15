import RNFS from 'react-native-fs'
import * as bindingModule from '@breeztech/breez-sdk-spark-react-native'
import {
  PaymentStatus,
  SdkEvent_Tags,
  TokenAllowanceLimit,
  TokenAllowanceRole,
  TokenAllowanceStatus,
} from '@breeztech/breez-sdk-spark-react-native'
import {
  SparkConnectSuperseded,
  disconnectSpark,
  sparkCharge,
  sparkListGrantedToMe,
  sparkPrepareCharge,
  sparkResumeCharge,
  sparkSpendInFlight,
  sparkStartChargeOver,
} from '../src/wallet/spark'
import { switchWalletWithoutReconnecting } from '../src/wallet/wallet'
import { getActiveWalletId, setActiveWallet } from '../src/wallet/walletRegistry'
import {
  ALLOWANCE_REASON,
  ALLOWANCE_TOKEN,
  __setAllowancesLiveForTests,
  chargeVerdict,
  type AllowanceView,
} from '../src/wallet/allowance'
import {
  endPull,
  notePullInFlight,
  readPullInDoubt,
  type PreparedPull,
} from '../src/wallet/pullInDoubt'
import {
  AllowanceNotReady,
  AllowanceRefused,
  ChargeInDoubt,
  ChargeNotPrepared,
  WalletNotConnected,
} from '../src/wallet/errors'
import { installKeychainStore } from './support/keychainStore'
import {
  EXPIRY,
  MAIN_ADDRESS,
  account,
  addressOf,
  connectMain,
  main,
  refusal,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// The charging side of authorized charges: the wallet lists what other wallets granted its main
// address, and prepares a charge on one, both on the live connection and never on account 2. A prepare
// refuses a payer and token whose last charge may still land, and every pair when the record cannot be
// read (I14), and refuses another wallet before the SDK (I22). A prepare writes nothing; the record is
// written by the charge that sends it, before the call, and a resume sends the stored response again
// (I10). One pull call is under way per wallet, and every caller that meets it reads its outcome (I14).

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async (id: string) => (id === 'second' ? 'TREZOR' : undefined)),
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
  setActiveWallet: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const PAYER_KEY = `02${'44'.repeat(32)}`
const PAYER = addressOf(PAYER_KEY)
const OTHER_PAYER = addressOf(`03${'55'.repeat(32)}`)
const TEN = 10_000_000n

// The mock's prepare, read from the module the code under test imports.
const pullPrepared = (request: unknown): PreparedPull =>
  (bindingModule as unknown as { __pullPrepared: (r: unknown) => PreparedPull }).__pullPrepared(
    request,
  )

const pullPath = (walletId: string) =>
  `${RNFS.DocumentDirectoryPath}/pull-in-doubt-${walletId}.json`

// An allowance a payer granted this wallet, as listTokenAllowances answers it.
function grantedToMe(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    ownerAddress: PAYER,
    spenderAddress: MAIN_ADDRESS,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: new TokenAllowanceLimit.Amount({ amount: TEN }),
    maxTotal: new TokenAllowanceLimit.Amount({ amount: 50_000_000n }),
    spentAmount: 20_000_000n,
    allowedRecipients: [],
    expiryTime: EXPIRY,
    createdAt: 1n,
    revokedAt: undefined,
    status: TokenAllowanceStatus.Active,
    ...overrides,
  }
}

function chargeable(overrides: Partial<AllowanceView> = {}): AllowanceView {
  return {
    id: 'a1',
    ownerAddress: PAYER,
    spenderAddress: MAIN_ADDRESS,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: TEN,
    maxTotal: 50_000_000n,
    spentAmount: 20_000_000n,
    expiryTime: EXPIRY,
    status: 'active',
    ...overrides,
  }
}

// A charge of `payerAddress` noted as sent with no answer, its turn ended, as a closed app leaves it.
async function inDoubt(
  walletId: string,
  payerAddress: string,
  tokenIdentifier = ALLOWANCE_TOKEN.identifier,
) {
  const response: PreparedPull = {
    payerAddress,
    tokenIdentifier,
    receivers: [{ amount: TEN, receiverAddress: MAIN_ADDRESS }],
    amount: TEN,
    allowanceId: 'a0',
    expiryTime: BigInt(Math.floor(Date.now() / 1000)) + 300n,
    pullContext: Uint8Array.from([1, 2, 3]).buffer,
  }
  const { ticket } = await notePullInFlight(walletId, response, {
    writtenAtSec: Math.floor(Date.now() / 1000),
    writtenBoot: null,
  })
  endPull(ticket)
}

const COMPLETED = { txHash: 'pull_tx_1', status: PaymentStatus.Completed, payment: undefined }

// A refusal of the operator, as the SDK rejects a pull with it.
const allowanceError = (reason: number, details = 'refused') => ({
  tag: 'TokenAllowance',
  inner: { reason, details, docsUrl: '' },
  message: `Token allowance error: ${details}`,
})
// A pull sent past its window, which the operator refuses as too old and the SDK reports as stale.
const TOO_OLD = 'client created timestamp too old: 1765000000'

const bytesOf = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)]

async function records(walletId = 'primary') {
  const read = await readPullInDoubt(walletId)
  if (read.kind !== 'read') {
    throw new Error('torn')
  }
  return read.records
}

// Lets the calls already started run until each waits on something that has not answered.
async function settle() {
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

// A pull that answers only when released, as a slow operator does.
function heldPull(answer: unknown = COMPLETED) {
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  main.pullPayment.mockImplementationOnce(async () => {
    await gate
    return answer
  })
  return () => release()
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  // clearAllMocks keeps an implementation a case set, so each case starts from the SDK's own answers.
  main.listTokenAllowances.mockImplementation(async () => ({ allowances: [] }))
  main.preparePullPayment.mockImplementation(async (request: unknown) => pullPrepared(request))
  main.pullPayment.mockImplementation(async () => COMPLETED)
  jest.mocked(setActiveWallet).mockImplementation(async (id: string) => {
    jest.mocked(getActiveWalletId).mockResolvedValue(id)
  })
})

afterEach(async () => {
  jest.restoreAllMocks()
  await stopAllowances()
})

describe('the list of allowances granted to this wallet', () => {
  it('asks the main connection as spender, every status, and never opens account 2', async () => {
    main.listTokenAllowances.mockResolvedValueOnce({ allowances: [grantedToMe()] })
    expect(await sparkListGrantedToMe('primary')).toEqual({
      allowances: [chargeable({ createdAt: 1n })],
      complete: true,
    })
    expect(main.listTokenAllowances.mock.calls).toEqual([
      [
        {
          role: TokenAllowanceRole.Spender,
          counterpartyAddress: undefined,
          tokenIdentifier: ALLOWANCE_TOKEN.identifier,
          includeInactive: true,
          offset: 0,
          limit: 100,
        },
      ],
    ])
    expect(account.builders).toHaveLength(0)
  })

  it('pages past the first hundred', async () => {
    main.listTokenAllowances
      .mockResolvedValueOnce({
        allowances: Array.from({ length: 100 }, (_, i) => grantedToMe({ id: `a${i}` })),
      })
      .mockResolvedValueOnce({ allowances: [grantedToMe({ id: 'b0' }), grantedToMe({ id: 'b1' })] })
    const list = await sparkListGrantedToMe('primary')
    expect(list.complete).toBe(true)
    expect(list.allowances).toHaveLength(102)
    expect(main.listTokenAllowances.mock.calls.map(([request]) => request.offset)).toEqual([0, 100])
  })

  it('says a list cut at the last page is not complete', async () => {
    main.listTokenAllowances.mockImplementation(async () => ({
      allowances: Array.from({ length: 100 }, (_, i) => grantedToMe({ id: `a${i}` })),
    }))
    const list = await sparkListGrantedToMe('primary')
    expect(list.complete).toBe(false)
    expect(list.allowances).toHaveLength(1000)
    expect(main.listTokenAllowances).toHaveBeenCalledTimes(10)
  })

  it('discards an answer that arrives after the connection went', async () => {
    main.listTokenAllowances.mockImplementationOnce(async () => {
      await disconnectSpark()
      return { allowances: [grantedToMe()] }
    })
    expect(await refusal(sparkListGrantedToMe('primary'))).toBeInstanceOf(SparkConnectSuperseded)
  })

  it('asks nothing while the switch is off', async () => {
    __setAllowancesLiveForTests(false)
    expect(await refusal(sparkListGrantedToMe('primary'))).toEqual(new AllowanceNotReady('off'))
    expect(main.listTokenAllowances).not.toHaveBeenCalled()
  })
})

describe('preparing a charge', () => {
  it('asks the main connection for one receiver of the amount, left unset to pay this wallet', async () => {
    let inFlight = false
    main.preparePullPayment.mockImplementationOnce(async (request: unknown) => {
      inFlight = sparkSpendInFlight()
      return pullPrepared(request)
    })
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(main.preparePullPayment.mock.calls).toEqual([
      [
        {
          payerAddress: PAYER,
          tokenIdentifier: ALLOWANCE_TOKEN.identifier,
          receivers: [{ amount: TEN, receiverAddress: undefined }],
        },
      ],
    ])
    // Inside sending(), so a reconnect nobody asked for waits for it.
    expect(inFlight).toBe(true)
    expect(prepared.amount).toBe(TEN)
    expect(prepared.payerAddress).toBe(PAYER)
    expect(account.builders).toHaveLength(0)
    expect(main.pullPayment).not.toHaveBeenCalled()
    // A prepare writes nothing: the record is the charge's.
    expect(await RNFS.exists(pullPath('primary'))).toBe(false)
  })

  it.each([
    ['another payer', (r: PreparedPull) => ({ ...r, payerAddress: OTHER_PAYER })],
    ['another token', (r: PreparedPull) => ({ ...r, tokenIdentifier: 'btkn1other' })],
    ['another amount', (r: PreparedPull) => ({ ...r, amount: TEN + 1n })],
    [
      'a receiver of another amount',
      (r: PreparedPull) => ({ ...r, receivers: [{ ...r.receivers[0], amount: TEN + 1n }] }),
    ],
    ['a second receiver', (r: PreparedPull) => ({ ...r, receivers: [...r.receivers, r.receivers[0]] })],
    ['no receiver', (r: PreparedPull) => ({ ...r, receivers: [] })],
  ])('refuses an answer that names %s, and it can never be sent', async (_label, alter) => {
    let answered: PreparedPull | undefined
    main.preparePullPayment.mockImplementationOnce(async (request: unknown) => {
      answered = alter(pullPrepared(request))
      return answered
    })
    expect(await refusal(sparkPrepareCharge('primary', chargeable(), TEN))).toEqual(
      new Error('spark charge answered another pull'),
    )
    expect(await refusal(sparkCharge('primary', answered!))).toBeInstanceOf(ChargeNotPrepared)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await RNFS.exists(pullPath('primary'))).toBe(false)
  })

  it('takes an answer that spells the payer another way', async () => {
    main.preparePullPayment.mockImplementationOnce(async (request: unknown) => ({
      ...pullPrepared(request),
      payerAddress: PAYER.toUpperCase(),
    }))
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'received' })
  })

  it('refuses a payer and token whose last charge may still land, in any spelling of the payer', async () => {
    await inDoubt('primary', PAYER)
    for (const ownerAddress of [PAYER, PAYER.toUpperCase()]) {
      const refused = await refusal(
        sparkPrepareCharge('primary', chargeable({ ownerAddress }), TEN),
      )
      expect(refused).toBeInstanceOf(ChargeInDoubt)
      expect((refused as ChargeInDoubt).reason).toBe('pair')
    }
    expect(main.preparePullPayment).not.toHaveBeenCalled()
  })

  it('prepares for another payer, and for a pair in doubt in another wallet', async () => {
    await inDoubt('primary', OTHER_PAYER)
    await inDoubt('second', PAYER)
    await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(main.preparePullPayment).toHaveBeenCalledTimes(1)
  })

  it('refuses every pair while the record cannot be read, and leaves it where it is', async () => {
    const torn = '{"version":1,"walletId":"primary","records":[{"wr'
    await RNFS.writeFile(pullPath('primary'), torn, 'utf8')
    for (const ownerAddress of [PAYER, OTHER_PAYER]) {
      const refused = await refusal(
        sparkPrepareCharge('primary', chargeable({ ownerAddress }), TEN),
      )
      expect((refused as ChargeInDoubt).reason).toBe('torn')
    }
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    expect(await RNFS.readFile(pullPath('primary'), 'utf8')).toBe(torn)
  })

  it('refuses when the platform refuses the read, and sets nothing aside', async () => {
    await inDoubt('primary', OTHER_PAYER)
    const real = RNFS.readFile
    const cause = new Error('EACCES')
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, encoding?: string) =>
        path.includes('pull-in-doubt-') ? Promise.reject(cause) : real(path, encoding),
      )
    const refused = await refusal(sparkPrepareCharge('primary', chargeable(), TEN))
    expect(refused).toBeInstanceOf(ChargeInDoubt)
    expect((refused as ChargeInDoubt).reason).toBe('unread')
    expect((refused as ChargeInDoubt).underlying).toBe(cause)
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    jest.restoreAllMocks()
    expect(await RNFS.exists(`${pullPath('primary')}.unreadable`)).toBe(false)
    expect((await readPullInDoubt('primary')).kind).toBe('read')
  })

  it.each([
    ['zero', 0n],
    ['below zero', -1n],
  ])('refuses an amount of %s before the SDK', async (_label, amount) => {
    expect(await refusal(sparkPrepareCharge('primary', chargeable(), amount))).toEqual(
      new AllowanceRefused('allowance.form.err.zero'),
    )
    expect(main.preparePullPayment).not.toHaveBeenCalled()
  })

  it('refuses an allowance in another token before the SDK', async () => {
    expect(
      await refusal(
        sparkPrepareCharge('primary', chargeable({ tokenIdentifier: 'btkn1other' }), TEN),
      ),
    ).toEqual(new AllowanceRefused('allowance.charge.invalid'))
    expect(main.preparePullPayment).not.toHaveBeenCalled()
  })

  it('asks nothing while the switch is off', async () => {
    __setAllowancesLiveForTests(false)
    expect(await refusal(sparkPrepareCharge('primary', chargeable(), TEN))).toEqual(
      new AllowanceNotReady('off'),
    )
    expect(main.preparePullPayment).not.toHaveBeenCalled()
  })

  it("rejects with the SDK's own refusal and writes nothing", async () => {
    const sdkRefusal = Object.assign(new Error('allowance spent'), { tag: 'Generic' })
    main.preparePullPayment.mockRejectedValueOnce(sdkRefusal)
    expect(await refusal(sparkPrepareCharge('primary', chargeable(), TEN))).toBe(sdkRefusal)
    expect(await RNFS.exists(pullPath('primary'))).toBe(false)
  })

  it('discards an answer that arrives after the connection went', async () => {
    main.preparePullPayment.mockImplementationOnce(async (request: unknown) => {
      await disconnectSpark()
      return pullPrepared(request)
    })
    expect(await refusal(sparkPrepareCharge('primary', chargeable(), TEN))).toBeInstanceOf(
      SparkConnectSuperseded,
    )
  })
})

describe('a charge (I10)', () => {
  it('writes the record before the call, sends it as stored and clears it once received', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    let onDisk: unknown[] = []
    let inFlight = false
    main.pullPayment.mockImplementationOnce(async () => {
      onDisk = await records()
      inFlight = sparkSpendInFlight()
      return COMPLETED
    })
    expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'received' })
    expect(onDisk).toEqual([expect.objectContaining({ walletId: 'primary', response: prepared })])
    const [[{ prepareResponse }]] = main.pullPayment.mock.calls
    expect(prepareResponse).toEqual(prepared)
    expect(bytesOf(prepareResponse.pullContext)).toEqual([1, 0, 254, 255, 0])
    // Inside sending(), so a reconnect nobody asked for waits for it.
    expect(inFlight).toBe(true)
    expect(account.builders).toHaveLength(0)
    expect(await records()).toEqual([])
  })

  it('sends nothing when the record cannot be written', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const real = RNFS.writeFile
    jest
      .spyOn(RNFS, 'writeFile')
      .mockImplementation((path: string, content: string, encoding?: string) =>
        path.includes('pull-in-doubt-')
          ? Promise.reject(new Error('ENOSPC'))
          : real(path, content, encoding),
      )
    expect(await refusal(sparkCharge('primary', prepared))).toEqual(new Error('ENOSPC'))
    expect(main.pullPayment).not.toHaveBeenCalled()
    jest.restoreAllMocks()
    expect(await records()).toEqual([])
  })

  it('refuses as not connected when the connection goes after the record is written, and clears it', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const real = RNFS.writeFile
    jest.spyOn(RNFS, 'writeFile').mockImplementation(async (path: string, content: string, encoding?: string) => {
      await real(path, content, encoding)
      if (path.includes('pull-in-doubt-')) {
        await disconnectSpark()
      }
    })
    const refused = await refusal(sparkCharge('primary', prepared))
    jest.restoreAllMocks()
    expect(refused).toBeInstanceOf(WalletNotConnected)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await records()).toEqual([])
    // Nothing reached the operator, so the screen says the prepare failed and never blames the record.
    expect(chargeVerdict({ rejected: refused, record: 'absent' })).toEqual(
      expect.objectContaining({ kind: 'say', key: 'allowance.charge.prepareFailed' }),
    )
  })

  it('sends nothing for a pair whose last charge may still land', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    await inDoubt('primary', PAYER)
    const refused = await refusal(sparkCharge('primary', prepared))
    expect((refused as ChargeInDoubt).reason).toBe('pair')
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await records()).toHaveLength(1)
  })

  it('sends only an answer prepared here for this wallet', async () => {
    const made = pullPrepared({ payerAddress: PAYER, tokenIdentifier: ALLOWANCE_TOKEN.identifier, receivers: [{ amount: TEN }] })
    expect(await refusal(sparkCharge('primary', made))).toBeInstanceOf(ChargeNotPrepared)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await RNFS.exists(pullPath('primary'))).toBe(false)
  })

  it.each([
    ['a stale prepare', { error: allowanceError(ALLOWANCE_REASON.PreparedPullStale) }, { kind: 'notCharged' }, 0],
    ['a stale prepare refused as too old', { error: allowanceError(ALLOWANCE_REASON.PreparedPullStale, TOO_OLD) }, { kind: 'notCharged' }, 0],
    ['a revoked grant', { error: allowanceError(ALLOWANCE_REASON.Revoked) }, { kind: 'refused', key: 'allowance.charge.invalid' }, 0],
    ['a grant over its total', { error: allowanceError(ALLOWANCE_REASON.OverTotalLimit) }, { kind: 'checking', reasonKey: 'allowance.charge.overTotal' }, 1],
    ['no answer', { error: new Error('connection reset') }, { kind: 'checking' }, 1],
    ['Pending', { status: PaymentStatus.Pending }, { kind: 'checking' }, 1],
    ['Failed', { status: PaymentStatus.Failed }, { kind: 'checking' }, 1],
  ])('after %s answers its outcome and keeps the record only while it is open', async (_label, answer, outcome, kept) => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    if ('error' in answer) {
      main.pullPayment.mockRejectedValueOnce(answer.error)
    } else {
      main.pullPayment.mockResolvedValueOnce({ ...COMPLETED, status: answer.status })
    }
    expect(await sparkCharge('primary', prepared)).toEqual(outcome)
    expect(await records()).toHaveLength(kept)
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
  })

  it('discards an answer that arrives after the connection went, and keeps the record', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    main.pullPayment.mockImplementationOnce(async () => {
      await disconnectSpark()
      return COMPLETED
    })
    expect(await refusal(sparkCharge('primary', prepared))).toBeInstanceOf(SparkConnectSuperseded)
    expect(await records()).toHaveLength(1)
  })

  it('sends nothing while the switch is off', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    __setAllowancesLiveForTests(false)
    expect(await refusal(sparkCharge('primary', prepared))).toEqual(new AllowanceNotReady('off'))
    expect(await refusal(sparkResumeCharge('primary'))).toEqual(new AllowanceNotReady('off'))
    expect(main.pullPayment).not.toHaveBeenCalled()
  })
})

describe('the resume (I10)', () => {
  // The record is on disk, so a new process, fresh modules over the same files and SDK, resumes it.
  it('after a restart sends the stored response byte for byte and prepares nothing again', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    main.pullPayment.mockRejectedValueOnce(new Error('connection reset'))
    expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'checking' })
    const [[first]] = main.pullPayment.mock.calls
    await disconnectSpark()
    jest.clearAllMocks()

    await jest.isolateModulesAsync(async () => {
      jest.doMock('react-native-fs', () => ({ __esModule: true, default: RNFS }))
      jest.doMock('@breeztech/breez-sdk-spark-react-native', () => bindingModule)
      const fresh = require('../src/wallet/spark') as typeof import('../src/wallet/spark')
      ;(require('../src/wallet/allowance') as typeof import('../src/wallet/allowance')).__setAllowancesLiveForTests(true)
      await fresh.connectActiveSpark()
      const [listener] = main.addEventListener.mock.calls.at(-1) as [
        { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> },
      ]
      await listener.onEvent({ tag: SdkEvent_Tags.Synced })
      try {
        const resumed = await fresh.sparkResumeCharge('primary')
        expect(resumed).toEqual({
          kind: 'read',
          charges: [{ record: expect.objectContaining({ response: prepared }), outcome: { kind: 'received' } }],
        })
      } finally {
        await fresh.disconnectSpark()
      }
    })
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    const [[again]] = main.pullPayment.mock.calls
    expect(again).toEqual(first)
    expect(bytesOf(again.prepareResponse.pullContext)).toEqual(bytesOf(prepared.pullContext))
    expect(await records()).toEqual([])
  })

  it('answers an empty list and calls nothing when no charge is in doubt', async () => {
    expect(await sparkResumeCharge('primary')).toEqual({ kind: 'read', charges: [] })
    expect(main.pullPayment).not.toHaveBeenCalled()
  })

  it.each(
    Object.entries(ALLOWANCE_REASON).filter(([name]) => name !== 'PreparedPullStale'),
  )('keeps the record on a resume refused with %s, which proves nothing of the first call', async (_name, reason) => {
    await inDoubt('primary', PAYER)
    main.pullPayment.mockRejectedValueOnce(allowanceError(reason))
    const resumed = await sparkResumeCharge('primary')
    expect(resumed).toEqual({ kind: 'read', charges: [{ record: expect.anything(), outcome: { kind: 'checking' } }] })
    expect(await records()).toHaveLength(1)
  })

  it('clears a record only PreparedPullStale proves was never charged, and keeps the others', async () => {
    await inDoubt('primary', PAYER)
    await inDoubt('primary', OTHER_PAYER)
    main.pullPayment
      .mockRejectedValueOnce(allowanceError(ALLOWANCE_REASON.PreparedPullStale))
      .mockRejectedValueOnce(new Error('connection reset'))
    const resumed = await sparkResumeCharge('primary')
    expect(resumed).toEqual({
      kind: 'read',
      charges: [
        { record: expect.anything(), outcome: { kind: 'notCharged' } },
        { record: expect.anything(), outcome: { kind: 'checking' } },
      ],
    })
    expect(main.pullPayment).toHaveBeenCalledTimes(2)
    expect((await records()).map(record => record.response.payerAddress)).toEqual([OTHER_PAYER])
  })

  it('clears a record resent past its window, which the operator refuses as too old', async () => {
    await inDoubt('primary', PAYER)
    main.pullPayment.mockRejectedValueOnce(allowanceError(ALLOWANCE_REASON.PreparedPullStale, TOO_OLD))
    const resumed = await sparkResumeCharge('primary')
    expect(resumed).toEqual({
      kind: 'read',
      charges: [{ record: expect.anything(), outcome: { kind: 'notCharged' } }],
    })
    expect(await records()).toEqual([])
  })

  it('answers torn and calls nothing on a record that cannot be read, until it is set aside', async () => {
    const torn = '{"version":1,"walletId":"primary","records":[{"wr'
    await RNFS.writeFile(pullPath('primary'), torn, 'utf8')
    expect(await sparkResumeCharge('primary')).toEqual({ kind: 'torn' })
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await sparkStartChargeOver('primary', 'torn')).toBe(true)
    expect(await RNFS.readFile(`${pullPath('primary')}.unreadable`, 'utf8')).toBe(torn)
    expect(await sparkResumeCharge('primary')).toEqual({ kind: 'read', charges: [] })
  })

  it('refuses when the platform refuses the read, and sets nothing aside', async () => {
    await inDoubt('primary', PAYER)
    const real = RNFS.readFile
    const cause = new Error('EACCES')
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, encoding?: string) =>
        path.includes('pull-in-doubt-') ? Promise.reject(cause) : real(path, encoding),
      )
    const refused = await refusal(sparkResumeCharge('primary'))
    expect((refused as ChargeInDoubt).reason).toBe('unread')
    expect((refused as ChargeInDoubt).underlying).toBe(cause)
    expect(await sparkStartChargeOver('primary', 'torn').catch(() => 'rejected')).toBe('rejected')
    expect(main.pullPayment).not.toHaveBeenCalled()
    jest.restoreAllMocks()
    expect(await records()).toHaveLength(1)
  })
})

describe('one pull call per wallet (I14)', () => {
  it('two charges and a resume at the same instant send one call and read one outcome', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const release = heldPull()
    const calls = [
      sparkCharge('primary', prepared),
      sparkCharge('primary', prepared),
      sparkResumeCharge('primary'),
    ]
    await settle()
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
    release()
    const [one, two, resumed] = await Promise.all(calls)
    expect(one).toEqual({ kind: 'received' })
    expect(two).toEqual({ kind: 'received' })
    expect(resumed).toEqual({
      kind: 'read',
      charges: [{ record: expect.objectContaining({ response: prepared }), outcome: { kind: 'received' } }],
    })
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
    expect(await records()).toEqual([])
  })

  it('refuses a charge of another answer while one is under way, and writes nothing for it', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const other = await sparkPrepareCharge('primary', chargeable({ ownerAddress: OTHER_PAYER }), TEN)
    const release = heldPull()
    const first = sparkCharge('primary', prepared)
    const refused = await refusal(sparkCharge('primary', other))
    expect((refused as ChargeInDoubt).reason).toBe('busy')
    release()
    await first
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
    expect(await records()).toEqual([])
  })

  it('refuses a charge and starting over while a resume is under way', async () => {
    await inDoubt('primary', OTHER_PAYER)
    const [record] = await records()
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const release = heldPull({ ...COMPLETED, status: PaymentStatus.Pending })
    const resume = sparkResumeCharge('primary')
    await settle()
    expect((await refusal(sparkCharge('primary', prepared)) as ChargeInDoubt).reason).toBe('busy')
    expect(await sparkStartChargeOver('primary', record)).toBe(false)
    release()
    await resume
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
    expect(await records()).toEqual([record])
  })

  it('sends an answer once, so a charge of it after its call answered is refused', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'received' })
    expect(await refusal(sparkCharge('primary', prepared))).toBeInstanceOf(ChargeNotPrepared)
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
    expect(await records()).toEqual([])
  })

  it('keeps an answer refused before its send for the next tap', async () => {
    await inDoubt('primary', OTHER_PAYER)
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    const release = heldPull({ ...COMPLETED, status: PaymentStatus.Pending })
    const resume = sparkResumeCharge('primary')
    await settle()
    expect((await refusal(sparkCharge('primary', prepared)) as ChargeInDoubt).reason).toBe('busy')
    release()
    await resume
    expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'received' })
  })

  it('lets the next charge go once the call before it answered', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    await sparkCharge('primary', prepared)
    const next = await sparkPrepareCharge('primary', chargeable({ ownerAddress: OTHER_PAYER }), TEN)
    expect(await sparkCharge('primary', next)).toEqual({ kind: 'received' })
    expect(main.pullPayment).toHaveBeenCalledTimes(2)
  })
})

describe('another wallet (I22)', () => {
  it('refuses a wallet switched to without reconnecting before the SDK, and the connected one still passes', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    await inDoubt('second', OTHER_PAYER)
    const [record] = await records('second')
    const before = await RNFS.readFile(pullPath('second'), 'utf8')
    await switchWalletWithoutReconnecting('second')
    jest.clearAllMocks()
    expect(await refusal(sparkListGrantedToMe('second'))).toBeInstanceOf(WalletNotConnected)
    expect(await refusal(sparkPrepareCharge('second', chargeable(), TEN))).toBeInstanceOf(
      WalletNotConnected,
    )
    expect(await refusal(sparkCharge('second', prepared))).toBeInstanceOf(WalletNotConnected)
    expect(await refusal(sparkResumeCharge('second'))).toBeInstanceOf(WalletNotConnected)
    expect(await refusal(sparkStartChargeOver('second', record))).toBeInstanceOf(WalletNotConnected)
    expect(await refusal(sparkStartChargeOver('second', 'torn'))).toBeInstanceOf(WalletNotConnected)
    expect(main.listTokenAllowances).not.toHaveBeenCalled()
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(account.builders).toHaveLength(0)
    expect(await RNFS.readFile(pullPath('second'), 'utf8')).toBe(before)

    await sparkListGrantedToMe('primary')
    const again = await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(await sparkCharge('primary', again)).toEqual({ kind: 'received' })
    expect(await sparkResumeCharge('primary')).toEqual({ kind: 'read', charges: [] })
    expect(main.listTokenAllowances).toHaveBeenCalledTimes(1)
    expect(main.preparePullPayment).toHaveBeenCalledTimes(1)
    expect(main.pullPayment).toHaveBeenCalledTimes(1)
  })

  it('sends no answer prepared for another wallet', async () => {
    const prepared = await sparkPrepareCharge('primary', chargeable(), TEN)
    await disconnectSpark()
    await connectMain('second')
    expect(await refusal(sparkCharge('second', prepared))).toBeInstanceOf(ChargeNotPrepared)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await RNFS.exists(pullPath('second'))).toBe(false)
  })
})
