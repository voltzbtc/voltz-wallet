import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import '../src/i18n'
import { HistoryExportSheet } from '../src/components/HistoryExportSheet'
import { GradientButton } from '../src/components/GradientButton'
import { Skeleton } from '../src/components/Skeleton'
import type { HistoryItem } from '../src/wallet/payment'
import { shareCsvFile } from '../src/wallet/addressCard'
import { ExportWalletNotActive, sparkReadHistoryForExport } from '../src/wallet/spark'
import { getActiveWalletId, loadRegistry } from '../src/wallet/walletRegistry'
import { loadWalletMeta } from '../src/wallet/walletMeta'

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkReadHistoryForExport: jest.fn(),
}))
jest.mock('../src/wallet/addressCard', () => ({
  ...jest.requireActual('../src/wallet/addressCard'),
  shareCsvFile: jest.fn(async () => undefined),
}))
// The session's view: three wallets on the device, the session's active one among them.
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(),
  loadRegistry: jest.fn(),
}))
jest.mock('../src/wallet/walletMeta', () => ({
  loadWalletMeta: jest.fn(),
}))

type Tree = ReactTestRenderer.ReactTestRenderer

const NAMES: Record<string, string> = { fp_a: 'Spending', fp_b: 'Savings', fp_c: 'Travel' }
const ALL = [
  { id: 'w_a', fingerprint: 'fp_a' },
  { id: 'w_b', fingerprint: 'fp_b' },
  { id: 'w_c', fingerprint: 'fp_c' },
]

const item = (id: string, status: HistoryItem['status']): HistoryItem => ({
  id,
  direction: 'sent',
  status,
  amountSat: 21_000,
  feesSat: 0,
  timestamp: 1_765_000_000,
  asset: null,
})

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getActiveWalletId).mockResolvedValue('w_b')
  jest.mocked(loadRegistry).mockResolvedValue({ wallets: ALL, active: 'w_b' })
  jest.mocked(loadWalletMeta).mockImplementation(async (fp: string) => ({ name: NAMES[fp] }) as never)
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({
    state: 'read',
    walletId: 'w_b',
    items: [item('a', 'complete'), item('b', 'complete'), item('c', 'pending'), item('d', 'failed')],
  })
})

async function render(): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<HistoryExportSheet visible onClose={() => undefined} />)
  })
  return tree
}

function shown(tree: Tree): string {
  return tree.root
    .findAllByType(Text)
    .map(node => (Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children ?? '')))
    .join(' | ')
}

const button = (tree: Tree, label: string) => tree.root.findAllByType(GradientButton).find(n => n.props.label === label)

test('ready: names the wallet, counts the completed payments and the pending ones left out', async () => {
  const tree = await render()
  const text = shown(tree)
  expect(text).toContain('Savings')
  expect(text).toContain('Completed payments')
  expect(text).toContain('1 pending')
  expect(button(tree, 'Export CSV')?.props.disabled).toBe(false)
  expect(text).not.toMatch(/\b2 pending|failed/)
})

// Both counts are numbers the locale groups, the pending one as the completed one.
test('the pending count is grouped as the language groups numbers', async () => {
  const many = Array.from({ length: 1234 }, (_, i) => item(`p${i}`, 'pending'))
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'read', walletId: 'w_b', items: [item('a', 'complete'), ...many] })
  const text = shown(await render())
  expect(text).toContain('1,234 pending')
})

// A completed conversion leg the SDK has not linked away yet writes no row, since the trade is stated
// once, on the leg that arrived.
const unlinkedLeg: HistoryItem = {
  ...item('leg', 'complete'),
  direction: 'converted',
  conversion: { status: 'complete', automatic: false, to: { ticker: 'USDB', assetId: 'x', amount: '0.79' } },
}

test('the completed count is the rows the file holds, not the items that completed', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({
    state: 'read',
    walletId: 'w_b',
    items: [item('a', 'complete'), item('b', 'complete'), unlinkedLeg],
  })
  const tree = await render()
  const counts = tree.root.findAllByType(Text).map(node => String(node.props.children))
  expect(counts).toContain('2')
  expect(counts).not.toContain('3')
  await ReactTestRenderer.act(async () => {
    button(tree, 'Export CSV')!.props.onPress()
  })
  expect(jest.mocked(shareCsvFile).mock.calls[0][0].split('\r\n').filter(Boolean)).toHaveLength(3)
})

test('empty: completed items that write no row offer no export', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'read', walletId: 'w_b', items: [unlinkedLeg] })
  const tree = await render()
  expect(shown(tree)).toContain('No completed payments')
  expect(button(tree, 'Export CSV')).toBeUndefined()
})

// A send to another network the provider refunded, and its refund, linked as the export read links them.
const refundedSend: HistoryItem = {
  ...item('send', 'failed'),
  amountSat: 30_000,
  transferRef: 'send-transfer',
  crossChainSend: { chain: 'bsc', asset: 'USDT', estimatedOut: '20', refund: { txHash: 'h', found: { paymentId: 'back', walletId: 'w_b' } } },
}
const refundOf = (amountSat: number): HistoryItem => ({
  ...item('back', 'complete'),
  direction: 'received',
  amountSat,
  timestamp: 1_765_003_600,
  refundOf: { send: { paymentId: 'send', walletId: 'w_b' }, chain: 'bsc' },
})

test('a send returned whole counts and writes nothing, and one returned short is a cost in the language', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'read', walletId: 'w_b', items: [refundedSend, refundOf(30_000)] })
  expect(shown(await render())).toContain('No completed payments')

  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({
    state: 'read',
    walletId: 'w_b',
    items: [item('a', 'complete'), refundedSend, refundOf(29_000)],
  })
  const tree = await render()
  expect(tree.root.findAllByType(Text).map(node => String(node.props.children))).toContain('2')
  await ReactTestRenderer.act(async () => {
    button(tree, 'Export CSV')!.props.onPress()
  })
  const lines = jest.mocked(shareCsvFile).mock.calls[0][0].split('\r\n').filter(Boolean)
  expect(lines).toHaveLength(3)
  expect(lines[2]).toBe('2025-12-06 06:46:40,0.00001000,BTC,,,,,,,cost,Part of a send to BNB Chain that was not refunded,send-transfer')
})

test('export shares only the completed rows, and a second tap while it runs is ignored', async () => {
  let finish!: () => void
  jest.mocked(shareCsvFile).mockImplementation(() => new Promise<void>(resolve => (finish = resolve)))
  const tree = await render()
  await ReactTestRenderer.act(async () => {
    button(tree, 'Export CSV')!.props.onPress()
    button(tree, 'Export CSV')!.props.onPress()
  })
  expect(button(tree, 'Export CSV')?.props.loading).toBe(true)
  expect(shareCsvFile).toHaveBeenCalledTimes(1)
  const [text, name] = jest.mocked(shareCsvFile).mock.calls[0]
  expect(text.split('\r\n').filter(Boolean)).toHaveLength(3)
  expect(name).toMatch(/^voltz-history-\d{4}-\d{2}-\d{2}\.csv$/)
  await ReactTestRenderer.act(async () => finish())
  expect(button(tree, 'Export CSV')?.props.loading).toBe(false)
})

// A connection that has not synced keeps the reading state and makes no file (I8).
test('waiting: counts stay skeletons and the export cannot start', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'waiting' })
  const tree = await render()
  expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThanOrEqual(2)
  expect(button(tree, 'Export CSV')?.props.disabled).toBe(true)
  await ReactTestRenderer.act(async () => button(tree, 'Export CSV')!.props.onPress())
  expect(shareCsvFile).not.toHaveBeenCalled()
})

test('stale: says the history may be incomplete, offers no export and makes no file', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'stale' })
  const tree = await render()
  expect(shown(tree)).toContain('may be incomplete')
  expect(button(tree, 'Export CSV')).toBeUndefined()
  expect(button(tree, 'Try again')).toBeDefined()
  expect(shareCsvFile).not.toHaveBeenCalled()
})

test('failed: a read that fails makes no file and Try again reads again', async () => {
  jest.mocked(sparkReadHistoryForExport).mockRejectedValueOnce(new Error('db'))
  const tree = await render()
  expect(shown(tree)).toContain('could not be read')
  expect(button(tree, 'Export CSV')).toBeUndefined()
  await ReactTestRenderer.act(async () => button(tree, 'Try again')!.props.onPress())
  expect(button(tree, 'Export CSV')?.props.disabled).toBe(false)
})

test('empty: nothing completed says so and offers no export', async () => {
  jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'read', walletId: 'w_b', items: [item('c', 'pending')] })
  const tree = await render()
  expect(shown(tree)).toContain('No completed payments')
  expect(button(tree, 'Export CSV')).toBeUndefined()
})

// The sheet names only the session's wallet, and a read of another wallet fills nothing (I11).
describe('which wallet', () => {
  test('of three wallets, only the session one is named', async () => {
    const text = shown(await render())
    expect(text).toContain('Savings')
    expect(text).not.toMatch(/Spending|Travel/)
  })

  test('the decoy session, with the SDK on the wallet before it, shows no rows of that wallet', async () => {
    jest.mocked(sparkReadHistoryForExport).mockRejectedValue(new ExportWalletNotActive())
    const tree = await render()
    expect(shown(tree)).toContain('could not be read')
    expect(shown(tree)).not.toContain('Completed payments')
  })

  test('rows read from a wallet other than the one named are not offered', async () => {
    jest.mocked(sparkReadHistoryForExport).mockResolvedValue({ state: 'read', walletId: 'w_a', items: [item('a', 'complete')] })
    const tree = await render()
    expect(button(tree, 'Export CSV')).toBeUndefined()
    expect(shareCsvFile).not.toHaveBeenCalled()
  })
})
