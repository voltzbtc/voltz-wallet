import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, FlatList, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import RNFS from 'react-native-fs'
import Clipboard from '@react-native-clipboard/clipboard'
import i18n from '../src/i18n'
import { clearance, setSideInsets } from './support/clearance'
import { hostParent } from './support/figureFit'
import { restoreWindow, setWindow } from './support/window'
import { HistoryScreen } from '../src/screens/HistoryScreen'
import { DepositDetailSheet } from '../src/components/TransactionDetailSheet'
import { TransactionDetail } from '../src/components/TransactionDetail'
import { DirectionBadge } from '../src/components/DirectionBadge'
import { EmptyState } from '../src/components/EmptyState'
import { Field } from '../src/components/Field'
import { HistoryExportSheet } from '../src/components/HistoryExportSheet'
import { GradientButton } from '../src/components/GradientButton'
import { PendingDepositRows } from '../src/components/PendingDepositRows'
import { Regroup } from '../src/components/Regroup'
import { ReceiptShare } from '../src/components/ReceiptShare'
import { FadeInLine } from '../src/components/FadeInLine'
import { Sheet } from '../src/components/Sheet'
import { Skeleton } from '../src/components/Skeleton'
import { TabIcon } from '../src/components/TabIcon'
import { Touch } from '../src/components/Touch'
import { UnderLock } from '../src/components/UnderLock'
import { FOCUS_AFTER_MS } from '../src/hooks/useFocusOnShow'
import * as dollarMode from '../src/wallet/dollarMode'
import { formatSats } from '../src/wallet/amount'
import type { HistoryItem } from '../src/wallet/payment'
import { readNote, setNote } from '../src/wallet/paymentNotes'
import {
  sparkConnectedWalletId,
  sparkGetLinkedPayment,
  sparkGetPayment,
  sparkListHistory,
  sparkListUnclaimedDeposits,
  sparkNotesWalletId,
  sparkSubscribeToPayments,
  sparkSyncState,
  type SparkDeposit,
} from '../src/wallet/spark'
import { layout, palettes, space } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

jest.mock('../src/wallet/spark', () => ({
  SYNC_WAIT_MS: 12_000,
  connectActiveSpark: jest.fn(async () => undefined),
  onSparkConnected: jest.fn(() => () => undefined),
  sparkConnectedWalletId: jest.fn(),
  onSparkSynced: jest.fn(() => () => undefined),
  sparkGetLinkedPayment: jest.fn(),
  sparkGetPayment: jest.fn(),
  sparkListContacts: jest.fn(async () => []),
  sparkListHistory: jest.fn(),
  sparkListUnclaimedDeposits: jest.fn(),
  sparkNotesWalletId: jest.fn(),
  // The export sheet is here as another Modal and nothing more, so its read never answers.
  sparkReadHistoryForExport: jest.fn(() => new Promise(() => undefined)),
  sparkRefreshWallet: jest.fn(async () => undefined),
  sparkSubscribeToPayments: jest.fn(),
  sparkSyncState: jest.fn(),
  sparkSyncWaitLeftMs: jest.fn(() => 0),
}))

const mockSwitch: Array<() => void> = []
jest.mock('../src/wallet/wallet', () => ({
  onActiveWalletChanged: (cb: () => void) => {
    mockSwitch.push(cb)
    return () => {
      mockSwitch.splice(mockSwitch.indexOf(cb), 1)
    }
  },
}))

// A focus the tests take away and give back, as a tab bar does with the tab still mounted.
const mockFocus: { set?: (on: boolean) => void } = {}
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  const navigation = { navigate: jest.fn(), setOptions: jest.fn() }
  return {
    ...jest.requireActual('@react-navigation/native'),
    useFocusEffect: (cb: () => void | (() => void)) => {
      const [on, setOn] = react.useState(true)
      mockFocus.set = setOn
      react.useEffect(() => (on ? cb() : undefined), [cb, on])
    },
    useNavigation: () => navigation,
  }
})

type Tree = ReactTestRenderer.ReactTestRenderer
type Node = ReactTestRenderer.ReactTestInstance

const NOW = Math.floor(Date.now() / 1000)
const pay = (id: string, amountSat: number, more: Partial<HistoryItem> = {}): HistoryItem => ({
  id,
  direction: 'sent',
  status: 'complete',
  amountSat,
  feesSat: 0,
  timestamp: NOW,
  method: 'spark',
  asset: null,
  destination: `spark1destinationof${id}`,
  ...more,
})
const A = pay('a', 21_000)
const B = pay('b', 2_100, { direction: 'received' })
const C = pay('c', 210)
const deposit: SparkDeposit = { txid: 'de'.repeat(32), vout: 0, amountSat: 30_000, claimable: false, stage: 'arriving', refundable: false }

let firePayment: () => void = () => undefined
const list = (...items: HistoryItem[]) => jest.mocked(sparkListHistory).mockResolvedValue(items)

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockSwitch.length = 0
  mockFocus.set = undefined
  jest.mocked(sparkListHistory).mockReset()
  list(A, B, C)
  jest.mocked(sparkListUnclaimedDeposits).mockReset()
  jest.mocked(sparkListUnclaimedDeposits).mockResolvedValue([])
  jest.mocked(sparkNotesWalletId).mockReset()
  jest.mocked(sparkNotesWalletId).mockResolvedValue('w_a')
  jest.mocked(sparkConnectedWalletId).mockReturnValue('w_a')
  jest.mocked(sparkGetPayment).mockReset()
  jest.mocked(sparkGetLinkedPayment).mockReset()
  jest.mocked(sparkSyncState).mockReturnValue('synced')
  jest.mocked(sparkSubscribeToPayments).mockImplementation(async cb => {
    firePayment = cb
    return () => undefined
  })
  setWindow(1280, 800)
})

afterEach(() => {
  setSideInsets(0, 0)
  restoreWindow()
})

const act = (run: () => unknown) =>
  ReactTestRenderer.act(async () => {
    run()
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })

async function render(screen: React.JSX.Element = <HistoryScreen />): Promise<Tree> {
  let tree!: Tree
  await act(() => {
    tree = ReactTestRenderer.create(screen)
  })
  return tree
}

const textsOf = (node: Node): string[] =>
  node.findAllByType(Text).flatMap(one => [one.props.children].flat().filter((part): part is string => typeof part === 'string'))
const flat = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>

const AMOUNTS: Record<string, number> = { a: A.amountSat, b: B.amountSat, c: C.amountSat }
const rows = (tree: Tree): Node[] => tree.root.findByType(FlatList).findAllByType(Touch).filter(row => row.findAllByType(DirectionBadge).length > 0)
const rowOf = (tree: Tree, id: string): Node =>
  rows(tree).find(row => textsOf(row).some(text => text.replace(/^\D/, '') === i18n.t('home.sats', { amount: formatSats(AMOUNTS[id]!) })))!
const touch = (tree: Tree, id: string) => act(() => rowOf(tree, id).props.onPress())

const pane = (tree: Tree): Node | undefined => tree.root.findAll(n => n.props.testID === 'detail-pane' && typeof n.type === 'string')[0]
const detailSheet = (tree: Tree): Node => tree.root.findAllByType(Sheet).find(sheet => sheet.props.ownScroll && sheet.props.keyboard)!
const up = (tree: Tree): boolean => detailSheet(tree).findByType(Modal).props.visible

// What the screen says is chosen, read off the tree: the marked rows, and the payment of the one body with
// where it stands. The rules that hold after every event are checked on the way.
function choice(tree: Tree): { marked: string[]; pane: string | null; sheet: string | null } {
  const marked = Object.keys(AMOUNTS).filter(id => rowOf(tree, id)?.props.state?.selected)
  const bodies = tree.root.findAllByType(TransactionDetail)
  expect(bodies.length).toBeLessThanOrEqual(1)
  const inPane = pane(tree)?.findAllByType(TransactionDetail)[0]?.props.item.id ?? null
  const inSheet = detailSheet(tree).findAllByType(TransactionDetail)[0]?.props.item.id ?? null
  if (!up(tree)) {
    // iOS goes on drawing what a leaving Modal is handed, which this double does not.
    expect([detailSheet(tree).props.children].flat().filter(Boolean)).toHaveLength(0)
  }
  if (pane(tree)) {
    expect(marked).toEqual(inPane === null ? [] : [inPane])
    expect(textsOf(pane(tree)!).includes(i18n.t('history.choose'))).toBe(inPane === null)
  } else {
    expect(marked).toEqual([])
  }
  return { marked, pane: inPane, sheet: inSheet }
}
const NOTHING = { marked: [], pane: null, sheet: null }
const beside = (id: string) => ({ marked: [id], pane: id, sheet: null })

const press = (tree: Tree, label: string) =>
  act(() => tree.root.findAllByType(GradientButton).find(n => n.props.label === label)!.props.onPress())
const noteRow = (tree: Tree) => tree.root.findAllByType(Touch).find(n => String(n.props.label).startsWith('Your note'))

describe('a window with room for both', () => {
  test('opens with nothing chosen, and says what to do', async () => {
    const tree = await render()
    expect(choice(tree)).toEqual(NOTHING)
    expect(pane(tree)!.findByType(EmptyState).props.icon).toBe('history')
    expect(up(tree)).toBe(false)
  })

  test('a row touched is marked and shown beside the list, with no sheet', async () => {
    const tree = await render()
    await touch(tree, 'a')
    expect(choice(tree)).toEqual(beside('a'))
    await touch(tree, 'b')
    expect(choice(tree)).toEqual(beside('b'))
    expect(up(tree)).toBe(false)
  })

  test('the mark is the row fill, the disc under a black arrow and the selected state, and no outline', async () => {
    const accent = jest.spyOn(dollarMode, 'useAccent').mockReturnValue({ accent: colors.dollarInk, fill: colors.dollar, gradient: ['#000', '#000'] })
    const tree = await render()
    await touch(tree, 'b')
    const drawn = (id: string) => {
      const row = rowOf(tree, id)
      let line = row.parent!
      while (line.type !== FadeInLine) {
        line = line.parent!
      }
      const arrow = row.findByType(DirectionBadge).findByType(TabIcon)
      return {
        fill: flat(line.props.style).backgroundColor,
        disc: flat(hostParent(arrow)!.props.style).backgroundColor,
        arrow: arrow.props.color,
        selected: row.props.state.selected,
        outline: [line, row, hostParent(arrow)!].flatMap(node =>
          Object.keys(flat(node.props.style)).filter(key => /^border(?!.*Radius|Curve|Bottom)/.test(key)),
        ),
      }
    }
    // The brand orange in dollar mode too.
    expect(drawn('b')).toEqual({ fill: colors.surfaceVariant, disc: colors.primary, arrow: colors.onPrimary, selected: true, outline: [] })
    expect(drawn('a')).toEqual({ fill: colors.surface, disc: colors.surfaceVariant, arrow: colors.textSecondary, selected: false, outline: [] })
    accent.mockRestore()
  })

  test("the pane starts at the list's top, clears its sides, and leaves the status bar's tap to the list", async () => {
    setWindow(951, 669)
    setSideInsets(0, 84)
    const tree = await render()
    await touch(tree, 'a')
    const rowsList = tree.root.findByType(FlatList)
    expect(flat(rowsList.props.contentContainerStyle)).toMatchObject({ paddingStart: space.xl, paddingEnd: space.xl / 2 })
    let frame = rowsList.parent!
    while (typeof frame.type !== 'string') {
      frame = frame.parent!
    }
    expect(flat(frame.props.style)).toEqual({ width: space.xl + layout.list + space.xl / 2 })
    const scroll = pane(tree)!.findByType(ScrollView)
    expect(scroll.props.scrollsToTop).toBe(false)
    expect(flat(scroll.props.contentContainerStyle)).toEqual({
      paddingTop: space.xl,
      paddingBottom: space.xl,
      paddingStart: space.xl / 2,
      paddingEnd: 84 + space.xl,
    })
    expect(clearance(scroll)).toEqual({ start: 0, end: 0 })
  })

  test('another payment starts at its top, and the same one touched again stays where it was read to', async () => {
    const tree = await render()
    const scroll = () => pane(tree)!.findByType(ScrollView).instance
    await touch(tree, 'a')
    const first = scroll()
    expect(Boolean(first)).toBe(true)
    await touch(tree, 'a')
    expect(scroll() === first).toBe(true)
    await touch(tree, 'b')
    expect(scroll() === first).toBe(false)
  })

  test('a screen reader reaches the detail by its heading, which the sheet does not take', async () => {
    const heading = (tree: Tree) => tree.root.findByType(TransactionDetail).findAllByType(Text)[0]!.props.accessibilityRole
    const wide = await render()
    await touch(wide, 'a')
    expect(heading(wide)).toBe('header')
    setWindow(402, 874)
    const phone = await render()
    await touch(phone, 'a')
    expect(heading(phone)).toBeUndefined()
  })

  // At 1.3 the list still keeps a label beside its figure, and the narrowest detail does not.
  test('each pane groups its rows by its own width', async () => {
    setWindow(840, 669, 1.3)
    setSideInsets(0, 84)
    const tree = await render()
    await touch(tree, 'a')
    const directions = (node: Node) => [...new Set(node.findAllByType(Regroup).map(row => flat(row.props.style).flexDirection))]
    expect(directions(tree.root.findByType(FlatList))).toEqual(['row'])
    expect(directions(pane(tree)!)).toEqual(['column'])
  })

  test.each([
    ['too narrow', 839, 900, 1],
    ['a phone lying down', 1173, 527, 1],
    ['text past 1.36', 1280, 800, 1.37],
  ])('%s keeps the sheet and marks no row', async (_name, width, height, fontScale) => {
    setWindow(width, height, fontScale)
    const tree = await render()
    expect(pane(tree)).toBeUndefined()
    await touch(tree, 'a')
    expect(choice(tree)).toEqual({ marked: [], pane: null, sheet: 'a' })
    expect(rowOf(tree, 'a').props.state).toBeUndefined()
    expect(up(tree)).toBe(true)
  })
})

describe('what the detail says', () => {
  const failed = pay('a', 21_000, { status: 'failed' })
  const waiting = pay('a', 21_000, { status: 'pending', txId: 'a'.repeat(64), method: 'bitcoin' })
  const zap = pay('a', 21_000, { direction: 'received', zap: { comment: 'gm' }, description: 'Dinner for two' })
  test.each([
    ['a completed one', A],
    ['a failed one', failed],
    ['one on its way', waiting],
    ['a zap', zap],
  ])('is the same in the sheet and beside the list, for %s', async (_name, item) => {
    list(item, B, C)
    await setNote('w_a', 'a', 'Rent for December')
    const body = async (width: number, height: number) => {
      setWindow(width, height)
      const tree = await render()
      await touch(tree, 'a')
      return textsOf(tree.root.findByType(TransactionDetail))
    }
    const phone = await body(402, 874)
    expect(phone).toContain('Rent for December')
    expect(await body(1280, 800)).toEqual(phone)
  })

  test('Copied stays with the payment it was copied from when another row is touched', async () => {
    const tree = await render()
    const destination = () => tree.root.findAllByType(Touch).find(n => String(n.props.label).startsWith('Destination'))!
    await touch(tree, 'a')
    await act(() => destination().props.onPress())
    expect(Clipboard.setString).toHaveBeenLastCalledWith(A.destination)
    expect(textsOf(destination())).toContain('Copied')
    await touch(tree, 'b')
    expect(textsOf(destination())).not.toContain('Copied')
    expect(String(destination().props.label)).toContain('ationofb')
  })

  // There is no closing and opening it again beside the list, which is what reads it again in the sheet.
  test('a note that could not be read is read again by a touch on its row, and only then', async () => {
    await setNote('w_a', 'a', 'Rent')
    jest.mocked(sparkNotesWalletId).mockRejectedValueOnce(new Error('no wallet'))
    const tree = await render()
    await touch(tree, 'a')
    const said = () => textsOf(pane(tree)!)
    expect(said()).toContain('Could not be read')

    await act(() => firePayment())
    expect(said()).toContain('Could not be read')
    expect(sparkNotesWalletId).toHaveBeenCalledTimes(1)

    await touch(tree, 'a')
    expect(said()).toContain('Rent')
    await touch(tree, 'a')
    expect(sparkNotesWalletId).toHaveBeenCalledTimes(2)
    expect(choice(tree)).toEqual(beside('a'))
  })
})

describe('the list moving under the choice', () => {
  const page = Array.from({ length: 30 }, (_, i) => pay(`p${i}`, 1_000_000 + i))

  // Only a touch chooses, so an empty choice is as firm as a made one.
  test.each([['with one made', 'a'], ['with none made', null]])('a new payment, a refresh and a next page keep the choice, %s', async (_name, id) => {
    const kept = id === null ? NOTHING : beside(id)
    list(A, B, C, ...page.slice(3))
    const tree = await render()
    if (id !== null) {
      await touch(tree, id)
    }
    expect(choice(tree)).toEqual(kept)

    list(pay('new', 42), A, B, C, ...page.slice(3))
    await act(() => firePayment())
    expect(choice(tree)).toEqual(kept)

    await act(() => tree.root.findByType(FlatList).props.refreshControl.props.onRefresh())
    expect(choice(tree)).toEqual(kept)

    list(pay('older', 43))
    await act(() => tree.root.findByType(FlatList).props.onEndReached())
    expect(sparkListHistory).toHaveBeenLastCalledWith(30, undefined, 31)
    expect(choice(tree)).toEqual(kept)
  })

  // Read at every commit, since two halves that settle one commit apart look the same once it is over.
  test('a payment that settles changes in its row and beside the list in one render', async () => {
    list(pay('a', 21_000, { status: 'pending' }), B, C)
    const seen: string[] = []
    let tree: Tree | null = null
    const read = () => {
      if (tree && pane(tree)?.findAllByType(TransactionDetail).length) {
        const says = (node: Node) => (textsOf(node).some(text => text.includes(i18n.t('history.pending'))) ? 'pending' : 'done')
        seen.push(`${says(rowOf(tree, 'a'))} ${says(pane(tree)!)}`)
      }
    }
    tree = await render(
      <React.Profiler id="history" onRender={read}>
        <HistoryScreen />
      </React.Profiler>,
    )
    await touch(tree, 'a')
    list(A, B, C)
    await act(() => firePayment())
    expect(new Set(seen)).toEqual(new Set(['pending pending', 'done done']))
  })
})

describe('what ends the choice', () => {
  const app = (locked: boolean, onRender: () => void = () => undefined) => (
    <UnderLock locked={locked}>
      <React.Profiler id="history" onRender={onRender}>
        <HistoryScreen />
      </React.Profiler>
    </UnderLock>
  )
  const lock = (tree: Tree, locked: boolean, onRender?: () => void) => act(() => tree.update(app(locked, onRender)))
  const focus = (on: boolean) => act(() => mockFocus.set!(on))
  const switchWallet = () => act(() => [...mockSwitch].forEach(fire => fire()))

  test('leaving History, in a window with both, and coming back finds nothing chosen', async () => {
    const tree = await render(app(false))
    await touch(tree, 'a')
    await focus(false)
    expect(choice(tree)).toEqual(NOTHING)
    await focus(true)
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('leaving History in any other window keeps its sheet', async () => {
    setWindow(402, 874)
    const tree = await render(app(false))
    await touch(tree, 'a')
    await focus(false)
    await focus(true)
    expect(choice(tree)).toEqual({ marked: [], pane: null, sheet: 'a' })
  })

  test('a window that comes to hold both under another screen brings no detail with it', async () => {
    setWindow(402, 874)
    const tree = await render(app(false))
    await touch(tree, 'a')
    await focus(false)
    await act(() => setWindow(1280, 800))
    expect(choice(tree)).toEqual(NOTHING)
  })

  // Read at every commit, since a choice cleared by an effect is still drawn in the commit before it.
  test('the lock takes it and its mark in the commit that brings it, and the unlock finds nothing chosen', async () => {
    const drawn: number[] = []
    let tree!: Tree
    const read = () =>
      drawn.push(tree.root.findAllByType(TransactionDetail).length + rows(tree).filter(row => row.props.state?.selected).length)
    tree = await render(app(false))
    await touch(tree, 'a')
    await lock(tree, true, read)
    expect(drawn.length).toBeGreaterThan(0)
    expect(new Set(drawn)).toEqual(new Set([0]))
    await lock(tree, false)
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('the lock takes the note being written, and the sheet with it', async () => {
    const tree = await render(app(false))
    await touch(tree, 'a')
    await act(() => noteRow(tree)!.props.onPress())
    await lock(tree, true)
    await lock(tree, false)
    expect(choice(tree)).toEqual(NOTHING)
    expect(tree.root.findAllByType(Field)).toHaveLength(0)
    expect(up(tree)).toBe(false)
  })

  test('a wallet switch takes it, and the next wallet opens with nothing chosen', async () => {
    const tree = await render(app(false))
    await touch(tree, 'a')
    await switchWallet()
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('a chosen payment that leaves the list empties the pane, and its return brings nothing back', async () => {
    const tree = await render(app(false))
    await touch(tree, 'a')
    list(B, C)
    await act(() => firePayment())
    expect(choice(tree)).toEqual(NOTHING)
    list(A, B, C)
    await act(() => firePayment())
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('a sheet that lost its row empties as the window comes to hold both', async () => {
    setWindow(402, 874)
    const tree = await render(app(false))
    await touch(tree, 'a')
    list(B, C)
    await act(() => firePayment())
    expect(choice(tree)).toEqual({ marked: [], pane: null, sheet: 'a' })
    await act(() => setWindow(1280, 800))
    expect(choice(tree)).toEqual(NOTHING)
  })

  // Each read is still out as the choice ends, and answers once it has.
  describe.each<[string, (tree: Tree) => Promise<unknown>]>([
    ['leaving History', async () => { await focus(false); await focus(true) }],
    ['the lock', async tree => { await lock(tree, true); await lock(tree, false) }],
    ['a wallet switch', switchWallet],
  ])('a read that answers after %s', (_name, end) => {
    test('of a linked payment, draws nothing', async () => {
      let answer!: (item: HistoryItem) => void
      jest.mocked(sparkGetLinkedPayment).mockReturnValue(new Promise(resolve => (answer = resolve)))
      list(A, pay('b', 2_100, { direction: 'received', refundOf: { send: { paymentId: 'a', walletId: 'primary' }, chain: 'ethereum' } }), C)
      const tree = await render(app(false))
      await touch(tree, 'b')
      await act(() => pane(tree)!.findAllByType(Touch).find(n => textsOf(n).includes(i18n.t('history.detail.view')))!.props.onPress())
      await end(tree)
      await act(() => answer(A))
      expect(choice(tree)).toEqual(NOTHING)
    })

    test('of a receipt, opens none', async () => {
      let answer!: (item: HistoryItem) => void
      jest.mocked(sparkGetPayment).mockReturnValue(new Promise(resolve => (answer = resolve)))
      const tree = await render(app(false))
      await touch(tree, 'a')
      await press(tree, 'Share receipt')
      await end(tree)
      await act(() => answer(A))
      expect(choice(tree)).toEqual(NOTHING)
      expect(up(tree)).toBe(false)
      expect(tree.root.findAllByType(ReceiptShare)).toHaveLength(0)
    })
  })
})

// A detail whose link was pressed, with the read behind it still out.
async function linkOf(screen: React.JSX.Element = <HistoryScreen />) {
  let settle!: (item: HistoryItem) => void
  jest.mocked(sparkGetLinkedPayment).mockImplementation(() => new Promise(resolve => (settle = resolve)))
  list(A, pay('b', 2_100, { direction: 'received', refundOf: { send: { paymentId: 'x', walletId: 'primary' }, chain: 'ethereum' } }), C)
  const tree = await render(screen)
  await touch(tree, 'b')
  const row = () => tree.root.findByType(TransactionDetail).findAllByType(Touch).find(n => textsOf(n).includes(i18n.t('history.detail.view')))!
  return { tree, press: () => act(() => row().props.onPress()), answer: (item: HistoryItem) => act(() => settle(item)) }
}

// Both reads leave the note's row free to touch while they are out.
describe.each([['beside the list', 1280, 800], ['in its sheet', 402, 874]])('a note being written %s', (_name, width, height) => {
  const write = async (tree: Tree) => {
    await act(() => noteRow(tree)!.props.onPress())
    await act(() => tree.root.findByType(Field).props.onChangeText('Rent for'))
  }
  const kept = (tree: Tree) => {
    expect(up(tree)).toBe(true)
    expect(tree.root.findByType(Field).props.value).toBe('Rent for')
  }

  test.each([['the list holds', A], ['it does not hold', pay('older', 77)]])('stays when a link answers with a payment %s', async (_which, linked) => {
    setWindow(width, height)
    const { tree, press: link, answer } = await linkOf()
    await link()
    await write(tree)
    await answer(linked)
    kept(tree)
    await press(tree, i18n.t('history.note.cancel'))
    expect(tree.root.findByType(TransactionDetail).props.item.id).toBe('b')
  })

  test('stays when a receipt is ready', async () => {
    let answer!: (item: HistoryItem) => void
    jest.mocked(sparkGetPayment).mockReturnValue(new Promise(resolve => (answer = resolve)))
    setWindow(width, height)
    const tree = await render()
    await touch(tree, 'a')
    await press(tree, 'Share receipt')
    await write(tree)
    await act(() => answer(A))
    kept(tree)
    expect(tree.root.findAllByType(ReceiptShare)).toHaveLength(0)
  })
})

describe('a link in the detail beside the list', () => {
  const refund = pay('b', 2_100, { direction: 'received', refundOf: { send: { paymentId: 'x', walletId: 'primary' }, chain: 'ethereum' } })
  async function follow(found: HistoryItem | null) {
    list(A, refund, C)
    jest.mocked(sparkGetLinkedPayment).mockResolvedValue(found)
    const tree = await render()
    await touch(tree, 'b')
    const link = pane(tree)!.findAllByType(Touch).find(n => textsOf(n).includes(i18n.t('history.detail.view')))!
    await act(() => link.props.onPress())
    return tree
  }

  test('moves the mark with the payment it opens', async () => {
    expect(choice(await follow(A))).toEqual(beside('a'))
  })

  // Beside the list it would read as a payment whose row is not there.
  test('to a payment the list does not hold opens the sheet, and no row is marked', async () => {
    const tree = await follow(pay('older', 77))
    expect(choice(tree)).toEqual({ marked: [], pane: null, sheet: 'older' })
    expect(up(tree)).toBe(true)
    await act(() => detailSheet(tree).props.onClose())
    expect(choice(tree)).toEqual(NOTHING)
    expect(up(tree)).toBe(false)
  })

  test('that finds nothing leaves the choice', async () => {
    expect(choice(await follow(null))).toEqual(beside('b'))
  })
})

describe('the sheet over both panes', () => {
  const backdrop = (tree: Tree) =>
    act(() => detailSheet(tree).findAll(n => n.props.accessibilityLabel === i18n.t('history.detail.close') && n.props.onPress)[0]!.props.onPress())
  const back = (tree: Tree) => act(() => detailSheet(tree).findByType(Modal).props.onRequestClose())

  async function editing(): Promise<Tree> {
    const tree = await render()
    await touch(tree, 'a')
    await act(() => noteRow(tree)!.props.onPress())
    return tree
  }
  const type = (tree: Tree, text: string) => act(() => tree.root.findByType(Field).props.onChangeText(text))

  test.each([['the backdrop', backdrop], ['Back', back], ['Cancel', (tree: Tree) => press(tree, i18n.t('history.note.cancel'))]])(
    '%s closes the note editor and keeps the choice',
    async (_name, close) => {
      const tree = await editing()
      expect(up(tree)).toBe(true)
      expect(detailSheet(tree).findAllByType(Field)).toHaveLength(1)
      expect(choice(tree)).toEqual(beside('a'))
      await close(tree)
      expect(up(tree)).toBe(false)
      expect(tree.root.findAllByType(Field)).toHaveLength(0)
      expect(choice(tree)).toEqual(beside('a'))
    },
  )

  // Beside the list the sheet opens on the editor, before its window can take a keyboard.
  test('the editor asks for the keyboard once the sheet is on screen, and as it mounts in a sheet already up', async () => {
    const tree = await editing()
    expect(tree.root.findByType(Field).props.autoFocus).toBe(false)
    const { focus } = tree.root.findByType(TextInput).instance as { focus: jest.Mock }
    focus.mockClear()
    jest.useFakeTimers()
    try {
      await ReactTestRenderer.act(async () => detailSheet(tree).findByType(Modal).props.onShow())
      await ReactTestRenderer.act(async () => jest.advanceTimersByTime(FOCUS_AFTER_MS))
    } finally {
      jest.useRealTimers()
    }
    expect(focus).toHaveBeenCalledTimes(1)

    setWindow(402, 874)
    const phone = await editing()
    expect(phone.root.findByType(Field).props.autoFocus).toBe(true)
  })

  test.each([['the backdrop', backdrop], ['Back', back]])('%s closes the receipt and keeps the choice', async (_name, close) => {
    jest.mocked(sparkGetPayment).mockResolvedValue(A)
    const tree = await render()
    await touch(tree, 'a')
    await press(tree, 'Share receipt')
    expect(up(tree)).toBe(true)
    expect(detailSheet(tree).findAllByType(ReceiptShare)).toHaveLength(1)
    expect(choice(tree)).toEqual(beside('a'))
    // The button under it waits for nothing.
    expect(pane(tree)!.findByType(GradientButton).props.loading).toBe(false)
    await close(tree)
    expect(up(tree)).toBe(false)
    expect(choice(tree)).toEqual(beside('a'))
  })

  describe('closed while a note is being saved', () => {
    async function closeWhileSaving() {
      let settle!: { kept: () => void; refused: (cause: Error) => void }
      const disk = new Promise<void>((resolve, reject) => (settle = { kept: resolve, refused: reject }))
      await setNote('w_a', 'a', 'Rent')
      const tree = await editing()
      await type(tree, 'Rent for December')
      const write = RNFS.writeFile
      jest.spyOn(RNFS, 'writeFile').mockImplementationOnce((...file) => disk.then(() => write(...file)))
      await press(tree, i18n.t('history.note.save'))
      await backdrop(tree)
      return { tree, settle }
    }

    // Until it lands nothing offers the text it replaces, which an editor would write back over it.
    test('the note lands in the detail and on the row', async () => {
      const { tree, settle } = await closeWhileSaving()
      expect(up(tree)).toBe(false)
      expect(noteRow(tree)).toBeUndefined()
      expect(textsOf(pane(tree)!)).not.toContain('Rent')
      await act(() => settle.kept())
      expect(await readNote('w_a', 'a')).toBe('Rent for December')
      expect(noteRow(tree)!.props.label).toBe('Your note, Rent for December')
      expect(textsOf(rowOf(tree, 'a'))).toContain('Rent for December')
      expect(up(tree)).toBe(false)
    })

    test('and another payment chosen, the note lands on its own row and nowhere else', async () => {
      const { tree, settle } = await closeWhileSaving()
      await touch(tree, 'b')
      await act(() => settle.kept())
      expect(textsOf(rowOf(tree, 'a'))).toContain('Rent for December')
      expect(noteRow(tree)!.props.label).toBe('Your note, Add')
      expect(textsOf(rowOf(tree, 'b'))).not.toContain('Rent for December')
      expect(choice(tree)).toEqual(beside('b'))
    })

    // A payment between two wallets of the app is one id in both.
    test('and the wallet switched, the row of the same id in the next wallet keeps its title', async () => {
      const { tree, settle } = await closeWhileSaving()
      await act(() => [...mockSwitch].forEach(fire => fire()))
      jest.mocked(sparkConnectedWalletId).mockReturnValue('w_b')
      await act(() => settle.kept())
      expect(await readNote('w_a', 'a')).toBe('Rent for December')
      expect(textsOf(rowOf(tree, 'a'))).not.toContain('Rent for December')
    })

    test('a save that fails leaves the note as it was and opens nothing', async () => {
      const { tree, settle } = await closeWhileSaving()
      await act(() => settle.refused(new Error('ENOSPC')))
      expect(noteRow(tree)!.props.label).toBe('Your note, Rent')
      expect(up(tree)).toBe(false)
    })
  })
})

// A new payment pushes the oldest row out of the page read again, and a list can come back with none at all.
describe.each<[string, HistoryItem[]]>([
  ['leaves the list', [B, C]],
  ['was the only one', []],
])('a chosen payment whose row %s', (_name, left) => {
  // Whether each commit drew the detail with no sheet over it, from the first touch on.
  const bare: boolean[] = []
  let mounted = false
  const app = (locked = false) => (
    <UnderLock locked={locked}>
      <React.Profiler id="history" onRender={() => mounted && bare.push(alone())}>
        <HistoryScreen />
      </React.Profiler>
    </UnderLock>
  )
  let tree: Tree
  const alone = () => tree.root.findAllByType(TransactionDetail).length > 0 && !up(tree)
  const gone = async () => {
    bare.length = 0
    list(...left)
    await act(() => firePayment())
  }
  const field = () => tree.root.findAllByType(Field).map(one => one.props.value)
  const nothing = () => {
    expect(tree.root.findAllByType(TransactionDetail)).toHaveLength(0)
    expect(field()).toEqual([])
    expect(tree.root.findAllByType(ReceiptShare)).toHaveLength(0)
    expect(tree.root.findAllByType(Modal).filter(one => one.props.visible)).toHaveLength(0)
  }
  // The row that comes back is one like any other.
  const back = async () => {
    list(A, B, C)
    await act(() => firePayment())
  }

  async function open(): Promise<void> {
    if (left.length === 0) {
      list(A)
    }
    mounted = false
    tree = await render(app())
    mounted = true
    await touch(tree, 'a')
  }
  async function write(): Promise<void> {
    await open()
    await act(() => noteRow(tree)!.props.onPress())
    await act(() => tree.root.findByType(Field).props.onChangeText('Rent for'))
  }

  test('goes with it in the same commit when nothing is open over it', async () => {
    await open()
    await gone()
    nothing()
    expect(bare.length).toBeGreaterThan(0)
    expect(bare).not.toContain(true)
    await back()
    expect(choice(tree)).toEqual(NOTHING)
  })

  test.each<[string, () => Promise<unknown>]>([
    ['Cancel', () => press(tree, i18n.t('history.note.cancel'))],
    ['the backdrop', () => act(() => detailSheet(tree).props.onClose())],
  ])('keeps the note being written until %s, and goes in that commit', async (_way, close) => {
    await write()
    const input = tree.root.findByType(TextInput).instance
    await gone()
    expect(up(tree)).toBe(true)
    expect(field()).toEqual(['Rent for'])
    // A field mounted again would drop the keyboard and the caret.
    expect(tree.root.findByType(TextInput).instance === input).toBe(true)
    bare.length = 0
    await close()
    nothing()
    expect(bare.length).toBeGreaterThan(0)
    expect(bare).not.toContain(true)
    await back()
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('keeps the note through a save that fails, and goes once one lands', async () => {
    await write()
    await gone()
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
    await press(tree, i18n.t('history.note.save'))
    expect(up(tree)).toBe(true)
    expect(field()).toEqual(['Rent for'])
    bare.length = 0
    await press(tree, i18n.t('history.note.save'))
    expect(await readNote('w_a', 'a')).toBe('Rent for')
    nothing()
    expect(bare).not.toContain(true)
  })

  test('keeps its receipt until it is closed', async () => {
    jest.mocked(sparkGetPayment).mockResolvedValue(A)
    await open()
    await press(tree, 'Share receipt')
    await gone()
    expect(up(tree)).toBe(true)
    expect(detailSheet(tree).findAllByType(ReceiptShare)).toHaveLength(1)
    await act(() => detailSheet(tree).props.onClose())
    nothing()
  })

  test('is chosen still when its row is back before the note is closed', async () => {
    await write()
    await gone()
    await back()
    expect(field()).toEqual(['Rent for'])
    await press(tree, i18n.t('history.note.cancel'))
    expect(choice(tree)).toEqual(beside('a'))
  })

  test.each<[string, () => Promise<unknown>]>([
    ['the lock', () => act(() => tree.update(app(true)))],
    ['leaving History', () => act(() => mockFocus.set!(false))],
  ])('ends at once with %s, the note with it', async (_way, end) => {
    await write()
    await gone()
    await end()
    nothing()
  })

  test('stays in its sheet in a window that shows one at a time, with the note being written', async () => {
    setWindow(402, 874)
    await write()
    await gone()
    expect(up(tree)).toBe(true)
    expect(field()).toEqual(['Rent for'])
    await press(tree, i18n.t('history.note.cancel'))
    expect(detailSheet(tree).findByType(TransactionDetail).props.item.id).toBe('a')
    await act(() => detailSheet(tree).props.onClose())
    nothing()
  })
})

describe('a window that changes form', () => {
  const wide = () => act(() => setWindow(1280, 800))
  const narrow = () => act(() => setWindow(600, 960))
  const inSheet = (id: string) => ({ marked: [], pane: null, sheet: id })
  const kept = (tree: Tree) => [tree.root.findByType(FlatList).instance, detailSheet(tree).findByType(Modal).instance]

  test('keeps the choice both ways, in the same list and the same sheet', async () => {
    const tree = await render()
    const before = kept(tree)
    expect(before.every(Boolean)).toBe(true)
    await touch(tree, 'a')
    await narrow()
    expect(choice(tree)).toEqual(inSheet('a'))
    expect(up(tree)).toBe(true)
    await wide()
    expect(choice(tree)).toEqual(beside('a'))
    expect(up(tree)).toBe(false)
    expect(kept(tree).map((one, n) => one === before[n])).toEqual([true, true])
  })

  test('with nothing chosen opens nothing', async () => {
    const tree = await render()
    await narrow()
    expect(choice(tree)).toEqual(NOTHING)
    expect(up(tree)).toBe(false)
    await wide()
    expect(choice(tree)).toEqual(NOTHING)
  })

  test('keeps a note half written, its sheet up the whole way', async () => {
    const tree = await render()
    await touch(tree, 'a')
    await act(() => noteRow(tree)!.props.onPress())
    await act(() => tree.root.findByType(Field).props.onChangeText('Rent for'))
    const field = tree.root.findByType(TextInput).instance
    for (const cross of [narrow, wide, narrow, wide]) {
      await cross()
      expect(up(tree)).toBe(true)
      expect(tree.root.findByType(Field).props.value).toBe('Rent for')
      // A field mounted again would drop the keyboard and the caret.
      expect(tree.root.findByType(TextInput).instance === field).toBe(true)
    }
    expect(choice(tree)).toEqual(beside('a'))
  })

  test('keeps an open receipt', async () => {
    jest.mocked(sparkGetPayment).mockResolvedValue(A)
    const tree = await render()
    await touch(tree, 'a')
    await press(tree, 'Share receipt')
    for (const cross of [narrow, wide]) {
      await cross()
      expect(up(tree)).toBe(true)
      expect(detailSheet(tree).findAllByType(ReceiptShare)).toHaveLength(1)
    }
    expect(choice(tree)).toEqual(beside('a'))
    expect(sparkGetPayment).toHaveBeenCalledTimes(1)
  })

  test('several times in a row ends where the last one leaves it', async () => {
    const tree = await render()
    await touch(tree, 'b')
    await act(() => [600, 1280, 700, 1200, 600].forEach(width => Dimensions.set({ window: { ...Dimensions.get('window'), width } })))
    expect(choice(tree)).toEqual(inSheet('b'))
    expect(up(tree)).toBe(true)
  })

  // iOS refuses a second Modal and drops it with no error, and the detail would then be nowhere while the
  // screen says it is open. Read at every commit, since one frame of it is one Modal asked for.
  describe('with another sheet up', () => {
    const screen = (over: boolean, onRender: () => void = () => undefined) => (
      <React.Profiler id="history" onRender={onRender}>
        <View>
          <HistoryScreen />
          <HistoryExportSheet visible={over} onClose={() => undefined} />
        </View>
      </React.Profiler>
    )
    const ups: boolean[] = []
    beforeEach(() => {
      ups.length = 0
    })

    test('ends the choice and never asks for the sheet of the detail', async () => {
      const tree = await render(screen(true))
      await touch(tree, 'a')
      await act(() => tree.update(screen(true, () => ups.push(up(tree)))))
      await narrow()
      expect(choice(tree)).toEqual(NOTHING)
      await act(() => tree.update(screen(false, () => ups.push(up(tree)))))
      await wide()
      expect(choice(tree)).toEqual(NOTHING)
      expect(ups.length).toBeGreaterThan(2)
      expect(ups).not.toContain(true)
    })

    test("the same with a deposit's sheet, which stays", async () => {
      jest.mocked(sparkListUnclaimedDeposits).mockResolvedValue([deposit])
      const tree = await render(screen(false))
      await touch(tree, 'a')
      await act(() => tree.root.findByType(PendingDepositRows).props.onOpen(deposit))
      await narrow()
      expect(choice(tree)).toEqual(NOTHING)
      expect(up(tree)).toBe(false)
      expect(tree.root.findByType(DepositDetailSheet).findByType(Modal).props.visible).toBe(true)
    })

    test('one closed before the change is not in the way', async () => {
      const tree = await render(screen(true))
      await touch(tree, 'a')
      await act(() => tree.update(screen(false)))
      await narrow()
      expect(choice(tree)).toEqual(inSheet('a'))
      expect(up(tree)).toBe(true)
    })

    // The detail that was there stays, for a payment the list holds as for one that would open in the sheet.
    test.each([['the list does not hold', pay('older', 77)], ['the list holds', A]])(
      'a linked payment %s gives way, and the link opens it once the sheet is gone',
      async (_name, linked) => {
        const { tree, press: link, answer } = await linkOf(screen(false))
        await link()
        await act(() => tree.update(screen(true, () => ups.push(up(tree)))))
        await answer(linked)
        expect(ups).not.toContain(true)
        expect(choice(tree)).toEqual(beside('b'))
        await act(() => tree.update(screen(false)))
        expect(choice(tree)).toEqual(beside('b'))
        await link()
        await answer(linked)
        expect(choice(tree)).toEqual(linked === A ? beside('a') : inSheet('older'))
      },
    )

    test.each<[string, (tree: Tree) => Promise<unknown>]>([
      ['another sheet', tree => act(() => tree.update(screen(true)))],
      ["the note's editor", tree => act(() => noteRow(tree)!.props.onPress())],
    ])('a receipt that answers under %s is dropped, and the button asks again', async (_name, open) => {
      let answer!: (item: HistoryItem) => void
      jest.mocked(sparkGetPayment).mockReturnValue(new Promise(resolve => (answer = resolve)))
      const tree = await render(screen(false))
      await touch(tree, 'a')
      await press(tree, 'Share receipt')
      await open(tree)
      await act(() => answer(A))
      expect(tree.root.findAllByType(ReceiptShare)).toHaveLength(0)
      expect(choice(tree)).toEqual(beside('a'))
      const button = pane(tree)!.findByType(GradientButton)
      expect([button.props.label, button.props.loading]).toEqual(['Share receipt', false])
      expect(textsOf(pane(tree)!)).not.toContain(i18n.t('receipt.failed'))
    })
  })

  describe('brings the chosen row back in view', () => {
    const measured = (y: number, height: number) => ({ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, y, 0, height) })
    const frameOf = (tree: Tree) =>
      tree.root.findAllByType(View).filter(n => typeof n.props.onLayout === 'function' && n.findAllByType(FlatList).length === 1).at(-1)!

    // A list 600 tall under a header of 100, over 3000 of content of which `scrolled` is above it.
    async function laidOut(rowAt: number, scrolled: number, before: (tree: Tree) => Promise<unknown> = async tree => { await touch(tree, 'a'); await wide() }) {
      setWindow(600, 960)
      const tree = await render()
      const to = jest.spyOn(tree.root.findByType(FlatList).instance as FlatList, 'scrollToOffset').mockImplementation(() => undefined)
      await before(tree)
      const layOut = () => {
        Object.assign(frameOf(tree).instance, measured(100, 600))
        tree.root.findByType(FlatList).props.innerViewRef.current = measured(100 - scrolled, 3_000)
        const row = rowOf(tree, 'a').props.ref
        if (row) {
          row.current = measured(rowAt, 80)
        }
        return act(() => frameOf(tree).props.onLayout())
      }
      await layOut()
      return { to, layOut }
    }

    test.each([
      ['below the edge', 750, 1_000, 1_390],
      ['cut by the edge', 650, 1_000, 1_290],
      ['above the top', 40, 1_000, 680],
      ['past where the content ends', 690, 2_390, 2_400],
      ['before where it starts', 60, 60, 0],
    ])('from %s', async (_name, rowAt, scrolled, offset) => {
      const { to, layOut } = await laidOut(rowAt, scrolled)
      expect(to.mock.calls).toEqual([[{ offset, animated: false }]])
      // Once, or a list the person has moved since would be pulled back at its next change of size.
      await layOut()
      expect(to).toHaveBeenCalledTimes(1)
    })

    test('and leaves alone one in view, one touched in a window that already held both, and an empty choice', async () => {
      expect((await laidOut(300, 1_000)).to).not.toHaveBeenCalled()
      expect((await laidOut(750, 1_000, wide)).to).not.toHaveBeenCalled()
      const { to } = await laidOut(750, 1_000, async tree => {
        await wide()
        await act(() => frameOf(tree).props.onLayout())
        await touch(tree, 'a')
      })
      expect(to).not.toHaveBeenCalled()
    })
  })
})

describe('with no payment to choose', () => {
  test('the first read draws its skeleton at the width of the list and nothing beside it', async () => {
    jest.mocked(sparkListHistory).mockReturnValue(new Promise(() => undefined))
    const tree = await render()
    const [scroll, ...others] = tree.root.findAllByType(ScrollView)
    expect(others).toEqual([])
    expect(scroll!.findAllByType(Skeleton)).toHaveLength(tree.root.findAllByType(Skeleton).length)
    const lines = scroll!.findAllByType(Skeleton).length
    expect(lines).toBeGreaterThan(5)
    expect(textsOf(tree.root)).toEqual([])
    const { width } = flat(scroll!.props.style) as { width: number }
    const { paddingStart, paddingEnd } = flat(scroll!.props.contentContainerStyle) as { paddingStart: number; paddingEnd: number }
    expect(width - paddingStart - paddingEnd).toBe(layout.list)
  })

  test('an empty history, one that could not be read and one with only bitcoin on its way keep one column', async () => {
    list()
    const empty = await render()
    expect(textsOf(empty.root)).toContain(i18n.t('history.empty'))
    expect(pane(empty)).toBeUndefined()

    jest.mocked(sparkListUnclaimedDeposits).mockResolvedValue([deposit])
    const coming = await render()
    expect(coming.root.findAllByType(PendingDepositRows)).toHaveLength(1)
    expect(pane(coming)).toBeUndefined()

    jest.mocked(sparkListHistory).mockRejectedValue(new Error('offline'))
    const failed = await render()
    expect(failed.root.findAllByType(GradientButton).map(n => n.props.label)).toEqual([i18n.t('common.retry')])
    expect(pane(failed)).toBeUndefined()
  })

  test("a deposit's detail opens in its sheet and leaves the choice alone", async () => {
    jest.mocked(sparkListUnclaimedDeposits).mockResolvedValue([deposit])
    const tree = await render()
    await touch(tree, 'a')
    await act(() => tree.root.findByType(PendingDepositRows).props.onOpen(deposit))
    expect(tree.root.findByType(DepositDetailSheet).props.deposits).toHaveLength(1)
    expect(choice(tree)).toEqual(beside('a'))
  })
})
