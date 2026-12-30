import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, AppState, Dimensions, StyleSheet, Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { Amount } from '../src/components/Amount'
import { Notice } from '../src/components/Notice'
import { SuccessMark } from '../src/components/SuccessMark'
import { TabIcon } from '../src/components/TabIcon'
import { FontScaleProvider } from '../src/components/Text'
import { TransactionDetailSheet } from '../src/components/TransactionDetailSheet'
import { UnderLock } from '../src/components/UnderLock'
import { RECEIPT_LIST_WAIT_MS, RECEIPT_WAIT_MS } from '../src/hooks/useReceiptCheck'
import { SWAP_GUARD_MS } from '../src/hooks/useSwapGuard'
import { ReceiptCheckScreen, VIEW_WAIT_MS } from '../src/screens/ReceiptCheckScreen'
import type { HistoryItem } from '../src/wallet/payment'
import type { AskedPayment, OwnPayment, ReceiptInvoice } from '../src/wallet/receiptCheck'
import { setSession } from '../src/wallet/session'
import { loadWalletMeta } from '../src/wallet/walletMeta'
import {
  ReceiptWalletNotActive,
  connectActiveSpark,
  sparkAskPaymentHash,
  sparkFindByPaymentHash,
  sparkGetLinkedPayment,
  sparkReadPaymentOfHash,
  sparkReadReceiptInvoice,
  sparkRefreshWallet,
  sparkWatchReceipt,
} from '../src/wallet/spark'
import { HASH, INVOICE, PREIMAGE } from './support/receiptProof'
import { restoreWindow, setWindow } from './support/window'
import { radius } from '../src/theme'

// The screen that says whether a receipt's payment reached the open wallet, over the real verdict, registry and
// session, with the SDK's reads as doubles that can answer, fail, stay silent and answer late.

const mockConnected = new Set<() => void>()
const mockSwitched = new Set<(id: string) => void>()
const mockEars = new Set<() => void>()
jest.mock('../src/wallet/spark', () => {
  class MockNotActive extends Error {}
  return {
    ReceiptWalletNotActive: MockNotActive,
    connectActiveSpark: jest.fn(),
    onSparkConnected: (cb: () => void) => {
      mockConnected.add(cb)
      cb()
      return () => mockConnected.delete(cb)
    },
    sparkReadReceiptInvoice: jest.fn(),
    sparkFindByPaymentHash: jest.fn(),
    sparkAskPaymentHash: jest.fn(),
    sparkReadPaymentOfHash: jest.fn(),
    sparkGetLinkedPayment: jest.fn(),
    sparkRefreshWallet: jest.fn(),
    sparkWatchReceipt: jest.fn(),
  }
})
jest.mock('../src/wallet/wallet', () => ({
  onActiveWalletChanged: (cb: (id: string) => void) => {
    mockSwitched.add(cb)
    return () => mockSwitched.delete(cb)
  },
}))
jest.mock('../src/components/TransactionDetailSheet', () => ({ TransactionDetailSheet: jest.fn(() => null) }))
// The suite's own Skeleton draws nothing, and the shape of the waiting screen is the sizes it is given.
jest.mock('../src/components/Skeleton', () => {
  const { createElement } = jest.requireActual('react')
  const { View } = jest.requireActual('react-native')
  return {
    Skeleton: ({ width = '100%', height = 16, borderRadius = 8, style }: Record<string, unknown>) =>
      createElement(View, { testID: 'skeleton', style: [{ width, height, borderRadius }, style] }),
  }
})
jest.mock('../src/wallet/deviceLocale', () => ({
  deviceDateTimePrefs: () => ({ locale: 'en-US', use24Hour: true }),
}))
const mockNames: Record<string, string> = { aaaa1111: 'Shop', bbbb2222: 'Savings' }
jest.mock('../src/wallet/walletMeta', () => ({
  loadWalletMeta: jest.fn(async (fp: string) => ({ name: mockNames[fp] })),
}))
const mockReplace = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: mockReplace }),
  useRoute: () => {
    const proof = jest.requireActual('./support/receiptProof')
    return { params: { invoice: proof.INVOICE, preimage: proof.PREIMAGE } }
  },
}))

type Tree = ReactTestRenderer.ReactTestRenderer

const A = { id: 'w_a', fingerprint: 'aaaa1111' }
const B = { id: 'w_b', fingerprint: 'bbbb2222' }
const wallets = (list: { id: string; fingerprint: string }[], active: string) =>
  RNFS.writeFile(`${RNFS.DocumentDirectoryPath}/wallets.json`, JSON.stringify({ wallets: list, active }), 'utf8')

// 12:00 UTC, so the day is the same wherever the suite runs.
const MADE_AT = Date.UTC(2026, 11, 30, 12) / 1000
const OTHER_PROOF = '21'.repeat(32)
const paper = (over: Partial<ReceiptInvoice> = {}): ReceiptInvoice => ({
  invoice: INVOICE,
  paymentHash: HASH,
  mainnet: true,
  amountMsat: 21_000_000n,
  madeAt: MADE_AT - 60,
  ...over,
})
const own = (over: Partial<OwnPayment> = {}): OwnPayment => ({
  id: 'r1',
  direction: 'received',
  status: 'complete',
  amountSat: 21_000,
  madeAt: MADE_AT,
  invoice: INVOICE,
  htlc: 'shared',
  ...over,
})
const asked = (over: Partial<AskedPayment> = {}): AskedPayment => ({
  id: 'r1',
  direction: 'received',
  amountSat: 21_000,
  madeAt: MADE_AT,
  htlc: 'shared',
  ...over,
})
const of = <T,>(answer: T, walletId = 'w_a') => ({ walletId, answer })
const never = <T,>() => new Promise<T>(() => undefined)
function later<T>() {
  let answer!: (value: T) => void
  let fail!: (err: unknown) => void
  const reading = new Promise<T>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  return { reading, answer, fail }
}

const connects = jest.mocked(connectActiveSpark)
const invoices = jest.mocked(sparkReadReceiptInvoice)
const lists = jest.mocked(sparkFindByPaymentHash)
const lookups = jest.mocked(sparkAskPaymentHash)
const records = jest.mocked(sparkReadPaymentOfHash)
const links = jest.mocked(sparkGetLinkedPayment)
const watches = jest.mocked(sparkWatchReceipt)

let trees: Tree[] = []
let said: string[] = []
let toApp: (state: string) => void
const appListeners = new Set<(state: string) => void>()

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    for (let i = 0; i < 40; i++) {
      await Promise.resolve()
    }
  })
}
const pass = async (ms: number): Promise<void> => {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
  await flush()
}
const act = async (what: () => unknown): Promise<void> => {
  await ReactTestRenderer.act(async () => {
    what()
  })
  await flush()
}
async function open(): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ReceiptCheckScreen />)
  })
  trees.push(tree)
  await flush()
  return tree
}

// In a phone's window at a system text size, as the app draws it under its provider.
async function openAt(width: number, height: number, fontScale: number): Promise<Tree> {
  setWindow(width, height, fontScale)
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <ReceiptCheckScreen />
      </FontScaleProvider>,
    )
  })
  trees.push(tree)
  await flush()
  return tree
}

// Every paragraph as it is read, one a line: a figure and its unit are two runs of one.
function words(tree: Tree): string {
  const textOf = (node: ReactTestRenderer.ReactTestInstance | string): string =>
    typeof node === 'string' ? node : node.children.map(textOf).join('')
  const inText = (node: ReactTestRenderer.ReactTestInstance | null): boolean =>
    node !== null && (node.type === Text || inText(node.parent))
  return tree.root
    .findAllByType(Text)
    .filter(node => !inText(node.parent))
    .map(textOf)
    .join('\n')
}
const state = (tree: Tree): string =>
  tree.root
    .findAll(n => typeof n.type === 'string' && String(n.props.testID ?? '').startsWith('receipt-'))
    .map(n => n.props.testID.replace('receipt-', ''))
    .join()
const pressable = (tree: Tree, label: string) =>
  tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .filter(n => n.props.label === label)[0]
const press = async (tree: Tree, label: string): Promise<void> => {
  await pass(SWAP_GUARD_MS)
  await act(() => pressable(tree, label).props.onPress())
}
const detail = () => jest.mocked(TransactionDetailSheet).mock.calls.at(-1)?.[0].item ?? null
const text = (key: string, opts?: Record<string, unknown>) => i18n.t(`receiptCheck.${key}`, opts)

const SATS = '21\u00A0000'
const WHEN = /12\/30\/2026 · \d\d:\d\d/
const RETRY = 'Try again'
const OTHER = 'Check another receipt'
const VIEW = 'View payment'

beforeEach(async () => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  await i18n.changeLanguage('en-US')
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  setSession({ kind: 'full' })
  await wallets([A], 'w_a')
  connects.mockReset().mockResolvedValue(undefined)
  invoices.mockReset().mockResolvedValue(of(paper()))
  lists.mockReset().mockResolvedValue(of([]))
  lookups.mockReset().mockResolvedValue(of([]))
  records.mockReset().mockRejectedValue(new Error('no such payment'))
  links.mockReset().mockResolvedValue({ id: 'r1' } as HistoryItem)
  jest.mocked(sparkRefreshWallet).mockReset().mockResolvedValue(undefined)
  watches.mockReset().mockImplementation(async cb => {
    mockEars.add(cb)
    return () => mockEars.delete(cb)
  })
  mockEars.clear()
  said = []
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(line => {
    said.push(line)
  })
  appListeners.clear()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
    appListeners.add(cb as (state: string) => void)
    return { remove: () => appListeners.delete(cb as (state: string) => void) } as never
  })
  toApp = next => appListeners.forEach(cb => cb(next))
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => trees.forEach(tree => tree.unmount()))
  trees = []
  restoreWindow()
  expect([mockEars.size, mockConnected.size, mockSwitched.size, appListeners.size]).toEqual([0, 0, 0, 0])
  setSession({ kind: 'full' })
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const event = () => act(() => [...mockEars].forEach(cb => cb()))

type Case = {
  name: string
  given: () => void
  state: string
  title: string
  body?: string[]
  sats?: boolean
  date?: boolean
  view?: boolean
  warns?: boolean
}
const holds = (list: OwnPayment[], lookup: AskedPayment[] | null = []) => () => {
  lists.mockResolvedValue(of(list))
  if (lookup) {
    lookups.mockResolvedValue(of(lookup))
  } else {
    lookups.mockRejectedValue(new Error('refused'))
  }
}
const mismatched = (list: OwnPayment[]) => () => {
  invoices.mockResolvedValue(of(paper({ paymentHash: OTHER_PROOF })))
  lists.mockResolvedValue(of(list))
}
// A figure and its unit never wrap apart, so a no-break space stands between them.
const amount = `${SATS}\u00A0sats`

const CASES: Case[] = [
  { name: 'an invoice that does not read', given: () => invoices.mockResolvedValue(of(null)), state: 'unreadable', title: 'damaged' },
  {
    name: 'a test network',
    given: () => invoices.mockResolvedValue(of(paper({ mainnet: false }))),
    state: 'testnet',
    title: 'testnet',
    body: ['testnetText'],
  },
  { name: 'a proof of another payment', given: mismatched([]), state: 'mismatch', title: 'mismatch', body: ['mismatchText'] },
  {
    name: 'a proof of another payment, with a completed receive',
    given: mismatched([own()]),
    state: 'mismatch',
    title: 'mismatch',
    body: ['mismatchText', 'mismatchReceived'],
    view: true,
  },
  {
    name: 'a proof of another payment, with a pending receive, which adds nothing',
    given: mismatched([own({ status: 'pending' })]),
    state: 'mismatch',
    title: 'mismatch',
    body: ['mismatchText'],
  },
  {
    name: 'a completed receive',
    given: holds([own()]),
    state: 'received',
    title: 'received',
    body: ['compare'],
    sats: true,
    date: true,
    view: true,
  },
  {
    name: 'a completed receive of an invoice with no amount',
    given: () => {
      invoices.mockResolvedValue(of(paper({ amountMsat: null })))
      lists.mockResolvedValue(of([own()]))
    },
    state: 'received',
    title: 'received',
    body: ['noAmount', 'compare'],
    sats: true,
    date: true,
    view: true,
  },
  {
    name: 'a completed receive of another amount',
    given: () => {
      invoices.mockResolvedValue(of(paper({ amountMsat: 210_000_000n })))
      lists.mockResolvedValue(of([own()]))
    },
    state: 'otherAmount',
    title: 'otherAmount',
    body: ['otherAmountWarning'],
    sats: true,
    date: true,
    view: true,
    warns: true,
  },
  {
    name: 'a completed send',
    given: holds([own({ direction: 'sent' })]),
    state: 'sent',
    title: 'sent',
    body: ['sentText'],
    sats: true,
    view: true,
  },
  {
    name: 'a pending receive whose proof is out',
    given: holds([own({ status: 'pending' })]),
    state: 'onItsWay',
    title: 'onItsWay',
    body: ['onItsWayText'],
  },
  {
    name: 'a receive the operators hold and the record lacks',
    given: holds([], [asked()]),
    state: 'onItsWay',
    title: 'onItsWay',
    body: ['onItsWayText'],
  },
  {
    name: 'a receive on its way of another amount',
    given: () => {
      invoices.mockResolvedValue(of(paper({ amountMsat: 210_000_000n })))
      lookups.mockResolvedValue(of([asked()]))
    },
    state: 'onItsWay',
    title: 'onItsWay',
    body: ['onItsWayText', 'otherAmountWarning'],
    warns: true,
  },
  {
    name: 'a failed receive',
    given: holds([own({ status: 'failed', htlc: 'returned' })]),
    state: 'notCompleted',
    title: 'notCompleted',
    body: ['notCompletedText'],
  },
  {
    name: 'a failed receive with no answer from the operators',
    given: holds([own({ status: 'failed', htlc: 'returned' })], null),
    state: 'notCompleted',
    title: 'notCompleted',
    body: ['notCompletedText', 'historyIncomplete'],
  },
  {
    name: 'a send that did not complete',
    given: holds([own({ direction: 'sent', status: 'failed', htlc: 'returned' })]),
    state: 'triedToSend',
    title: 'triedToSend',
    body: ['triedToSendText'],
    sats: true,
  },
  { name: 'both answers empty', given: holds([]), state: 'notHere', title: 'notHere', body: ['notHereText'] },
  {
    name: 'both answers empty for an invoice from before the operators kept the data',
    given: () => invoices.mockResolvedValue(of(paper({ madeAt: Date.UTC(2026, 0, 31) / 1000 }))),
    state: 'cannotTell',
    title: 'cannotTell',
    body: ['notUpdated'],
  },
  {
    name: 'a held receive, which is evidence of nothing',
    given: holds([own({ status: 'pending', htlc: 'held', amountSat: 1 })], [asked({ htlc: 'held', amountSat: 1 })]),
    state: 'cannotTell',
    title: 'cannotTell',
    body: ['notUpdated'],
  },
  { name: 'no answer from the operators', given: holds([], null), state: 'cannotTell', title: 'cannotTell', body: ['offline'] },
]
const BODY = [
  'testnetText', 'mismatchText', 'mismatchReceived', 'compare', 'noAmount', 'otherAmountWarning', 'sentText', 'onItsWayText',
  'notCompletedText', 'historyIncomplete', 'triedToSendText', 'notHereText', 'notUpdated', 'offline',
]
const TITLES = [
  'damaged', 'testnet', 'mismatch', 'received', 'otherAmount', 'sent', 'onItsWay', 'notCompleted', 'triedToSend', 'notHere', 'cannotTell',
]
const filled = (key: string) => text(key, { amount, date: '12/30/2026' })

describe('each state', () => {
  test.each(['en-US', 'pt-BR'].flatMap(code => CASES.map(c => [code, c.name, c] as const)))('%s, %s', async (code, _, c) => {
    await i18n.changeLanguage(code)
    c.given()
    const tree = await open()
    expect(state(tree)).toBe(c.state)
    const shown = words(tree).split('\n')
    expect(TITLES.filter(key => shown.includes(filled(key)))).toEqual([c.title])
    expect(BODY.filter(key => shown.includes(filled(key))).sort()).toEqual([...(c.body ?? [])].sort())
    expect(shown.some(line => line === amount)).toBe(c.sats ?? false)
    expect(shown.some(line => WHEN.test(line))).toBe(c.date ?? false)
    expect(tree.root.findAllByType(SuccessMark)).toHaveLength(c.state === 'received' ? 1 : 0)
    expect(tree.root.findAllByType(Notice)).toHaveLength(c.warns ? 1 : 0)
    const icon = tree.root.findAllByType(TabIcon).filter(n => n.props.size === 32).map(n => n.props.name)
    expect(icon).toEqual(c.state === 'received' ? [] : [c.state === 'mismatch' ? 'alert' : 'document'])
    expect(pressable(tree, text('view')) !== undefined).toBe(c.view ?? false)
    expect(pressable(tree, text('other')).props.variant).toBe(c.state === 'cannotTell' ? 'secondary' : 'primary')
    expect(pressable(tree, i18n.t('common.retry')) !== undefined).toBe(c.state === 'cannotTell')
  })

  test('covers every one the verdict can give', () => {
    expect([...new Set(CASES.map(c => c.state))].sort()).toEqual(
      ['cannotTell', 'mismatch', 'notCompleted', 'notHere', 'onItsWay', 'otherAmount', 'received', 'sent', 'testnet', 'triedToSend', 'unreadable'],
    )
  })

  test.each([
    [844, 96],
    [700, 96],
    [699, 40],
    [569, 40],
  ])('in a window %i tall the paid mark is %i, so what decides stays over the footer', async (height, size) => {
    const window = Dimensions.get('window')
    ReactTestRenderer.act(() => Dimensions.set({ window: { ...window, height } }))
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    expect(tree.root.findByType(SuccessMark).props.size).toBe(size)
    ReactTestRenderer.act(() => Dimensions.set({ window }))
  })

  test('a payment with no time under a proof that does not match draws neither its line nor View', async () => {
    mismatched([own({ madeAt: null })])()
    const tree = await open()
    expect(state(tree)).toBe('mismatch')
    expect(words(tree)).not.toContain('tied to this code')
    expect(pressable(tree, VIEW)).toBeUndefined()
  })

  test('a record with no time draws no date, and never 1970', async () => {
    lists.mockResolvedValue(of([own({ madeAt: null })]))
    const tree = await open()
    expect(state(tree)).toBe('received')
    expect(words(tree)).not.toContain('Made on')
    expect(words(tree)).not.toMatch(/19(69|70)/)
  })
})

describe('at the largest text the answer and the amount are whole in the first view', () => {
  const titled = (tree: Tree) => tree.root.findByProps({ role: 'title' }).props
  const LARGEST = 3.143

  test.each(CASES.map(c => [c.name, c] as const))('%s', async (_, c) => {
    c.given()
    const tree = await openAt(402, 874, LARGEST)
    const figures = tree.root.findAllByType(Amount)
    const capped = c.state === 'received' || c.state === 'otherAmount'
    expect(figures).toHaveLength(capped ? 1 : 0)
    // A title with no amount in its group follows the system size, as its text does.
    expect(titled(tree).maxFontSizeMultiplier).toBe(capped ? 2 : undefined)
    if (capped) {
      // The figure's box is its own line of 48 at twice its size, and not at three times.
      const box = StyleSheet.flatten(figures[0]!.findAllByType(Text)[0]!.props.style)
      expect(box.minHeight).toBe(96)
    }
  })

  test('nothing that decides is cut, whatever the size', async () => {
    invoices.mockResolvedValue(of(paper({ amountMsat: 210_000_000n })))
    lists.mockResolvedValue(of([own()]))
    const tree = await openAt(402, 874, LARGEST)
    expect(state(tree)).toBe('otherAmount')
    expect(titled(tree).lines).toBeUndefined()
    const cut = tree.root.findAllByType(Text).filter(n => n.props.numberOfLines !== undefined)
    // The amount alone keeps one line, and shrinks to it.
    expect(cut.map(n => n.props.adjustsFontSizeToFit)).toEqual([true])
    expect(words(tree)).toContain(amount)
  })

  test.each([
    [1, 96],
    [1.786, 96],
    [2, 40],
    [LARGEST, 40],
  ])('at %s the paid mark is %i, since the title stops growing where the mark gives way', async (scale, size) => {
    lists.mockResolvedValue(of([own()]))
    const tree = await openAt(402, 874, scale)
    expect(tree.root.findByType(SuccessMark).props.size).toBe(size)
  })

  test('a narrow window at the default text size keeps its mark', async () => {
    lists.mockResolvedValue(of([own()]))
    const tree = await openAt(280, 720, 1)
    expect(tree.root.findByType(SuccessMark).props.size).toBe(96)
  })
})

describe('the figure is the record\'s (I1, I8)', () => {
  test.each([
    ['received', holds([own()])],
    ['on its way', holds([], [asked()])],
    ['not completed', holds([own({ status: 'failed' })])],
    ['of another proof', () => lists.mockResolvedValue(of([own()]))],
  ])('a receipt altered to ten times the amount never draws its own, %s', async (name, given) => {
    given()
    invoices.mockResolvedValue(
      of(paper({ amountMsat: 210_000_000n, ...(name === 'of another proof' ? { paymentHash: OTHER_PROOF } : {}) })),
    )
    const tree = await open()
    expect(state(tree)).not.toBe('received')
    expect(words(tree)).toContain(amount)
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/210.?000/)
    expect(said.join()).not.toMatch(/210.?000/)
  })

  test('a pending receive never draws the paid mark, and says not to count it', async () => {
    lists.mockResolvedValue(of([own({ status: 'pending' })]))
    const tree = await open()
    expect(tree.root.findAllByType(SuccessMark)).toHaveLength(0)
    expect(words(tree)).toContain('Do not count it as received until this screen changes.')
  })
})

const reading = (tree: Tree) => state(tree) === 'reading'
const lateName = () => {
  const late = later<{ name?: string }>()
  jest.mocked(loadWalletMeta).mockReturnValueOnce(late.reading)
  return late
}
const says = (tree: Tree, key: string) => words(tree).split('\n').includes(filled(key))
const checkFailed = "Couldn't check this payment right now. Try again."

describe('a read in flight, failed, silent and late', () => {
  test.each([
    ['the connection', () => connects.mockReturnValue(never())],
    ['the invoice', () => invoices.mockReturnValue(never())],
    ['the list', () => lists.mockReturnValue(never())],
    ['the lookup', () => lookups.mockReturnValue(never())],
    ['the record the lookup named', () => {
      lookups.mockResolvedValue(of([asked()]))
      records.mockReturnValue(never())
    }],
  ])('%s in flight draws the skeleton, with no button and nothing said', async (_, given) => {
    given()
    const tree = await open()
    await pass(1_000)
    expect(reading(tree)).toBe(true)
    expect(pressable(tree, OTHER)).toBeUndefined()
    expect(words(tree)).toBe('')
    expect(said).toEqual([])
  })

  test('the connection failed is offline, and one that comes up later is read', async () => {
    connects.mockRejectedValueOnce(new Error('no network'))
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    expect(says(tree, 'offline')).toBe(true)
    expect(invoices).not.toHaveBeenCalled()
    await act(() => mockConnected.forEach(cb => cb()))
    expect(state(tree)).toBe('received')
  })

  test('the connection silent is offline at the limit, and its late answer is taken', async () => {
    const late = later<void>()
    connects.mockReturnValue(late.reading)
    const tree = await open()
    await pass(RECEIPT_WAIT_MS - 1)
    expect(reading(tree)).toBe(true)
    await pass(1)
    expect(says(tree, 'offline')).toBe(true)
    await act(() => late.answer())
    expect(state(tree)).toBe('notHere')
  })

  test('a connection a newer one replaced is waited for, under the one limit', async () => {
    const superseded = Object.assign(new Error(), { name: 'SparkConnectSuperseded' })
    connects.mockRejectedValueOnce(superseded).mockReturnValue(never())
    const tree = await open()
    await pass(RECEIPT_WAIT_MS - 1_000)
    expect(reading(tree)).toBe(true)
    await act(() => mockConnected.forEach(cb => cb()))
    expect(connects).toHaveBeenCalledTimes(2)
    await pass(1_000)
    expect(says(tree, 'offline')).toBe(true)
  })

  test('the invoice that could not be read is a failed read, never a damaged receipt', async () => {
    invoices.mockRejectedValue(new Error('io'))
    const tree = await open()
    expect(state(tree)).toBe('cannotTell')
    expect(words(tree)).toContain(checkFailed)
  })

  test('the invoice silent is a failed read at the limit, and its late answer is taken', async () => {
    const late = later<{ walletId: string; answer: ReceiptInvoice | null }>()
    invoices.mockReturnValue(late.reading)
    const tree = await open()
    await pass(RECEIPT_WAIT_MS)
    expect(words(tree)).toContain(checkFailed)
    await act(() => late.answer(of(null)))
    expect(state(tree)).toBe('unreadable')
  })

  test('the list failed is a failed read once the operators answered with nothing', async () => {
    lists.mockRejectedValue(new Error('io'))
    const tree = await open()
    expect(lookups).toHaveBeenCalledTimes(1)
    expect(words(tree)).toContain(checkFailed)
    expect(state(tree)).toBe('cannotTell')
  })

  test('the list failed is a yes when the operators lead to a completed record', async () => {
    lists.mockRejectedValue(new Error('io'))
    lookups.mockResolvedValue(of([asked()]))
    records.mockResolvedValue(of(own()))
    const tree = await open()
    expect(records).toHaveBeenCalledWith('r1', HASH)
    expect(state(tree)).toBe('received')
  })

  test('the list silent counts as failed, the operators are asked, and its late yes replaces the answer', async () => {
    const late = later<{ walletId: string; answer: OwnPayment[] }>()
    lists.mockReturnValueOnce(late.reading).mockReturnValue(never())
    const tree = await open()
    expect(lookups).not.toHaveBeenCalled()
    await pass(RECEIPT_LIST_WAIT_MS)
    expect(lookups).toHaveBeenCalledTimes(1)
    expect(words(tree)).toContain(checkFailed)
    await act(() => late.answer(of([own()])))
    expect(state(tree)).toBe('received')
    expect(lookups).toHaveBeenCalledTimes(1)
  })

  test('the list is not waited for by a proof that does not match, which gains its line', async () => {
    const late = later<{ walletId: string; answer: OwnPayment[] }>()
    mismatched([])()
    lists.mockReturnValue(late.reading)
    const tree = await open()
    expect(state(tree)).toBe('mismatch')
    expect(pressable(tree, VIEW)).toBeUndefined()
    expect(said).toEqual([])
    await act(() => late.answer(of([own()])))
    expect(says(tree, 'mismatchReceived')).toBe(true)
    expect(pressable(tree, VIEW)).toBeDefined()
    expect(said).toHaveLength(1)
    expect(lookups).not.toHaveBeenCalled()
  })

  test('the lookup failed is offline', async () => {
    lookups.mockRejectedValue(new Error('refused'))
    const tree = await open()
    expect(says(tree, 'offline')).toBe(true)
  })

  test('the lookup silent is offline at the limit, and its late answer is taken', async () => {
    const late = later<{ walletId: string; answer: AskedPayment[] }>()
    lookups.mockReturnValue(late.reading)
    const tree = await open()
    await pass(RECEIPT_WAIT_MS)
    expect(says(tree, 'offline')).toBe(true)
    await act(() => late.answer(of([])))
    expect(state(tree)).toBe('notHere')
  })

  test('a yes that lands after the screen could not tell replaces it', async () => {
    const late = later<{ walletId: string; answer: AskedPayment[] }>()
    lookups.mockReturnValue(late.reading)
    records.mockResolvedValue(of(own()))
    const tree = await open()
    await pass(RECEIPT_WAIT_MS)
    expect(state(tree)).toBe('cannotTell')
    await act(() => late.answer(of([asked()])))
    expect(state(tree)).toBe('received')
    expect(says(tree, 'cannotTell')).toBe(false)
  })

  test.each([
    ['failed', () => records.mockRejectedValue(new Error('io')), 0],
    ['silent', () => records.mockReturnValue(never()), RECEIPT_WAIT_MS],
    ['of another hash', () => records.mockResolvedValue(of(null)), 0],
    ['still pending', () => records.mockResolvedValue(of(own({ status: 'pending' }))), 0],
  ])('the record the lookup named, %s, is on its way', async (_, given, ms) => {
    lookups.mockResolvedValue(of([asked()]))
    given()
    const tree = await open()
    await pass(ms)
    expect(state(tree)).toBe('onItsWay')
  })

  test('the record the lookup named, late, is taken', async () => {
    const late = later<{ walletId: string; answer: OwnPayment | null }>()
    lookups.mockResolvedValue(of([asked()]))
    records.mockReturnValueOnce(late.reading)
    const tree = await open()
    await pass(RECEIPT_WAIT_MS)
    expect(state(tree)).toBe('onItsWay')
    await act(() => late.answer(of(own())))
    expect(state(tree)).toBe('received')
  })

  test('a send the operators name is read by its id too', async () => {
    lists.mockRejectedValue(new Error('io'))
    lookups.mockResolvedValue(of([asked({ id: 's1', direction: 'sent' })]))
    records.mockResolvedValue(of(own({ id: 's1', direction: 'sent' })))
    expect(state(await open())).toBe('sent')
  })

  test('nobody is asked about a payment the list holds as completed, nor twice in a run', async () => {
    lists.mockResolvedValue(of([own()]))
    await open()
    expect(lookups).not.toHaveBeenCalled()
    lists.mockResolvedValue(of([]))
    await open()
    expect(lookups.mock.calls).toEqual([[HASH]])
  })
})

type Host = ReactTestRenderer.ReactTestRendererJSON
const hosts = (node: Host): Host[] => (node.children ?? []).filter((child): child is Host => typeof child !== 'string')
const every = (node: Host): Host[] => [node, ...hosts(node).flatMap(every)]
const shown = (tree: Tree): Host => tree.toJSON() as Host

// How tall a piece stands at the default text size, by its styles alone: a column adds up, a row is as tall as its
// tallest, and a text takes its line, times three for the note under the card, as it wraps on a phone.
function tall(node: Host): number {
  const style = StyleSheet.flatten(node.props.style) ?? {}
  if (style.position === 'absolute') {
    return 0
  }
  const inside = hosts(node).filter(child => StyleSheet.flatten(child.props.style)?.position !== 'absolute')
  const heights = inside.map(tall)
  const content =
    node.type === 'Text'
      ? (style.lineHeight ?? style.fontSize * 1.2) * (String(node.children?.[0]).startsWith('Compare') ? 3 : 1)
      : style.flexDirection === 'row'
        ? Math.max(0, ...heights)
        : heights.reduce((sum, one) => sum + one, 0) + (style.gap ?? 0) * Math.max(0, inside.length - 1)
  const padding = 2 * (style.paddingVertical ?? style.padding ?? 0) + (style.borderBottomWidth ?? 0)
  const box = style.height ?? node.props.bbHeight ?? content + padding
  return Math.max(box, style.minHeight ?? 0) + (style.marginBottom ?? 0)
}

describe('the screen while it reads takes the shape of a payment received', () => {
  const isState = (child: Host) => String(child.props.testID ?? '').startsWith('receipt-')
  // What the scroll holds, the mark with its title and then the card over the note.
  const body = (tree: Tree) => every(shown(tree)).find(node => hosts(node).some(isState))!
  const card = (tree: Tree) => hosts(hosts(body(tree))[1]!)[0]!
  // What stands under the scroll, which is the footer and the inset of the window under it.
  const footer = (tree: Tree) => hosts(shown(tree)).at(-1)!
  const pieces = (node: Host) => hosts(node).map(tall)

  test.each([
    ['one wallet', [A], 2],
    ['another wallet beside it', [A, B], 3],
  ])('with %s nothing moves when the answer comes', async (_, held, rows) => {
    await wallets(held, 'w_a')
    const late = later<{ walletId: string; answer: OwnPayment[] }>()
    lists.mockReturnValue(late.reading)
    const tree = await openAt(402, 874, 1)
    expect(reading(tree)).toBe(true)
    const waiting = { body: pieces(body(tree)), card: pieces(card(tree)), footer: tall(footer(tree)) }
    expect(waiting.card).toHaveLength(rows)
    // The padding of a footer and a button of 52, with the button's corner.
    expect(waiting.footer).toBe(100)
    const [button] = every(footer(tree)).filter(node => node.props.testID === 'skeleton')
    expect(StyleSheet.flatten(button!.props.style)).toMatchObject({ width: '100%', borderRadius: radius.md })
    await act(() => late.answer(of([own()])))
    expect(state(tree)).toBe('received')
    expect(waiting).toEqual({ body: pieces(body(tree)), card: pieces(card(tree)), footer: tall(footer(tree)) })
  })

  test.each([1, 3.143])('at %s it says nothing and does nothing, the wallet named or not', async scale => {
    await wallets([A, B], 'w_a')
    lists.mockReturnValue(never())
    const tree = await openAt(402, 874, scale)
    expect(reading(tree)).toBe(true)
    expect(tree.root.findAllByType(Text)).toHaveLength(0)
    expect(JSON.stringify(shown(tree))).not.toContain('Shop')
    for (const { props } of every(shown(tree))) {
      expect(props.accessibilityLabel).toBeUndefined()
      expect(props.accessibilityRole).toBeUndefined()
      expect(props.accessible).not.toBe(true)
      expect(props.onClick).toBeUndefined()
    }
    expect(said).toEqual([])
  })

  test.each([
    ['silent', () => undefined, 2],
    ['failed', (late: ReturnType<typeof lateName>) => late.fail(new Error('io')), 2],
    ['late', (late: ReturnType<typeof lateName>) => late.answer({ name: 'Shop' }), 3],
  ])('it has no row for a name that is out, and with one %s past its limit', async (_, then, rows) => {
    const late = lateName()
    await wallets([A, B], 'w_a')
    lists.mockReturnValue(never())
    lookups.mockReturnValue(never())
    const tree = await openAt(402, 874, 1)
    expect(pieces(card(tree))).toHaveLength(2)
    await pass(RECEIPT_LIST_WAIT_MS)
    await act(() => then(late))
    expect(reading(tree)).toBe(true)
    expect(pieces(card(tree))).toHaveLength(rows)
    expect(words(tree)).toBe('')
  })

  // By the texts' own sizes: a title of 24 and a figure on 48 at twice, a label of 16 at the whole scale.
  test('at the largest text its pieces grow as the texts they stand for, and a fact stands under its label', async () => {
    lists.mockReturnValue(never())
    const tree = await openAt(402, 874, 3.143)
    const [hero] = hosts(body(tree))
    const [mark, bars] = hosts(hero!)
    expect(tall(mark!)).toBe(40)
    expect(pieces(bars!)).toEqual([expect.closeTo(57.6, 3), 96])
    expect(tall(footer(tree))).toBeCloseTo(48 + 28 + 16 * 3.143 * 1.2, 3)
    const [fact, last] = hosts(card(tree))
    expect(StyleSheet.flatten(fact!.props.style).flexDirection).toBe('column')
    expect(tall(fact!)).toBeCloseTo(2 * 24 * 3.143 + 4 + 24 + StyleSheet.hairlineWidth, 3)
    expect(StyleSheet.flatten(last!.props.style).flexDirection).toBe('row')
  })
})

describe('View', () => {
  const failed = (tree: Tree) => words(tree).split('\n').includes(checkFailed)

  test('opens the payment\'s detail, read of the wallet that was checked, and only on the tap', async () => {
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    expect(links).not.toHaveBeenCalled()
    expect(detail()).toBeNull()
    await press(tree, VIEW)
    expect(links).toHaveBeenCalledWith({ paymentId: 'r1', walletId: 'w_a' })
    expect(detail()).toEqual({ id: 'r1' })
    expect(failed(tree)).toBe(false)
  })

  test('waits while the read is out, and a second tap reads nothing', async () => {
    lists.mockResolvedValue(of([own()]))
    links.mockReturnValue(never())
    const tree = await open()
    await press(tree, VIEW)
    expect(pressable(tree, VIEW).props.disabled).toBe(true)
    await press(tree, VIEW)
    expect(links).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['fails', () => links.mockRejectedValue(new Error('io')), 0],
    ['finds nothing', () => links.mockResolvedValue(null), 0],
    ['never answers', () => links.mockReturnValue(never()), VIEW_WAIT_MS],
  ])('says so when the read %s, and can be tapped again', async (_, given, ms) => {
    lists.mockResolvedValue(of([own()]))
    given()
    const tree = await open()
    await press(tree, VIEW)
    await pass(ms)
    expect(failed(tree)).toBe(true)
    expect(said.at(-1)).toBe(checkFailed)
    expect(detail()).toBeNull()
    links.mockResolvedValue({ id: 'r1' } as HistoryItem)
    await press(tree, VIEW)
    expect(failed(tree)).toBe(false)
    expect(detail()).toEqual({ id: 'r1' })
  })

  test('opens nothing when the wallet changed while the read was out', async () => {
    const late = later<HistoryItem | null>()
    lists.mockResolvedValue(of([own()]))
    links.mockReturnValue(late.reading)
    const tree = await open()
    await press(tree, VIEW)
    lists.mockResolvedValue(of([], 'w_b'))
    invoices.mockResolvedValue(of(paper(), 'w_b'))
    lookups.mockResolvedValue(of([], 'w_b'))
    await act(() => mockSwitched.forEach(cb => cb('w_b')))
    await act(() => late.answer({ id: 'r1' } as HistoryItem))
    expect(state(tree)).toBe('notHere')
    expect(detail()).toBeNull()
  })
})

describe('one run at a time writes the screen (I9)', () => {
  test('an answer of an older run is dropped, whatever it says', async () => {
    const old = later<{ walletId: string; answer: AskedPayment[] }>()
    lookups.mockReturnValueOnce(old.reading)
    const tree = await open()
    await pass(RECEIPT_WAIT_MS)
    lookups.mockReturnValue(never())
    await press(tree, RETRY)
    expect(reading(tree)).toBe(true)
    records.mockResolvedValue(of(own()))
    await act(() => old.answer(of([asked()])))
    expect(reading(tree)).toBe(true)
    expect(records).not.toHaveBeenCalled()
    await pass(RECEIPT_WAIT_MS)
    expect(says(tree, 'offline')).toBe(true)
  })

  test('a list of an older run is dropped after its wallet changed', async () => {
    const old = later<{ walletId: string; answer: OwnPayment[] }>()
    lists.mockReturnValueOnce(old.reading)
    const tree = await open()
    for (const read of [invoices, lists, lookups]) {
      ;(read as jest.Mock).mockResolvedValue(read === invoices ? of(paper(), 'w_b') : of([], 'w_b'))
    }
    await act(() => mockSwitched.forEach(cb => cb('w_b')))
    expect(state(tree)).toBe('notHere')
    await act(() => old.answer(of([own()])))
    expect(state(tree)).toBe('notHere')
  })

  test('the wallet that changed clears the result in the same frame, name included', async () => {
    await wallets([A, B], 'w_a')
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    expect(words(tree)).toContain('Shop')
    connects.mockReturnValue(never())
    await wallets([A, B], 'w_b')
    ReactTestRenderer.act(() => mockSwitched.forEach(cb => cb('w_b')))
    expect(reading(tree)).toBe(true)
    expect(words(tree)).toBe('')
    await pass(RECEIPT_WAIT_MS)
    expect(words(tree)).toContain('Savings')
    expect(words(tree)).not.toContain('Shop')
  })

  test('a read that met another wallet starts the run again, once', async () => {
    invoices.mockRejectedValueOnce(new ReceiptWalletNotActive())
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    expect(connects).toHaveBeenCalledTimes(2)
    expect(state(tree)).toBe('received')
  })

  test('a wallet that never settles ends as a read that failed', async () => {
    invoices.mockRejectedValue(new ReceiptWalletNotActive())
    const tree = await open()
    expect(words(tree)).toContain(checkFailed)
    expect(connects).toHaveBeenCalledTimes(2)
    await event()
    expect(words(tree)).toContain(checkFailed)
    expect(connects).toHaveBeenCalledTimes(3)
  })

  test('answers of two wallets are never put together', async () => {
    lists.mockResolvedValueOnce(of([own()], 'w_b'))
    const tree = await open()
    expect(connects).toHaveBeenCalledTimes(2)
    expect(state(tree)).toBe('notHere')
  })

  test('nothing is read or drawn once the screen is gone', async () => {
    const late = later<{ walletId: string; answer: ReceiptInvoice | null }>()
    invoices.mockReturnValue(late.reading)
    const tree = await open()
    await ReactTestRenderer.act(async () => tree.unmount())
    await act(() => late.answer(of(paper())))
    expect(lists).not.toHaveBeenCalled()
  })
})

describe('what keeps listening', () => {
  const openCases = CASES.filter(c => ['onItsWay', 'notCompleted', 'cannotTell'].includes(c.state))
  const closedCases = CASES.filter(c => !openCases.includes(c))

  test.each(openCases.map(c => [c.name, c] as const))('%s: a payment that lands is shown, with no skeleton', async (_, c) => {
    c.given()
    const tree = await open()
    expect(mockEars.size).toBe(1)
    const late = later<{ walletId: string; answer: OwnPayment[] }>()
    lists.mockReturnValueOnce(late.reading)
    await event()
    expect(state(tree)).toBe(c.state)
    await act(() => late.answer(of([own()])))
    expect(['received', 'otherAmount']).toContain(state(tree))
    expect(mockEars.size).toBe(0)
  })

  test.each(closedCases.map(c => [c.name, c] as const))('%s: is still', async (_, c) => {
    c.given()
    await open()
    expect(mockEars.size).toBe(0)
    expect(watches).not.toHaveBeenCalled()
    const before = lists.mock.calls.length
    await act(() => mockConnected.forEach(cb => cb()))
    await act(() => ['background', 'active'].forEach(toApp))
    expect(lists.mock.calls.length).toBe(before)
  })

  test('an event that brings nothing changes nothing and asks nobody again', async () => {
    lookups.mockRejectedValue(new Error('refused'))
    const tree = await open()
    await event()
    await event()
    expect(says(tree, 'offline')).toBe(true)
    expect(lookups).toHaveBeenCalledTimes(1)
    expect(said).toHaveLength(1)
  })

  test('a list that fails on an event takes nothing away', async () => {
    lists.mockResolvedValue(of([own({ status: 'pending' })]))
    const tree = await open()
    lists.mockRejectedValue(new Error('io'))
    await event()
    expect(state(tree)).toBe('onItsWay')
  })

  test('of two lists out at once, the one asked last stands', async () => {
    lists.mockResolvedValue(of([own({ status: 'pending' })]))
    const tree = await open()
    const [first, second] = [later<{ walletId: string; answer: OwnPayment[] }>(), later<{ walletId: string; answer: OwnPayment[] }>()]
    lists.mockReturnValueOnce(first.reading).mockReturnValueOnce(second.reading)
    await event()
    await event()
    await act(() => second.answer(of([own({ status: 'failed' })])))
    expect(state(tree)).toBe('notCompleted')
    await act(() => first.answer(of([own({ status: 'pending' })])))
    expect(state(tree)).toBe('notCompleted')
  })

  test('a new connection is heard in place of the one before', async () => {
    lists.mockResolvedValue(of([own({ status: 'pending' })]))
    const tree = await open()
    const [before] = mockEars
    await act(() => mockConnected.forEach(cb => cb()))
    expect(mockEars.size).toBe(1)
    expect(mockEars.has(before)).toBe(false)
    expect(watches).toHaveBeenCalledTimes(2)
    lists.mockResolvedValue(of([own()]))
    await event()
    expect(state(tree)).toBe('received')
  })

  test('a registration refused with nothing connected is made again once there is a connection', async () => {
    connects.mockRejectedValueOnce(new Error('no network'))
    watches.mockRejectedValueOnce(new Error('not connected'))
    lookups.mockResolvedValue(of([asked()]))
    const tree = await open()
    expect(says(tree, 'offline')).toBe(true)
    expect(mockEars.size).toBe(0)
    await act(() => mockConnected.forEach(cb => cb()))
    expect(state(tree)).toBe('onItsWay')
    expect(mockEars.size).toBe(1)
    lists.mockResolvedValue(of([own()]))
    await event()
    expect(state(tree)).toBe('received')
  })

  test('a registration refused after the reads is made again on the next connection', async () => {
    watches.mockRejectedValueOnce(new Error('not connected'))
    lists.mockResolvedValue(of([own({ status: 'pending' })]))
    const tree = await open()
    expect(state(tree)).toBe('onItsWay')
    expect(mockEars.size).toBe(0)
    await act(() => mockConnected.forEach(cb => cb()))
    expect(mockEars.size).toBe(1)
  })

  test('a payment on its way asks for one sync', async () => {
    lookups.mockResolvedValue(of([asked()]))
    await open()
    await event()
    expect(sparkRefreshWallet).toHaveBeenCalledTimes(1)
  })

  test('the return from the background reads again, with the answer on screen until another comes', async () => {
    lookups.mockRejectedValueOnce(new Error('refused'))
    const tree = await open()
    const late = later<void>()
    connects.mockReturnValueOnce(late.reading)
    await act(() => ['inactive', 'active'].forEach(toApp))
    expect(connects).toHaveBeenCalledTimes(1)
    await act(() => ['background', 'active'].forEach(toApp))
    expect(connects).toHaveBeenCalledTimes(2)
    expect(says(tree, 'offline')).toBe(true)
    await act(() => late.answer())
    expect(state(tree)).toBe('notHere')
  })

  test('a run after the background with no connection keeps a payment on its way on screen', async () => {
    lookups.mockResolvedValue(of([asked()]))
    const tree = await open()
    connects.mockRejectedValue(new Error('no network'))
    await act(() => ['background', 'active'].forEach(toApp))
    expect(connects).toHaveBeenCalledTimes(2)
    expect(state(tree)).toBe('onItsWay')
  })

  test('a run after the background that gets no answer keeps what the one before learned', async () => {
    lookups.mockResolvedValueOnce(of([asked()])).mockRejectedValue(new Error('refused'))
    const tree = await open()
    lists.mockRejectedValue(new Error('io'))
    await act(() => ['background', 'active'].forEach(toApp))
    expect(lookups).toHaveBeenCalledTimes(2)
    expect(state(tree)).toBe('onItsWay')
  })
})

describe('the wallet that was asked', () => {
  test.each(CASES.map(c => [c.name, c] as const))('is named where there is another: %s', async (_, c) => {
    c.given()
    expect(words(await open())).not.toContain('Shop')
    await wallets([A, B], 'w_a')
    expect(words(await open())).toContain('Shop')
  })

  test('goes by its fingerprint with no name of its own, and by nothing when the list cannot be read', async () => {
    await wallets([{ id: 'w_a', fingerprint: 'CCCC3333' }, B], 'w_a')
    expect(words(await open())).toContain('cccc3333')
    await RNFS.writeFile(`${RNFS.DocumentDirectoryPath}/wallets.json`, 'torn', 'utf8')
    const tree = await open()
    expect(state(tree)).toBe('notHere')
    expect(words(tree).split('\n')).not.toContain('Wallet')
  })

  test('is named when the name answers past its limit, and said then as any change is', async () => {
    const late = lateName()
    await wallets([A, B], 'w_a')
    lists.mockResolvedValue(of([own()]))
    const tree = await open()
    await pass(RECEIPT_LIST_WAIT_MS)
    expect(words(tree)).not.toContain('Wallet')
    expect(said).toHaveLength(1)
    await act(() => late.answer({ name: 'Shop' }))
    expect(words(tree).split('\n')).toEqual(expect.arrayContaining(['Wallet', 'Shop']))
    expect(said).toHaveLength(2)
    expect(said[1]).toMatch(/^Received in this wallet, .*, Wallet, Shop, Compare /)
  })

  test('is not named by a name that fails past its limit', async () => {
    const late = lateName()
    await wallets([A, B], 'w_a')
    const tree = await open()
    await pass(RECEIPT_LIST_WAIT_MS)
    await act(() => late.fail(new Error('io')))
    expect(state(tree)).toBe('notHere')
    expect(words(tree)).not.toContain('Wallet')
    expect(said).toHaveLength(1)
  })

  test('is never named by the late name of the wallet that was open before', async () => {
    const late = lateName()
    await wallets([A, B], 'w_a')
    const tree = await open()
    await pass(RECEIPT_LIST_WAIT_MS)
    await wallets([A, B], 'w_b')
    invoices.mockResolvedValue(of(paper(), 'w_b'))
    lists.mockResolvedValue(of([own()], 'w_b'))
    const second = lateName()
    await act(() => mockSwitched.forEach(cb => cb('w_b')))
    expect(state(tree)).toBe('received')
    await act(() => late.answer({ name: 'Shop' }))
    expect(words(tree)).not.toContain('Shop')
    await pass(RECEIPT_LIST_WAIT_MS)
    await act(() => second.answer({ name: 'Savings' }))
    expect(words(tree)).toContain('Savings')
    expect(words(tree)).not.toContain('Shop')
  })

  test('is not named by a late name of another wallet than the one that answered', async () => {
    const late = lateName()
    await wallets([A, B], 'w_a')
    invoices.mockResolvedValue(of(paper(), 'w_b'))
    lists.mockResolvedValue(of([own()], 'w_b'))
    const tree = await open()
    await pass(RECEIPT_LIST_WAIT_MS)
    await act(() => late.answer({ name: 'Shop' }))
    expect(state(tree)).toBe('received')
    expect(words(tree)).not.toContain('Shop')
  })

  test.each(CASES.map(c => [c.name, c] as const))('the decoy session draws what a phone with that wallet alone draws: %s', async (_, c) => {
    c.given()
    await wallets([B], 'w_b')
    const alone = await open()
    await wallets([A, B], 'w_a')
    setSession({ kind: 'decoy', wallet: 'w_b' })
    const decoy = await open()
    expect(JSON.stringify(decoy.toJSON())).toBe(JSON.stringify(alone.toJSON()))
    expect(said[0]).toBe(said[1])
  })
})

describe('a screen reader', () => {
  test('hears the title, the amount, the date and the text, once', async () => {
    lists.mockResolvedValue(of([own()]))
    await open()
    expect(said).toEqual([
      expect.stringMatching(
        new RegExp(`^Received in this wallet, ${amount}, Made on, 12/30/2026 · \\d\\d:\\d\\d, Compare the amount .* paid or for what\\.$`),
      ),
    ])
  })

  test('hears which wallet it is where there is another, in the same line', async () => {
    await wallets([A, B], 'w_a')
    lists.mockResolvedValue(of([own()]))
    await open()
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^Received in this wallet, .*, Wallet, Shop, Compare /)
  })

  test('is told without the name when the name stays silent', async () => {
    jest.mocked(loadWalletMeta).mockReturnValueOnce(never())
    await wallets([A, B], 'w_a')
    await open()
    expect(said).toEqual([])
    await pass(RECEIPT_LIST_WAIT_MS)
    expect(said).toEqual([expect.stringMatching(/^Not in this wallet, That /)])
  })

  test('hears the text of a miss with its title', async () => {
    await open()
    expect(said).toEqual([
      "Not in this wallet, That does not mean it was not paid. It may have gone to another wallet, yours or someone else's.",
    ])
  })

  test('hears the warning, and a line that comes with the state', async () => {
    invoices.mockResolvedValue(of(paper({ amountMsat: 1_000n })))
    lists.mockResolvedValue(of([own()]))
    await open()
    expect(said[0]).toContain('Count only what is on this screen.')
    holds([own({ status: 'failed' })], null)()
    await open()
    expect(said[1]).toMatch(/came back\. The history on this phone may be incomplete\.$/)
  })

  test('hears an answer that took another\'s place, and the same one again after Try again', async () => {
    lookups.mockRejectedValue(new Error('refused'))
    const tree = await open()
    await press(tree, RETRY)
    expect(said).toHaveLength(2)
    lists.mockResolvedValue(of([own()]))
    await event()
    expect(said).toHaveLength(3)
    expect(said[2]).toContain('Received in this wallet')
  })

  test('hears nothing while the lock is up', async () => {
    let tree!: Tree
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <UnderLock locked>
          <ReceiptCheckScreen />
        </UnderLock>,
      )
    })
    trees.push(tree)
    await flush()
    expect(state(tree)).toBe('notHere')
    expect(said).toEqual([])
  })
})

describe('the buttons', () => {
  test('Check another receipt puts the camera in the screen\'s place, in its own mode', async () => {
    const tree = await open()
    await press(tree, OTHER)
    expect(mockReplace.mock.calls).toEqual([['Scan', { mode: 'receipt' }]])
  })

  test('Try again reads again under the skeleton', async () => {
    lookups.mockRejectedValueOnce(new Error('refused'))
    const tree = await open()
    const late = later<{ walletId: string; answer: AskedPayment[] }>()
    lookups.mockReturnValue(late.reading)
    await press(tree, RETRY)
    expect(reading(tree)).toBe(true)
    await act(() => late.answer(of([])))
    expect(state(tree)).toBe('notHere')
  })

  test('a second tap on Try again answers nothing of what came up in its place', async () => {
    lookups.mockRejectedValueOnce(new Error('refused'))
    const tree = await open()
    await press(tree, RETRY)
    expect(state(tree)).toBe('notHere')
    await act(() => pressable(tree, OTHER).props.onPress())
    expect(mockReplace).not.toHaveBeenCalled()
    await pass(SWAP_GUARD_MS)
    await act(() => pressable(tree, OTHER).props.onPress())
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })
})

test('what leaves the phone is the hash alone, and the proof goes to no read', async () => {
  lookups.mockResolvedValue(of([asked()]))
  await open()
  expect(lookups.mock.calls).toEqual([[HASH]])
  expect(invoices.mock.calls).toEqual([[INVOICE]])
  const args = [invoices, lists, lookups, records].flatMap(read => (read as jest.Mock).mock.calls.flat())
  expect(args).not.toContain(PREIMAGE)
})
