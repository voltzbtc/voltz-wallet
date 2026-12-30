import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Dimensions, I18nManager, Modal, Platform, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native'
import LinearGradient from 'react-native-linear-gradient'
import NfcManager from 'react-native-nfc-manager'
import i18n from '../src/i18n'
import { LANGUAGES } from '../src/i18n/languages'
import { AmountKeypad } from '../src/components/AmountKeypad'
import { EntryFigure } from '../src/components/EntryFigure'
import { EnlargeableCode } from '../src/components/EnlargeableCode'
import { FigureRow } from '../src/components/FigureRow'
import { FontScaleProvider, Text } from '../src/components/Text'
import { GradientButton } from '../src/components/GradientButton'
import { drawnPng } from '../src/components/drawnPng'
import { PaperCopy } from '../src/components/PaperCopy'
import { PaperReceipt } from '../src/components/PaperReceipt'
import { ReceiptAnswer } from '../src/components/ReceiptAnswer'
import { RECEIVE_QR_SIZE } from '../src/components/receiveStyles'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { Skeleton } from '../src/components/Skeleton'
import { SuccessMark } from '../src/components/SuccessMark'
import { Txt } from '../src/components/Txt'
import VoltzWordmark from '../src/assets/voltz-text.svg'
import { SWAP_GUARD_MS } from '../src/hooks/useSwapGuard'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { textSizes } from '../src/textSize'
import { font, gradients, palettes, space, touch } from '../src/theme'
import { DollarModeProvider } from '../src/wallet/dollarMode'
import { qrModuleCount } from '../src/wallet/addressCard'
import { qrText } from '../src/wallet/qrText'
import { formatSats } from '../src/wallet/amount'
import { formatFiat } from '../src/wallet/fiat'
import { CHARGE_EXPIRY_SECS, newCharge } from '../src/wallet/merchant'
import { noteCharge, readChargeMode, type MerchantRecord } from '../src/wallet/merchantMode'
import { sparkCreateCharge, sparkFindChargeRecords, sparkGetFiatRates, sparkWatchCharges } from '../src/wallet/spark'
import {
  act,
  closeCounter,
  comesUp,
  drawEachSvg,
  INVOICE,
  NOW,
  offers,
  openCounter,
  pass,
  press,
  receives,
  resetReceipt,
  say,
  STEPS,
  type,
  WALLET,
  walkTo,
  words,
  type Step,
} from './support/counter'
import { entryFigures } from './support/entryFigure'
import { drawnWhole } from './support/refusalLines'
import { TABLE_SCALES, tableAt } from './support/textSizeTables'
import { touchReaches } from './support/swapGuard'
import Svg from 'react-native-svg'
import type * as Share from '../specs/__mocks__/NativeVoltzShare'
import type * as Receipt from '../specs/__mocks__/NativeVoltzReceipt'

// Charge mode where its one column does not stand: two columns in a wide window, two halves in one lying down
// that is too low for its column or, closer, in half a phone's screen, the figure held over a scroll in a small
// one, and the figure over a scroll of all the rest in what is lower or narrower still. What each is worked out to
// be is chargeLayout.test.ts's. Jest measures nothing, so the heights read here are the ones the screen sets.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))
let mockDrawn: (() => number[]) | null = null
jest.mock('../specs/NativeVoltzTextSize', () => ({
  __esModule: true,
  get default() {
    return mockDrawn && { drawnSizes: mockDrawn }
  },
}))
jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')
jest.mock('../src/components/drawnPng', () => {
  const actual = jest.requireActual('../src/components/drawnPng')
  return { ...actual, drawnPng: jest.fn(actual.drawnPng) }
})
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))
jest.mock('../src/wallet/spark', () => ({
  ...require('./support/counter').sdkDouble(),
  // Read by the dollar mode alone, whose state a case gives.
  sparkConnectedWalletId: jest.fn(() => null),
  sparkSubscribeToPayments: jest.fn(async () => () => undefined),
  onStableBalanceChanged: jest.fn(() => () => undefined),
}))

type Node = ReactTestRenderer.ReactTestInstance
type Window = Record<'width' | 'height' | 'top' | 'bottom', number> & Partial<Record<'left' | 'right' | 'text', number>>
const STANDING: Window = { width: 411, height: 914, top: 24, bottom: 48 }
const LYING: Window = { width: 891, height: 411, top: 24, bottom: 48 }
// The least height of the terminal lying down, where Print and Send leave the words no room.
const LOW: Window = { width: 720, height: 360, top: 24, bottom: 48 }
// An iPhone that opens, lying down, and the least window of two columns, with the bars a tablet draws.
const WIDE: Window = { width: 951, height: 669, top: 0, bottom: 34, right: 84 }
const LOW_WIDE: Window = { width: 840, height: 560, top: 24, bottom: 48 }
const SMALL: Window = { width: 320, height: 480, top: 24, bottom: 48 }
// The upper half of a phone of 360 by 780 and of one by 640, and the least window of its form.
const NARROW: Window = { width: 360, height: 385, top: 24, bottom: 0 }
const LOW_NARROW: Window = { width: 360, height: 315, top: 24, bottom: 0 }
const LEAST_NARROW: Window = { width: 344, height: 336, top: 24, bottom: 48 }
// Half a small phone, and the least window Android gives.
const LAST: Window = { width: 320, height: 315, top: 24, bottom: 0 }
const LEAST_LAST: Window = { width: 220, height: 220, top: 24, bottom: 0 }

const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as typeof Share
const { phone, printer } = jest.requireMock('../specs/NativeVoltzReceipt') as typeof Receipt
const start = Dimensions.get('window')
const onExit = jest.fn()
let tree: ReactTestRenderer.ReactTestRenderer

// Two halves name a side where a column names none.
const turn = (to: Window): Promise<void> =>
  act(() => {
    Object.assign(mockInsets, { left: 0, right: 0 }, { top: to.top, bottom: to.bottom, left: to.left ?? 0, right: to.right ?? 0 })
    const window = { ...start, width: to.width, height: to.height, fontScale: to.text ?? 1 }
    Dimensions.set({ window, screen: window })
  })

const counter = (): React.JSX.Element => (
  <FontScaleProvider>
    <MerchantScreen walletId={WALLET} onExit={onExit} />
  </FontScaleProvider>
)
const mount = (): Promise<void> =>
  act(() => {
    tree = ReactTestRenderer.create(counter())
  })
async function open(window: Window): Promise<void> {
  await openCounter()
  resetReceipt()
  shareSheet.reset()
  onExit.mockClear()
  await turn(window)
  await mount()
}
async function close(): Promise<void> {
  await act(() => tree.unmount())
  closeCounter()
}

const held = (testID: string): Node[] => tree.root.findAll(node => node.type === View && node.props.testID === testID)
const the = (testID: string): Node => {
  const [found, ...others] = held(testID)
  expect(others).toHaveLength(0)
  return found!
}
const flat = (node: Node): Record<string, number> => StyleSheet.flatten(node.props.style) as Record<string, number>
const inColumns = (): boolean => held('charge-columns').length === 1
const inHalves = (): boolean => held('charge-halves').length === 1 && !inColumns()
const scrolls = (node: Node): boolean => {
  for (let at = node.parent; at !== null; at = at.parent) {
    if (at.type === ScrollView) {
      return true
    }
  }
  return false
}
const list = (testID: string): Node => tree.root.find(node => node.type === ScrollView && node.props.testID === testID)
const scrollTo = (testID: string): jest.Mock => (list(testID).instance as { scrollTo: jest.Mock }).scrollTo
const buttonsIn = (node: Node): string[] => node.findAllByType(GradientButton).map(button => button.props.label)
const textsIn = (node: Node): unknown[] => node.findAllByType(Text).map(text => text.props.children)
// What the screen says and offers, whatever the order.
const said = (): string[] => [...new Set([...words(tree), ...tree.root.findAllByType(GradientButton).map(b => b.props.label)])].sort()

// The boxes that hold a place in a form of two sides, with what each draws in them left out.
const places = () =>
  ['charge-halves', 'charge-start', 'charge-figure', 'charge-controls', 'charge-end'].map(id => flat(the(id)))
const keypad = () => tree.root.findByType(AmountKeypad).props.rowHeight as number

// What the code on screen holds, whichever piece draws it.
const drawnCode = (): Node => tree.root.find(node => (node.type as unknown) === 'QRCode')
const codeUp = (): string => drawnCode().props.value

jest.setTimeout(30_000)
beforeAll(async () => {
  await i18n.changeLanguage('pt-BR')
})
beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android')
})
afterEach(async () => {
  await close()
  await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
})

describe('a window that turns in the middle of a sale', () => {
  const started = (): number[] =>
    [sparkCreateCharge, sparkWatchCharges, NfcManager.registerTagEvent, NfcManager.unregisterTagEvent].map(
      call => jest.mocked(call).mock.calls.length,
    )

  // Creating is told in the column by the code to come and in halves by the amount itself, so it is read apart.
  test.each(Object.keys(STEPS).filter(step => step !== 'creating'))(
    'says and offers the same at %s, with nothing asked again',
    async step => {
      for (const other of [LYING, SMALL, WIDE, NARROW, LAST]) {
        await open(STANDING)
        await walkTo(tree, step as Step)
        const [before, calls] = [said(), started()]
        await turn(other)
        // The side beside the paper keeps the figure of the charge, which the column has no room for.
        const beside = ![SMALL, NARROW, LAST].includes(other) && ['receipt', 'notMade'].includes(step) ? ['21,00', 'R$\u00A0'] : []
        expect(said()).toEqual([...before, ...beside].sort())
        await turn(STANDING)
        expect(said()).toEqual(before)
        expect(started()).toEqual(calls)
        await close()
      }
      await open(STANDING)
    },
  )

  // Each form that splits the window, from one column and from the other of the two, as a fold crosses them.
  const crossings: [string, Window, Window][] = [
    ['into two halves', STANDING, LYING],
    ['into two columns', STANDING, WIDE],
    ['from two columns into two halves', WIDE, LYING],
    ['from two halves into two columns', LYING, WIDE],
  ]

  test.each(crossings)('%s while the invoice is asked for, one is made, and its code comes up there', async (_, from, to) => {
    await open(from)
    await walkTo(tree, 'creating')
    await turn(to)
    // The keys and the switch take nothing while it is out.
    expect(entryFigures(tree.root)[0]).toMatch(/^R\$\s21$/)
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    expect(tree.root.findByType(SegmentedControl).props.disabled).toBe(true)
    const [made] = started()
    await comesUp(INVOICE)
    expect([inHalves(), inColumns()]).toEqual([to === LYING, to === WIDE])
    expect(codeUp()).toBe(qrText(INVOICE))
    expect(started()[0]).toBe(made)
    await receives()
    expect(offers(tree, say('merchant.newCharge'))).toBe(true)
  })

  test.each(crossings)('%s the digits and the unit stay, and the next one adds to them', async (_, from, to) => {
    await open(from)
    await press(tree, 'BTC')
    await type(tree, '021')
    const figure = entryFigures(tree.root)
    await turn(to)
    expect(entryFigures(tree.root)).toEqual(figure)
    expect(tree.root.findByType(SegmentedControl).props.value).toBe('btc')
    await type(tree, '4')
    await turn(from)
    expect(entryFigures(tree.root)).toEqual([figure[0]!.replace('21', '214')])
  })

  test.each(crossings)('%s a price still being read is read once, and lands there', async (_, from, to) => {
    let lands!: (rates: Record<string, number>) => void
    jest.mocked(sparkGetFiatRates).mockClear().mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
    await open(from)
    await type(tree, '21')
    await turn(to)
    expect(words(tree).filter(word => word.startsWith('≈'))).toEqual([])
    await act(() => lands({ BRL: 100_000 }))
    expect(words(tree)).toContain(say('merchant.approxSats', { amount: formatSats(21_000) }))
    expect(sparkGetFiatRates).toHaveBeenCalledTimes(1)
  })

  test.each(crossings)('%s a code from before a restart is read back once, and comes up there', async (_, from, to) => {
    let history!: (records: []) => void
    await openCounter()
    await noteCharge(WALLET, newCharge(INVOICE, 7852, null, NOW), NOW)
    jest.mocked(sparkFindChargeRecords).mockClear().mockImplementationOnce(() => new Promise(resolve => (history = resolve)))
    await turn(from)
    await mount()
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    await turn(to)
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    await act(() => history([]))
    expect(codeUp()).toBe(qrText(INVOICE))
    expect([inHalves(), inColumns()]).toEqual([to === LYING, to === WIDE])
    expect(sparkFindChargeRecords).toHaveBeenCalledTimes(1)
  })

  test.each(crossings)('%s a print under way is still drawn, handed over once and answered there', async (_, from, to) => {
    await open(from)
    await walkTo(tree, 'paid')
    printer.answers('failed')
    const spoken = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear()
    await press(tree, say('merchant.printReceipt'))
    const copy = tree.root.findByType(PaperCopy)
    await turn(to)
    expect(tree.root.findByType(PaperCopy)).toBe(copy)
    drawEachSvg(tree)
    await act(() => the('paper-copy').props.onLayout())
    expect(printer.jobs()).toHaveLength(1)
    expect(words(tree)).toContain(say('receipt.notPrinted'))
    await turn(from)
    expect(words(tree)).toContain(say('receipt.notPrinted'))
    // Drawn again in each window, and said once.
    expect(spoken.mock.calls).toEqual([[say('receipt.notPrinted')]])
  })

  test.each(crossings)('%s a receipt being shared is drawn again, and shared once', async (_, from, to) => {
    await open(from)
    await walkTo(tree, 'receipt')
    // The drawing first asked never answers, as one that left the screen, and the next one does.
    const asked = jest.mocked(drawnPng).mockClear().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValueOnce('iVBORw0KGgo=')
    await press(tree, say('merchant.sendPhoto'))
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([1, 0])
    await turn(to)
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([2, 1])
    expect(asked.mock.calls[1]![0]).toBe(tree.root.findAllByType(PaperReceipt)[0]!.findByType(Svg).instance)
    await turn(from)
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([2, 1])
    expect(words(tree)).not.toContain(say('merchant.receiptFailed'))
  })

  // An enlarged code is larger than what a column gives it and smaller than the one of two columns.
  test.each([
    ['one column', STANDING],
    ['two halves', LYING],
  ])('an enlarged code of %s closes when two columns take over, and is not open on the way back', async (_, from) => {
    await open(from)
    await walkTo(tree, 'code')
    const enlarged = () => tree.root.findAllByType(Modal).filter(modal => modal.props.visible === true).length
    const enlarge = async (): Promise<void> => {
      const code = tree.root.findByType(EnlargeableCode).findAll(node => typeof node.props.onPress === 'function')[0]!
      const view = code.findAll(node => typeof (node.instance as { measureInWindow?: unknown } | null)?.measureInWindow === 'function')[0]!
      view.instance.measureInWindow = (told: (...at: number[]) => void) => told(100, 200, 204, 204)
      await pass(SWAP_GUARD_MS)
      await act(() => code.props.onPress())
    }
    await enlarge()
    expect(enlarged()).toBe(1)
    await turn(WIDE)
    expect(enlarged()).toBe(0)
    expect(codeUp()).toBe(qrText(INVOICE))
    await turn(from)
    expect(enlarged()).toBe(0)
  })

  test.each(crossings)('%s takes a late touch for half a second and no longer', async (_, from, to) => {
    await open(from)
    await type(tree, '21')
    await pass(SWAP_GUARD_MS)
    await turn(to)
    const charge = (): Node => tree.root.findByType(GradientButton)
    expect(touchReaches(charge())).toBe(false)
    await pass(SWAP_GUARD_MS - 1)
    expect(touchReaches(charge())).toBe(false)
    await pass(1)
    expect(touchReaches(charge())).toBe(true)
  })
})

describe('two halves', () => {
  test.each([1, 1.3, 2])('at a text size of %s the figure is held, out of the scroll, at one point after the amount', async text => {
    await open({ ...LYING, text })
    const points: number[] = []
    await walkTo(tree, 'notMade', step => {
      expect(inHalves()).toBe(true)
      const figure = the('charge-figure')
      expect(scrolls(figure)).toBe(false)
      expect(flat(figure).height).toBeGreaterThanOrEqual(font.leading.display)
      expect(held('charge-start')[0]!.findAll(node => node === figure)).toHaveLength(1)
      if (!['amount', 'typed', 'failed', 'creating'].includes(step)) {
        points.push(flat(figure).marginTop!)
      }
    })
    expect(points.length).toBe(8)
    expect(new Set(points).size).toBe(1)
  })

  test.each([LYING, LOW, { ...LYING, text: 2 }, { ...LYING, width: 432 }])('in %j the code is whole, with four modules of white', async window => {
    await open(window)
    await walkTo(tree, 'creating')
    await comesUp(`lnbc78520n1${'q'.repeat(300)}`)
    const code = tree.root.find(node => (node.type as unknown) === 'QRCode')
    const { size, value } = code.props as { size: number; value: string }
    let frame = code.parent!
    while (flat(frame)?.padding === undefined) {
      frame = frame.parent!
    }
    const { padding } = flat(frame) as { padding: number }
    const end = flat(the('charge-end'))
    expect(scrolls(code)).toBe(false)
    expect(size).toBeGreaterThanOrEqual(180)
    expect(size + 2 * padding).toBeLessThanOrEqual(Math.min(end.width!, end.height!))
    expect(size + 2 * padding).toBeGreaterThan(Math.min(end.width!, end.height!) - 1)
    expect(padding).toBeGreaterThanOrEqual((4 * size) / qrModuleCount(value))
    // The invoice of a real charge draws 53 to 57.
    expect(qrModuleCount(value)).toBe(57)
    expect(buttonsIn(the('charge-end'))).toEqual([])
  })

  test('every button of a step but the keys’ own is in the merchant’s half, the last one out of the scroll', async () => {
    for (const window of [LYING, LOW, { ...LYING, text: 2 }]) {
      await open(window)
      await walkTo(tree, 'notMade', step => {
        const keys = ['amount', 'typed', 'failed', 'creating'].includes(step)
        expect(buttonsIn(the('charge-end'))).toEqual(keys ? [say('merchant.charge')] : [])
        const last = keys ? tree.root.findByType(SegmentedControl) : the('charge-start').findAllByType(GradientButton).at(-1)!
        // Print and Send join the words where they leave them no room, and stand after the last in no tree.
        const standing = the('charge-controls')
        expect(standing.findAll(node => node === last || node.type === last.type).length).toBeGreaterThan(0)
        expect(scrolls(standing)).toBe(false)
      })
      await close()
    }
    // An expired code goes on charging from the button in sight, whatever room there is.
    await open(LYING)
    await walkTo(tree, 'expired')
    expect(buttonsIn(the('charge-controls'))).toEqual([say('merchant.again'), say('common.cancel')])
    await close()
    await open({ ...LYING, text: 2 })
    await walkTo(tree, 'expired')
    expect(buttonsIn(the('charge-controls'))).toEqual([say('merchant.again')])
    expect(buttonsIn(list('charge-words'))).toEqual([say('common.cancel')])
    await close()
    await open(LOW)
    await walkTo(tree, 'paid')
    expect(buttonsIn(the('charge-controls'))).toEqual([say('merchant.newCharge')])
    expect(buttonsIn(list('charge-words'))).toEqual([say('merchant.printReceipt'), say('merchant.sendReceipt')])
  })

  test('nothing moves for a digit, a price, a refusal, a failure or a charge being made, and a key is 44 at the least', async () => {
    for (const window of [LYING, LOW, WIDE, LOW_WIDE]) {
      let lands!: (rates: Record<string, number>) => void
      jest.mocked(sparkGetFiatRates).mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
      await open(window)
      const [empty, row] = [places(), keypad()]
      expect(row).toBeGreaterThanOrEqual(touch.min)
      const same = (): void => {
        expect(places()).toEqual(empty)
        expect(keypad()).toBe(row)
        // What is told of the amount is in the scroll, over nothing that is pressed.
        expect(list('charge-words').findAllByType(GradientButton)).toHaveLength(0)
      }
      await type(tree, '9999999')
      same()
      // The price lands, low enough to leave the amount over the limit.
      scrollTo('charge-words').mockClear()
      await act(() => lands({ BRL: 100_000 }))
      expect(words(tree)).toContain(say('receive.aboveMax', { max: 'R$\u00A0999.999,99' }))
      expect(scrollTo('charge-words')).toHaveBeenCalledWith({ y: 0, animated: false })
      same()
      await press(tree, say('common.backspace'))
      expect(words(tree).filter(word => word.startsWith('≈'))).toHaveLength(1)
      same()
      await STEPS.failed!(tree)
      expect(words(tree)).toContain(say('merchant.createFailed'))
      same()
      await STEPS.creating!(tree)
      same()
      await close()
    }
    await open(LYING)
  })

  test('the notice about paper is in the counter’s box, whole, whatever that hides over it', async () => {
    await open(LOW)
    await walkTo(tree, 'notice')
    const box = the('charge-end')
    expect(box.findAllByType(Text).map(text => text.props.children)).toContain(say('receipt.notPrinted'))
    expect(the('charge-start').findAllByType(Text).map(text => text.props.children)).not.toContain(say('receipt.notPrinted'))
    const lay = (body: number, content: number, notice: number): Promise<void> =>
      act(() => {
        scrollTo('charge-box').mockClear()
        list('charge-box').props.onLayout({ nativeEvent: { layout: { height: body } } })
        list('charge-box').props.onContentSizeChange(228, content)
        the('charge-box-answer').props.onLayout({ nativeEvent: { layout: { y: notice } } })
      })
    // It rests at its end, and at the notice's first line where the notice alone is taller than the box.
    await lay(276, 289, 181)
    expect(scrollTo('charge-box')).toHaveBeenLastCalledWith({ y: 13, animated: false })
    await lay(276, 480, 161)
    expect(scrollTo('charge-box')).toHaveBeenLastCalledWith({ y: 161 - space.lg, animated: false })
    await lay(327, 327, 219)
    await lay(327, 327, 219)
    expect(scrollTo('charge-box')).not.toHaveBeenCalled()
  })

  test('a card’s answer is brought into sight, and from its first line where it is taller than its place', async () => {
    await open(LOW)
    await walkTo(tree, 'card')
    const lay = async (body: number, block: number, answer: number): Promise<void> => {
      const scroll = list('charge-words')
      const place = the('card-line')
      scrollTo('charge-words').mockClear()
      await act(() => {
        scroll.props.onLayout({ nativeEvent: { layout: { height: body } } })
        place.parent!.parent!.props.onLayout({ nativeEvent: { layout: { y: block } } })
        place.props.onLayout({ nativeEvent: { layout: { y: 0 } } })
        place.findAll(node => node.type === View && node.props.onLayout !== undefined && node !== place)[0]!.props.onLayout({
          nativeEvent: { layout: { height: answer } },
        })
      })
    }
    await lay(120, 64, 72)
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 16, animated: true })
    await lay(120, 64, 200)
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 64 - space.sm, animated: true })
  })

  test('a receipt that was not made is told from its first line, wherever its buttons had scrolled to', async () => {
    await open(LOW)
    await walkTo(tree, 'receipt')
    scrollTo('charge-words').mockClear()
    await STEPS.notMade!(tree)
    expect(list('charge-words').findAllByType(Text).map(text => text.props.children)).toContain(say('merchant.receiptFailed'))
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 0, animated: false })
  })

  test('a screen reader is through with the merchant’s half before the counter’s', async () => {
    await open(LYING)
    await walkTo(tree, 'notMade', () => {
      const [first, second, ...others] = the('charge-halves').findAll(
        node => node.type === View && node.props.collapsable === false && node.props.testID?.startsWith('charge-'),
      )
      expect(first!.props.testID).toBe('charge-start')
      expect(second!.props.testID).toBe('charge-end')
      expect(others).toHaveLength(0)
      expect(first!.findAllByType(Text)[0]!.props.children).toBe(say('merchant.title'))
    })
  })

  // A bar at the right of the page is at the start of it right to left.
  test.each([
    [false, { left: 0, right: 48 }, 0],
    [true, { left: 0, right: 48 }, 48],
    [false, { left: 48, right: 0 }, 48],
  ])('right to left %s with bars of %j the first half starts past the bar', async (rtl, sides, bar) => {
    const isRTL = Object.getOwnPropertyDescriptor(I18nManager, 'isRTL')!
    Object.defineProperty(I18nManager, 'isRTL', { value: rtl, configurable: true })
    try {
      await open({ ...LYING, bottom: 0, ...sides })
      expect(flat(the('charge-halves')).paddingStart).toBe(bar + (891 - 48 - 500) / 2)
    } finally {
      Object.defineProperty(I18nManager, 'isRTL', isRTL)
    }
  })

  test.each([LYING, WIDE])('in %j stands the same on both platforms, but for the card’s button', async window => {
    const drawn: Record<string, Record<string, unknown>[]> = {}
    for (const os of ['android', 'ios'] as const) {
      jest.replaceProperty(Platform, 'OS', os)
      await open(window)
      drawn[os] = []
      await walkTo(tree, 'receipt', step => {
        const buttons = buttonsIn(the('charge-controls')).filter(label => label !== say('merchant.cardTap'))
        drawn[os]!.push({ step, places: places(), figure: entryFigures(tree.root), buttons })
      })
      await close()
    }
    expect(drawn.ios).toEqual(drawn.android)
    await open(LYING)
  })

  test.each([LYING, WIDE])('in %j Exit asks its owner, which asks the PIN, at every step', async window => {
    await open(window)
    let asked = 0
    for (const step of Object.keys(STEPS)) {
      await STEPS[step]!(tree)
      if (step !== 'creating') {
        await press(tree, say('merchant.exit'))
        asked += 1
        expect(onExit).toHaveBeenCalledTimes(asked)
      }
    }
  })
})

describe('two narrow halves', () => {
  const inNarrow = (): boolean => inHalves() && flat(the('charge-halves')).gap === space.lg
  const TYPING = ['amount', 'typed', 'failed']
  const CASES: Window[] = [NARROW, LOW_NARROW, LEAST_NARROW, { ...LEAST_NARROW, height: 351, text: 2 }]

  test.each(CASES)('in %j the amount stands beside its keys, out of the scroll, with Charge under them', async window => {
    await open(window)
    await walkTo(tree, 'failed', step => {
      expect([step, inNarrow()]).toEqual([step, true])
      const figure = the('charge-figure')
      expect(scrolls(figure)).toBe(false)
      expect(flat(figure).height).toBeGreaterThanOrEqual(font.leading.display)
      expect(flat(the('charge-start')).width).toBe(flat(the('charge-end')).width)
      const end = the('charge-end')
      expect(end.findAllByType(AmountKeypad)).toHaveLength(1)
      expect(buttonsIn(end)).toEqual([say('merchant.charge')])
      expect(scrolls(end.findByType(GradientButton))).toBe(false)
      expect(the('charge-controls').findAllByType(SegmentedControl)).toHaveLength(1)
    })
  })

  test.each(CASES)('in %j a digit, a price, a refusal and a failure move no key, no button and no figure', async window => {
    let lands!: (rates: Record<string, number>) => void
    jest.mocked(sparkGetFiatRates).mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
    await open(window)
    const at = [places(), keypad()]
    const same = (): void => expect([places(), keypad()]).toEqual(at)
    await type(tree, '9999999')
    same()
    await act(() => lands({ BRL: 100_000 }))
    expect(words(tree)).toContain(say('receive.aboveMax', { max: 'R$ 999.999,99' }))
    same()
    await press(tree, say('common.backspace'))
    same()
    await STEPS.failed!(tree)
    same()
  })

  test.each(CASES)('in %j what is wrong takes the lines in sight at the most, and shrinks to them', async window => {
    await open(window)
    await walkTo(tree, 'failed')
    const [told] = list('charge-words').findAllByType(Text).filter(node => node.props.children === say('merchant.createFailed'))
    const { numberOfLines, adjustsFontSizeToFit } = told!.props
    expect(adjustsFontSizeToFit).toBe(true)
    expect(numberOfLines).toBeGreaterThanOrEqual(3)
    const text = window.text ?? 1
    const exit = tree.root.findAllByType(Text).find(node => node.props.children === say('merchant.exit'))!
    const { height, marginTop } = flat(the('charge-figure'))
    const switched = Math.max(48, 24 + 14 * 1.2 * text)
    const half = flat(the('charge-start')).height! - (scrolls(exit) ? 0 : 88) - marginTop! - height! - 8 - switched
    expect(4 + numberOfLines * 20 * text).toBeLessThanOrEqual(half + 1e-6)
  })

  test.each(CASES)('in %j the code’s place comes up as Charge is pressed, and its code lands whole in it', async window => {
    await open(window)
    await walkTo(tree, 'creating')
    const room = the('charge-end').findByType(Skeleton).props as Record<'width' | 'height', number>
    expect(room).toMatchObject({ width: 212, height: 212 })
    expect(tree.root.findAllByType(AmountKeypad)).toHaveLength(0)
    expect(tree.root.findByType(GradientButton).props).toMatchObject({ label: say('merchant.charge'), loading: true })
    const point = flat(the('charge-figure'))
    await comesUp(`lnbc78520n1${'q'.repeat(300)}`)
    expect(flat(the('charge-figure'))).toEqual(point)
    const { size, margin } = tree.root.findByType(EnlargeableCode).props as { size: number; margin: number }
    expect([size, margin]).toEqual([180, 16])
    expect(margin).toBeGreaterThanOrEqual((4 * size) / qrModuleCount(codeUp()))
    expect(scrolls(drawnCode())).toBe(false)
    const [end, half] = [flat(the('charge-end')), flat(the('charge-start'))]
    expect(Math.min(end.width!, end.height!)).toBeGreaterThanOrEqual(212)
    expect(16 + half.width! + 16 + end.width! + 16).toBe(window.width)
  })

  test.each(CASES)('in %j each button of a step is close at its sides, on one line, with the last in sight', async window => {
    await open(window)
    await walkTo(tree, 'expired', step => {
      if (TYPING.includes(step)) {
        return
      }
      const buttons = tree.root.findAllByType(GradientButton)
      buttons.forEach(button => expect(button.props).toMatchObject({ singleLine: true, tight: true }))
      expect(flat(the('charge-start')).width).toBe(window.width - 260)
      expect(scrolls(the('charge-controls').findAllByType(GradientButton).at(-1)!)).toBe(false)
    })
  })

  test('the button that reads a card on an iPhone gives its icon’s room to the label', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios')
    const button = () => tree.root.findAllByType(GradientButton).find(found => found.props.label === say('merchant.cardTap'))!
    for (const [window, icon] of [[LYING, true], [NARROW, false]] as const) {
      await open(window)
      await walkTo(tree, 'code')
      expect([window, button().props.icon !== undefined]).toEqual([window, icon])
      expect(button().props.tight).toBe(!icon)
      await close()
    }
    await open(NARROW)
  })

  test('what scrolls starts at its top with the code’s place', async () => {
    await open(NARROW)
    await walkTo(tree, 'typed')
    const before = list('charge-words').instance
    await STEPS.failed!(tree)
    expect(list('charge-words').instance).toBe(before)
    await STEPS.creating!(tree)
    expect(list('charge-words').instance).not.toBe(before)
  })

  test('Paid and the receipt have one column', async () => {
    await open(NARROW)
    await walkTo(tree, 'notMade', step => {
      expect([step, inNarrow()]).toEqual([step, !['paid', 'notice', 'receipt', 'notMade'].includes(step)])
    })
  })

  test('a window that turns between the two forms of halves keeps the code and its scroll', async () => {
    await open(LYING)
    await walkTo(tree, 'code')
    const code = tree.root.findByType(EnlargeableCode).instance
    const scrolled = list('charge-words').instance
    await turn(NARROW)
    expect(inNarrow()).toBe(true)
    expect(tree.root.findByType(EnlargeableCode).instance).toBe(code)
    expect(list('charge-words').instance).toBe(scrolled)
  })

  test.each([
    ['from one column', STANDING],
    ['from the least', SMALL],
    ['from two halves', LYING],
    ['from two columns', WIDE],
  ])('%s and back, the digits, the unit and a charge being made stay, and one is made', async (_, from) => {
    await open(from)
    jest.mocked(sparkCreateCharge).mockClear()
    await press(tree, 'BTC')
    await type(tree, '021')
    const figure = entryFigures(tree.root)
    await turn(NARROW)
    expect([entryFigures(tree.root), tree.root.findByType(SegmentedControl).props.value]).toEqual([figure, 'btc'])
    await STEPS.creating!(tree)
    await turn(from)
    await turn(NARROW)
    await comesUp(INVOICE)
    expect(codeUp()).toBe(qrText(INVOICE))
    await receives()
    await turn(from)
    expect(offers(tree, say('merchant.newCharge'))).toBe(true)
    expect(sparkCreateCharge).toHaveBeenCalledTimes(1)
  })
})

describe('the last', () => {
  const CASES: Window[] = [LAST, LEAST_LAST, { ...LEAST_LAST, text: 2 }, { width: 480, height: 320, top: 24, bottom: 48 }]
  // What the scroll holds, in the order it is read.
  const inScroll = (): string[] =>
    list('charge-words')
      .findAll(node => ([AmountKeypad, GradientButton, SegmentedControl, EnlargeableCode, Skeleton, Text] as unknown[]).includes(node.type))
      .flatMap((node): string[] => {
        switch (node.type as unknown) {
          case AmountKeypad:
            return ['keys']
          case SegmentedControl:
            return ['unit']
          case EnlargeableCode:
            return ['code']
          case Skeleton:
            return ['place']
          case GradientButton:
            return [node.props.label]
          default:
            return [say('merchant.title'), say('merchant.exit'), say('merchant.expired')].includes(node.props.children)
              ? [node.props.children]
              : []
        }
      })
  const header = () => [say('merchant.title'), say('merchant.exit')]

  test.each(CASES)('in %j the figure and its line are held, and the rest scrolls in one order, Charge too', async window => {
    await open(window)
    await walkTo(tree, 'expired', step => {
      expect(held('charge-column')).toHaveLength(1)
      const [figure, line] = [the('charge-figure'), the('charge-line')]
      expect([scrolls(figure), scrolls(line)]).toEqual([false, false])
      expect(flat(figure).height).toBeGreaterThanOrEqual(font.leading.display)
      expect(flat(line).height).toBeGreaterThanOrEqual(font.leading.sm)
      expect(tree.root.findAllByType(GradientButton).every(scrolls)).toBe(true)
      expect(inScroll()).toEqual([
        ...(({
          creating: ['place', say('merchant.charge')],
          expired: [say('merchant.expired'), say('merchant.again'), say('common.cancel')],
        })[step] ??
          (['amount', 'typed', 'failed'].includes(step)
            ? ['keys', say('merchant.charge'), 'unit']
            : ['code', say('common.cancel')])),
        ...header(),
      ])
      expect(list('charge-words').props.persistentScrollbar).toBe(true)
    })
  })

  test.each(CASES)('in %j a digit, a price, a refusal and a failure move nothing, scroll nothing and are told in the line', async window => {
    let lands!: (rates: Record<string, number>) => void
    jest.mocked(sparkGetFiatRates).mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
    await open(window)
    const at = () => [flat(the('charge-figure')), flat(the('charge-line')), keypad()]
    const [before, scroll] = [at(), list('charge-words').instance]
    const moved = scrollTo('charge-words').mockClear()
    const same = (): void => {
      expect(at()).toEqual(before)
      expect(list('charge-words').instance).toBe(scroll)
      expect(moved).not.toHaveBeenCalled()
    }
    // On one line whatever the text size, or it would pass the height held for it.
    const told = (): unknown[] =>
      the('charge-line').findAllByType(Text).map(text => [text.props.numberOfLines, text.props.adjustsFontSizeToFit, text.props.children])
    await type(tree, '9999999')
    same()
    await act(() => lands({ BRL: 100_000 }))
    expect(told()).toEqual([[1, true, say('receive.aboveMax', { max: 'R$ 999.999,99' })]])
    same()
    await press(tree, say('common.backspace'))
    expect(told()).toEqual([[1, true, expect.stringContaining('≈')]])
    same()
    await STEPS.failed!(tree)
    expect(told()).toEqual([[1, true, say('merchant.createFailed')]])
    expect(at()).toEqual(before)
    expect(scrolls(the('charge-line'))).toBe(false)
    // Free of the box's height, which a line rounded up to a whole pixel would pass.
    const [over] = the('charge-line').findAll(node => (node.type as unknown) === 'View' && node !== the('charge-line') && 'position' in flat(node))
    expect(flat(over!)).toEqual({ position: 'absolute', start: 0, end: 0 })
  })

  test('the line stops growing where a window has no height for it', async () => {
    await open({ ...LEAST_LAST, top: 59, bottom: 48, text: 2 })
    await type(tree, '21')
    const { height } = flat(the('charge-line'))
    expect(height).toBe(font.leading.sm)
    const cap = the('charge-line').findByType(Text).props.maxFontSizeMultiplier as number
    expect(font.leading.sm * cap).toBeLessThanOrEqual(height!)
    // A price still to come has no more of it.
    expect(flat(the('charge-figure')).height).toBe(font.leading.display)
  })

  test.each(CASES)('in %j the code is 180 on its white, first under the figure and its line, and no wider than the window', async window => {
    await open(window)
    await walkTo(tree, 'creating')
    const place = list('charge-words').findByType(Skeleton).props as Record<'width' | 'height', number>
    expect(place).toMatchObject({ width: 212, height: 212 })
    const point = [flat(the('charge-figure')), flat(the('charge-line'))]
    await comesUp(`lnbc78520n1${'q'.repeat(300)}`)
    expect([flat(the('charge-figure')), flat(the('charge-line'))]).toEqual(point)
    const code = tree.root.findByType(EnlargeableCode)
    const { size = RECEIVE_QR_SIZE, margin } = code.props as { size?: number; margin: number }
    expect([size, margin]).toEqual([180, 16])
    expect(margin).toBeGreaterThanOrEqual((4 * size) / qrModuleCount(codeUp()))
    // What is round it leaves its white the width it takes.
    let room = window.width
    for (let node = code.parent!; node.type !== ScrollView; node = node.parent!) {
      if (node.type === View) {
        const { paddingHorizontal = 0, paddingStart = paddingHorizontal, marginHorizontal = 0 } = flat(node) ?? {}
        room -= 2 * (paddingStart + marginHorizontal)
      }
    }
    expect(room).toBeGreaterThanOrEqual(212)
    // The money is in that line alone.
    expect(textsIn(the('charge-line')).join('')).toContain('≈')
    expect(textsIn(list('charge-words')).join('')).not.toContain('≈')
  })

  test('what scrolls starts at its top with each step, and with the code’s place', async () => {
    await open(LAST)
    const seen: unknown[] = []
    await walkTo(tree, 'expired', step => {
      if (!['failed', 'offline', 'card'].includes(step)) {
        seen.push([step, list('charge-words').instance])
      }
    })
    const [amount, typed, creating, code, expired] = seen.map(at => (at as unknown[])[1])
    expect(typed).toBe(amount)
    expect(new Set([amount, creating, code, expired]).size).toBe(4)
  })

  test('an answer about a card is brought into sight in the scroll it ends', async () => {
    await open(LAST)
    await walkTo(tree, 'card')
    scrollTo('charge-words').mockClear()
    const line = the('card-line')
    let block = line.parent!
    while (block.type !== View || block.props.onLayout === undefined) {
      block = block.parent!
    }
    await act(() => {
      list('charge-words').props.onLayout({ nativeEvent: { layout: { height: 219 } } })
      block.props.onLayout({ nativeEvent: { layout: { y: 250 } } })
      line.props.onLayout({ nativeEvent: { layout: { y: 0 } } })
      line.findAll(node => node.type === View && node.props.onLayout !== undefined && node !== line)[0]!.props.onLayout({
        nativeEvent: { layout: { height: 72 } },
      })
    })
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 103, animated: true })
  })
})

describe('Paid in a low window', () => {
  const HALF: Window = { width: 412, height: 452, top: 24, bottom: 0 }
  // The word takes three lines in the column here, over a figure it leaves no room.
  const THIN: Window = { width: 240, height: 584, top: 24, bottom: 0, text: 2 }
  const WHOLE: Window[] = [HALF, SMALL, NARROW]
  const SHORT: Window[] = [LOW_NARROW, LEAST_NARROW, LAST, { ...LAST, text: 2 }, LEAST_LAST, { ...LEAST_LAST, text: 2 }, THIN]
  const print = () => say('merchant.printReceipt')
  const send = () => say('merchant.sendReceipt')
  const next = () => say('merchant.newCharge')
  const paidButton = (label: string): Node => tree.root.findAllByType(GradientButton).find(button => button.props.label === label)!
  const heldNext = (): boolean => !scrolls(paidButton(next()))
  const inOrder = (): string[] =>
    list('charge-words')
      .findAll(node => [GradientButton, ReceiptAnswer, FigureRow, Txt].includes(node.type as never))
      .flatMap(node =>
        node.type === ReceiptAnswer
          ? ['told']
          : node.type === FigureRow
            ? ['received']
            : node.type === GradientButton
              ? [node.props.label]
              : [say('merchant.title'), say('merchant.exit')].filter(text => text === node.props.children),
      )

  test.each([...WHOLE, ...SHORT])('in %j the figure and the word are held, whole, over what scrolls', async window => {
    await open(window)
    await walkTo(tree, 'paid')
    const [figure, row] = [the('charge-figure'), the('paid')]
    expect([scrolls(figure), scrolls(row)]).toEqual([false, false])
    expect(textsIn(figure).flat().join('')).toContain('21,00')
    expect(row.findByType(SuccessMark).props.size).toBe(40)
    const word = row.findByType(Text).props
    expect([word.children, word.numberOfLines, word.adjustsFontSizeToFit]).toEqual([say('merchant.paid'), 1, true])
    expect(24 * 1.2 * word.maxFontSizeMultiplier).toBeLessThanOrEqual(flat(row).height! + 1e-6)
    expect(flat(figure).height).toBeGreaterThanOrEqual(font.leading.display)
    expect(flat(row).height).toBeGreaterThanOrEqual(40)
    const text = window.text ?? 1
    const under = heldNext() ? 16 + 28 + Math.max(24, 16 * text * 1.2) : 0
    expect(4 + flat(figure).height! + flat(row).height! + under).toBeLessThanOrEqual(window.height - window.top - window.bottom)
    expect(heldNext()).toBe(window.height !== LEAST_LAST.height)
    expect(tree.root.findAllByType(GradientButton).every(button => button.props.singleLine)).toBe(true)
    expect(list('charge-words').props.persistentScrollbar).toBe(true)
  })

  test.each(WHOLE)('in %j the header is over it, then the sats received, and the buttons stand at the bottom', async window => {
    await open(window)
    await walkTo(tree, 'paid')
    expect(inOrder()).toEqual(['received', print(), send()])
    expect(scrolls(tree.root.findAllByType(Text).find(node => node.props.children === say('merchant.exit'))!)).toBe(false)
    expect(StyleSheet.flatten(list('charge-words').props.contentContainerStyle)).toMatchObject({ flexGrow: 1 })
  })

  test.each(SHORT)('in %j the header ends what scrolls, after the buttons and the sats received', async window => {
    await open(window)
    await walkTo(tree, 'paid')
    expect(inOrder()).toEqual([...(heldNext() ? [] : [next()]), print(), send(), 'received', say('merchant.title'), say('merchant.exit')])
  })

  test.each([...WHOLE, ...SHORT])('in %j what is told of the paper opens what scrolls, which goes to its top for it', async window => {
    await open(window)
    await walkTo(tree, 'paid')
    printer.answers('failed')
    await press(tree, print())
    const [at, scroll] = [[flat(the('charge-figure')), flat(the('paid'))], scrollTo('charge-words').mockClear()]
    drawEachSvg(tree)
    await act(() => the('paper-copy').props.onLayout())
    expect(words(tree)).toContain(say('receipt.notPrinted'))
    expect(inOrder()[0]).toBe('told')
    expect(scroll).toHaveBeenCalledWith({ y: 0, animated: false })
    expect([flat(the('charge-figure')), flat(the('paid'))]).toEqual(at)
  })

  test('what the paper did moves Print and Send, so they wait half a second, and New charge does not', async () => {
    await open(NARROW)
    await walkTo(tree, 'paid')
    printer.answers('failed')
    await press(tree, print())
    await pass(SWAP_GUARD_MS)
    expect(touchReaches(paidButton(send()))).toBe(true)
    drawEachSvg(tree)
    await act(() => the('paper-copy').props.onLayout())
    expect([touchReaches(paidButton(send())), touchReaches(paidButton(next()))]).toEqual([false, true])
    await pass(SWAP_GUARD_MS)
    expect(touchReaches(paidButton(send()))).toBe(true)
  })

  test('a window that takes the header out of what scrolls answers nothing for half a second', async () => {
    await open(LOW_NARROW)
    await walkTo(tree, 'paid')
    await pass(SWAP_GUARD_MS)
    // The same form, with room for all of it.
    await turn(NARROW)
    expect(inOrder()).toEqual(['received', print(), send()])
    expect(touchReaches(paidButton(next()))).toBe(false)
    await pass(SWAP_GUARD_MS)
    expect(touchReaches(paidButton(next()))).toBe(true)
  })

  test.each([
    ['from one column', STANDING, SMALL],
    ['from two halves', LYING, LAST],
    ['from the column of a narrow window', { ...THIN, height: 700 }, THIN],
  ])('%s a print under way is still drawn, handed over once and told there', async (_, from, to) => {
    await open(from)
    await walkTo(tree, 'paid')
    const asked = jest.mocked(sparkCreateCharge).mockClear()
    printer.answers('failed')
    await press(tree, print())
    const copy = tree.root.findByType(PaperCopy)
    await turn(to)
    expect(held('charge-column')).toHaveLength(1)
    expect(tree.root.findByType(PaperCopy)).toBe(copy)
    drawEachSvg(tree)
    await act(() => the('paper-copy').props.onLayout())
    expect(printer.jobs()).toHaveLength(1)
    expect(inOrder()[0]).toBe('told')
    await turn(from)
    expect(words(tree)).toContain(say('receipt.notPrinted'))
    expect(asked).not.toHaveBeenCalled()
  })

  test('the phone’s lock takes Print and Send away and leaves the rest where it was', async () => {
    await open(LAST)
    await walkTo(tree, 'paid')
    const at = [flat(the('charge-figure')), flat(the('paid')), heldNext()]
    await press(tree, next())
    await close()
    await open(LAST)
    phone.lock('pinned')
    await walkTo(tree, 'paid')
    expect(inOrder()).toEqual(['received', say('merchant.title'), say('merchant.exit')])
    expect([flat(the('charge-figure')), flat(the('paid')), heldNext()]).toEqual(at)
  })
})

describe('two columns', () => {
  const TYPING = ['amount', 'typed', 'failed', 'creating']
  const LARGE: Window = { ...WIDE, text: 1.36 }

  test.each([WIDE, LOW_WIDE, LARGE, { ...LOW_WIDE, text: 1.36 }])(
    'in %j the figure stands out of the scroll at one point in every step, the amount’s included',
    async window => {
      await open(window)
      const points: unknown[] = []
      await walkTo(tree, 'notMade', step => {
        expect([step, inColumns()]).toEqual([step, true])
        const figure = the('charge-figure')
        expect(scrolls(figure)).toBe(false)
        expect(flat(figure).height).toBeGreaterThanOrEqual(font.leading.display)
        // Nothing stands over it in its side, and both sides keep their box.
        expect(textsIn(the('charge-start'))).not.toContain(say('merchant.title'))
        const boxes = ['charge-columns', 'charge-halves', 'charge-start', 'charge-end'].map(id => flat(the(id)))
        points.push([flat(figure), ...boxes])
      })
      expect(points).toHaveLength(12)
      points.forEach(point => expect(point).toEqual(points[0]))
    },
  )

  test('what a step says starts where the unit switch was, and its last button ends where Charge did', async () => {
    await open(WIDE)
    const tall = flat(the('charge-start')).height!
    const { height: figure, marginTop: air } = flat(the('charge-figure'))
    await walkTo(tree, 'code')
    // The switch, 16, the keys, 24 and Charge.
    const switchAt = tall - air! - figure! - 388
    const line = list('charge-words').findAll(node => node.type === View && flat(node)?.minHeight !== undefined)[0]!
    expect(flat(line).marginTop! + flat(line).minHeight!).toBe(switchAt)
    expect(flat(the('charge-controls')).marginTop).toBe(space.md)
    await STEPS.expired!(tree)
    await STEPS.paid!(tree)
    const received = list('charge-words').findAll(node => node.type === View && flat(node)?.marginTop === switchAt)
    expect(textsIn(received[0]!)).toContain(say('merchant.received'))
  })

  test.each([
    [WIDE, 347],
    [{ width: 1194, height: 834, top: 24, bottom: 20 }, 412],
    [LOW_WIDE, 308],
  ])('in %j the code is %i, whole on white, and takes no touch', async (window, side) => {
    await open(window)
    await walkTo(tree, 'creating')
    // Its place is held at the size it comes in.
    const place = the('charge-end').findByType(Skeleton)
    expect([place.props.width, place.props.height]).toEqual([side + 64, side + 64])
    // As long as the invoice of a charge.
    await comesUp(`lnbc78520n1${'q'.repeat(274)}`)
    const code = drawnCode()
    expect(code.props.size).toBe(side)
    const plate = code.parent!.parent!
    expect(flat(plate)).toMatchObject({ padding: space.xxl, backgroundColor: palettes.dark.qrSurface })
    expect(space.xxl).toBeGreaterThanOrEqual((4 * side) / qrModuleCount(codeUp()))
    const end = flat(the('charge-end'))
    expect(side + 2 * space.xxl).toBeLessThanOrEqual(Math.min(end.width!, end.height!) - 2 * space.md)
    expect(scrolls(code)).toBe(false)
    expect(the('charge-end').findAll(node => typeof node.props.onPress === 'function')).toHaveLength(0)
    expect(plate.props.accessibilityLabel).toBe(say('merchant.codeLabel', { amount: entryFigures(tree.root)[0] }))
  })

  test('the counter’s side holds one thing at a time, and nothing to press', async () => {
    await open(WIDE)
    const end: Record<string, unknown[]> = {}
    await walkTo(tree, 'notMade', step => {
      const side = the('charge-end')
      expect(side.findAll(node => typeof node.props.onPress === 'function')).toHaveLength(0)
      end[step] = [
        ...side.findAll(node => node.type === View && node.props.testID === 'counter-mark').map(() => 'mark'),
        ...side.findAllByType(Skeleton).map(() => 'to come'),
        ...side.findAll(node => (node.type as unknown) === 'QRCode').map(() => 'code'),
        ...side.findAllByType(PaperReceipt).map(() => 'paper'),
        ...textsIn(side),
      ]
    })
    const [mark, code, paid, paper] = [['mark'], ['code'], [say('merchant.paid')], ['paper']]
    expect(end).toEqual({
      ...{ amount: mark, typed: mark, failed: mark, creating: ['to come'] },
      ...{ code, offline: code, card: code, expired: [say('merchant.expired'), say('merchant.expiredBody')] },
      ...{ paid, notice: paid, receipt: paper, notMade: paper },
    })
  })

  test('the mark is the brand’s orange in dollar mode too, and a screen reader is not told of it', async () => {
    await openCounter()
    await turn(WIDE)
    await act(() => {
      tree = ReactTestRenderer.create(
        <DollarModeProvider initial>
          <FontScaleProvider>
            <MerchantScreen walletId={WALLET} onExit={onExit} />
          </FontScaleProvider>
        </DollarModeProvider>,
      )
    })
    expect(tree.root.findByType(LinearGradient).props.colors).not.toEqual(gradients.primary)
    const mark = the('counter-mark')
    expect(mark.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' })
    expect(mark.findByType(VoltzWordmark).props).toMatchObject({ width: 168, height: 56, color: palettes.dark.primary })
  })

  test('every button is the merchant’s, 12 apart, and the last is out of the scroll', async () => {
    for (const window of [WIDE, LOW_WIDE]) {
      await open(window)
      await walkTo(tree, 'notMade', step => {
        const standing = the('charge-controls')
        expect(scrolls(standing)).toBe(false)
        expect(buttonsIn(list('charge-words'))).toEqual([])
        expect(buttonsIn(standing)).toEqual(buttonsIn(the('charge-start')))
        if (TYPING.includes(step)) {
          expect(buttonsIn(standing)).toEqual([say('merchant.charge')])
          expect(standing.findAllByType(AmountKeypad)).toHaveLength(1)
          // Only a window with no room for it at the least keys has the switch scroll with the line.
          expect(scrolls(tree.root.findByType(SegmentedControl))).toBe(window === LOW_WIDE)
        } else {
          expect(flat(standing)).toEqual({ marginTop: space.md, gap: space.md })
        }
      })
      await close()
    }
    await open(WIDE)
  })

  test('the notice about paper is over the buttons, whole, whatever that hides over it', async () => {
    await open(LOW_WIDE)
    await walkTo(tree, 'notice')
    expect(textsIn(list('charge-words'))).toContain(say('receipt.notPrinted'))
    expect(textsIn(the('charge-end'))).not.toContain(say('receipt.notPrinted'))
    const lay = (body: number, content: number, notice: number): Promise<void> =>
      act(() => {
        scrollTo('charge-words').mockClear()
        list('charge-words').props.onLayout({ nativeEvent: { layout: { height: body } } })
        list('charge-words').props.onContentSizeChange(360, content)
        the('charge-words-answer').props.onLayout({ nativeEvent: { layout: { y: notice } } })
      })
    await lay(156, 192, 120)
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 36, animated: false })
    await lay(156, 320, 120)
    expect(scrollTo('charge-words')).toHaveBeenLastCalledWith({ y: 120 - space.lg, animated: false })
    await lay(271, 271, 199)
    await lay(271, 271, 199)
    expect(scrollTo('charge-words')).not.toHaveBeenCalled()
  })

  test('a receipt that was not made is told there too', async () => {
    await open(WIDE)
    await walkTo(tree, 'notMade')
    expect(textsIn(the('charge-words-answer'))).toContain(say('merchant.receiptFailed'))
  })

  test('a card’s answer has the place of two lines, and the waiting line has it before', async () => {
    await open(WIDE)
    await walkTo(tree, 'card', step => {
      if (step === 'code' || step === 'card') {
        expect(flat(the('card-line')).minHeight).toBe(72)
      }
    })
  })

  test('a screen reader meets the title and Exit, then the merchant’s side, then the counter’s', async () => {
    await open(WIDE)
    await walkTo(tree, 'notMade', () => {
      const met = tree.root.findAll(
        node =>
          (node.type === View && ['charge-start', 'charge-end'].includes(node.props.testID)) ||
          (node.type === Text && [say('merchant.title'), say('merchant.exit')].includes(node.props.children)),
      )
      expect(met.map(node => node.props.testID ?? node.props.children)).toEqual([
        say('merchant.title'),
        say('merchant.exit'),
        'charge-start',
        'charge-end',
      ])
      met.slice(2).forEach(side => expect(side.props.collapsable).toBe(false))
    })
  })

  test.each([
    [false, { left: 0, right: 84 }, 0],
    [true, { left: 0, right: 84 }, 84],
  ])('right to left %s with bars of %j the first column starts past the bar', async (rtl, sides, bar) => {
    const isRTL = Object.getOwnPropertyDescriptor(I18nManager, 'isRTL')!
    Object.defineProperty(I18nManager, 'isRTL', { value: rtl, configurable: true })
    try {
      await open({ ...WIDE, ...sides })
      expect(flat(the('charge-halves')).paddingStart).toBe(bar + space.xl)
    } finally {
      Object.defineProperty(I18nManager, 'isRTL', isRTL)
    }
  })
})

describe('from Android 14, whose small type grows more than its large type', () => {
  const os = Platform.OS
  beforeEach(() => {
    Platform.OS = 'android'
  })
  afterEach(() => {
    Platform.OS = os
    mockDrawn = null
  })

  // A split window where at 200% the figure gives up height to the scroll under it.
  const LOWEST: Window = { ...SMALL, height: 450 }
  // The line a caption takes, 20 for every 14 of the points it is drawn at.
  const lines = { 1.15: (20 * 16.4) / 14, 1.3: (20 * 18.8) / 14, 1.5: (20 * 22) / 14, 2: (20 * 26) / 14 }
  const cases = ([1.15, 1.3, 1.5, 2] as const).flatMap(text =>
    [STANDING, LYING, LOW, WIDE, LOW_WIDE, SMALL, LOWEST].map(window => [text, window] as const),
  )

  test.each(cases)('at %s in %j the line under the figure has the height held for it, and no figure passes its box', async (text, window) => {
    mockDrawn = () => tableAt(text)
    const sizes = textSizes(text, tableAt(text))
    await open({ ...window, text })
    // The line the system draws, which no cap holds on Android.
    const lineOf = (node: Node) => sizes.drawn(flat(node.findAllByType(NativeText)[0]!).lineHeight!)
    let lined = 0
    let boxes = 0
    await walkTo(tree, 'notMade', step => {
      const [figure] = tree.root.findAllByType(EntryFigure)
      // The screen's own column gives the figure no box to fit in.
      const box = held('charge-figure').map(node => flat(node)?.height).find(height => height !== undefined)
      if (figure && box !== undefined) {
        boxes += 1
        const drawn = lineOf(figure)
        const pixels = (points: number) => points * start.scale
        expect({ step, passes: Math.ceil(pixels(drawn)) > pixels(box) }).toEqual({ step, passes: false })
        expect(drawn).toBeGreaterThan(box - 1)
      }
      if (step !== 'typed') {
        return
      }
      const about = tree.root.findAllByType(Text).filter(node => String(node.props.children).includes('≈'))
      expect(about).toHaveLength(1)
      expect(lineOf(about[0]!)).toBeCloseTo(lines[text], 6)
      let place = about[0]!.parent
      while (place !== null && (place.type !== View || flat(place)?.minHeight === undefined)) {
        place = place.parent
      }
      // In two halves nothing stands under the line, so no place is held for it.
      expect(place === null).toBe(inHalves())
      if (place !== null) {
        expect(flat(place).minHeight).toBeCloseTo(lines[text], 6)
      }
      lined += 1
    })
    expect(lined).toBe(1)
    // From 150% the wide window has no room for two columns, and its height keeps the one.
    expect(boxes > 5).toBe(window !== STANDING && !(window === WIDE && text >= 1.5))
  })
})

describe('the least', () => {
  test.each([1, 2])('at a text size of %s the figure is held and the keys are 44', async text => {
    await open({ ...SMALL, text })
    await type(tree, '21')
    expect(inHalves()).toBe(false)
    expect(scrolls(the('charge-figure'))).toBe(false)
    expect(flat(the('charge-figure')).height).toBeGreaterThanOrEqual(font.leading.display)
    expect(tree.root.findByType(AmountKeypad).props.rowHeight).toBe(touch.min)
    expect(scrolls(tree.root.findByType(AmountKeypad))).toBe(false)
    expect(scrolls(tree.root.findByType(GradientButton))).toBe(false)
    // The switch scrolls under the line, so what is told of the amount is the first thing in sight.
    expect(scrolls(tree.root.findByType(SegmentedControl))).toBe(true)
  })

  test('an expired code goes on charging from the one button in sight', async () => {
    await open(SMALL)
    await walkTo(tree, 'expired')
    expect(buttonsIn(the('charge-controls'))).toEqual([say('merchant.again')])
    expect(buttonsIn(list('charge-words'))).toEqual([say('common.cancel')])
  })

  test('the code’s place is as large while it is made as the code that takes it', async () => {
    await open(SMALL)
    await walkTo(tree, 'creating')
    const place = tree.root.findByType(Skeleton).props as Record<'width' | 'height', number>
    await comesUp(INVOICE)
    const { size, margin } = tree.root.findByType(EnlargeableCode).props as { size?: number; margin: number }
    const side = (size ?? RECEIVE_QR_SIZE) + 2 * margin
    expect(place).toMatchObject({ width: side, height: side })
  })

  test('the code opens whole under the figure, first in what scrolls', async () => {
    for (const text of [1, 2]) {
      await open({ ...SMALL, text })
      await walkTo(tree, 'code')
      const { height: figure, marginTop } = flat(the('charge-figure'))
      const exit = tree.root.findAllByType(Text).find(node => node.props.children === say('merchant.exit'))!
      const header = scrolls(exit) ? 0 : text === 1 ? touch.min : 2 * touch.min
      const button = Math.max(touch.action, 2 * touch.actionPad + font.size.base * font.naturalLine * text)
      const area = 480 - 72 - header - marginTop! - figure! - space.md - button - space.sm
      expect(area).toBeGreaterThanOrEqual(space.sm + 180 + 2 * space.lg)
      const [code] = list('charge-words').findAllByType(EnlargeableCode)
      // Four modules of white for the invoice that draws the fewest.
      expect(code!.props.margin).toBeGreaterThanOrEqual((4 * 180) / 49)
      const inside = list('charge-words').findAll(node => [EnlargeableCode, Text].includes(node.type as never))
      expect(inside[0]!.type).toBe(EnlargeableCode)
      await close()
    }
    await open(SMALL)
  })
})

describe('a refusal in the least, where the scroll under the figure is one line tall', () => {
  // Half of a phone of 412 by 904 at a text size of 200%.
  const LOWEST: Window = { width: 412, height: 452, top: 24, bottom: 48, text: 2 }
  const told = (key = 'merchant.createFailed'): Node =>
    list('charge-words').findAllByType(NativeText).find(node => node.props.children === say(key))!
  const saidIn = (points: number) => ({ size: expect.closeTo(points, 4), line: expect.closeTo((points * 20) / 14, 4) })
  // What the system draws, with the setting applied to what it is asked for.
  const drawn = (node: Node, text = 2) => {
    const { fontSize, lineHeight } = flat(node)
    expect(node.props.maxFontSizeMultiplier).toBeUndefined()
    expect(node.props.adjustsFontSizeToFit).toBeUndefined()
    return { size: fontSize! * text, line: lineHeight! * text }
  }
  const area = (height: number) => act(() => list('charge-words').props.onLayout({ nativeEvent: { layout: { height } } }))
  const laid = (height: number) => act(() => told().props.onLayout({ nativeEvent: { layout: { y: 0, height } } }))

  const over = () => list('charge-words').findAllByType(NativeText).find(node => node.props.accessibilityRole === 'alert')!
  // An amount past the most a charge takes, typed before the price that says so.
  const openOver = async (): Promise<void> => {
    let lands!: (rates: Record<string, number>) => void
    jest.mocked(sparkGetFiatRates).mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
    await open(LOWEST)
    await type(tree, '9999999')
    await act(() => lands({ BRL: 100_000 }))
    expect(over().props.children).toBe(say('receive.aboveMax', { max: 'R$\u00A0999.999,99' }))
  }

  test('is drawn smaller until it is whole there, and only when it is not', async () => {
    for (const [passes, points] of [
      [40, 28],
      [80, 28 * Math.sqrt(44 / 84) * 0.95],
      [400, 11],
    ] as const) {
      await open(LOWEST)
      await walkTo(tree, 'failed')
      await area(44)
      expect(drawn(told())).toEqual(saidIn(28))
      await laid(passes)
      expect(drawn(told())).toEqual(saidIn(points))
      // The height of the text just replaced is not taken for the one that comes.
      await area(points < 28 ? 43 : 44)
      expect(drawn(told())).toEqual(saidIn(points))
      await close()
    }
    await open(LOWEST)
  })

  test('comes down again while it passes, whichever of the two heights is told first', async () => {
    await open(LOWEST)
    await walkTo(tree, 'failed')
    await laid(80)
    expect(drawn(told())).toEqual(saidIn(28))
    await area(44)
    const once = 28 * Math.sqrt(44 / 84) * 0.95
    expect(drawn(told())).toEqual(saidIn(once))
    await laid(56)
    expect(drawn(told())).toEqual(saidIn(once * Math.sqrt(44 / 60) * 0.95))
    await laid(40)
    expect(drawn(told())).toEqual(saidIn(once * Math.sqrt(44 / 60) * 0.95))
  })

  test('keeps its size where whole pixels take up to half a point from its place, and comes down past that', async () => {
    await open(LOWEST)
    await walkTo(tree, 'failed')
    // 44 points at a density of 2.625 are 115.5 pixels, laid on 115.
    await area(115 / 2.625)
    await laid(40)
    expect(drawn(told())).toEqual(saidIn(28))
    await area(43.5)
    expect(drawn(told())).toEqual(saidIn(28))
    await area(43.49)
    const once = 28 * Math.sqrt(43.49 / 44) * 0.95
    expect(drawn(told())).toEqual(saidIn(once))
    // The size it came down to is held to the same.
    await laid(39.9)
    expect(drawn(told())).toEqual(saidIn(once))
    await laid(40)
    expect(drawn(told())).toEqual(saidIn(once * Math.sqrt(43.49 / 44) * 0.95))
  })

  test('has its size back for another sentence, in another window and at another text size', async () => {
    const shrunk = async () => {
      await area(44)
      await laid(400)
      expect(drawn(told())).toEqual(saidIn(11))
    }
    await open(LOWEST)
    await walkTo(tree, 'failed')
    await shrunk()
    await turn({ ...LOWEST, height: 500 })
    await area(92)
    expect(drawn(told())).toEqual(saidIn(28))
    await laid(80)
    expect(drawn(told())).toEqual(saidIn(28))
    await turn(LOWEST)
    await shrunk()
    await turn({ ...LOWEST, width: 400 })
    expect(drawn(told())).toEqual(saidIn(28))
    await shrunk()
    await turn({ ...LOWEST, width: 400, text: 1.9 })
    expect(drawn(told(), 1.9)).toEqual(saidIn(14 * 1.9))
    await turn(LOWEST)
    await close()

    await openOver()
    await area(44)
    for (const height of [400, 60]) {
      await act(() => over().props.onLayout({ nativeEvent: { layout: { y: 0, height } } }))
      expect(drawn(over())).toEqual(saidIn(11))
    }
    await press(tree, say('common.backspace'))
    await STEPS.failed!(tree)
    expect(over()).toBe(told())
    expect(drawn(told())).toEqual(saidIn(28))
    // The room told alone counts no height of the sentence that is gone.
    await area(43)
    expect(drawn(told())).toEqual(saidIn(28))
  })

  test('one that replaces another of the same height comes down by its own', async () => {
    await openOver()
    await area(44)
    // A native view tells a frame once, so one that stays says nothing of a text as high as the last.
    const heights = new Map<Node, number>()
    const lays = async (height: number): Promise<void> => {
      const view = over()
      if (heights.get(view) !== height) {
        heights.set(view, height)
        await act(() => view.props.onLayout({ nativeEvent: { layout: { y: 0, height } } }))
      }
    }
    await lays(400)
    await lays(60)
    expect(drawn(over())).toEqual(saidIn(11))
    await press(tree, 'BTC')
    expect(over().props.children).toBe(say('receive.aboveMax', { max: '9,99999999\u00A0BTC' }))
    expect(drawn(over())).toEqual(saidIn(28))
    await lays(60)
    expect(drawn(over())).toEqual(saidIn(28 * Math.sqrt(44 / 64) * 0.95))
  })

  test('has its size back once a bar at the side is gone, with the window as wide as it was', async () => {
    const barred: Window = { ...LOWEST, right: 48 }
    await open(barred)
    await walkTo(tree, 'failed')
    await area(44)
    await laid(400)
    expect(drawn(told())).toEqual(saidIn(11))
    // The insets here are a plain object, so one that changes alone is drawn by hand.
    const moves = async (to: Window): Promise<void> => {
      await turn(to)
      await act(() => tree.update(counter()))
    }
    // On the other side it leaves the text as wide.
    await moves({ ...LOWEST, left: 48 })
    expect(drawn(told())).toEqual(saidIn(11))
    await moves(LOWEST)
    expect(drawn(told())).toEqual(saidIn(28))
  })

  test('a size found against the place as it was is not kept once the place has grown', async () => {
    await open(LOWEST)
    await walkTo(tree, 'failed')
    await area(44)
    await turn({ ...LOWEST, width: 400, height: 500 })
    await laid(80)
    expect(drawn(told()).size).toBeLessThan(28)
    await area(92)
    expect(drawn(told())).toEqual(saidIn(28))
    await laid(80)
    expect(drawn(told())).toEqual(saidIn(28))
    // And one that passes the taller place too comes down for it, once.
    await laid(100)
    expect(drawn(told())).toEqual(saidIn(28 * Math.sqrt(92 / 104) * 0.95))
    await area(92)
    await laid(80)
    expect(drawn(told())).toEqual(saidIn(28 * Math.sqrt(92 / 104) * 0.95))
  })

  test('no other line there comes down, and neither does a refusal at the default text size', async () => {
    await open(LOWEST)
    await type(tree, '21')
    const about = () => list('charge-words').findAllByType(NativeText).find(node => String(node.props.children).startsWith('≈'))!
    expect(about().props.onLayout).toBeUndefined()
    const before = flat(about())
    await area(10)
    expect(flat(about())).toEqual(before)
    await close()
    await open({ ...LOWEST, text: 1 })
    await walkTo(tree, 'failed')
    expect(told().props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true })
    expect(told().props.onLayout).toBeUndefined()
  })

  // The least such a scroll is tall, with the space over the line in it, and the text of a window of 320.
  const PLACE = { width: 320 - 2 * space.xl, height: touch.min, over: space.xs }
  test.each(LANGUAGES.map(({ code }) => code))('in %s every one of them is whole there at every text size', async code => {
    const spoken = i18n.language
    await i18n.changeLanguage(code)
    try {
      const max = formatFiat(999_999.99, 'BRL')
      for (const text of [
        say('merchant.createFailed'),
        say('receive.aboveMax', { max }),
        say('receive.belowMin', { min: formatFiat(0.01, 'BRL') }),
        say('merchant.noRate', { currency: 'BRL' }),
      ]) {
        const sizes = [1.15, 1.3, 1.5, 2, 3.1].map(scale => [scale, null] as [number, null])
        for (const size of [...sizes, ...TABLE_SCALES.map(scale => [scale, tableAt(scale)] as [number, number[]])]) {
          expect(drawnWhole(text, size, PLACE)).toBeGreaterThanOrEqual(font.size.xs)
        }
      }
    } finally {
      await i18n.changeLanguage(spoken)
    }
  })
})

describe('the money of a sale', () => {
  const charged = async (window: Window) => {
    await open(window)
    jest.mocked(sparkCreateCharge).mockClear()
    const may: boolean[] = []
    const charge = (): boolean => tree.root.findByType(GradientButton).props.disabled !== true
    may.push(charge())
    await type(tree, '2100')
    may.push(charge())
    await press(tree, say('common.backspace'))
    await press(tree, say('common.backspace'))
    await STEPS.creating!(tree)
    await comesUp(INVOICE)
    const read = (await readChargeMode()) as { kind: 'on'; record: MerchantRecord }
    // A payment of another code is no payment of this one.
    await receives('lnbc78520n1other')
    const other = offers(tree, say('merchant.newCharge'))
    await receives()
    const paid = words(tree).filter(word => word !== say('merchant.title') && word !== say('merchant.exit'))
    const asked = jest.mocked(sparkCreateCharge).mock.calls
    await close()
    return { may, asked: [...asked], record: read.record, other, paid }
  }

  test('is the same whatever form it stands in', async () => {
    const column = await charged(STANDING)
    expect(column.may).toEqual([false, true])
    expect(column.other).toBe(false)
    expect(column.paid).toContain(say('merchant.paid'))
    expect(column.record.charges).toHaveLength(1)
    for (const window of [WIDE, LOW_WIDE, LYING, LOW, SMALL, { ...SMALL, text: 2 }, NARROW, LEAST_NARROW, LAST, LEAST_LAST]) {
      const sale = await charged(window)
      expect({ ...sale, paid: [...sale.paid].sort() }).toEqual({ ...column, paid: [...column.paid].sort() })
    }
    await open(STANDING)
  })
})

// A finger still on its way to what was there answers nothing for half a second, and is heard after it.
describe.each([
  ['one column', STANDING],
  ['one column at the largest text', { ...STANDING, text: 2 }],
  ['two columns', WIDE],
  ['two halves', LYING],
  ['two narrow halves', NARROW],
  ['the least', SMALL],
  ['the last', LAST],
])('a late touch in %s', (_, window) => {
  // One column guards the buttons every step has in one place, and neither the code nor the keys over them.
  const column = window.width === STANDING.width
  const pressable = (label: string): Node =>
    tree.root
      .findAll(node => typeof node.props.onPress === 'function')
      .find(node => node.props.accessibilityLabel === label || node.findAllByType(Text).some(text => text.props.children === label))!
  const code = (): string => say('merchant.codeLabel', { amount: entryFigures(tree.root)[0] })
  async function late(...labels: string[]): Promise<void> {
    const reach = () => labels.map(label => [label, touchReaches(pressable(label))])
    expect(reach()).toEqual(labels.map(label => [label, false]))
    await pass(SWAP_GUARD_MS)
    expect(reach()).toEqual(labels.map(label => [label, true]))
  }

  test('answers nothing for half a second after each step', async () => {
    await open(window)
    await walkTo(tree, 'code')
    // The code of two columns takes no touch at all.
    await late(...(window === WIDE || column ? [] : [code()]), say('common.cancel'))
    await STEPS.expired!(tree)
    await late(say('merchant.again'), say('common.cancel'))
    await STEPS.paid!(tree)
    await late(say('merchant.newCharge'), say('merchant.printReceipt'), say('merchant.sendReceipt'))
    await STEPS.receipt!(tree)
    await late(say('merchant.sendPhoto'), say('merchant.sendPdf'))
    await press(tree, say('common.back'))
    await press(tree, say('merchant.newCharge'))
    if (!column) {
      await late('sats', 'BTC', '5', say('common.backspace'))
    }
  })

  // Only what the step before had there is guarded, so a restart costs the keys no wait of their own.
  test('the keys answer at once when what was on screen before a restart is known to be nothing', async () => {
    let history!: (records: []) => void
    await openCounter()
    await noteCharge(WALLET, newCharge(INVOICE, 7852, null, NOW - 2 * CHARGE_EXPIRY_SECS * 1000), NOW)
    jest.mocked(sparkFindChargeRecords).mockImplementationOnce(() => new Promise(resolve => (history = resolve)))
    await turn(window)
    await mount()
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    await pass(SWAP_GUARD_MS)
    await act(() => history([]))
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(false)
    expect(touchReaches(pressable('5'))).toBe(true)
  })

  // A press from a screen reader comes with no touch. One column has its switch where no button stood.
  if (!column) {
    test('a second press on New charge does not change the unit', async () => {
      await open(window)
      await walkTo(tree, 'paid')
      await press(tree, say('merchant.newCharge'))
      const unit = (): string => tree.root.findByType(SegmentedControl).props.value
      expect(unit()).toBe('fiat')
      await act(() => pressable('sats').props.onPress())
      expect(unit()).toBe('fiat')
      await press(tree, 'sats')
      expect(unit()).toBe('sats')
    })
  }
})

// The least form is another tree, so what a window that turns brings up there is new under the finger.
describe.each([
  ['into the least', STANDING, SMALL],
  ['out of the least', SMALL, STANDING],
  ['from two halves into the least', LYING, SMALL],
  ['out of the least into two halves', SMALL, LYING],
  ['into two narrow halves', STANDING, NARROW],
  ['from two halves into narrow ones', LYING, NARROW],
  ['out of two narrow halves into the least', NARROW, SMALL],
  ['into the last', STANDING, LAST],
  ['from two narrow halves into the last', NARROW, LAST],
  ['out of the last into the least', LAST, SMALL],
])('a window that turns %s', (_, from, to) => {
  const reaches = (label: string): boolean =>
    touchReaches(
      tree.root
        .findAllByType(GradientButton)
        .find(button => button.props.label === label)!
        .findAll(node => typeof node.props.onPress === 'function')[0]!,
    )

  test.each<[Step, string]>([
    ['typed', 'merchant.charge'],
    ['code', 'common.cancel'],
    ['expired', 'merchant.again'],
    ['paid', 'merchant.newCharge'],
    ['receipt', 'merchant.sendPhoto'],
  ])('answers nothing for half a second at %s', async (step, label) => {
    await open(from)
    await walkTo(tree, step)
    await pass(SWAP_GUARD_MS)
    expect(reaches(say(label))).toBe(true)
    await turn(to)
    expect(reaches(say(label))).toBe(false)
    await pass(SWAP_GUARD_MS)
    expect(reaches(say(label))).toBe(true)
  })
})

// A button that another takes the place of goes with its own finger and its own focus.
describe('a button whose place another takes', () => {
  type Held = { lift: () => Promise<void>; stands: () => boolean }
  const event = {
    persist: () => undefined,
    stopPropagation: () => undefined,
    currentTarget: 1,
    target: 1,
    nativeEvent: { pageX: 5, pageY: 5, touches: [], changedTouches: [], timestamp: 0 },
  }
  const native = (label: string): Node | undefined =>
    tree.root
      .findAllByType(GradientButton)
      .find(button => button.props.label === label)
      ?.findAll(node => node.type === View && typeof node.props.onClick === 'function')[0]
  // The finger lifts from the view it came down on, whatever that view has become.
  async function hold(label: string): Promise<Held> {
    const down = native(label)!
    expect(touchReaches(down)).toBe(true)
    const { instance } = down
    const under = (): Node | undefined => tree.root.findAll(node => node.type === View && node.instance === instance)[0]
    await act(() => down.props.onResponderGrant(event))
    return {
      stands: () => under() !== undefined,
      lift: async () => {
        await pass(SWAP_GUARD_MS)
        await act(() => under()?.props.onResponderRelease(event))
        await pass(10)
      },
    }
  }
  const made = (): number => jest.mocked(sparkCreateCharge).mock.calls.length
  const exit = (): Node => tree.root.findAllByType(Text).find(node => node.props.children === say('merchant.exit'))!
  const FORMS: [string, Window][] = [
    ['one column', STANDING],
    ['two columns', WIDE],
    ['two halves', LYING],
    ['two halves at the largest text', { ...LYING, text: 2 }],
    ['two narrow halves', NARROW],
    ['the least', SMALL],
    ['the last', LAST],
  ]

  test.each(FORMS)('in %s a finger down on Cancel as the code expires makes no code', async (_, window) => {
    await open(window)
    await walkTo(tree, 'code')
    await pass(SWAP_GUARD_MS)
    const before = made()
    const finger = await hold(say('common.cancel'))
    await STEPS.expired!(tree)
    const stands = finger.stands()
    await finger.lift()
    expect(made()).toBe(before)
    // Where Cancel stays under the finger it does what it says.
    expect(offers(tree, '5')).toBe(stands)
    expect(stands).toBe(![SMALL, LAST].includes(window) && window.text !== 2)
  })

  test.each(FORMS)('in %s a finger down on Cancel as the payment lands leaves Paid', async (_, window) => {
    await open(window)
    await walkTo(tree, 'code')
    await pass(SWAP_GUARD_MS)
    const finger = await hold(say('common.cancel'))
    await STEPS.paid!(tree)
    await finger.lift()
    expect(offers(tree, say('merchant.newCharge'))).toBe(true)
  })

  test.each(FORMS)('in %s a finger down on the card’s button as the code expires makes no code', async (_, window) => {
    jest.replaceProperty(Platform, 'OS', 'ios')
    await open(window)
    await walkTo(tree, 'code')
    await pass(SWAP_GUARD_MS)
    const before = made()
    const finger = await hold(say('merchant.cardTap'))
    await STEPS.expired!(tree)
    await finger.lift()
    expect(made()).toBe(before)
    expect(offers(tree, say('merchant.again'))).toBe(true)
  })

  // A press from a screen reader or a keyboard comes with no touch.
  test.each(FORMS)('in %s New code answers no press for half a second', async (_, window) => {
    await open(window)
    await walkTo(tree, 'code')
    await pass(SWAP_GUARD_MS)
    const before = made()
    await STEPS.expired!(tree)
    const again = (): Promise<void> => act(() => native(say('merchant.again'))!.props.onClick(event))
    await again()
    expect(made()).toBe(before)
    await pass(SWAP_GUARD_MS)
    await again()
    expect(made()).toBe(before + 1)
  })

  test.each(FORMS)('in %s a charge that fails at once leaves the keys ready', async (_, window) => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await open(window)
    await walkTo(tree, 'typed')
    await pass(SWAP_GUARD_MS)
    // The step of a charge being made is drawn before the failure ends it.
    let fails: (error: Error) => void = () => undefined
    jest.mocked(sparkCreateCharge).mockImplementationOnce(() => new Promise((_resolve, reject) => (fails = reject)))
    await act(() => native(say('merchant.charge'))!.props.onClick(event))
    // Only the lowest forms bring the code’s place up with the header beside it or under it, so only there does
    // Exit wait.
    expect(touchReaches(exit())).toBe(![SMALL, NARROW, LAST].includes(window))
    await act(() => fails(new Error('operators down')))
    expect(said()).toContain(say('merchant.createFailed'))
    const [five] = tree.root.findAll(node => node.props.accessibilityLabel === '5' && typeof node.props.onPress === 'function')
    expect(touchReaches(five ?? tree.root.findByType(AmountKeypad))).toBe(true)
    expect(touchReaches(native(say('merchant.charge'))!)).toBe(true)
  })

  // In the shortest of the least the header scrolls, and stands where the last row of keys was.
  test.each([
    ['with its header in the scroll', { ...SMALL, height: 440 }, false],
    ['with its header held', { ...SMALL, height: 520 }, true],
  ])('in the least %s Exit takes no touch meant for a key as Charge is pressed', async (_, window, headerHeld) => {
    await open(window)
    await walkTo(tree, 'typed')
    await pass(SWAP_GUARD_MS)
    expect(scrolls(exit())).toBe(!headerHeld)
    expect(touchReaches(exit())).toBe(true)
    jest.mocked(sparkCreateCharge).mockImplementationOnce(() => new Promise(() => undefined))
    await act(() => native(say('merchant.charge'))!.props.onClick(event))
    expect(tree.root.findByType(GradientButton).props.loading).toBe(true)
    expect(touchReaches(exit())).toBe(false)
    await pass(SWAP_GUARD_MS - 1)
    expect(touchReaches(exit())).toBe(false)
    await pass(1)
    expect(touchReaches(exit())).toBe(true)
  })

  // The lowest forms draw the charge being made in the code’s own drawing.
  test.each([...FORMS.filter(([, window]) => ![SMALL, NARROW, LAST].includes(window)), ['one column at the largest text', { ...STANDING, text: 2 }] as const])(
    'in %s Charge is one button from the press to the failure',
    async (_, window) => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined)
      await open(window)
      await walkTo(tree, 'typed')
      await pass(SWAP_GUARD_MS)
      let fails: (error: Error) => void = () => undefined
      jest.mocked(sparkCreateCharge).mockImplementationOnce(() => new Promise((_resolve, reject) => (fails = reject)))
      const charge = (): Node => native(say('merchant.charge'))!
      const { instance } = charge()
      await act(() => charge().props.onClick(event))
      expect(tree.root.findByType(GradientButton).props.loading).toBe(true)
      expect(charge().instance === instance).toBe(true)
      await act(() => fails(new Error('operators down')))
      expect(offers(tree, '5')).toBe(true)
      expect(charge().instance === instance).toBe(true)
    },
  )

  test.each([
    ['where the two stop fitting', LYING, { ...LYING, text: 2 }],
    ['where the two fit again', { ...LYING, text: 2 }, LYING],
    ['at one text size', { ...LYING, text: 1.3 }, { ...LYING, height: 360, text: 1.3 }],
  ])('a window that turns %s takes a late touch', async (_, from, to) => {
    await open(from)
    await walkTo(tree, 'expired')
    await pass(SWAP_GUARD_MS)
    const inSight = buttonsIn(the('charge-controls'))
    await turn(to)
    expect(inHalves()).toBe(true)
    expect(buttonsIn(the('charge-controls'))).not.toEqual(inSight)
    const last = (): Node => native(buttonsIn(the('charge-controls')).at(-1)!)!
    expect(touchReaches(last())).toBe(false)
    await pass(SWAP_GUARD_MS - 1)
    expect(touchReaches(last())).toBe(false)
    await pass(1)
    expect(touchReaches(last())).toBe(true)
  })
})
