import RNFS from 'react-native-fs'
import { sparkCreateAllowance, sparkRevokeAllowance } from '../src/wallet/spark'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { SpendHeldByExit } from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import { installKeychainStore } from './support/keychainStore'
import { planOf } from './support/exitFixtures'
import {
  account,
  allowanceCalls,
  builtInstances,
  draftOf,
  main,
  refusal,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// While an exit of the wallet is alive, or its plan cannot be read, the wallet grants no authorization:
// a grant lets the spender take the leaves the exit names (I5). A revoke only takes a right away, so it
// still goes out, and an exit is the moment a payer most wants one.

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
