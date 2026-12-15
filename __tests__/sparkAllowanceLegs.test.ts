import RNFS from 'react-native-fs'
import {
  AllowanceTransferBusy,
  SparkConnectSuperseded,
  disconnectSpark,
  sparkAddToAllowance,
  sparkChargeAddress,
  sparkMoveFromAllowance,
  sparkStreetCheckAllowance,
  sparkStreetSent,
} from '../src/wallet/spark'
import { __setAllowancesLiveForTests } from '../src/wallet/allowance'
import { switchWalletWithoutReconnecting } from '../src/wallet/wallet'
import { getActiveWalletId, setActiveWallet } from '../src/wallet/walletRegistry'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  AllowanceRefused,
  AllowanceTransferUnknown,
  WalletNotConnected,
} from '../src/wallet/errors'
import { USDB } from '../src/wallet/tokens'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import { planOf } from './support/exitFixtures'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import {
  ACCOUNT2_ADDRESS,
  ID1,
  ID2,
  MAIN_ADDRESS,
  account,
  addressOf,
  builtInstances,
  connectMain,
  draftOf,
  main,
  mainPreparesTransfers,
  refusal,
  startAllowances,
  stopAllowances,
  transferPrepared,
} from './support/allowanceFixtures'

// Add moves the wallet's USDB to its own account 2, and Move brings it back. Neither takes a
// destination: each pays the other account's address only when it carries the key the words derive for
// it (I16). Each refuses another wallet before the SDK (I22), and the Add refuses an account 2 whose
// private mode it cannot turn off (I20). An Add stays the wallet's money, so the street protection
// leaves it out of the 24 h sum, but only through the legs file the Add writes once its send answered,
// and anything short of that file counts it (I23).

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
jest.mock('../src/wallet/biometrics', () => ({
  isBiometricUnlockEnabled: jest.fn(async () => true),
  unlockWithBiometrics: jest.fn(async () => true),
}))

const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
// 1 BTC = 100 000 USD; USDB is valued at a dollar per million base units.
const RATES = { rates: [{ coin: 'USD', value: 100_000 }] }
const EIGHTY = 80_000_000n
const NINETY = 90_000_000n

const legsPath = (walletId: string) => `${RNFS.DocumentDirectoryPath}/allowance-legs-${walletId}.json`

// A USDB send as listPayments and sendPayment answer it.
const tokenSend = (id: string, txHash: string, amount: bigint, status = 0) => ({
  id,
  paymentType: 0,
  status,
  amount,
  fees: 0n,
  timestamp: BigInt(Math.floor(Date.now() / 1000)),
  method: 2,
  details: { tag: 'Token', inner: { metadata: { identifier: USDB.identifier }, txHash, conversionInfo: undefined } },
})

let store: KeychainStore
// The main account's sends as its store lists them.
let history: unknown[]

beforeEach(async () => {
  store = installKeychainStore()
  await startAllowances()
  store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 100 } }))
  history = []
  main.listFiatRates.mockResolvedValue(RATES)
  main.listPayments.mockImplementation(async () => ({ payments: history }))
  mainPreparesTransfers()
  main.sendPayment.mockImplementation(async () => {
    const payment = tokenSend('add_1', 'tx_add_1', EIGHTY)
    history.push(payment)
    return { payment }
  })
  jest.mocked(setActiveWallet).mockImplementation(async (id: string) => {
    jest.mocked(getActiveWalletId).mockResolvedValue(id)
  })
})

afterEach(async () => {
  jest.restoreAllMocks()
  await stopAllowances()
})

const accountSends = () => builtInstances().flatMap(instance => instance.sendPayment.mock.calls)
const accountPrepares = () => builtInstances().flatMap(instance => instance.prepareSendPayment.mock.calls)
const preparedInput = (call: unknown[]) =>
  (call[0] as { paymentRequest: { fields: { input: string } } }).paymentRequest.fields.input

describe('Add (I16)', () => {
  it('pays account 2 its own proven address, and neither asks the protection nor notes it', async () => {
    expect(await sparkAddToAllowance('primary', EIGHTY)).toBe('complete')
    expect(main.prepareSendPayment).toHaveBeenCalledTimes(1)
    const [request] = main.prepareSendPayment.mock.calls[0] as [{ amount: bigint; tokenIdentifier: string }]
    expect(preparedInput(main.prepareSendPayment.mock.calls[0])).toBe(ACCOUNT2_ADDRESS)
    expect(request.amount).toBe(EIGHTY)
    expect(request.tokenIdentifier).toBe(USDB.identifier)
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
    expect((main.sendPayment.mock.calls[0][0] as { idempotencyKey: unknown }).idempotencyKey).toBeUndefined()
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('refuses an account 2 that answers the main account’s address', async () => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: MAIN_ADDRESS, fee: 0n })
    }
    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceIdentityMismatch)
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it('refuses an account 2 address that carries more than its key', async () => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: addressOf(ID2, [0x12, 0x00]), fee: 0n })
    }
    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceIdentityMismatch)
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it.each([
    ['another address', (r: Record<string, unknown>) => ({ ...r, paymentRequest: { fields: { input: MAIN_ADDRESS } } })],
    ['another amount', (r: Record<string, unknown>) => ({ ...r, amount: NINETY })],
    ['another token', (r: Record<string, unknown>) => ({ ...r, tokenIdentifier: 'btkn1other' })],
  ])('signs nothing the SDK prepared for %s', async (_label, change) => {
    main.prepareSendPayment.mockImplementationOnce(async (request: Record<string, unknown>) =>
      transferPrepared(change(request)),
    )
    await expect(sparkAddToAllowance('primary', EIGHTY)).rejects.toThrow('allowance transfer prepared another payment')
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it('signs nothing the SDK prepared as a conversion', async () => {
    main.prepareSendPayment.mockImplementationOnce(async (request: unknown) => ({
      ...(transferPrepared(request) as object),
      conversionEstimate: { amountIn: 1n },
    }))
    await expect(sparkAddToAllowance('primary', EIGHTY)).rejects.toThrow('allowance transfer prepared another payment')
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it.each([[0n], [-1n]])('refuses %s before anything is asked', async units => {
    expect(await refusal(sparkAddToAllowance('primary', units))).toEqual(new AllowanceRefused('allowance.form.err.zero'))
    expect(account.builders).toHaveLength(0)
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
  })
})

describe('Move (I16)', () => {
  it('pays the main account its own proven address, signed on account 2', async () => {
    expect(await sparkMoveFromAllowance('primary', EIGHTY)).toBe('complete')
    expect(accountPrepares()).toHaveLength(1)
    expect(preparedInput(accountPrepares()[0])).toBe(MAIN_ADDRESS)
    expect((accountPrepares()[0][0] as { amount: bigint }).amount).toBe(EIGHTY)
    expect(accountSends()).toHaveLength(1)
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
    expect(main.sendPayment).not.toHaveBeenCalled()
    // Nothing left the main account, so nothing is noted or recorded.
    expect(store.entries.has(LEDGER)).toBe(false)
    expect(await RNFS.exists(legsPath('primary'))).toBe(false)
  })

  it('refuses a main account that answers account 2’s address', async () => {
    main.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
    expect(await refusal(sparkMoveFromAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceIdentityMismatch)
    expect(accountPrepares()).toHaveLength(0)
    expect(accountSends()).toHaveLength(0)
  })

  it('signs nothing account 2 prepared for another address', async () => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance.prepareSendPayment.mockImplementationOnce(async (request: Record<string, unknown>) =>
        transferPrepared({ ...request, paymentRequest: { fields: { input: addressOf(ID1, [0x12, 0x00]) } } }),
      )
    }
    await expect(sparkMoveFromAllowance('primary', EIGHTY)).rejects.toThrow('allowance transfer prepared another payment')
    expect(accountSends()).toHaveLength(0)
  })

  it('says a send that did not answer is unknown, never failed', async () => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance.sendPayment.mockRejectedValue(new Error('timeout'))
    }
    const refused = await refusal(sparkMoveFromAllowance('primary', EIGHTY))
    expect(refused).toBeInstanceOf(AllowanceTransferUnknown)
    expect((refused as AllowanceTransferUnknown).leg).toBe('move')
    expect(accountSends()).toHaveLength(1)
  })
})

describe('another wallet (I22)', () => {
  it('refuses both legs for a wallet switched to without reconnecting, before the SDK', async () => {
    await switchWalletWithoutReconnecting('second')
    jest.clearAllMocks()
    for (const leg of [sparkAddToAllowance, sparkMoveFromAllowance]) {
      expect(await refusal(leg('second', EIGHTY))).toBeInstanceOf(WalletNotConnected)
    }
    expect(account.builders).toHaveLength(0)
    expect(main.receivePayment).not.toHaveBeenCalled()
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
    expect(main.sendPayment).not.toHaveBeenCalled()
    expect(await RNFS.exists(legsPath('second'))).toBe(false)
    expect(await RNFS.exists(legsPath('primary'))).toBe(false)
  })

  // The exit hold is read before account 2 opens, so only the first check tells this wallet is not the
  // connected one before the hold of another wallet's exit answers for it.
  it('refuses both legs as not connected for such a wallet whose exit is alive', async () => {
    __setEmergencyExitLiveForTests(true)
    try {
      await saveExitPlan(planOf({ walletId: 'second' }))
      await switchWalletWithoutReconnecting('second')
      jest.clearAllMocks()
      for (const leg of [sparkAddToAllowance, sparkMoveFromAllowance]) {
        expect(await refusal(leg('second', EIGHTY))).toBeInstanceOf(WalletNotConnected)
      }
      expect(account.builders).toHaveLength(0)
      expect(main.sendPayment).not.toHaveBeenCalled()
    } finally {
      await forgetExitPlan('second')
      __setEmergencyExitLiveForTests(null)
    }
  })

  it('shows no address to charge into for a wallet switched to without reconnecting', async () => {
    await switchWalletWithoutReconnecting('second')
    jest.clearAllMocks()
    expect(await refusal(sparkChargeAddress('second'))).toBeInstanceOf(WalletNotConnected)
    expect(main.receivePayment).not.toHaveBeenCalled()
  })
})

// The address payers grant allowances to is the main account's, read on the main connection (D-a).
describe('the address to charge into', () => {
  it('is the main account’s Spark address, and opens no account 2', async () => {
    expect(await sparkChargeAddress('primary')).toBe(MAIN_ADDRESS)
    expect(main.receivePayment).toHaveBeenCalledTimes(1)
    expect(account.builders).toHaveLength(0)
  })

  it('is refused with the switch off, before the SDK', async () => {
    __setAllowancesLiveForTests(false)
    expect(await refusal(sparkChargeAddress('primary'))).toEqual(new AllowanceNotReady('off'))
    expect(main.receivePayment).not.toHaveBeenCalled()
  })

  // An answer read on a connection replaced meanwhile may be another wallet's address.
  it('drops an answer from a connection replaced meanwhile', async () => {
    main.receivePayment.mockImplementationOnce(async () => {
      await disconnectSpark()
      return { paymentRequest: MAIN_ADDRESS, fee: 0n }
    })
    expect(await refusal(sparkChargeAddress('primary'))).toBeInstanceOf(SparkConnectSuperseded)
  })

  it('drops an answer that comes once another wallet is connected', async () => {
    main.receivePayment.mockImplementationOnce(async () => {
      await connectMain('second')
      return { paymentRequest: MAIN_ADDRESS, fee: 0n }
    })
    expect(await refusal(sparkChargeAddress('primary'))).toBeInstanceOf(WalletNotConnected)
  })
})

describe('private mode on account 2 (I20)', () => {
  it.each([
    ['read', 'getUserSettings'],
    ['turned off', 'updateUserSettings'],
  ] as const)('refuses an Add when it cannot be %s', async (_label, method) => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance[method].mockRejectedValue(new Error('offline'))
    }
    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toEqual(new AllowanceNotReady('settings'))
    expect(main.receivePayment).not.toHaveBeenCalled()
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
    expect(main.sendPayment).not.toHaveBeenCalled()
  })
})

describe('the street sum (I23)', () => {
  // A 90 USDB authorization asks the biometric only when the 80 already sent counts.
  const asks = async () => (await sparkStreetCheckAllowance('primary', draftOf({ maxTotal: NINETY }))).ask

  it('leaves a recorded Add out of the sum', async () => {
    await sparkAddToAllowance('primary', EIGHTY)
    expect(history).toHaveLength(1)
    expect(await sparkStreetSent()).toBe(0)
    expect(await asks()).toBe(false)
  })

  it('records the Add only once its send answered', async () => {
    main.sendPayment.mockImplementationOnce(async () => {
      expect(await RNFS.exists(legsPath('primary'))).toBe(false)
      return { payment: tokenSend('add_1', 'tx_add_1', EIGHTY) }
    })
    await sparkAddToAllowance('primary', EIGHTY)
    expect(await RNFS.exists(legsPath('primary'))).toBe(true)
  })

  it('counts an Add with no file', async () => {
    history.push(tokenSend('add_1', 'tx_add_1', EIGHTY))
    expect(await sparkStreetSent()).toBe(80)
    expect(await asks()).toBe(true)
  })

  it.each([
    ['of another version', (text: string) => text.replace('"version":1', '"version":2')],
    ['torn', (text: string) => text.slice(0, text.length - 7)],
    ['for another wallet', (text: string) => text.replace('"walletId":"primary"', '"walletId":"second"')],
  ])('counts an Add whose file is %s', async (_label, spoil) => {
    await sparkAddToAllowance('primary', EIGHTY)
    expect(await sparkStreetSent()).toBe(0)
    const text = await RNFS.readFile(legsPath('primary'), 'utf8')
    await RNFS.writeFile(legsPath('primary'), spoil(text), 'utf8')
    expect(await sparkStreetSent()).toBe(80)
    expect(await asks()).toBe(true)
  })

  it('counts an Add whose file the platform refuses to read, and still answers the sum', async () => {
    await sparkAddToAllowance('primary', EIGHTY)
    const real = RNFS.readFile
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, encoding?: string) =>
        path.includes('allowance-legs-') ? Promise.reject(new Error('EACCES')) : real(path, encoding),
      )
    expect(await sparkStreetSent()).toBe(80)
    expect(await asks()).toBe(true)
  })

  it('counts an Add whose record could not be written, and still answers the send', async () => {
    const real = RNFS.writeFile
    jest
      .spyOn(RNFS, 'writeFile')
      .mockImplementation((path: string, text: string, encoding?: string) =>
        path.includes('allowance-legs-') ? Promise.reject(new Error('ENOSPC')) : real(path, text, encoding),
      )
    expect(await sparkAddToAllowance('primary', EIGHTY)).toBe('complete')
    expect(await sparkStreetSent()).toBe(80)
  })

  it('counts an Add whose send did not answer, and records nothing', async () => {
    main.sendPayment.mockImplementationOnce(async () => {
      history.push(tokenSend('add_1', 'tx_add_1', EIGHTY))
      throw new Error('timeout')
    })
    const refused = await refusal(sparkAddToAllowance('primary', EIGHTY))
    expect(refused).toBeInstanceOf(AllowanceTransferUnknown)
    expect((refused as AllowanceTransferUnknown).leg).toBe('add')
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
    expect(await RNFS.exists(legsPath('primary'))).toBe(false)
    expect(await sparkStreetSent()).toBe(80)
  })

  it('leaves out an Add listed under another id with the same transfer', async () => {
    main.sendPayment.mockImplementationOnce(async () => {
      history.push(tokenSend('listed_1', 'tx_add_1', EIGHTY))
      return { payment: tokenSend('add_1', 'tx_add_1', EIGHTY) }
    })
    await sparkAddToAllowance('primary', EIGHTY)
    expect(await sparkStreetSent()).toBe(0)
  })

  it('still counts every other send', async () => {
    await sparkAddToAllowance('primary', EIGHTY)
    history.push(tokenSend('other_1', 'tx_other_1', 30_000_000n))
    expect(await sparkStreetSent()).toBe(30)
  })

  it('drops records older than two days on the next write', async () => {
    const start = Date.now()
    const now = jest.spyOn(Date, 'now').mockReturnValue(start)
    await sparkAddToAllowance('primary', EIGHTY)
    now.mockReturnValue(start + 49 * 60 * 60 * 1000)
    main.sendPayment.mockImplementationOnce(async () => ({ payment: tokenSend('add_2', 'tx_add_2', EIGHTY) }))
    await sparkAddToAllowance('primary', EIGHTY)
    const stored = JSON.parse(await RNFS.readFile(legsPath('primary'), 'utf8')) as { legs: { paymentId: string }[] }
    expect(stored.legs.map(leg => leg.paymentId)).toEqual(['add_2'])
  })

  it('keeps one wallet’s records off another’s sum', async () => {
    await sparkAddToAllowance('primary', EIGHTY)
    await switchWalletWithoutReconnecting('second')
    // The second wallet connected, with the same send in its own list.
    await connectMain('second')
    expect(await sparkStreetSent()).toBe(80)
  })
})

// A token transfer has no idempotency key, so a leg still out holds the next one of the same wallet off,
// from T4 or T6, until its send settles, however long after a screen stopped waiting for it.
describe('one leg at a time per wallet', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>(res => {
      resolve = res
    })
    return { promise, resolve }
  }

  async function until(check: () => boolean): Promise<void> {
    for (let i = 0; i < 50 && !check(); i++) {
      await new Promise(resolve => setImmediate(resolve))
    }
    expect(check()).toBe(true)
  }

  it('refuses an Add and a Move while an Add is out, before anything is asked, and frees the wallet once it settles', async () => {
    const held = deferred<{ payment: ReturnType<typeof tokenSend> }>()
    main.sendPayment.mockImplementationOnce(() => held.promise)
    const first = sparkAddToAllowance('primary', EIGHTY)
    await until(() => main.sendPayment.mock.calls.length === 1)

    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceTransferBusy)
    expect(await refusal(sparkMoveFromAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceTransferBusy)
    expect(main.prepareSendPayment).toHaveBeenCalledTimes(1)
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
    expect(accountPrepares()).toHaveLength(0)

    held.resolve({ payment: tokenSend('add_1', 'tx_add_1', EIGHTY) })
    expect(await first).toBe('complete')
    expect(await sparkMoveFromAllowance('primary', EIGHTY)).toBe('complete')
    expect(accountSends()).toHaveLength(1)
  })

  it('refuses an Add while a Move is out', async () => {
    const held = deferred<unknown>()
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance.sendPayment.mockImplementationOnce(() => held.promise)
    }
    const first = sparkMoveFromAllowance('primary', EIGHTY)
    await until(() => accountSends().length === 1)

    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceTransferBusy)
    expect(main.sendPayment).not.toHaveBeenCalled()

    held.resolve({ payment: tokenSend('move_1', 'tx_move_1', EIGHTY) })
    expect(await first).toBe('complete')
  })

  it('refuses the second of two calls made in the same tick', async () => {
    const first = sparkAddToAllowance('primary', EIGHTY)
    const second = sparkAddToAllowance('primary', EIGHTY)
    expect(await refusal(second)).toBeInstanceOf(AllowanceTransferBusy)
    expect(await first).toBe('complete')
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
  })

  it('frees the wallet after a leg whose send did not answer', async () => {
    main.sendPayment.mockRejectedValueOnce(new Error('timeout'))
    expect(await refusal(sparkAddToAllowance('primary', EIGHTY))).toBeInstanceOf(AllowanceTransferUnknown)
    expect(await sparkAddToAllowance('primary', EIGHTY)).toBe('complete')
  })
})
