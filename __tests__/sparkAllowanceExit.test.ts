import RNFS from 'react-native-fs'
import {
  closeAllowanceAccount,
  SparkConnectSuperseded,
  sparkAddToAllowance,
  sparkCharge,
  sparkChargeAddress,
  sparkCreateAllowance,
  sparkMoveFromAllowance,
  sparkPrepareCharge,
  sparkResumeCharge,
  sparkRevokeAllowance,
} from '../src/wallet/spark'
import { endPull, notePullInFlight, readPullInDoubt } from '../src/wallet/pullInDoubt'
import { ALLOWANCE_TOKEN, type AllowanceView } from '../src/wallet/allowance'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import * as exitHoldModule from '../src/wallet/exitHold'
import { ReceiveHeldByExit, SpendHeldByExit } from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import { installKeychainStore } from './support/keychainStore'
import { planOf } from './support/exitFixtures'
import {
  EXPIRY,
  MAIN_ADDRESS,
  SPENDER,
  account,
  allowanceCalls,
  builtInstances,
  draftOf,
  main,
  mainPreparesTransfers,
  refusal,
  startAllowances,
  stopAllowances,
  transferPrepared,
} from './support/allowanceFixtures'

// While an exit of the wallet is alive, or its plan cannot be read, the wallet grants no authorization:
// with an exit alive the wallet signs nothing that exposes funds and receives nothing into itself (I5),
// and a grant exposes account 2's USDB and reads the wallet's own address. A revoke only takes a right away, so it
// still goes out, and an exit is the moment a payer most wants one. An Add is a spend from the main
// account and a Move a receive into it, so both wait for the exit as well. A charge is a receive into the
// main account, so it is not even prepared; a charge prepared before the exit began sends nothing, and a
// charge in doubt is not resumed and keeps its record until the exit ends.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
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

const STREET_SETTING = 'com.voltz.wallet.street'
const STREET_LEDGER = 'com.voltz.wallet.street.ledger'

// The platform refuses the plan's read, and only that read, until the spy handed back is restored.
function planUnread(): jest.SpyInstance {
  const real = RNFS.readFile
  return jest
    .spyOn(RNFS, 'readFile')
    .mockImplementation((path: string, encoding?: string) =>
      path.includes('exit-plan-') ? Promise.reject(new Error('EACCES')) : real(path, encoding),
    )
}

// An allowance another wallet granted this one, which this one charges.
const grantedToMe: AllowanceView = {
  id: 'a1',
  ownerAddress: SPENDER,
  spenderAddress: MAIN_ADDRESS,
  tokenIdentifier: ALLOWANCE_TOKEN.identifier,
  maxPerPayment: 10_000_000n,
  maxTotal: 50_000_000n,
  spentAmount: 0n,
  expiryTime: EXPIRY,
  status: 'active',
}

const holds = [
  ['alive', 'exit', async () => saveExitPlan(planOf({ walletId: 'primary' }))],
  [
    'unreadable',
    'unread',
    async () => {
      await saveExitPlan(planOf({ walletId: 'primary' }))
      planUnread()
    },
  ],
] as const

let store: ReturnType<typeof installKeychainStore>

beforeEach(async () => {
  store = installKeychainStore()
  __setEmergencyExitLiveForTests(true)
  await startAllowances()
  await forgetExitPlan('primary')
  // The protection on with room for the grant, so a grant that went past the hold would be noted.
  store.entries.set(STREET_SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: 1_000 } }))
  main.listFiatRates.mockResolvedValue({ rates: [{ coin: 'USD', value: 100_000 }] })
  main.listPayments.mockResolvedValue({ payments: [] })
  mainPreparesTransfers()
  main.sendPayment.mockResolvedValue({ payment: { id: 'add_1', status: 0 } })
})

afterEach(async () => {
  jest.restoreAllMocks()
  await forgetExitPlan('primary')
  __setEmergencyExitLiveForTests(null)
  await stopAllowances()
})

describe.each(holds)('with an exit plan %s', (_label, hold, arrange) => {
  it('grants nothing, and opens, reads and writes nothing first', async () => {
    await arrange()
    const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect((refused as SpendHeldByExit).hold).toBe(hold)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    // Account 2 never opened, so its private mode was not written, and the wallet's own address, a
    // receive the exit holds, was not read.
    expect(account.builders).toHaveLength(0)
    expect(main.receivePayment).not.toHaveBeenCalled()
    expect(store.entries.has(STREET_LEDGER)).toBe(false)
  })

  it('grants nothing on an account 2 already open', async () => {
    await sparkRevokeAllowance('primary', 'a0')
    await arrange()
    expect(await refusal(sparkCreateAllowance('primary', draftOf()))).toBeInstanceOf(SpendHeldByExit)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    for (const instance of builtInstances()) {
      expect(instance.updateUserSettings).not.toHaveBeenCalled()
    }
    expect(store.entries.has(STREET_LEDGER)).toBe(false)
  })

  it('adds nothing to account 2, and opens and reads nothing first', async () => {
    await arrange()
    const refused = await refusal(sparkAddToAllowance('primary', 10_000_000n))
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect((refused as SpendHeldByExit).hold).toBe(hold)
    expect(account.builders).toHaveLength(0)
    expect(main.receivePayment).not.toHaveBeenCalled()
    expect(main.prepareSendPayment).not.toHaveBeenCalled()
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it('adds nothing on an account 2 already open, and writes no private mode', async () => {
    await sparkRevokeAllowance('primary', 'a0')
    await arrange()
    expect(await refusal(sparkAddToAllowance('primary', 10_000_000n))).toBeInstanceOf(SpendHeldByExit)
    for (const instance of builtInstances()) {
      expect(instance.updateUserSettings).not.toHaveBeenCalled()
      expect(instance.receivePayment).not.toHaveBeenCalled()
    }
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it('moves nothing back, since the main account receives nothing, and opens and reads nothing first', async () => {
    await arrange()
    const refused = await refusal(sparkMoveFromAllowance('primary', 10_000_000n))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    expect(account.builders).toHaveLength(0)
    expect(main.receivePayment).not.toHaveBeenCalled()
  })

  it('moves nothing back on an account 2 already open', async () => {
    await sparkRevokeAllowance('primary', 'a0')
    await arrange()
    expect(await refusal(sparkMoveFromAllowance('primary', 10_000_000n))).toBeInstanceOf(ReceiveHeldByExit)
    for (const instance of builtInstances()) {
      expect(instance.prepareSendPayment).not.toHaveBeenCalled()
      expect(instance.sendPayment).not.toHaveBeenCalled()
    }
    expect(main.receivePayment).not.toHaveBeenCalled()
  })

  it('prepares no charge, since the main account receives it', async () => {
    await arrange()
    const refused = await refusal(sparkPrepareCharge('primary', grantedToMe, 10_000_000n))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    expect(main.preparePullPayment).not.toHaveBeenCalled()
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(account.builders).toHaveLength(0)
  })

  it('sends no charge prepared before the exit, and leaves no record of it', async () => {
    const prepared = await sparkPrepareCharge('primary', grantedToMe, 10_000_000n)
    await arrange()
    const refused = await refusal(sparkCharge('primary', prepared))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [] })
  })

  it('resumes no charge in doubt, and keeps its record', async () => {
    const prepared = await sparkPrepareCharge('primary', grantedToMe, 10_000_000n)
    const { record, ticket } = await notePullInFlight('primary', prepared, {
      writtenAtSec: Math.floor(Date.now() / 1000),
      writtenBoot: null,
    })
    endPull(ticket)
    await arrange()
    const refused = await refusal(sparkResumeCharge('primary'))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    expect(main.pullPayment).not.toHaveBeenCalled()
    expect(await readPullInDoubt('primary')).toEqual({ kind: 'read', records: [record] })
  })

  // A shown address is a new way to receive into the wallet, so it waits as every other receive does.
  it('shows no address to charge into, and reads none', async () => {
    await arrange()
    const refused = await refusal(sparkChargeAddress('primary'))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    expect(main.receivePayment).not.toHaveBeenCalled()
  })

  it('still revokes', async () => {
    await arrange()
    await sparkRevokeAllowance('primary', 'a1')
    expect(allowanceCalls('revokeTokenAllowance')).toEqual([[{ allowanceId: 'a1' }]])
  })
})

it('grants again once the plan is gone', async () => {
  await saveExitPlan(planOf({ walletId: 'primary' }))
  expect(await refusal(sparkCreateAllowance('primary', draftOf()))).toBeInstanceOf(SpendHeldByExit)
  await forgetExitPlan('primary')
  await sparkCreateAllowance('primary', draftOf())
  expect(allowanceCalls('createTokenAllowance')).toHaveLength(1)
  expect(store.entries.has(STREET_LEDGER)).toBe(true)
})

describe.each(holds)('with an exit plan %s from a late moment', (_label, hold, arrange) => {
  it('an exit begun while account 2 opens for a create grants nothing', async () => {
    account.onBuild = instance => {
      const real = instance.updateUserSettings.getMockImplementation()
      instance.updateUserSettings.mockImplementation(async (...args: unknown[]) => {
        await arrange()
        return real ? (real as (...a: unknown[]) => unknown)(...args) : undefined
      })
    }
    const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect((refused as SpendHeldByExit).hold).toBe(hold)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
  })

  // The street check reads the rate over the network, so the hold has to be asked after it as well.
  it('an exit begun while the street check reads the rate grants nothing', async () => {
    let begun = false
    main.listFiatRates.mockImplementation(async () => {
      if (account.builders.length > 0 && !begun) {
        begun = true
        await arrange()
      }
      return { rates: [{ coin: 'USD', value: 100_000 }] }
    })
    const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
    expect(begun).toBe(true)
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect((refused as SpendHeldByExit).hold).toBe(hold)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
  })

  it('an exit begun while an Add is prepared holds its send', async () => {
    main.prepareSendPayment.mockImplementationOnce(async (request: unknown) => {
      await arrange()
      return transferPrepared(request)
    })
    const refused = await refusal(sparkAddToAllowance('primary', 10_000_000n))
    expect(refused).toBeInstanceOf(SpendHeldByExit)
    expect((refused as SpendHeldByExit).hold).toBe(hold)
    expect(main.sendPayment).not.toHaveBeenCalled()
  })

  it('an exit begun while a Move is prepared holds its send', async () => {
    account.onBuild = instance => {
      instance.prepareSendPayment.mockImplementationOnce(async (request: unknown) => {
        await arrange()
        return transferPrepared(request)
      })
    }
    const refused = await refusal(sparkMoveFromAllowance('primary', 10_000_000n))
    expect(refused).toBeInstanceOf(ReceiveHeldByExit)
    expect((refused as ReceiveHeldByExit).hold).toBe(hold)
    for (const instance of builtInstances()) {
      expect(instance.sendPayment).not.toHaveBeenCalled()
    }
  })
})

// Account 2 closed while the last hold read is out, so only a check in the step of the call catches it.
describe('a close while the last hold is read', () => {
  function closeOnNextHold(): () => void {
    const real = exitHoldModule.exitHoldOnSigner
    let armed = false
    jest.spyOn(exitHoldModule, 'exitHoldOnSigner').mockImplementation(async walletId => {
      const answer = await real(walletId)
      if (armed) {
        armed = false
        await closeAllowanceAccount()
      }
      return answer
    })
    return () => {
      armed = true
    }
  }

  it('creates nothing on the closed account 2', async () => {
    const arm = closeOnNextHold()
    main.listFiatRates.mockImplementation(async () => {
      if (account.builders.length > 0) {
        arm()
      }
      return { rates: [{ coin: 'USD', value: 100_000 }] }
    })
    expect(await refusal(sparkCreateAllowance('primary', draftOf()))).toBeInstanceOf(SparkConnectSuperseded)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
  })

  it('moves nothing from the closed account 2', async () => {
    const arm = closeOnNextHold()
    account.onBuild = instance => {
      instance.prepareSendPayment.mockImplementationOnce(async (request: unknown) => {
        arm()
        return transferPrepared(request)
      })
    }
    expect(await refusal(sparkMoveFromAllowance('primary', 10_000_000n))).toBeInstanceOf(SparkConnectSuperseded)
    for (const instance of builtInstances()) {
      expect(instance.sendPayment).not.toHaveBeenCalled()
    }
  })
})

it('prepares a charge again once the plan is gone', async () => {
  await saveExitPlan(planOf({ walletId: 'primary' }))
  expect(await refusal(sparkPrepareCharge('primary', grantedToMe, 10_000_000n))).toBeInstanceOf(ReceiveHeldByExit)
  await forgetExitPlan('primary')
  await sparkPrepareCharge('primary', grantedToMe, 10_000_000n)
  expect(main.preparePullPayment).toHaveBeenCalledTimes(1)
})

it('shows the address to charge into again once the plan is gone', async () => {
  await saveExitPlan(planOf({ walletId: 'primary' }))
  expect(await refusal(sparkChargeAddress('primary'))).toBeInstanceOf(ReceiveHeldByExit)
  await forgetExitPlan('primary')
  expect(await sparkChargeAddress('primary')).toBe(MAIN_ADDRESS)
  expect(main.receivePayment).toHaveBeenCalledTimes(1)
})

it('adds and moves again once the plan is gone', async () => {
  await saveExitPlan(planOf({ walletId: 'primary' }))
  expect(await refusal(sparkAddToAllowance('primary', 10_000_000n))).toBeInstanceOf(SpendHeldByExit)
  expect(await refusal(sparkMoveFromAllowance('primary', 10_000_000n))).toBeInstanceOf(ReceiveHeldByExit)
  await forgetExitPlan('primary')
  expect(await sparkAddToAllowance('primary', 10_000_000n)).toBe('complete')
  expect(await sparkMoveFromAllowance('primary', 10_000_000n)).toBe('complete')
  expect(main.sendPayment).toHaveBeenCalledTimes(1)
  expect(builtInstances().flatMap(instance => instance.sendPayment.mock.calls)).toHaveLength(1)
})
