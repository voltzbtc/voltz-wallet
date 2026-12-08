import RNFS from 'react-native-fs'
import { SdkEvent_Tags, connect, PaymentType } from '@breeztech/breez-sdk-spark-react-native'
import { setNote } from '../src/wallet/paymentNotes'
import { exportStatus, historyCsv } from '../src/wallet/historyCsv'
import {
  EXPORT_PAGE_SIZE,
  ExportWalletNotActive,
  SYNC_WAIT_MS,
  connectSpark,
  disconnectSpark,
  sparkListHistory,
  sparkReadHistoryForExport,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { USDB } from '../src/wallet/tokens'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
// The session's active wallet: the decoy session answers its one wallet here, whatever the SDK is on.
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'w_a'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

type Listener = { onEvent: (event: unknown) => Promise<void> }
const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'listPayments' | 'getInfo' | 'addEventListener', jest.Mock>
  }
).__sdkInstance

type Stored = {
  id: string
  paymentType: number
  status: number
  amount: bigint
  fees: bigint
  timestamp: bigint
  details?: unknown
  conversionDetails?: unknown
}
type Page = { toTimestamp?: bigint; offset?: number; limit?: number; sortAscending?: boolean; statusFilter?: unknown }

const T0 = 1_765_000_000
const pay = (n: number, extra: Partial<Stored> = {}): Stored => ({
  id: `p${String(n).padStart(4, '0')}`,
  paymentType: PaymentType.Send,
  status: 0,
  amount: 1000n + BigInt(n),
  fees: 0n,
  timestamp: BigInt(T0 + n),
  ...extra,
})

// The SDK's store as listPayments reads it: under the bound, ascending, then the page.
let store: Stored[] = []
let afterPage: ((call: number) => void) | null = null
function serveStore(): void {
  let calls = 0
  sdk.listPayments.mockImplementation(async (req: Page) => {
    const bound = req.toTimestamp
    const under = store
      .filter(p => bound === undefined || p.timestamp < bound)
      .sort((a, b) => (req.sortAscending ? Number(a.timestamp - b.timestamp) : Number(b.timestamp - a.timestamp)))
    const rows = under.slice(req.offset ?? 0, (req.offset ?? 0) + (req.limit ?? under.length))
    calls += 1
    afterPage?.(calls)
    return { payments: rows }
  })
}

async function synced(): Promise<void> {
  const listener = sdk.addEventListener.mock.calls.at(-1)?.[0] as Listener
  await listener.onEvent({ tag: SdkEvent_Tags.Synced })
}

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  jest.mocked(getActiveWalletId).mockResolvedValue('w_a')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.getInfo.mockResolvedValue({ identityPubkey: '02aa', balanceSats: 0n, tokenBalances: new Map() })
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon', 'w_a')
  store = []
  afterPage = null
  serveStore()
})

afterEach(() => {
  jest.restoreAllMocks()
})

// Only a synced connection reads (I8).
describe('the sync gate', () => {
  test('a connection that has not synced waits and reads nothing', async () => {
    store = [pay(1)]
    await expect(sparkReadHistoryForExport()).resolves.toEqual({ state: 'waiting' })
    expect(sdk.listPayments).not.toHaveBeenCalled()
  })

  test('past the wait with no sync, it is stale and reads nothing', async () => {
    const now = Date.now()
    jest.spyOn(Date, 'now').mockReturnValue(now + SYNC_WAIT_MS + 1)
    await expect(sparkReadHistoryForExport()).resolves.toEqual({ state: 'stale' })
    expect(sdk.listPayments).not.toHaveBeenCalled()
  })

  test('a sync the SDK reports as failed is stale and reads nothing', async () => {
    await synced()
    sdk.getInfo.mockResolvedValue({ identityPubkey: '02aa', balanceSats: 0n, tokenBalances: new Map(), lastSyncError: 'offline' })
    await expect(sparkReadHistoryForExport()).resolves.toEqual({ state: 'stale' })
    expect(sdk.listPayments).not.toHaveBeenCalled()
  })

  test('a synced connection reads every page, oldest first, under one bound and no status filter', async () => {
    store = Array.from({ length: EXPORT_PAGE_SIZE + 50 }, (_, n) => pay(n))
    await synced()
    const read = await sparkReadHistoryForExport()
    if (read.state !== 'read') {
      throw new Error(read.state)
    }
    expect(read.walletId).toBe('w_a')
    expect(read.items.map(item => item.id)).toEqual(store.map(p => p.id))
    const pages = sdk.listPayments.mock.calls.map(([req]) => req as Page)
    expect(pages.map(req => req.offset)).toEqual([0, EXPORT_PAGE_SIZE])
    expect(pages.every(req => req.sortAscending === true && req.statusFilter === undefined)).toBe(true)
    expect(new Set(pages.map(req => req.toTimestamp)).size).toBe(1)
  })

  test('a page that fails fails the whole read', async () => {
    store = Array.from({ length: EXPORT_PAGE_SIZE + 1 }, (_, n) => pay(n))
    await synced()
    afterPage = call => {
      if (call === 1) {
        sdk.listPayments.mockRejectedValueOnce(new Error('db'))
      }
    }
    await expect(sparkReadHistoryForExport()).rejects.toThrow('db')
  })
})

// A payment that lands during the export neither duplicates nor drops a row (I9).
describe('a payment landing between two pages', () => {
  const ids = async (): Promise<string[]> => {
    await synced()
    const read = await sparkReadHistoryForExport()
    return read.state === 'read' ? read.items.map(item => item.id) : []
  }

  test('a new one changes no page and is not doubled', async () => {
    store = Array.from({ length: EXPORT_PAGE_SIZE + 10 }, (_, n) => pay(n))
    const before = store.map(p => p.id)
    afterPage = call => {
      if (call === 1) {
        store.push({ ...pay(9999), timestamp: BigInt(Math.floor(Date.now() / 1000)) })
      }
    }
    const read = await ids()
    expect(new Set(read).size).toBe(read.length)
    expect(read.slice(0, before.length)).toEqual(before)
  })

  test('one the sync dates back among read pages is read once, and none is dropped', async () => {
    store = Array.from({ length: EXPORT_PAGE_SIZE + 10 }, (_, n) => pay(n * 2))
    const before = store.map(p => p.id)
    afterPage = call => {
      if (call === 1) {
        store.push(pay(1))
      }
    }
    const read = await ids()
    expect(new Set(read).size).toBe(read.length)
    expect(before.every(id => read.includes(id))).toBe(true)
  })
})

// Pending and failed never enter the file as completed (I10).
test('pending and failed rows, an SDK Completed leg among them, never reach the file as completed', async () => {
  const amm = (status: number) => ({
    tag: 'Spark',
    inner: {
      conversionInfo: {
        tag: 'Amm',
        inner: { poolId: '03', conversionId: 'c', status, purpose: { tag: 'SelfTransfer' } },
      },
    },
  })
  store = [
    pay(1),
    pay(2, { status: 1 }),
    pay(3, { status: 2 }),
    pay(4, { paymentType: PaymentType.Receive, details: amm(2) }),
    pay(5, { paymentType: PaymentType.Receive, details: amm(0) }),
  ]
  await synced()
  const read = await sparkReadHistoryForExport()
  if (read.state !== 'read') {
    throw new Error(read.state)
  }
  const statuses = read.items.map(exportStatus)
  expect(statuses).toEqual(['complete', 'pending', 'left', 'left', 'pending'])
  const file = historyCsv(read.items, { quotedOutgoing: 'q', unknownOutgoing: 'u', conversionInPayment: 'c' })
  expect(file.split('\r\n').filter(Boolean)).toHaveLength(2)
})

// The SDK lists a conversion that funded a send, or converted a receive, only as the step of that
// payment, so the mapped row has to carry both sides for the file to state it.
test('a send funded by a conversion and a receive stable balance converted each write their step', async () => {
  const btc = (amount: bigint, fee = 0n) => ({ chain: 0, asset: { ticker: 'BTC', identifier: undefined, decimals: 0 }, amount, fee })
  const usdb = (amount: bigint, fee = 0n) => ({
    chain: 0,
    asset: { ticker: 'USDB', identifier: USDB.identifier, decimals: 6 },
    amount,
    fee,
  })
  const step = (from: unknown, to: unknown) => ({ status: 1, conversions: [{ provider: 0, from, to, status: 1 }] })
  store = [
    pay(1, { amount: 1000n, fees: 3n, conversionDetails: step(usdb(1_265_000n, 10_000n), btc(1003n)) }),
    pay(2, { paymentType: PaymentType.Receive, amount: 1000n, conversionDetails: step(btc(1000n), usdb(790_000n, 10_000n)) }),
  ]
  await synced()
  const read = await sparkReadHistoryForExport()
  if (read.state !== 'read') {
    throw new Error(read.state)
  }
  const file = historyCsv(read.items, { quotedOutgoing: 'q', unknownOutgoing: 'u', conversionInPayment: 'c' })
  const amounts = file
    .split('\r\n')
    .slice(1, -1)
    .map(line => line.split(',').slice(1, 7).concat(line.split(',')[10]))
  expect(amounts).toEqual([
    ['1.265', 'USDB', '0.00001003', 'BTC', '', '', 'c'],
    ['0.00001000', 'BTC', '', '', '0.00000003', 'BTC', ''],
    ['', '', '0.00001000', 'BTC', '', '', ''],
    ['0.00001000', 'BTC', '0.79', 'USDB', '', '', 'c'],
  ])
})

test("the rows carry the wallet's own notes", async () => {
  store = [pay(1), pay(2)]
  await setNote('w_a', 'p0001', 'Rent, "December"')
  await setNote('w_b', 'p0002', 'Not this wallet')
  await synced()
  const read = await sparkReadHistoryForExport()
  expect(read.state === 'read' && read.items.map(item => item.note)).toEqual(['Rent, "December"', undefined])
})

// A file without the notes it should carry says nothing of what it lacks, so a notes read the platform
// refuses fails the export. The list it shares the rows with still answers, without notes.
test('a notes read the platform refuses fails the export, and the list still answers without notes', async () => {
  store = [pay(1)]
  await setNote('w_a', 'p0001', 'Rent')
  await synced()
  const notes = `${RNFS.DocumentDirectoryPath}/payment-notes/w_a.json`
  const real = RNFS.readFile.bind(RNFS)
  jest.spyOn(RNFS, 'readFile').mockImplementation((async (at: string, encoding?: string) => {
    if (at === notes) {
      throw new Error('EACCES')
    }
    return real(at, encoding)
  }) as never)

  await expect(sparkReadHistoryForExport()).rejects.toThrow('EACCES')
  const listed = await sparkListHistory()
  expect(listed.map(item => [item.id, item.note])).toEqual([['p0001', undefined]])
})

// Only the connected wallet, and only while it is the session's active one (I11).
describe('which wallet', () => {
  test('the decoy session, with the SDK still on the wallet before it, reads nothing', async () => {
    store = [pay(1)]
    await synced()
    jest.mocked(getActiveWalletId).mockResolvedValue('w_decoy')
    await expect(sparkReadHistoryForExport()).rejects.toBeInstanceOf(ExportWalletNotActive)
    expect(sdk.listPayments).not.toHaveBeenCalled()
  })

  test('a switch while the pages are read gives no rows', async () => {
    store = Array.from({ length: EXPORT_PAGE_SIZE + 1 }, (_, n) => pay(n))
    await synced()
    afterPage = call => {
      if (call === 1) {
        disconnectSpark().catch(() => undefined)
      }
    }
    await expect(sparkReadHistoryForExport()).rejects.toBeInstanceOf(ExportWalletNotActive)
  })

  test('no connection reads nothing', async () => {
    await disconnectSpark()
    await expect(sparkReadHistoryForExport()).rejects.toThrow('spark not connected')
  })
})
