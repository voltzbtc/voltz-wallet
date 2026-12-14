import { sparkCreateAllowance, sparkStreetCheckAllowance } from '../src/wallet/spark'
import { allowanceErrorKey } from '../src/wallet/allowance'
import { AllowanceRefused, StreetCheckNeeded } from '../src/wallet/errors'
import { approveSend, type StreetApproval } from '../src/wallet/streetGuard'
import { unlockWithBiometrics } from '../src/wallet/biometrics'
import { installKeychainStore, type KeychainStore } from './support/keychainStore'
import {
  EXPIRY,
  account,
  addressOf,
  allowanceCalls,
  builtInstances,
  draftOf,
  main,
  refusal,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// An authorization lets its spender take up to its total with no further word from the payer, so the
// street protection counts the total when it is granted: above the limit it is granted only with an
// approval made for that very grant, and the total is noted in the ledger before the SDK is asked (I9).
// A total past what the protection counts exactly is refused before anything is asked (I19).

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
jest.mock('../src/wallet/biometrics', () => ({
  isBiometricUnlockEnabled: jest.fn(async () => true),
  unlockWithBiometrics: jest.fn(async () => true),
}))

const SETTING = 'com.voltz.wallet.street'
const LEDGER = 'com.voltz.wallet.street.ledger'
const PROMPT = { title: 'Confirm', cancel: 'Cancel' }
// 1 BTC = 100 000 USD; USDB is valued at a dollar per million base units.
const RATES = { rates: [{ coin: 'USD', value: 100_000 }] }
// 200 USDB, over the 100 USD limit; 50 USDB, under it.
const OVER = 200_000_000n
const UNDER = 50_000_000n

let store: KeychainStore
const turnOn = (amount = 100) => store.entries.set(SETTING, JSON.stringify({ v: 1, l: { c: 'USD', a: amount } }))

async function approvalFor(key: string): Promise<StreetApproval> {
  const approval = await approveSend(key, PROMPT)
  if (approval === null) {
    throw new Error('no approval')
  }
  return approval
}

// The key the screen gets from the precheck of `draft`, which it shows the biometric for.
async function askedKey(draft = draftOf({ maxTotal: OVER })): Promise<string> {
  const check = await sparkStreetCheckAllowance('primary', draft)
  if (!check.ask) {
    throw new Error('the precheck did not ask')
  }
  return check.key
}

// The ledger as it stood when account 2 was asked to create, read from inside the call, on the
// instance already open and on any built later.
function ledgerAtCreate(): { seen: Array<string | undefined> } {
  const seen: Array<string | undefined> = []
  const watch = (instance: AccountInstance) => {
    instance.createTokenAllowance.mockImplementation(async (request: Record<string, unknown>) => {
      seen.push(store.entries.get(LEDGER))
      return { allowance: { ...request, id: 'a1', ownerAddress: '', spentAmount: 0n, createdAt: 0n, status: 0 } }
    })
  }
  builtInstances().forEach(watch)
  const built = account.onBuild
  account.onBuild = async (instance, record) => {
    await built?.(instance, record)
    watch(instance)
  }
  return { seen }
}

beforeEach(async () => {
  store = installKeychainStore()
  await startAllowances()
  jest.mocked(unlockWithBiometrics).mockResolvedValue(true)
  main.listFiatRates.mockResolvedValue(RATES)
  main.listPayments.mockResolvedValue({ payments: [] })
})

afterEach(async () => {
  await stopAllowances()
})

describe('the street protection counts the total of an authorization (I9)', () => {
  it('asks for a total over the limit, and the grant goes out only with that approval', async () => {
    turnOn()
    const draft = draftOf({ maxTotal: OVER })
    const check = await sparkStreetCheckAllowance('primary', draft)
    expect(check).toMatchObject({ ask: true, reason: 'over' })

    const refused = await refusal(sparkCreateAllowance('primary', draft))
    expect(refused).toBeInstanceOf(StreetCheckNeeded)
    expect((refused as StreetCheckNeeded).reason).toBe('over')
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    expect(store.entries.has(LEDGER)).toBe(false)

    const { seen } = ledgerAtCreate()
    await sparkCreateAllowance('primary', draft, { approval: await approvalFor(await askedKey(draft)) })
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(1)
    // Noted before the SDK was asked, so a grant the operator took is never missing from the window.
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain(`"baseUnits":${Number(OVER)}`)
  })

  it('refuses an approval made for another grant', async () => {
    turnOn()
    const asked = draftOf({ maxTotal: OVER })
    const approval = await approvalFor(await askedKey(asked))
    for (const other of [
      draftOf({ maxTotal: OVER + 1n }),
      draftOf({ maxTotal: OVER, maxPerPayment: OVER - 1n }),
      draftOf({ maxTotal: OVER, expiryTime: EXPIRY + 1n }),
      draftOf({ maxTotal: OVER, spenderAddress: addressOf(`02${'55'.repeat(32)}`) }),
    ]) {
      expect(await refusal(sparkCreateAllowance('primary', other, { approval }))).toBeInstanceOf(StreetCheckNeeded)
    }
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('spends an approval once', async () => {
    turnOn()
    const draft = draftOf({ maxTotal: OVER })
    const approval = await approvalFor(await askedKey(draft))
    await sparkCreateAllowance('primary', draft, { approval })
    expect(await refusal(sparkCreateAllowance('primary', draft, { approval }))).toBeInstanceOf(StreetCheckNeeded)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(1)
  })

  it('notes a total under the limit, which does not ask', async () => {
    turnOn()
    const draft = draftOf({ maxTotal: UNDER })
    expect(await sparkStreetCheckAllowance('primary', draft)).toEqual({ ask: false })
    const { seen } = ledgerAtCreate()
    await sparkCreateAllowance('primary', draft)
    expect(seen[0]).toContain(`"baseUnits":${Number(UNDER)}`)
  })

  it('counts the total of an earlier grant against the next one', async () => {
    turnOn()
    await sparkCreateAllowance('primary', draftOf({ maxTotal: 60_000_000n }))
    const next = draftOf({ maxTotal: 60_000_000n, expiryTime: EXPIRY + 1n })
    expect(await sparkStreetCheckAllowance('primary', next)).toMatchObject({ ask: true, reason: 'over' })
    expect(await refusal(sparkCreateAllowance('primary', next))).toBeInstanceOf(StreetCheckNeeded)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(1)
  })

  it('creates nothing when the ledger cannot be written', async () => {
    turnOn()
    store.fail(LEDGER, 'set')
    const refused = await refusal(sparkCreateAllowance('primary', draftOf({ maxTotal: UNDER })))
    expect(refused).toBeInstanceOf(Error)
    expect(refused).not.toBeInstanceOf(StreetCheckNeeded)
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
  })

  it('with the protection off, asks nothing and creates', async () => {
    expect(await sparkStreetCheckAllowance('primary', draftOf({ maxTotal: OVER }))).toEqual({ ask: false })
    await sparkCreateAllowance('primary', draftOf({ maxTotal: OVER }))
    expect(allowanceCalls('createTokenAllowance')).toHaveLength(1)
  })
})

describe('a total past what the protection counts exactly (I19)', () => {
  const PAST = BigInt(Number.MAX_SAFE_INTEGER) + 1n

  it.each([['on'], ['off']])('is refused before anything is asked, with the protection %s', async state => {
    if (state === 'on') {
      turnOn()
    }
    const draft = draftOf({ maxTotal: PAST, maxPerPayment: 1n })
    for (const refused of [
      await refusal(sparkStreetCheckAllowance('primary', draft)),
      await refusal(sparkCreateAllowance('primary', draft)),
    ]) {
      expect(refused).toBeInstanceOf(AllowanceRefused)
      expect(allowanceErrorKey('create', refused)).toBe('allowance.form.err.tooLarge')
    }
    expect(account.builders).toHaveLength(0)
    expect(builtInstances()).toHaveLength(0)
    expect(store.entries.has(LEDGER)).toBe(false)
  })

  it('counts the largest exact total and asks for it', async () => {
    turnOn()
    const draft = draftOf({ maxTotal: BigInt(Number.MAX_SAFE_INTEGER) })
    expect(await sparkStreetCheckAllowance('primary', draft)).toMatchObject({ ask: true, reason: 'over' })
    expect(await refusal(sparkCreateAllowance('primary', draft))).toBeInstanceOf(StreetCheckNeeded)
  })
})
