import RNFS from 'react-native-fs'
import * as bindingModule from '@breeztech/breez-sdk-spark-react-native'
import {
  TokenAllowanceLimit,
  TokenAllowanceRole,
  TokenAllowanceStatus,
} from '@breeztech/breez-sdk-spark-react-native'
import {
  SparkConnectSuperseded,
  disconnectSpark,
  sparkListGrantedToMe,
  sparkPrepareCharge,
  sparkSpendInFlight,
} from '../src/wallet/spark'
import { switchWalletWithoutReconnecting } from '../src/wallet/wallet'
import { getActiveWalletId, setActiveWallet } from '../src/wallet/walletRegistry'
import {
  ALLOWANCE_TOKEN,
  __setAllowancesLiveForTests,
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
  WalletNotConnected,
} from '../src/wallet/errors'
import { installKeychainStore } from './support/keychainStore'
import {
  EXPIRY,
  MAIN_ADDRESS,
  account,
  addressOf,
  main,
  refusal,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// The charging side of authorized charges: the wallet lists what other wallets granted its main
// address, and prepares a charge on one, both on the live connection and never on account 2. A prepare
// refuses a payer and token whose last charge may still land, and every pair when the record cannot be
// read (I14), and refuses another wallet before the SDK (I22). A prepare writes nothing; the record is
// written by the charge that sends it.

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
  const { ticket } = await notePullInFlight(walletId, response)
  endPull(ticket)
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  // clearAllMocks keeps an implementation a case set, so each case starts from the SDK's own answers.
  main.listTokenAllowances.mockImplementation(async () => ({ allowances: [] }))
  main.preparePullPayment.mockImplementation(async (request: unknown) => pullPrepared(request))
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
      allowances: [chargeable()],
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

describe('another wallet (I22)', () => {
  it('refuses a wallet switched to without reconnecting before the SDK, and the connected one still passes', async () => {
    await switchWalletWithoutReconnecting('second')
    jest.clearAllMocks()
    expect(await refusal(sparkListGrantedToMe('second'))).toBeInstanceOf(WalletNotConnected)
    expect(await refusal(sparkPrepareCharge('second', chargeable(), TEN))).toBeInstanceOf(
      WalletNotConnected,
    )
    expect(main.listTokenAllowances).not.toHaveBeenCalled()
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    expect(account.builders).toHaveLength(0)
    expect(await RNFS.exists(pullPath('second'))).toBe(false)

    await sparkListGrantedToMe('primary')
    await sparkPrepareCharge('primary', chargeable(), TEN)
    expect(main.listTokenAllowances).toHaveBeenCalledTimes(1)
    expect(main.preparePullPayment).toHaveBeenCalledTimes(1)
  })
})
