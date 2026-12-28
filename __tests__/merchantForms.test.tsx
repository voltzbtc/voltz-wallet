import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, I18nManager, Platform, ScrollView, StyleSheet, View } from 'react-native'
import NfcManager from 'react-native-nfc-manager'
import i18n from '../src/i18n'
import { AmountKeypad } from '../src/components/AmountKeypad'
import { EnlargeableCode } from '../src/components/EnlargeableCode'
import { FontScaleProvider, Text } from '../src/components/Text'
import { GradientButton } from '../src/components/GradientButton'
import { drawnPng } from '../src/components/drawnPng'
import { PaperCopy } from '../src/components/PaperCopy'
import { PaperReceipt } from '../src/components/PaperReceipt'
import { SegmentedControl } from '../src/components/SegmentedControl'
import { SWAP_GUARD_MS } from '../src/hooks/useSwapGuard'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { font, space, touch } from '../src/theme'
import { qrModuleCount } from '../src/wallet/addressCard'
import { formatSats } from '../src/wallet/amount'
import { newCharge } from '../src/wallet/merchant'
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
import { touchReaches } from './support/swapGuard'
import Svg from 'react-native-svg'
import type * as Share from '../specs/__mocks__/NativeVoltzShare'
import type * as Receipt from '../specs/__mocks__/NativeVoltzReceipt'

// Charge mode where its one column does not fit: two halves in a window lying down, and the figure held over
// a scroll in a small one. What each is worked out to be is chargeLayout.test.ts's. Jest measures nothing, so
// the heights read here are the ones the screen sets.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))
jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')
jest.mock('../src/components/drawnPng', () => {
  const actual = jest.requireActual('../src/components/drawnPng')
  return { ...actual, drawnPng: jest.fn(actual.drawnPng) }
})
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))
jest.mock('../src/wallet/spark', () => require('./support/counter').sdkDouble())

type Node = ReactTestRenderer.ReactTestInstance
type Window = Record<'width' | 'height' | 'top' | 'bottom', number> & Partial<Record<'left' | 'right' | 'text', number>>
const STANDING: Window = { width: 411, height: 914, top: 24, bottom: 48 }
const LYING: Window = { width: 891, height: 411, top: 24, bottom: 48 }
// The least height of the terminal lying down, where Print and Send leave the words no room.
const LOW: Window = { width: 720, height: 360, top: 24, bottom: 48 }
const SMALL: Window = { width: 320, height: 480, top: 24, bottom: 48 }

const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as typeof Share
const { printer } = jest.requireMock('../specs/NativeVoltzReceipt') as typeof Receipt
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

const mount = (): Promise<void> =>
  act(() => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <MerchantScreen walletId={WALLET} onExit={onExit} />
      </FontScaleProvider>,
    )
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
const inHalves = (): boolean => held('charge-halves').length === 1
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
// What the screen says and offers, whatever the order.
const said = (): string[] => [...new Set([...words(tree), ...tree.root.findAllByType(GradientButton).map(b => b.props.label)])].sort()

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
      for (const other of [LYING, SMALL]) {
        await open(STANDING)
        await walkTo(tree, step as Step)
        const [before, calls] = [said(), started()]
        await turn(other)
        // The half beside the paper keeps the figure of the charge, which the column has no room for.
        const beside = other === LYING && ['receipt', 'notMade'].includes(step) ? ['21,00', 'R$\u00A0'] : []
        expect(said()).toEqual([...before, ...beside].sort())
        await turn(STANDING)
        expect(said()).toEqual(before)
        expect(started()).toEqual(calls)
        await close()
      }
      await open(STANDING)
    },
  )

  test('while the invoice is asked for, one is made, and its code comes up in the window it finds', async () => {
    await open(STANDING)
    await walkTo(tree, 'creating')
    await turn(LYING)
    // The keys and the switch take nothing while it is out.
    expect(entryFigures(tree.root)[0]).toMatch(/^R\$\s21$/)
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    expect(tree.root.findByType(SegmentedControl).props.disabled).toBe(true)
    const [made] = started()
    await comesUp(INVOICE)
    expect(inHalves()).toBe(true)
    expect(tree.root.findByType(EnlargeableCode).props.value).toBe(INVOICE)
    expect(started()[0]).toBe(made)
    await receives()
    expect(offers(tree, say('merchant.newCharge'))).toBe(true)
  })

  test('the digits and the unit stay, and the next one adds to them', async () => {
    await open(STANDING)
    await press(tree, 'BTC')
    await type(tree, '021')
    const figure = entryFigures(tree.root)
    await turn(LYING)
    expect(entryFigures(tree.root)).toEqual(figure)
    expect(tree.root.findByType(SegmentedControl).props.value).toBe('btc')
    await type(tree, '4')
    await turn(STANDING)
    expect(entryFigures(tree.root)).toEqual([figure[0]!.replace('21', '214')])
  })

  test('a price still being read is read once, and lands in the other form', async () => {
    let lands!: (rates: Record<string, number>) => void
    jest.mocked(sparkGetFiatRates).mockClear().mockImplementationOnce(() => new Promise(resolve => (lands = resolve)))
    await open(STANDING)
    await type(tree, '21')
    await turn(LYING)
    expect(words(tree).filter(word => word.startsWith('≈'))).toEqual([])
    await act(() => lands({ BRL: 100_000 }))
    expect(words(tree)).toContain(say('merchant.approxSats', { amount: formatSats(21_000) }))
    expect(sparkGetFiatRates).toHaveBeenCalledTimes(1)
  })

  test('a code from before a restart is read back once, and comes up in the other form', async () => {
    let history!: (records: []) => void
    await openCounter()
    await noteCharge(WALLET, newCharge(INVOICE, 7852, null, NOW), NOW)
    jest.mocked(sparkFindChargeRecords).mockClear().mockImplementationOnce(() => new Promise(resolve => (history = resolve)))
    await turn(STANDING)
    await mount()
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    await turn(LYING)
    expect(tree.root.findByType(AmountKeypad).props.disabled).toBe(true)
    await act(() => history([]))
    expect(tree.root.findByType(EnlargeableCode).props.value).toBe(INVOICE)
    expect(inHalves()).toBe(true)
    expect(sparkFindChargeRecords).toHaveBeenCalledTimes(1)
  })

  test('a print under way is still drawn, handed over once and answered in the other form', async () => {
    await open(STANDING)
    await walkTo(tree, 'paid')
    printer.answers('failed')
    await press(tree, say('merchant.printReceipt'))
    const copy = tree.root.findByType(PaperCopy)
    await turn(LYING)
    expect(tree.root.findByType(PaperCopy)).toBe(copy)
    drawEachSvg(tree)
    await act(() => the('paper-copy').props.onLayout())
    expect(printer.jobs()).toHaveLength(1)
    expect(words(tree)).toContain(say('receipt.notPrinted'))
    await turn(STANDING)
    expect(words(tree)).toContain(say('receipt.notPrinted'))
  })

  test('a receipt being shared is drawn again in the other form, and shared once', async () => {
    await open(STANDING)
    await walkTo(tree, 'receipt')
    // The drawing first asked never answers, as one that left the screen, and the next one does.
    const asked = jest.mocked(drawnPng).mockClear().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValueOnce('iVBORw0KGgo=')
    await press(tree, say('merchant.sendPhoto'))
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([1, 0])
    await turn(LYING)
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([2, 1])
    expect(asked.mock.calls[1]![0]).toBe(tree.root.findAllByType(PaperReceipt)[0]!.findByType(Svg).instance)
    await turn(STANDING)
    expect([asked.mock.calls.length, shareSheet.shared().length]).toEqual([2, 1])
    expect(words(tree)).not.toContain(say('merchant.receiptFailed'))
  })

  test('takes a late touch for half a second and no longer', async () => {
    await open(STANDING)
    await type(tree, '21')
    await pass(SWAP_GUARD_MS)
    await turn(LYING)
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
    // As many modules as the invoice of a real charge draws.
    await comesUp(`lnbc78520n1${'q'.repeat(210)}`)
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
    await open(LOW)
    await walkTo(tree, 'paid')
    expect(buttonsIn(the('charge-controls'))).toEqual([say('merchant.newCharge')])
    expect(buttonsIn(list('charge-words'))).toEqual([say('merchant.printReceipt'), say('merchant.sendReceipt')])
  })

  // The boxes that hold a place, with what each draws in them left out.
  const places = () =>
    ['charge-halves', 'charge-start', 'charge-figure', 'charge-controls', 'charge-end'].map(id => flat(the(id)))
  const keypad = () => tree.root.findByType(AmountKeypad).props.rowHeight as number

  test('nothing moves for a digit, a price, a refusal, a failure or a charge being made, and a key is 44 at the least', async () => {
    for (const window of [LYING, LOW]) {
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

  test('stands the same on both platforms, but for the card’s button', async () => {
    const drawn: Record<string, Record<string, unknown>[]> = {}
    for (const os of ['android', 'ios'] as const) {
      jest.replaceProperty(Platform, 'OS', os)
      await open(LYING)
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

  test('Exit asks its owner, which asks the PIN, at every step', async () => {
    await open(LYING)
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

  test('the code opens whole under the figure, first in what scrolls', async () => {
    for (const text of [1, 2]) {
      await open({ ...SMALL, text })
      await walkTo(tree, 'code')
      const { height: figure, marginTop } = flat(the('charge-figure'))
      const exit = tree.root.findAllByType(Text).find(node => node.props.children === say('merchant.exit'))!
      const header = scrolls(exit) ? 0 : text === 1 ? touch.min : 2 * touch.min
      const button = Math.max(touch.action, 2 * touch.actionPad + font.size.base * font.naturalLine * text)
      const area = 480 - 72 - header - marginTop! - figure! - space.md - button - space.sm
      expect(area).toBeGreaterThanOrEqual(space.sm + 180 + 2 * space.md)
      expect(list('charge-words').findAllByType(EnlargeableCode)).toHaveLength(1)
      const inside = list('charge-words').findAll(node => [EnlargeableCode, Text].includes(node.type as never))
      expect(inside[0]!.type).toBe(EnlargeableCode)
      await close()
    }
    await open(SMALL)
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
    for (const window of [LYING, LOW, SMALL, { ...SMALL, text: 2 }]) {
      const sale = await charged(window)
      expect({ ...sale, paid: [...sale.paid].sort() }).toEqual({ ...column, paid: [...column.paid].sort() })
    }
    await open(STANDING)
  })
})

// A finger still on its way to what was there answers nothing for half a second, and is heard after it.
describe.each([
  ['two halves', LYING],
  ['the least', SMALL],
])('a late touch in %s', (_, window) => {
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
    await late(code(), say('common.cancel'))
    await STEPS.expired!(tree)
    await late(say('merchant.again'), say('common.cancel'))
    await STEPS.paid!(tree)
    await late(say('merchant.newCharge'), say('merchant.printReceipt'), say('merchant.sendReceipt'))
    await STEPS.receipt!(tree)
    await late(say('merchant.sendPhoto'), say('merchant.sendPdf'))
    await press(tree, say('common.back'))
    await press(tree, say('merchant.newCharge'))
    await late('sats', 'BTC', '5', say('common.backspace'))
  })

  // A press from a screen reader comes with no touch.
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
})
