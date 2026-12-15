import {
  TokenAllowanceLimit,
  TokenAllowanceLimit_Tags,
  TokenAllowanceRole,
  TokenAllowanceStatus,
} from '@breeztech/breez-sdk-spark-react-native'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkCreateAllowance,
  sparkListGranted,
  sparkRevokeAllowance,
  sparkRevokesInFlight,
  sparkSpendInFlight,
} from '../src/wallet/spark'
import {
  __setAllowancesLiveForTests,
  ALLOWANCE_REASON,
  ALLOWANCE_TOKEN,
  VOLTZ_SPARK_ADDRESSES,
  allowanceErrorKey,
} from '../src/wallet/allowance'
import {
  AllowanceIdentityMismatch,
  AllowanceNotReady,
  AllowanceRefused,
  WalletNotConnected,
} from '../src/wallet/errors'
import { installKeychainStore } from './support/keychainStore'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID1,
  MAIN_ADDRESS,
  SPENDER,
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

// The payer side of authorized charges in spark.ts: account 2 lists, grants and revokes, and nothing
// reaches the SDK's create for a spender the wallet must never grant (I4), on an account whose private
// mode was not turned off in this opening or whose identity was not proven (I20). A revoke that failed
// never resolves (I7).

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

const allowanceError = (reason: number) => ({
  tag: 'TokenAllowance',
  inner: { reason, details: 'refused', docsUrl: '' },
  message: 'Token allowance error: refused',
})
const tupleError = (tag: string, sentence: string) => ({ tag, inner: [sentence], message: sentence })

const lastInstance = (): AccountInstance => builtInstances().at(-1)!

function granted(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    ownerAddress: ACCOUNT2_ADDRESS,
    spenderAddress: SPENDER,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: new TokenAllowanceLimit.Amount({ amount: 10_000_000n }),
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

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
})

afterEach(async () => {
  await stopAllowances()
})

describe('sparkListGranted', () => {
  it('lists what account 2 granted in USDB, inactive ones included, read as the screens read them', async () => {
    account.onBuild = instance => {
      instance.listTokenAllowances.mockResolvedValueOnce({
        allowances: [
          granted(),
          granted({
            id: 'a2',
            maxPerPayment: new TokenAllowanceLimit.Unlimited(),
            maxTotal: new TokenAllowanceLimit.Unlimited(),
            status: TokenAllowanceStatus.Revoked,
          }),
          granted({ id: 'a3', status: TokenAllowanceStatus.Exhausted }),
          granted({ id: 'a4', status: TokenAllowanceStatus.Expired }),
        ],
      })
    }
    const list = await sparkListGranted('primary')
    expect(account.builders.map(record => record.accountNumber)).toEqual([2])
    expect(lastInstance().listTokenAllowances).toHaveBeenCalledWith({
      role: TokenAllowanceRole.Owner,
      counterpartyAddress: undefined,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      includeInactive: true,
      offset: 0,
      limit: 100,
    })
    expect(list.complete).toBe(true)
    expect(list.allowances[0]).toEqual({
      id: 'a1',
      ownerAddress: ACCOUNT2_ADDRESS,
      spenderAddress: SPENDER,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      maxPerPayment: 10_000_000n,
      maxTotal: 50_000_000n,
      spentAmount: 20_000_000n,
      expiryTime: EXPIRY,
      createdAt: 1n,
      status: 'active',
    })
    expect(list.allowances.slice(1).map(view => [view.id, view.status, view.maxPerPayment, view.maxTotal])).toEqual([
      ['a2', 'revoked', null, null],
      ['a3', 'exhausted', 10_000_000n, 50_000_000n],
      ['a4', 'expired', 10_000_000n, 50_000_000n],
    ])
    // Private mode is turned off only on the paths that create or fund.
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })

  it('reads every page, and a list cut at the last page says so', async () => {
    const page = (size: number, from: number) => ({
      allowances: Array.from({ length: size }, (_, i) => granted({ id: `p${from + i}` })),
    })
    account.onBuild = instance => {
      instance.listTokenAllowances.mockResolvedValueOnce(page(100, 0)).mockResolvedValueOnce(page(3, 100))
    }
    const list = await sparkListGranted('primary')
    expect(list).toMatchObject({ complete: true })
    expect(list.allowances).toHaveLength(103)
    expect(lastInstance().listTokenAllowances.mock.calls.map(([request]) => request.offset)).toEqual([0, 100])

    lastInstance().listTokenAllowances.mockResolvedValue(page(100, 0))
    const cut = await sparkListGranted('primary')
    expect(cut.complete).toBe(false)
    expect(cut.allowances).toHaveLength(1_000)
  })

  it('answers nothing for a wallet the live connection does not sign for, before any SDK call', async () => {
    expect(await refusal(sparkListGranted('second'))).toBeInstanceOf(WalletNotConnected)
    expect(account.builders).toHaveLength(0)
  })
})

describe('sparkCreateAllowance', () => {
  it('grants the spender both limits in amounts, USDB, no recipient list, on account 2 made public first', async () => {
    const draft = draftOf({ maxTotal: 50_000_000n, maxPerPayment: 10_000_000n })
    const view = await sparkCreateAllowance('primary', draft)
    const instance = lastInstance()
    expect(account.builders.map(record => record.accountNumber)).toEqual([2])
    expect(instance.updateUserSettings).toHaveBeenCalledWith(expect.objectContaining({ sparkPrivateModeEnabled: false }))
    expect(instance.createTokenAllowance).toHaveBeenCalledTimes(1)
    const [request] = instance.createTokenAllowance.mock.calls[0]
    expect(request).toEqual({
      spenderAddress: SPENDER,
      tokenIdentifier: ALLOWANCE_TOKEN.identifier,
      maxPerPayment: expect.objectContaining({ tag: TokenAllowanceLimit_Tags.Amount, inner: { amount: 10_000_000n } }),
      maxTotal: expect.objectContaining({ tag: TokenAllowanceLimit_Tags.Amount, inner: { amount: 50_000_000n } }),
      expiryTime: EXPIRY,
      allowedRecipients: [],
    })
    expect(instance.updateUserSettings.mock.invocationCallOrder[0]).toBeLessThan(
      instance.createTokenAllowance.mock.invocationCallOrder[0],
    )
    expect(view).toMatchObject({ spenderAddress: SPENDER, maxPerPayment: 10_000_000n, maxTotal: 50_000_000n, status: 'active' })
  })

  it('grants USDB whatever token the draft names, the token the street protection valued', async () => {
    await sparkCreateAllowance('primary', draftOf({ tokenIdentifier: 'btkn1other' }))
    expect(lastInstance().createTokenAllowance.mock.calls[0][0].tokenIdentifier).toBe(ALLOWANCE_TOKEN.identifier)
  })

  describe('never grants a spender it must refuse (I4)', () => {
    it.each(VOLTZ_SPARK_ADDRESSES.map(address => [address]))(
      'refuses Voltz at %s before any SDK call',
      async address => {
        const refused = await refusal(sparkCreateAllowance('primary', draftOf({ spenderAddress: address })))
        expect(refused).toBeInstanceOf(AllowanceRefused)
        expect(allowanceErrorKey('create', refused)).toBe('allowance.form.err.voltz')
        expect(account.builders).toHaveLength(0)
        expect(main.receivePayment).not.toHaveBeenCalled()
      },
    )

    it.each([
      ['an invoice', addressOf(`02${'44'.repeat(32)}`, [0x12, 0x01, 0x00]), 'allowance.form.err.invoice'],
      ['text that is no Spark address', 'bc1qnotspark', 'allowance.form.err.notSpark'],
    ])('refuses %s before any SDK call', async (_label, address, key) => {
      const refused = await refusal(sparkCreateAllowance('primary', draftOf({ spenderAddress: address })))
      expect(refused).toBeInstanceOf(AllowanceRefused)
      expect(allowanceErrorKey('create', refused)).toBe(key)
      expect(account.builders).toHaveLength(0)
    })

    it.each([
      ['account 1', MAIN_ADDRESS],
      ['account 2', ACCOUNT2_ADDRESS],
    ])('refuses the wallet’s own %s address, read from the instance that owns it', async (_label, address) => {
      const refused = await refusal(sparkCreateAllowance('primary', draftOf({ spenderAddress: address })))
      expect(refused).toBeInstanceOf(AllowanceRefused)
      expect(allowanceErrorKey('create', refused)).toBe('allowance.form.err.own')
      expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
      // Refused before private mode is touched.
      expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
    })
  })

  describe('on an account 2 not ready in this opening (I20)', () => {
    it('refuses when private mode cannot be read', async () => {
      account.onBuild = instance => {
        instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
        instance.getUserSettings.mockRejectedValue(new Error('offline'))
      }
      const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
      expect(refused).toEqual(new AllowanceNotReady('settings'))
      expect(allowanceErrorKey('create', refused)).toBe('allowance.err.notReady')
      expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    })

    it('refuses when private mode cannot be turned off', async () => {
      account.onBuild = instance => {
        instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
        instance.updateUserSettings.mockRejectedValue(new Error('offline'))
      }
      const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
      expect(refused).toEqual(new AllowanceNotReady('settings'))
      expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
    })

    it('asks private mode again on an account already open', async () => {
      await sparkListGranted('primary')
      const instance = lastInstance()
      instance.getUserSettings.mockRejectedValueOnce(new Error('offline'))
      expect(await refusal(sparkCreateAllowance('primary', draftOf()))).toEqual(new AllowanceNotReady('settings'))
      expect(instance.createTokenAllowance).not.toHaveBeenCalled()
      expect(account.builders).toHaveLength(1)
    })

    it('refuses an instance that does not prove it is account 2', async () => {
      account.identityPubkey = ID1
      const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
      expect(refused).toBeInstanceOf(AllowanceIdentityMismatch)
      expect(allowanceErrorKey('create', refused)).toBe('allowance.err.notReady')
      expect(allowanceCalls('createTokenAllowance')).toHaveLength(0)
      expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
    })

    it('refuses with the switch off, and for another wallet, before any SDK call', async () => {
      expect(await refusal(sparkCreateAllowance('second', draftOf()))).toBeInstanceOf(WalletNotConnected)
      __setAllowancesLiveForTests(false)
      expect(await refusal(sparkCreateAllowance('primary', draftOf()))).toEqual(new AllowanceNotReady('off'))
      expect(account.builders).toHaveLength(0)
    })
  })

  it('a create the SDK fails rejects, and is checked on the list rather than called not made', async () => {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance.createTokenAllowance.mockRejectedValue(tupleError('NetworkError', 'connection reset'))
    }
    const refused = await refusal(sparkCreateAllowance('primary', draftOf()))
    expect(allowanceErrorKey('create', refused)).toBe('allowance.review.checking')
  })
})

describe('sparkRevokeAllowance (I7)', () => {
  it('revokes the allowance by its id on account 2, with nothing written on it', async () => {
    expect(await sparkRevokeAllowance('primary', 'a1')).toEqual({ outcome: 'resolved' })
    expect(lastInstance().revokeTokenAllowance).toHaveBeenCalledWith({ allowanceId: 'a1' })
    expect(lastInstance().updateUserSettings).not.toHaveBeenCalled()
  })

  it.each([
    ['the operator’s refusal', allowanceError(ALLOWANCE_REASON.NotFound)],
    ['a network error', tupleError('NetworkError', 'connection reset')],
    ['an SDK error', tupleError('Generic', 'spark error')],
  ])('answers rejected with %s as the cause, never resolved', async (_label, failure) => {
    account.onBuild = instance => {
      instance.revokeTokenAllowance.mockRejectedValue(failure)
    }
    const answer = await sparkRevokeAllowance('primary', 'a1')
    expect(answer).toEqual({ outcome: 'rejected', cause: failure })
    expect(allowanceErrorKey('revoke', failure)).toBe('allowance.cancel.failed')
  })

  it('counts as a send in flight until its cap, never longer, when the SDK never answers', async () => {
    expect(await sparkRevokeAllowance('primary', 'a0')).toEqual({ outcome: 'resolved' })
    expect(sparkSpendInFlight()).toBe(false)
    lastInstance().revokeTokenAllowance.mockReturnValueOnce(new Promise(() => undefined))
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
    try {
      const revoking = sparkRevokeAllowance('primary', 'a1')
      await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
      expect(lastInstance().revokeTokenAllowance).toHaveBeenLastCalledWith({ allowanceId: 'a1' })
      expect(sparkSpendInFlight()).toBe(true)
      await jest.advanceTimersByTimeAsync(1)
      expect(await revoking).toEqual({ outcome: 'unanswered' })
      expect(sparkSpendInFlight()).toBe(false)
      // A second tap adds a call of its own, released at its own cap.
      lastInstance().revokeTokenAllowance.mockReturnValueOnce(new Promise(() => undefined))
      const again = sparkRevokeAllowance('primary', 'a1')
      await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
      expect(await again).toEqual({ outcome: 'unanswered' })
      expect(sparkSpendInFlight()).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })

  it('releases its count once when the SDK answers after the cap', async () => {
    expect(await sparkRevokeAllowance('primary', 'a0')).toEqual({ outcome: 'resolved' })
    let land: () => void = () => {}
    lastInstance().revokeTokenAllowance.mockReturnValueOnce(new Promise<void>(resolve => (land = resolve)))
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
    try {
      const late = sparkRevokeAllowance('primary', 'a1')
      await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
      expect(await late).toEqual({ outcome: 'unanswered' })
      land()
      await new Promise(resolve => setImmediate(resolve))
      lastInstance().revokeTokenAllowance.mockReturnValueOnce(new Promise(() => undefined))
      const next = sparkRevokeAllowance('primary', 'a2')
      await jest.advanceTimersByTimeAsync(1)
      expect(sparkSpendInFlight()).toBe(true)
      await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
      expect(await next).toEqual({ outcome: 'unanswered' })
    } finally {
      jest.useRealTimers()
    }
  })

  // F3 r1 item 93: T2 reads the revokes T5 left out, to keep saying the allowance is being cancelled.
  it('reads as in flight, by allowance id and for its own wallet only, until it answers', async () => {
    expect(await sparkRevokeAllowance('primary', 'a0')).toEqual({ outcome: 'resolved' })
    expect(sparkRevokesInFlight('primary').size).toBe(0)
    let land: () => void = () => {}
    lastInstance().revokeTokenAllowance.mockReturnValueOnce(new Promise<void>(resolve => (land = resolve)))
    const revoking = sparkRevokeAllowance('primary', 'a1')
    const out = sparkRevokesInFlight('primary')
    expect([...out.keys()]).toEqual(['a1'])
    expect(out.get('a1')).toBe(revoking)
    expect(sparkRevokesInFlight('prim').size).toBe(0)
    expect(sparkRevokesInFlight('second').size).toBe(0)
    land()
    expect(await revoking).toEqual({ outcome: 'resolved' })
    expect(sparkRevokesInFlight('primary').size).toBe(0)
  })

  it('answers rejected for another wallet, before any SDK call', async () => {
    const answer = await sparkRevokeAllowance('second', 'a1')
    expect(answer.outcome).toBe('rejected')
    expect(answer.outcome === 'rejected' && answer.cause).toBeInstanceOf(WalletNotConnected)
    expect(allowanceCalls('revokeTokenAllowance')).toHaveLength(0)
  })
})
