import RNFS from 'react-native-fs'
import { SdkEvent_Tags, TokenAllowanceLimit, TokenAllowanceStatus } from '@breeztech/breez-sdk-spark-react-native'
import { allowanceRemovalNote } from '../src/wallet/allowanceRemoval'
import * as store from '../src/wallet/allowanceStore'
import { noteAllowanceIntroSeen } from '../src/wallet/allowanceStore'
import { allowanceLegIds, noteAllowanceLeg } from '../src/wallet/allowanceLegs'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import * as spark from '../src/wallet/spark'
import { ALLOWANCE_SYNC_WAIT_MS, sparkOpenAllowanceAccount } from '../src/wallet/spark'
import { removeWallet, removeWalletById } from '../src/wallet/wallet'
import { DecoySessionRefuses, setSession } from '../src/wallet/session'
import { installKeychainStore } from './support/keychainStore'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID2,
  SPENDER,
  account,
  builtInstances,
  connectMain,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// The warning before a removal (I17), read only for the session's connected wallet (I15) and discarded
// once another wallet connects (I22), and the three per-wallet files a removal deletes. The screens that
// show the warning are tested on their own.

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
  deleteSeedFor: jest.fn(async () => undefined),
  deletePassphraseFor: jest.fn(async () => undefined),
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => {
  const wholeList = jest.fn(async () => ({ wallets: [], active: 'primary' }))
  return {
    getActiveWalletId: jest.fn(async () => 'primary'),
    ensureRegistered: jest.fn(),
    setActiveWallet: jest.fn(async () => undefined),
    loadRegistry: wholeList,
    loadAllWallets: jest.fn(() => wholeList()),
    removeWalletEntry: jest.fn(async () => undefined),
  }
})
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/walletImage', () => ({ deleteWalletImage: jest.fn(async () => undefined) }))

const DOCS = RNFS.DocumentDirectoryPath
const USDB_21 = 21_000_000n

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

const instance = (): AccountInstance => builtInstances().at(-1)!

async function accountHears(tag: SdkEvent_Tags): Promise<void> {
  const [listener] = instance().addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag })
}

function granted(status: TokenAllowanceStatus, id = 'a1') {
  return {
    id,
    ownerAddress: ACCOUNT2_ADDRESS,
    spenderAddress: SPENDER,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: new TokenAllowanceLimit.Amount({ amount: 10_000_000n }),
    maxTotal: new TokenAllowanceLimit.Amount({ amount: 50_000_000n }),
    spentAmount: 0n,
    allowedRecipients: [],
    expiryTime: EXPIRY,
    createdAt: 1n,
    revokedAt: undefined,
    status,
  }
}

function infoOf(balance: bigint, lastSyncError?: unknown) {
  return {
    identityPubkey: ID2,
    balanceSats: 0n,
    recoverableFundsSats: 0n,
    tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance }]]),
    lastSyncError,
    lastSyncedAt: undefined,
  }
}

// Account 2 as each case shapes it: what it lists and what its info answers.
function account2(shape: { list?: unknown[]; balance?: bigint; listFails?: boolean } = {}): void {
  account.onBuild = built => {
    built.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
    built.getInfo.mockResolvedValue(infoOf(shape.balance ?? 0n))
    if (shape.listFails) {
      built.listTokenAllowances.mockRejectedValue(new Error('operator unreachable'))
    } else {
      built.listTokenAllowances.mockResolvedValue({ allowances: shape.list ?? [] })
    }
  }
}

// Account 2 opened and synced before the removal asks, as after the charges screen was visited.
async function openedAndSynced(): Promise<void> {
  await sparkOpenAllowanceAccount('primary', 'read')
  await accountHears(SdkEvent_Tags.Synced)
}

// Timers and the clock faked, with the turns the suite waits on left real.
function fakeClock(): void {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() })
}

// A failed match on a value that holds a bigint cannot reach the parallel runner ("Do not know how to
// serialize a BigInt") and takes the whole suite down, so a note is compared with its balance as text.
function shown(amount: bigint): string {
  return `${amount}n`
}

async function noteOf(walletId: string): Promise<unknown> {
  const note = await allowanceRemovalNote(walletId)
  return note?.kind === 'warn' && note.balance !== null ? { ...note, balance: shown(note.balance) } : note
}

// Resolves with what the promise answered, or 'pending' when it has not answered yet.
async function settled<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>(resolve => setImmediate(() => resolve('pending')))])
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
})

afterEach(async () => {
  // Here rather than in the test, so a spy outlives no failed assertion.
  jest.restoreAllMocks()
  jest.useRealTimers()
  await stopAllowances()
})

describe('the gate', () => {
  test('no record of the feature on this device gives no warning and builds no account', async () => {
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })

    expect(await noteOf('primary')).toBeNull()
    expect(account.builders).toEqual([])
  })

  test('the switch off gives no warning and builds no account, with a record', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    __setAllowancesLiveForTests(false)

    expect(await noteOf('primary')).toBeNull()
    expect(account.builders).toEqual([])
  })

  test('a torn record counts as present', async () => {
    await RNFS.mkdir(`${DOCS}/spark-allowance`)
    await RNFS.writeFile(`${DOCS}/spark-allowance/allowance-store-primary.json`, '{"version":1,"wal', 'utf8')
    account2({ list: [granted(TokenAllowanceStatus.Active)] })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'warn', active: true, balance: null })
  })

  test('a record the platform will not read counts as present', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)] })
    await openedAndSynced()
    const realRead = RNFS.readFile
    jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((path: string, encoding?: string) =>
        path.includes('allowance-store-') ? Promise.reject(new Error('EACCES')) : realRead(path, encoding),
      )

    expect(await noteOf('primary')).toEqual({ kind: 'warn', active: true, balance: null })
  })
})

describe('the connected wallet, account 2 read', () => {
  beforeEach(async () => {
    await noteAllowanceIntroSeen('primary')
  })

  test('an active authorization warns of it', async () => {
    account2({ list: [granted(TokenAllowanceStatus.Revoked, 'a0'), granted(TokenAllowanceStatus.Active)] })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'warn', active: true, balance: null })
  })

  test('a synced balance warns of it, in USDB base units', async () => {
    account2({ list: [granted(TokenAllowanceStatus.Expired)], balance: USDB_21 })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'warn', active: false, balance: shown(USDB_21) })
  })

  test('both together', async () => {
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'warn', active: true, balance: shown(USDB_21) })
  })

  test('a balance whose info reports a failed sync since is unchecked', async () => {
    account2({ list: [], balance: USDB_21 })
    await openedAndSynced()
    instance().getInfo.mockResolvedValueOnce(infoOf(USDB_21, { tag: 0, inner: { message: 'sync failed' } }))

    expect(await noteOf('primary')).toEqual({ kind: 'unchecked' })
  })

  test('no active authorization and nothing in account 2 gives no warning', async () => {
    account2({ list: [granted(TokenAllowanceStatus.Revoked)], balance: 0n })
    await openedAndSynced()

    expect(await noteOf('primary')).toBeNull()
  })

  test('a list that fails is unchecked', async () => {
    account2({ listFails: true, balance: USDB_21 })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'unchecked' })
  })

  test('a list cut short with no active entry is unchecked, even with nothing in account 2', async () => {
    const page = Array.from({ length: 100 }, (_, i) => granted(TokenAllowanceStatus.Revoked, `r${i}`))
    account2({ list: page, balance: 0n })
    await openedAndSynced()

    expect(await noteOf('primary')).toEqual({ kind: 'unchecked' })
    expect(instance().listTokenAllowances).toHaveBeenCalledTimes(10)
  })

  test('a sync that turns synced within the wait gives the balance', async () => {
    account2({ list: [], balance: USDB_21 })
    fakeClock()
    const note = noteOf('primary')
    await jest.advanceTimersByTimeAsync(5_000)
    expect(await settled(note)).toBe('pending')

    await accountHears(SdkEvent_Tags.Synced)
    await jest.advanceTimersByTimeAsync(500)

    expect(await note).toEqual({ kind: 'warn', active: false, balance: shown(USDB_21) })
  })

  test('a balance read while the sync stays stale is unchecked at the 30 s mark', async () => {
    account2({ list: [], balance: USDB_21 })
    fakeClock()
    const note = noteOf('primary')
    await jest.advanceTimersByTimeAsync(1_000)
    instance().getInfo.mockResolvedValueOnce(infoOf(USDB_21, { tag: 0, inner: { message: 'sync failed' } }))
    await accountHears(SdkEvent_Tags.Synced)
    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1_500)
    expect(await settled(note)).toBe('pending')

    await jest.advanceTimersByTimeAsync(1_000)
    expect(await note).toEqual({ kind: 'unchecked' })
  })

  test('a balance read while the sync stays waiting is unchecked at the 30 s mark', async () => {
    account2({ list: [], balance: USDB_21 })
    fakeClock()
    const note = noteOf('primary')

    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS)
    expect(await note).toEqual({ kind: 'unchecked' })
  })

  test('an account that never opens is unchecked at 30 s, and not before', async () => {
    let land!: () => void
    account.onBuild = () => new Promise<void>(resolve => (land = resolve))
    fakeClock()
    const note = noteOf('primary')

    await jest.advanceTimersByTimeAsync(ALLOWANCE_SYNC_WAIT_MS - 1)
    expect(await settled(note)).toBe('pending')
    await jest.advanceTimersByTimeAsync(1)
    expect(await note).toEqual({ kind: 'unchecked' })
    // The build lands at last, so the next case's opening does not wait on it.
    land()
    await jest.advanceTimersByTimeAsync(0)
  })

  // The read answers for the wallet connected when it started, and for no other (I22).
  test("a wallet connected while the balance is out discards the answer, never showing the other wallet's figure", async () => {
    account2({ list: [], balance: 0n })
    await openedAndSynced()
    let answer!: (value: unknown) => void
    instance().getInfo.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    const note = noteOf('primary')
    for (let i = 0; i < 20 && !answer; i++) {
      await new Promise(resolve => setImmediate(resolve))
    }
    expect(answer).toBeDefined()

    await connectMain('second')
    answer(infoOf(USDB_21))

    expect(await note).toEqual({ kind: 'unchecked' })
  })
})

describe('I15, only the session wallet', () => {
  test('a wallet other than the connected one is unchecked, and account 2 is never opened', async () => {
    await noteAllowanceIntroSeen('second')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })

    const read = jest.spyOn(spark, 'sparkAllowanceRemovalCheck')

    expect(await noteOf('second')).toEqual({ kind: 'unchecked' })
    expect(read).not.toHaveBeenCalled()
    expect(account.builders).toEqual([])
  })

  test('the read itself refuses another wallet before account 2 opens', async () => {
    expect(await spark.sparkAllowanceRemovalCheck('second')).toBeNull()
    expect(account.builders).toEqual([])
  })

  test('the decoy session gives no warning, opens nothing, and the removal still refuses first', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    setSession({ kind: 'decoy', wallet: 'primary' })

    expect(await noteOf('primary')).toBeNull()
    await expect(removeWalletById('primary', 'fp')).rejects.toBeInstanceOf(DecoySessionRefuses)
    expect(account.builders).toEqual([])
  })

  // The warning reads the record once through allowanceRemovalAsks and passes `asked`; the session and the
  // switch can still change before the note.
  test('a note asked after the gate reads no record, and still answers nothing to the decoy session', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    const read = jest.spyOn(store, 'allowanceStoreState')
    setSession({ kind: 'decoy', wallet: 'primary' })

    expect(await allowanceRemovalNote('primary', true)).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(account.builders).toEqual([])
  })

  test('a note asked after the gate answers nothing with the switch off', async () => {
    await noteAllowanceIntroSeen('primary')
    account2({ list: [granted(TokenAllowanceStatus.Active)], balance: USDB_21 })
    const read = jest.spyOn(store, 'allowanceStoreState')
    __setAllowancesLiveForTests(false)

    expect(await allowanceRemovalNote('primary', true)).toBeNull()
    expect(read).not.toHaveBeenCalled()
    expect(account.builders).toEqual([])
  })
})

describe('a removal deletes the three per-wallet files', () => {
  const pullPath = (id: string) => `${DOCS}/pull-in-doubt-${id}.json`
  const legsPath = (id: string) => `${DOCS}/allowance-legs-${id}.json`
  const storePath = (id: string) => `${DOCS}/spark-allowance/allowance-store-${id}.json`

  async function writeAll(id: string): Promise<void> {
    await noteAllowanceIntroSeen(id)
    await noteAllowanceLeg(id, { paymentId: `p-${id}`, txHash: undefined, atSec: Math.floor(Date.now() / 1000) })
    await RNFS.writeFile(pullPath(id), JSON.stringify({ version: 1, walletId: id, records: [] }), 'utf8')
  }

  beforeEach(async () => {
    await writeAll('w_gone')
    await writeAll('w_kept')
  })

  test("only the removed wallet's three go", async () => {
    await removeWallet('w_gone', 'fp')

    for (const path of [pullPath('w_gone'), legsPath('w_gone'), storePath('w_gone')]) {
      expect(await RNFS.exists(path)).toBe(false)
    }
    for (const path of [pullPath('w_kept'), legsPath('w_kept'), storePath('w_kept')]) {
      expect(await RNFS.exists(path)).toBe(true)
    }
    expect((await allowanceLegIds('w_kept')).paymentIds).toEqual(new Set(['p-w_kept']))
  })

  test('a forget that rejects still lets the removal finish, and the others still run', async () => {
    const realUnlink = RNFS.unlink
    jest
      .spyOn(RNFS, 'unlink')
      .mockImplementation((path: string) =>
        path === legsPath('w_gone') ? Promise.reject(new Error('EACCES')) : realUnlink(path),
      )
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(removeWallet('w_gone', 'fp')).resolves.toBeUndefined()

    expect(await RNFS.exists(legsPath('w_gone'))).toBe(true)
    expect(await RNFS.exists(pullPath('w_gone'))).toBe(false)
    expect(await RNFS.exists(storePath('w_gone'))).toBe(false)
  })
})
