import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import {
  AppState,
  BackHandler,
  Dimensions,
  Linking,
  PermissionsAndroid,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import Svg from 'react-native-svg'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { BackButton } from '../src/components/BackHeader'
import { Card } from '../src/components/Card'
import { EntryFigure } from '../src/components/EntryFigure'
import { FigureRow } from '../src/components/FigureRow'
import { GradientButton } from '../src/components/GradientButton'
import { HeaderTitle } from '../src/components/HeaderTitle'
import { Notice } from '../src/components/Notice'
import { PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import { ReceiptAnswer } from '../src/components/ReceiptAnswer'
import { ScreenTitle } from '../src/components/ScreenTitle'
import { SuccessMark } from '../src/components/SuccessMark'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { font, palettes, rhythm, space, touch } from '../src/theme'
import { formatSats } from '../src/wallet/amount'
import { formatFiat } from '../src/wallet/fiat'
import { CARD_DIR, RECEIPT_PREFIX } from '../src/wallet/addressCard'
import { startChargeMode } from '../src/wallet/merchantMode'
import type { ChargeRecord, LockState } from '../src/wallet/merchant'
import * as receiptOut from '../src/wallet/receiptOut'
import * as settings from '../src/wallet/settings'
import { entryFigures } from './support/entryFigure'
import * as lab from './support/receiptProof'
import { pastSwapGuard } from './support/swapGuard'

// The receipt at the counter of charge mode. It is offered only while the phone's own screens may open,
// it speaks of the charge that was paid, and nothing it does or fails to do reaches Paid. Print goes to the
// phone's print screen and Send to its share sheet.

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))

// Every button drawn, in order, so a frame that a later one replaces is seen too.
const mockFrames: string[] = []
jest.mock('../src/components/GradientButton', () => {
  const react = require('react')
  const actual = jest.requireActual('../src/components/GradientButton')
  return {
    ...actual,
    GradientButton: (props: { label: string }) => {
      mockFrames.push(props.label)
      return react.createElement(actual.GradientButton, props)
    },
  }
})

const mockSdk = {
  invoices: [] as string[],
  onRecord: null as ((r: ChargeRecord) => void) | null,
}

jest.mock('../src/wallet/spark', () => ({
  SYNC_WAIT_MS: 12_000,
  connectActiveSpark: jest.fn(async () => undefined),
  onSparkConnected: jest.fn((cb: () => void) => {
    cb()
    return () => undefined
  }),
  onSparkSynced: jest.fn(() => () => undefined),
  sparkSyncState: jest.fn(() => 'synced'),
  sparkGetFiatRates: jest.fn(async (coins: string[]) => ({ [coins[0]]: 267_445.65339 })),
  sparkCreateCharge: jest.fn(async () => mockSdk.invoices.shift()),
  sparkWatchCharges: jest.fn(async (onRecord: (r: ChargeRecord) => void) => {
    mockSdk.onRecord = onRecord
    return () => undefined
  }),
  sparkFindChargeRecords: jest.fn(async () => []),
}))

const { phone, pdf, printer, picked } = jest.requireMock('../specs/NativeVoltzReceipt') as Pick<
  typeof import('../specs/__mocks__/NativeVoltzReceipt'),
  'phone' | 'pdf' | 'printer' | 'picked'
>
const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as Pick<
  typeof import('../specs/__mocks__/NativeVoltzShare'),
  'shareSheet'
>

const WALLET = 'b1bd'
const NOW = 1_796_750_000_000
const PNG = 'iVBORw0KGgo='
const FIGURE = (): string => formatFiat(21, 'BRL')
const HASH = '21'.repeat(32)
const originalOs = Platform.OS

type Tree = ReactTestRenderer.ReactTestRenderer
let tree: Tree | null = null
let appListeners: ((state: string) => void)[] = []
let backListeners: (() => boolean)[] = []
let iosShares: jest.SpyInstance
const onExit = jest.fn()

const t = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values) as string

const text = (): string[] =>
  tree!.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter((c): c is string => typeof c === 'string')
  })
const has = (line: string): boolean => text().includes(line)

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setImmediate(resolve))
    })
  }
}

const button = (key: string): ReactTestRenderer.ReactTestInstance | undefined =>
  tree!.root.findAllByType(GradientButton).find(node => node.props.label === t(key))

async function press(key: string): Promise<void> {
  const found = button(key)
  if (!found) {
    throw new Error(`not found: ${key}`)
  }
  const now = () =>
    ReactTestRenderer.act(async () => {
      found.props.onPress()
    })
  await (['merchant.newCharge', 'merchant.charge'].includes(key) ? pastSwapGuard(now) : now())
  await settle()
}

// The header's way back, on the receipt alone.
const back = (): ReactTestRenderer.ReactTestInstance | undefined =>
  tree!.root.findAll(node => typeof node.props.onPress === 'function' && node.props.accessibilityLabel === t('common.back'))[0]
async function pressBack(): Promise<void> {
  await ReactTestRenderer.act(async () => back()!.props.onPress())
  await settle()
}

async function typeDigits(...digits: string[]): Promise<void> {
  for (const digit of digits) {
    const [key] = tree!.root.findAll(
      node => typeof node.props.onPress === 'function' && node.findAllByType(Text).some(n => n.props.children === digit),
    )
    await ReactTestRenderer.act(async () => {
      key.props.onPress()
    })
  }
}

async function hear(record: ChargeRecord): Promise<void> {
  await ReactTestRenderer.act(async () => {
    mockSdk.onRecord!(record)
  })
  await settle()
}

async function moveTo(state: 'active' | 'background'): Promise<void> {
  await ReactTestRenderer.act(async () => {
    appListeners.slice().forEach(listener => listener(state))
  })
  await settle()
}

const foreground = (): Promise<void> => moveTo('active')

const paidRecord = (invoice: string, over: Partial<ChargeRecord> = {}): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice,
  amountSat: 7852,
  paymentHash: HASH,
  preimage: null,
  madeAt: NOW / 1000,
  ...over,
})

// What the record of the lab invoice's own payment adds.
const PROVEN = { paymentHash: lab.HASH, preimage: lab.PREIMAGE }

async function mount(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<MerchantScreen walletId={WALLET} onExit={onExit} />)
  })
  await settle()
}

// A charge of R$ 21,00 made at the counter and paid, up to Paid on screen.
async function toPaid(over: Partial<ChargeRecord> = {}, invoice = 'lnbc78520n1shown'): Promise<void> {
  mockSdk.invoices = [invoice]
  await typeDigits('2', '1')
  await press('merchant.charge')
  await hear(paidRecord(invoice, over))
}

type Draw = (done: (png: string) => void, size?: { width: number; height: number }) => void
const drawsPng: Draw = done => done(PNG)

// react-native-svg draws in its native view, so what each Svg answers is the test's to say.
function eachSvgDraws(draw: Draw): void {
  for (const node of tree!.root.findAllByType(Svg)) {
    ;(node.instance as Svg).toDataURL = draw as never
  }
}

async function toReceipt(draw: Draw = drawsPng): Promise<void> {
  await press('merchant.sendReceipt')
  eachSvgDraws(draw)
}

// The paper is drawn from a copy made at the press, and asked for its PNG once it is laid out.
async function drawsPaper(draw: Draw = drawsPng): Promise<void> {
  const [copy] = tree!.root.findAll(node => node.props.testID === 'paper-copy' && typeof node.type === 'string')
  if (!copy) {
    throw new Error('no paper is being drawn')
  }
  eachSvgDraws(draw)
  await ReactTestRenderer.act(async () => {
    copy.props.onLayout()
  })
  await settle()
}

// Holds the write of the receipt's image, which the file system answers after the press has come and gone.
function heldImage(): { file: () => string | undefined; written: () => Promise<void> } {
  const write = RNFS.writeFile
  let file: string | undefined
  let release!: () => void
  jest.spyOn(RNFS, 'writeFile').mockImplementation(async (path: string, ...rest) => {
    if (path.startsWith(CARD_DIR)) {
      file = path
      await new Promise<void>(resolve => (release = resolve))
    }
    return write(path, ...rest)
  })
  return {
    file: () => file,
    written: async () => {
      await ReactTestRenderer.act(async () => release())
      await settle()
    },
  }
}

async function printPaper(draw: Draw = drawsPng): Promise<void> {
  await press(button('receipt.printAgain') ? 'receipt.printAgain' : 'merchant.printReceipt')
  await drawsPaper(draw)
}

const shares = (): number => iosShares.mock.calls.length + shareSheet.shared().length

const labels = (): string[] => tree!.root.findAllByType(GradientButton).map(node => node.props.label as string)
const BOTH = ['merchant.printReceipt', 'merchant.sendReceipt']
const offered = (): string[] => BOTH.filter(key => button(key) !== undefined)

// Every line a receipt can leave over the buttons, of those now on screen.
const LINES = [
  'receipt.sentToPrinter',
  'receipt.notPrinted',
  'receipt.printNoAnswer',
  'receipt.printerUnavailable',
  'merchant.receiptFailed',
]
const said = (): string[] => LINES.filter(key => has(t(key)))
const spins = (key: string): boolean => button(key)!.props.loading === true

// Exit's own target, whose style places it in the header.
const exitStyle = (): Record<string, unknown> => {
  const [exit] = tree!.root.findAll(
    node =>
      typeof node.type === 'string' &&
      node.props.accessibilityRole === 'button' &&
      node.findAllByType(Text).some(n => n.props.children === t('merchant.exit')),
  )
  return StyleSheet.flatten(exit!.props.style) as Record<string, unknown>
}

async function pressExit(): Promise<void> {
  const [exit] = tree!.root.findAll(
    node =>
      typeof node.props.onPress === 'function' &&
      node.findAllByType(Text).some(n => n.props.children === t('merchant.exit')),
  )
  await ReactTestRenderer.act(async () => exit!.props.onPress())
  expect(onExit).toHaveBeenCalledTimes(1)
}

const expectPaid = (): void => {
  expect(has(t('merchant.paid'))).toBe(true)
  expect(entryFigures(tree!.root)).toEqual([FIGURE()])
  expect(button('merchant.newCharge')!.props.disabled).toBeFalsy()
}

const allow = (): Promise<void> => settings.saveReceiptPrefs(WALLET, { phoneScreens: true })

beforeAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  phone.reset()
  shareSheet.reset()
  onExit.mockClear()
  mockFrames.length = 0
  mockSdk.invoices = []
  jest.spyOn(Date, 'now').mockReturnValue(NOW)
  appListeners = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
    appListeners.push(cb)
    return { remove: () => appListeners.splice(appListeners.indexOf(cb), 1) }
  }) as never)
  backListeners = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((_: string, cb: () => boolean) => {
    backListeners.push(cb)
    return { remove: () => backListeners.splice(backListeners.indexOf(cb), 1) }
  }) as never)
  iosShares = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction' } as never)
  await startChargeMode(WALLET, NOW)
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree?.unmount())
  tree = null
  Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true })
  jest.restoreAllMocks()
})

describe('what Paid offers', () => {
  test('Print and Send over New charge, with the owner’s switch on and the phone held by nothing', async () => {
    await allow()
    await mount()
    await toPaid()
    expectPaid()
    expect(labels()).toEqual([t('merchant.printReceipt'), t('merchant.sendReceipt'), t('merchant.newCharge')])
    await toReceipt()
    expect(labels()).toEqual([t('merchant.sendPdf'), t('merchant.sendPhoto')])
  })

  test('nothing with the switch off, whatever the lock', async () => {
    await mount()
    await toPaid()
    expectPaid()
    expect(offered()).toEqual([])
  })

  test.each(['pinned', 'locked', 'guided', 'unknown', 'somethingNew'])('nothing while the phone answers %s', async state => {
    await allow()
    phone.lock(state)
    await mount()
    await toPaid()
    expectPaid()
    expect(offered()).toEqual([])
  })

  test('nothing when the lock cannot be read, and nothing until it answers', async () => {
    await allow()
    phone.lockFails()
    await mount()
    await toPaid()
    expect(offered()).toEqual([])

    const answer = phone.holdsLock()
    await foreground()
    expect(offered()).toEqual([])
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(offered()).toEqual(BOTH)
  })

  test('nothing until the settings are read, and nothing when that read fails', async () => {
    let answer!: (prefs: settings.ReceiptPrefs) => void
    const read = jest
      .spyOn(settings, 'loadReceiptPrefs')
      .mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    await mount()
    await toPaid()
    expectPaid()
    expect(offered()).toEqual([])
    await ReactTestRenderer.act(async () => answer({ ...settings.NO_RECEIPT_PREFS, phoneScreens: true }))
    await settle()
    expect(offered()).toEqual(BOTH)

    await ReactTestRenderer.act(async () => tree?.unmount())
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    read.mockRejectedValueOnce(new Error('EIO'))
    await mount()
    await toPaid({}, 'lnbc78520n1second')
    expectPaid()
    expect(offered()).toEqual([])
  })

  test('a phone pinned while Paid is up takes both away on the return', async () => {
    await allow()
    await mount()
    await toPaid()
    phone.lock('pinned')
    await foreground()
    expectPaid()
    expect(offered()).toEqual([])
  })

  test('an answer older than the last read opens nothing', async () => {
    await allow()
    await mount()
    const early = phone.holdsLock()
    await toPaid()
    phone.lock('pinned')
    await foreground()
    await ReactTestRenderer.act(async () => early('none'))
    await settle()
    expect(offered()).toEqual([])
  })

  test('not one frame of the next Paid keeps the answer of the last', async () => {
    await allow()
    await mount()
    await toPaid()
    expect(offered()).toEqual(BOTH)
    await press('merchant.newCharge')
    phone.lock('pinned')
    mockFrames.length = 0
    await toPaid({}, 'lnbc78520n1second')
    expectPaid()
    expect(mockFrames).toContain(t('merchant.newCharge'))
    expect(mockFrames).not.toContain(t('merchant.printReceipt'))
    expect(mockFrames).not.toContain(t('merchant.sendReceipt'))
  })

  test('a press whose own read finds the phone pinned opens nothing, and Send goes', async () => {
    await allow()
    await mount()
    await toPaid()
    phone.lock('pinned')
    await press('merchant.sendReceipt')
    expectPaid()
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
    expect(offered()).toEqual([])
    expect(has(t('merchant.receiptFailed'))).toBe(false)
  })

  test('no Print on a phone with no print screen, or while that is not known', async () => {
    await allow()
    printer.absent()
    await mount()
    await toPaid()
    expect(offered()).toEqual(['merchant.sendReceipt'])

    await ReactTestRenderer.act(async () => tree?.unmount())
    const answer = printer.holdsAvailability()
    await mount()
    await toPaid({}, 'lnbc78520n1second')
    expect(offered()).toEqual(['merchant.sendReceipt'])
    await ReactTestRenderer.act(async () => answer(true))
    await settle()
    expect(offered()).toEqual(BOTH)
  })

  // The mode can stay open for days, so one bad read may not cost it Print for all of them.
  test('a read of the print screen that failed at one Paid is made again at the next', async () => {
    await allow()
    printer.availabilityFails()
    await mount()
    await toPaid()
    expect(offered()).toEqual(['merchant.sendReceipt'])
    phone.reset()
    await press('merchant.newCharge')
    await toPaid({}, 'lnbc78520n1second')
    expect(offered()).toEqual(BOTH)
  })

  test('no PDF in a build that makes none', async () => {
    jest.spyOn(receiptOut, 'canMakePdf').mockReturnValue(false)
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    expect(labels()).toEqual([t('merchant.sendPhoto')])
  })

  // A footer has no cap, so there three buttons and an answer would push New charge off a short window.
  test('at the largest text the receipt’s buttons and their answer scroll, and New charge stays put', async () => {
    const start = Dimensions.get('window')
    const large = { ...start, width: 375, height: 667, fontScale: 3 }
    await ReactTestRenderer.act(async () => Dimensions.set({ window: large, screen: large }))
    try {
      await allow()
      await mount()
      await toPaid()
      printer.answers('failed')
      await printPaper()
      const scrolled = (): string[] =>
        tree!.root
          .findAllByType(ScrollView)
          .flatMap(list => list.findAllByType(GradientButton))
          .map(node => node.props.label as string)
      expect(scrolled()).toEqual([t('receipt.printAgain'), t('merchant.sendReceipt')])
      expect(tree!.root.findByType(ScrollView).findAllByType(ReceiptAnswer).length).toBe(1)
      // The sats received go under their name, where a row for both would break either.
      const received = tree!.root.findAllByType(FigureRow).find(row => row.props.label === t('merchant.received'))!
      const row = received.findAll(node => typeof node.type === 'string')[0]!
      expect(StyleSheet.flatten(row.props.style).flexDirection).toBe('column')
      // Each button once, New charge in the footer alone.
      expect(labels()).toEqual([t('receipt.printAgain'), t('merchant.sendReceipt'), t('merchant.newCharge')])
      await toReceipt()
      expect(scrolled()).toEqual([t('merchant.sendPdf'), t('merchant.sendPhoto')])
      expect(labels()).toEqual(scrolled())
    } finally {
      await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
    }
  })
})

describe('how Paid stands', () => {
  type Style = Record<string, number>
  const flat = (node: ReactTestRenderer.ReactTestInstance): Style => StyleSheet.flatten(node.props.style) as Style
  const part = (testID: string) => tree!.root.find(node => node.type === View && node.props.testID === testID)
  const list = () => tree!.root.findAllByType(ScrollView)[0]!
  const start = Dimensions.get('window')

  async function paidAt(width: number, height: number, fontScale = 1): Promise<void> {
    const size = { ...start, width, height, fontScale }
    await ReactTestRenderer.act(async () => Dimensions.set({ window: size, screen: size }))
    await allow()
    await mount()
    await toPaid()
  }
  afterEach(async () => {
    await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
  })

  // Added up from the styles drawn. A line of type with no height of its own takes 1.193 of its size on iOS.
  const heights = () => {
    const group = part('paid')
    const mark = 2 * flat(group.findByType(SuccessMark).findAll(node => typeof node.type === 'string')[0]!).padding + 48
    const title = tree!.root.findByType(ScreenTitle)
    const { gap, marginBottom } = flat(title.findAllByType(View)[0]!)
    const word = mark + flat(group).gap
    const figure = font.leading.display
    const received = 2 * space.lg + font.leading.sm
    return {
      word,
      gaps: [flat(group).gap, gap, marginBottom],
      holds: word + font.size.xxl * font.naturalLine + gap + figure + marginBottom + received,
    }
  }
  const lay = (node: ReactTestRenderer.ReactTestInstance, y: number, height: number): Promise<void> =>
    ReactTestRenderer.act(async () => node.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 312, height } } }))
  const scrolls = () => (list().instance as { scrollTo: jest.Mock }).scrollTo
  // What a window leaves Paid, under its header and over its buttons and their answer.
  const room = (window: number, insets: number, answer: number): number => {
    const buttons = labels().length
    return window - insets - touch.min - (2 * space.xl + buttons * touch.action + (buttons - 1) * space.md) - answer
  }
  const ONE_LINE = font.leading.sm + space.md
  const NOTICE_OF_TWO = 2 * font.leading.sm + 2 * space.lg + space.md

  test('the mark, the word and the figure are one group, and the sats received stand a section under it', async () => {
    await paidAt(411, 914)
    expect(heights().gaps).toEqual([space.sm, space.sm, rhythm.section])
    expect(labels().at(-1)).toBe(t('merchant.newCharge'))
  })

  test('the figure is drawn as the code draws it', async () => {
    // The code caps its figure at the largest text and Paid does not.
    const drawn = () => ({ ...tree!.root.findByType(EntryFigure).props, maxFontSizeMultiplier: undefined })
    await mount()
    mockSdk.invoices = ['lnbc78520n1shown']
    await typeDigits('2', '1')
    await press('merchant.charge')
    const code = drawn()
    await hear(paidRecord('lnbc78520n1shown'))
    expectPaid()
    expect(drawn()).toEqual(code)
  })

  // With both receipt buttons up, and no answer, a line of one or a notice of two.
  test.each([
    ['411 by 914, a notice', 411, 914, 76, NOTICE_OF_TWO, 0],
    ['375 by 667, one line', 375, 667, 20, ONE_LINE, 0],
    ['375 by 667, a notice', 375, 667, 20, NOTICE_OF_TWO, 6],
    ['360 by 720, one line', 360, 720, 72, ONE_LINE, 0],
    ['360 by 720, a notice', 360, 720, 72, NOTICE_OF_TWO, 5],
    ['360 by 640, no answer', 360, 640, 72, 0, 1],
    ['360 by 640, one line', 360, 640, 72, ONE_LINE, 33],
    ['360 by 640, a notice', 360, 640, 72, NOTICE_OF_TWO, 85],
  ])('%s: the sats received are whole, and the word too', async (_, width, height, insets, answer, past) => {
    await paidAt(width, height)
    expect(labels()).toHaveLength(3)
    const { word, holds } = heights()
    const given = room(height, insets, answer)
    // The body is laid out before the buttons land and after, in whichever order with what it holds.
    await lay(list(), 0, given + 2 * (touch.action + space.md))
    await lay(part('paid-word'), word, holds - word)
    await lay(part('paid'), 24, holds)
    await lay(list(), 0, given)
    const { y, animated } = scrolls().mock.calls.at(-1)![0]
    expect(Math.round(y)).toBe(past)
    expect(animated).toBe(false)
    expect(y + given).toBeGreaterThanOrEqual(rhythm.headerToContent + holds)
    expect(y).toBeLessThanOrEqual(rhythm.headerToContent + word)
  })

  test('on a window too short for both the word stays, and an answer that goes brings Paid back up', async () => {
    await paidAt(360, 640)
    const { word, holds } = heights()
    await lay(part('paid'), 24, holds)
    await lay(part('paid-word'), word, holds - word)
    await lay(list(), 0, 100)
    expect(scrolls()).toHaveBeenLastCalledWith({ y: rhythm.headerToContent + word - space.sm, animated: false })
    await lay(list(), 0, 400)
    expect(scrolls()).toHaveBeenLastCalledWith({ y: 0, animated: false })
  })

  test('at the largest text it stays at its top, where the word and the figure are', async () => {
    await paidAt(375, 667, 3)
    scrolls().mockClear()
    await lay(part('paid'), 24, 700)
    await lay(part('paid-word'), 104, 596)
    await lay(list(), 0, 400)
    expect(scrolls()).not.toHaveBeenCalled()
  })
})

// Named by start and end, which the layout engine turns around in a language read from the right.
test.each([1, 3.571])('at a text size of %s Exit is at the end margin on the keypad, the code, Paid and the receipt', async fontScale => {
  const start = Dimensions.get('window')
  const size = { ...start, width: 402, height: 874, fontScale }
  await ReactTestRenderer.act(async () => Dimensions.set({ window: size, screen: size }))
  const atEnd = { alignItems: 'flex-end', marginStart: 'auto' }
  try {
    await allow()
    await mount()
    expect(exitStyle()).toMatchObject(atEnd)
    mockSdk.invoices = ['lnbc78520n1shown']
    await typeDigits('2', '1')
    await press('merchant.charge')
    expect(tree!.root.findAllByType(QRCode)).toHaveLength(1)
    expect(exitStyle()).toMatchObject(atEnd)
    await hear(paidRecord('lnbc78520n1shown'))
    expectPaid()
    expect(exitStyle()).toMatchObject(atEnd)
    await toReceipt()
    expect(button('merchant.sendPhoto')).toBeDefined()
    expect(exitStyle()).toMatchObject(atEnd)
  } finally {
    await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
  }
})

describe('the receipt', () => {
  const view = (): React.ComponentProps<typeof PaperReceipt>['view'] =>
    tree!.root.findAllByType(PaperReceipt)[0]!.props.view

  test('states the charge that was paid, at Paid’s own figure', async () => {
    const shop = { shopName: 'Padaria 21', shopLine: 'Rua das Laranjeiras, 21' }
    await settings.saveReceiptPrefs(WALLET, { phoneScreens: true, ...shop })
    await mount()
    await toPaid({ amountSat: 7860 })
    expect(entryFigures(tree!.root)).toEqual([FIGURE()])
    await toReceipt()
    expect(view().amount).toBe(FIGURE())
    expect([view().shop, view().shopLine]).toEqual(['Padaria 21', 'Rua das Laranjeiras, 21'])
    expect(view().rows.slice(0, 2)).toEqual([
      { label: t('receipt.amountInSats'), value: t('merchant.sats', { amount: formatSats(7852) }) },
      { label: t('merchant.received'), value: t('merchant.sats', { amount: formatSats(7860) }) },
    ])
    expect(view().ids).toEqual([{ label: t('history.detail.paymentHash'), value: HASH }])
    expect(view().footnote).toBe(t('receipt.notTax'))
  })

  // An earlier code can be paid while this Paid is up, for the same amount. Its payment is not this receipt's.
  test('keeps to its own payment when another code is paid after it', async () => {
    await allow()
    await mount()
    mockSdk.invoices = ['lnbc78520n1first', 'lnbc78520n1second']
    await typeDigits('2', '1')
    await press('merchant.charge')
    await press('common.cancel')
    await press('merchant.charge')
    await hear(paidRecord('lnbc78520n1second'))
    await hear(paidRecord('lnbc78520n1first', { paymentHash: 'aa'.repeat(32), amountSat: 7999 }))
    await toReceipt()
    expect(view().ids[0]!.value).toBe(HASH)
    expect(JSON.stringify(view())).not.toContain(formatSats(7999))
  })

  test('carries neither the invoice nor the wallet when the record has no proof', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    await press('merchant.sendPhoto')
    const shared = JSON.stringify([view(), iosShares.mock.calls, shareSheet.shared()])
    expect(shared).not.toContain('lnbc')
    expect(shared).not.toContain(WALLET)
  })

  // One link, in the QR of the photo and in the text beside it.
  test('carries the proof and the page to check it, and nothing of the wallet', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    await allow()
    await mount()
    await toPaid(PROVEN, lab.INVOICE)
    await toReceipt()
    expect(view().ids).toEqual([
      { label: 'Prova (preimage)', value: lab.PREIMAGE },
      { label: t('history.detail.paymentHash'), value: lab.HASH },
    ])
    expect(view().qr).toEqual({ payload: lab.LINK, level: 'L', note: 'Escaneie para conferir a prova.' })
    expect(view().compare).toBe('Confira na sua carteira a preimage e o valor em sats.')
    await press('merchant.sendPhoto')
    const [shared] = shareSheet.shared()
    expect(shared!.text.split('\n')).toContain(`Conferir em: ${lab.LINK}`)
    expect(JSON.stringify([view(), shared])).not.toContain(WALLET)
  })

  test('leaves as a photo in the brand’s orange, drawn at 768 pixels, with its text beside it', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    await allow()
    await mount()
    await toPaid()
    const sizes: unknown[] = []
    await toReceipt((done, size) => {
      sizes.push(size)
      done(PNG)
    })
    await press('merchant.sendPhoto')
    expect(sizes).toEqual([{ width: 768, height: paperReceiptLayout(view()).height * 2 }])
    expect(tree!.root.findAllByType(PaperReceipt).map(node => node.props.mark)).toEqual(['brand'])
    const [shared, ...others] = shareSheet.shared()
    expect(others).toEqual([])
    expect(shared!.path).toContain(RECEIPT_PREFIX)
    expect(shared!.text.split('\n')).toEqual(expect.arrayContaining([t('receipt.counterTitle'), FIGURE(), t('receipt.notTax')]))
  })

  test('on iOS the photo comes from a copy laid out at the export size', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const [copy, preview] = tree!.root.findAllByType(PaperReceipt)
    expect(copy!.props.width).not.toBe(preview!.props.width)
    const asked: string[] = []
    const names = ['copy', 'preview']
    tree!.root.findAllByType(PaperReceipt).forEach((node, at) => {
      ;(node.findByType(Svg).instance as Svg).toDataURL = done => {
        asked.push(names[at]!)
        done(PNG)
      }
    })
    await press('merchant.sendPhoto')
    expect(asked).toEqual(['copy'])
    expect(iosShares).toHaveBeenCalledTimes(1)
  })

  test('stands on white whatever the theme', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const ground = tree!.root.findAllByType(PaperReceipt)[0]!.findAll(node => node.props.x === 0 && node.props.y === 0)
    expect(ground[0]!.props.fill).toBe(palettes.light.qrSurface)
  })

  test('the way back is the header’s, before the title, and only here', async () => {
    await allow()
    await mount()
    expect(back()).toBeUndefined()
    await toPaid()
    expect(back()).toBeUndefined()
    await toReceipt()
    const row = tree!.root.findByType(HeaderTitle).parent!
    expect(row.findByType(BackButton)).toBeDefined()
    const parts = row.findAll(node => node.type === BackButton || node.type === HeaderTitle)
    expect(parts.map(node => node.type)).toEqual([BackButton, HeaderTitle])
    // The title gives way, since the row holds the way back and Exit too.
    expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: 'row', flexShrink: 1 })
  })

  test('the card takes the width of the content with the paper in its middle, and the photo is the last button', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    let card = tree!.root.findAllByType(PaperReceipt).at(-1)!.parent!
    while (card.type !== Card) {
      card = card.parent!
    }
    expect(StyleSheet.flatten(card.findAllByType(View)[0]!.props.style)).toMatchObject({
      alignSelf: 'stretch',
      alignItems: 'center',
    })
    const [asPdf, asPhoto] = tree!.root.findAllByType(GradientButton)
    expect(asPdf!.props).toMatchObject({ label: t('merchant.sendPdf'), variant: 'secondary' })
    expect(asPhoto!.props).toMatchObject({ label: t('merchant.sendPhoto') })
    expect(asPhoto!.props.variant).toBeUndefined()
    expect(asPhoto!.props.icon.props.name).toBe('share')
    expect(asPhoto!.props.icon.props.size).toBeLessThanOrEqual(font.size.base * font.naturalLine)
  })

  test('a press on New charge as the way back brings Paid up leaves it on screen', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    await pastSwapGuard(async () => {
      await pressBack()
      await ReactTestRenderer.act(async () => button('merchant.newCharge')!.props.onPress())
      expectPaid()
    })
  })

  test('Back and Android’s back return to its Paid', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    expect(has(t('merchant.paid'))).toBe(false)
    await pressBack()
    expectPaid()
    expect(backListeners).toEqual([])

    await toReceipt()
    expect(backListeners).toHaveLength(1)
    let taken = false
    await ReactTestRenderer.act(async () => {
      taken = backListeners[0]!()
    })
    await settle()
    expect(taken).toBe(true)
    expectPaid()
  })
})

describe('the phone’s lock over the receipt', () => {
  test.each<LockState>(['pinned', 'locked', 'guided', 'unknown'])('a return that answers %s closes it to Paid', async state => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    phone.lock(state)
    await foreground()
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
  })

  test('Send as photo waits for a read in flight', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const answer = phone.holdsLock()
    await foreground()
    expect(button('merchant.sendPhoto')!.props.disabled).toBe(true)
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(button('merchant.sendPhoto')!.props.disabled).toBe(false)
  })

  // The switch was on and Paid read `none`, so what stands between the press and the sheet is this read.
  test.each([
    ['pinned', () => phone.lock('pinned')],
    ['guided', () => phone.lock('guided')],
    ['no answer it knows', () => phone.lock('somethingNew')],
    ['a failure', () => phone.lockFails()],
  ])('a phone locked since the receipt opened (%s) shares nothing', async (_name, arrange) => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    arrange()
    await press('merchant.sendPhoto')
    expect(shares()).toBe(0)
    expectPaid()
    expect(has(t('merchant.receiptFailed'))).toBe(false)
  })

  // Back reads the lock again, which replaces the read under way. Exit does not.
  test.each([
    ['Back', () => pressBack()],
    ['Exit', pressExit],
  ])('%s while the press reads the lock shares nothing', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const answer = phone.holdsLock()
    await press('merchant.sendPhoto')
    await leave()
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(shares()).toBe(0)
  })

  test.each([
    ['Back', () => pressBack()],
    ['Exit', pressExit],
  ])('a photo drawn after %s writes no file', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    let drawn!: (png: string) => void
    await toReceipt(done => (drawn = done))
    const image = heldImage()
    await press('merchant.sendPhoto')
    await leave()
    await ReactTestRenderer.act(async () => drawn(PNG))
    await settle()
    expect(image.file()).toBeUndefined()
  })

  test.each([
    ['Back', () => pressBack()],
    ['a phone pinned', async () => phone.lock('pinned')],
  ])('a photo written after %s is not shared, and is removed', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const image = heldImage()
    await press('merchant.sendPhoto')
    await leave()
    await image.written()
    expect(shares()).toBe(0)
    expect(await RNFS.exists(image.file()!)).toBe(false)
    expect(has(t('merchant.receiptFailed'))).toBe(false)
    expectPaid()
  })

  test('a read that never answers shares nothing', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    phone.holdsLock()
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
    try {
      await press('merchant.sendPhoto')
      expect(shares()).toBe(0)
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(2_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(shares()).toBe(0)
    expectPaid()
  })
})

describe('Paid stands whatever the receipt does', () => {
  test('a drawing that fails says so, keeps the receipt, and goes again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid()
    await toReceipt(() => {
      throw new Error('no context')
    })
    await press('merchant.sendPhoto')
    expect(has(t('merchant.receiptFailed'))).toBe(true)
    eachSvgDraws(drawsPng)
    await press('merchant.sendPhoto')
    expect(has(t('merchant.receiptFailed'))).toBe(false)
    expect(shares()).toBe(1)
    await pressBack()
    expectPaid()
  })

  test('a drawing that never answers gives up after 5 s, and leaves Back free meanwhile', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid()
    await toReceipt(() => undefined)
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
    try {
      await press('merchant.sendPhoto')
      expect(button('merchant.sendPhoto')!.props.loading).toBe(true)
      expect(back()!.props.disabled).toBeFalsy()
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(5_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(has(t('merchant.receiptFailed'))).toBe(true)
    await pressBack()
    expectPaid()
    expect(has(t('merchant.receiptFailed'))).toBe(false)
  })

  test('a share that fails says so and logs no path', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    iosShares.mockRejectedValue(new Error('/var/mobile/Caches/share/voltz-receipt.png'))
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    await press('merchant.sendPhoto')
    expect(has(t('merchant.receiptFailed'))).toBe(true)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('/var/')
    await pressBack()
    expectPaid()
    await press('merchant.newCharge')
    expect(button('merchant.charge')).toBeDefined()
  })

  test('a receipt that cannot be built leaves Paid and its line over the buttons', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    // A time no calendar holds, which the date's formatter refuses.
    await toPaid({ madeAt: Number.MAX_SAFE_INTEGER })
    expectPaid()
    await press('merchant.sendReceipt')
    expect(has(t('merchant.receiptFailed'))).toBe(true)
    expectPaid()
  })

  test('New charge while the press waits on the lock shows the keypad and nothing of the receipt after', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = phone.holdsLock()
    await press('merchant.sendReceipt')
    expect(button('merchant.sendReceipt')!.props.loading).toBe(true)
    await press('merchant.newCharge')
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
    expect(button('merchant.charge')).toBeDefined()
  })

  test.each([
    ['Back', () => pressBack()],
    ['Exit', pressExit],
  ])('a drawing that answers after %s opens no share sheet', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    let answer!: (png: string) => void
    await toReceipt(done => (answer = done))
    await press('merchant.sendPhoto')
    await leave()
    await ReactTestRenderer.act(async () => answer(PNG))
    await settle()
    expect(shares()).toBe(0)
    expect(has(t('merchant.receiptFailed'))).toBe(false)
  })

  test('two presses in a row draw once and share once', async () => {
    await allow()
    await mount()
    await toPaid()
    const answers: ((png: string) => void)[] = []
    await toReceipt(done => answers.push(done))
    const { onPress } = button('merchant.sendPhoto')!.props
    await ReactTestRenderer.act(async () => {
      onPress()
      onPress()
    })
    expect(answers).toHaveLength(1)
    await ReactTestRenderer.act(async () => answers[0]!(PNG))
    await settle()
    expect(shares()).toBe(1)
  })
})

// The mode is in the hands of whoever stands at the counter, so it sets nothing up and asks for nothing.
test('opens no setting, asks no permission and writes no setting through every receipt action', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  await allow()
  const asked = [
    jest.spyOn(PermissionsAndroid, 'request'),
    jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined),
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined),
    jest.spyOn(settings, 'saveReceiptPrefs'),
  ]
  await mount()
  await toPaid()
  for (const word of ['completed', 'failed', 'blocked', 'noAnswer']) {
    printer.answers(word)
    await printPaper()
  }
  await toReceipt()
  await press('merchant.sendPhoto')
  await press('merchant.sendPdf')
  iosShares.mockRejectedValue(new Error('no'))
  await press('merchant.sendPhoto')
  await press('merchant.sendPdf')
  await pressBack()
  phone.lock('pinned')
  await foreground()
  await press('merchant.newCharge')
  for (const spy of asked) {
    expect(spy).not.toHaveBeenCalled()
  }
})

// Nothing starts by itself: a Paid left alone reads the lock and does no more.
test('a Paid nobody touches draws, prints and shares nothing', async () => {
  await allow()
  await mount()
  await toPaid()
  await foreground()
  expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
  expect(printer.jobs()).toEqual([])
  expect(pdf.written()).toEqual([])
  expect(shares()).toBe(0)
})

describe('the print', () => {
  const PAYMENT_DAY = 'voltz-receipt-2026-12-06.pdf'

  test('hands over the charge that was paid, in black ink, twice the paper’s dots wide', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    await settings.saveReceiptPrefs(WALLET, { phoneScreens: true, shopName: 'Padaria 21' })
    await mount()
    // The job is named by the day the payment was made, not the day it is printed.
    await toPaid({ madeAt: Date.UTC(2026, 11, 6, 12) / 1000 })
    await press('merchant.printReceipt')
    const [paper, ...others] = tree!.root.findAllByType(PaperReceipt)
    expect(others.length).toBe(0)
    expect(paper!.props.mark).toBe('ink')
    const { view } = paper!.props
    expect([view.shop, view.amount, view.ids[0].value]).toEqual(['Padaria 21', FIGURE(), HASH])
    const sizes: unknown[] = []
    await drawsPaper((done, size) => {
      sizes.push(size)
      done(PNG)
    })
    expect(sizes).toEqual([{ width: 768, height: paperReceiptLayout(view).height * 2 }])
    expect(printer.jobs()).toEqual([{ name: PAYMENT_DAY, widthMm: receiptOut.RECEIPT_WIDTH_MM, image: PNG }])
    expect(shares()).toBe(0)
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
  })

  test('prints the proof and the page to check it, in the language in front', async () => {
    await allow()
    await mount()
    await toPaid(PROVEN, lab.INVOICE)
    await press('merchant.printReceipt')
    const { view } = tree!.root.findByType(PaperReceipt).props
    expect(view.ids.map((id: { value: string }) => id.value)).toEqual([lab.PREIMAGE, lab.HASH])
    expect(view.qr.payload).toBe(lab.LINK)
    await drawsPaper()
    expect(JSON.stringify([view, printer.jobs()])).not.toContain(WALLET)
  })

  test('carries neither the invoice nor the wallet when the record has no proof', async () => {
    await allow()
    await mount()
    await toPaid()
    await press('merchant.printReceipt')
    const drawn = JSON.stringify(tree!.root.findByType(PaperReceipt).props.view)
    await drawsPaper()
    expect(drawn + JSON.stringify(printer.jobs())).not.toContain('lnbc')
    expect(drawn + JSON.stringify(printer.jobs())).not.toContain(WALLET)
  })

  test.each<[string, string[], string, 'warning' | 'danger' | null]>([
    ['completed', ['receipt.sentToPrinter'], 'merchant.printReceipt', null],
    ['cancelled', [], 'merchant.printReceipt', null],
    ['saved', [], 'merchant.printReceipt', null],
    ['unsent', [], 'merchant.printReceipt', null],
    ['failed', ['receipt.notPrinted'], 'receipt.printAgain', 'danger'],
    ['blocked', ['receipt.printNoAnswer'], 'receipt.printAgain', 'warning'],
    ['noAnswer', ['receipt.printNoAnswer'], 'receipt.printAgain', 'warning'],
    ['aWordOfAnotherVersion', [], 'merchant.printReceipt', null],
  ])('answered %s, says %j over %s', async (word, lines, label, tone) => {
    await allow()
    await mount()
    await toPaid()
    printer.answers(word)
    await printPaper()
    expect(said()).toEqual(lines)
    expect(labels()).toEqual([t(label), t('merchant.sendReceipt'), t('merchant.newCharge')])
    expect(tree!.root.findAllByType(Notice).map(node => node.props.tone)).toEqual(tone ? [tone] : [])
    expect(spins(label)).toBe(false)
    expectPaid()
  })

  test('a print screen that does not open is a receipt that did not print', async () => {
    await allow()
    await mount()
    await toPaid()
    printer.fails()
    await printPaper()
    expect(said()).toEqual(['receipt.notPrinted'])
    expectPaid()
  })

  test('says nothing until the printer answers, turning on Print alone', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    expect(said()).toEqual([])
    expect(spins('merchant.printReceipt')).toBe(true)
    expect(button('merchant.printReceipt')!.props.disabled).toBe(true)
    expect(button('merchant.sendReceipt')!.props.disabled).toBeFalsy()
    expectPaid()
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(said()).toEqual(['receipt.sentToPrinter'])
    expect(spins('merchant.printReceipt')).toBe(false)
  })

  test('two presses in a row open one print screen, and so does one more while it prints', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    const { onPress } = button('merchant.printReceipt')!.props
    await ReactTestRenderer.act(async () => {
      onPress()
      onPress()
    })
    await settle()
    await drawsPaper()
    await ReactTestRenderer.act(async () => button('merchant.printReceipt')!.props.onPress())
    await settle()
    expect(printer.jobs()).toHaveLength(1)
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(printer.jobs()).toHaveLength(1)
    expect(said()).toEqual(['receipt.sentToPrinter'])
  })

  // The job may still print by itself, so another paper is the person's to ask for.
  test.each(['failed', 'blocked', 'noAnswer'])('never prints again by itself after %s, and does at the press', async word => {
    await allow()
    await mount()
    await toPaid()
    printer.answers(word)
    await printPaper()
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
    try {
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(120_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await foreground()
    expect(printer.jobs()).toHaveLength(1)
    const answer = printer.holds()
    await printPaper()
    expect(printer.jobs()).toHaveLength(2)
    expect(said()).toEqual([])
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(said()).toEqual(['receipt.sentToPrinter'])
  })

  test('an answer after New charge says nothing, to the keypad or to the next Paid, whose own print waits for none', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await press('merchant.newCharge')
    expect(button('merchant.charge')).toBeDefined()
    await toPaid({}, 'lnbc78520n1second')
    expect(spins('merchant.printReceipt')).toBe(false)
    const second = printer.holds()
    await printPaper()
    expect(printer.jobs()).toHaveLength(2)
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(said()).toEqual([])
    expect(spins('merchant.printReceipt')).toBe(true)
    await ReactTestRenderer.act(async () => second('noAnswer'))
    await settle()
    expect(said()).toEqual(['receipt.printNoAnswer'])
  })

  test('an answer that lands on the keypad leaves it as it was', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await press('merchant.newCharge')
    await ReactTestRenderer.act(async () => answer('failed'))
    await settle()
    expect(said()).toEqual([])
    expect(labels()).toEqual([t('merchant.charge')])
  })

  test('an answer after Exit says nothing', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await pressExit()
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(said()).toEqual([])
    expectPaid()
  })

  test('Send does not wait for the printer, whose answer is dropped, and no second print starts before it', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await toReceipt()
    expect(tree!.root.findAllByType(PaperReceipt).length).toBeGreaterThan(0)
    await pressBack()
    expect(spins('merchant.printReceipt')).toBe(true)
    await ReactTestRenderer.act(async () => button('merchant.printReceipt')!.props.onPress())
    await settle()
    expect(printer.jobs()).toHaveLength(1)
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    expect(said()).toEqual([])
    expect(spins('merchant.printReceipt')).toBe(false)
  })

  test('the app away and back while it prints keeps the spinner, then says what the printer did', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await moveTo('background')
    await moveTo('active')
    expect(spins('merchant.printReceipt')).toBe(true)
    expect(said()).toEqual([])
    await ReactTestRenderer.act(async () => answer('blocked'))
    await settle()
    expect(said()).toEqual(['receipt.printNoAnswer'])
    expect(offered()).toEqual(['merchant.sendReceipt'])
    expect(button('receipt.printAgain')).toBeDefined()
  })

  test('an answer while the app is away is there on the return', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    await moveTo('background')
    await ReactTestRenderer.act(async () => answer('completed'))
    await settle()
    await moveTo('active')
    expect(said()).toEqual(['receipt.sentToPrinter'])
    expectPaid()
  })

  test('a phone pinned while it prints still hears the answer, and offers no other', async () => {
    await allow()
    await mount()
    await toPaid()
    const answer = printer.holds()
    await printPaper()
    phone.lock('pinned')
    await foreground()
    expect(offered()).toEqual(['merchant.printReceipt'])
    expect(spins('merchant.printReceipt')).toBe(true)
    await ReactTestRenderer.act(async () => answer('noAnswer'))
    await settle()
    expect(said()).toEqual(['receipt.printNoAnswer'])
    expect(labels()).toEqual([t('merchant.newCharge')])
  })

  // The switch was on and Paid read `none`, so what stands between the press and the print screen is this read.
  test.each([
    ['pinned', () => phone.lock('pinned')],
    ['locked', () => phone.lock('locked')],
    ['guided', () => phone.lock('guided')],
    ['no answer it knows', () => phone.lock('somethingNew')],
    ['a failure', () => phone.lockFails()],
  ])('a phone locked while the paper is drawn (%s) opens no print screen', async (_name, arrange) => {
    await allow()
    await mount()
    await toPaid()
    await press('merchant.printReceipt')
    arrange()
    await drawsPaper()
    expect(printer.jobs()).toEqual([])
    expect(offered()).toEqual([])
    expect(said()).toEqual([])
    expectPaid()
  })

  test('a lock read that never answers opens no print screen', async () => {
    await allow()
    await mount()
    await toPaid()
    await press('merchant.printReceipt')
    phone.holdsLock()
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
    try {
      await drawsPaper()
      expect(printer.jobs()).toEqual([])
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(receiptOut.LOCK_READ_MS)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(printer.jobs()).toEqual([])
    expect(offered()).toEqual([])
    expectPaid()
  })

  test.each([
    ['New charge', () => press('merchant.newCharge')],
    ['Exit', pressExit],
    ['Send', () => press('merchant.sendReceipt')],
  ])('a drawing that answers after %s opens no print screen', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    let answer!: (png: string) => void
    await printPaper(done => (answer = done))
    await leave()
    await ReactTestRenderer.act(async () => answer(PNG))
    await settle()
    expect(printer.jobs()).toEqual([])
    expect(said()).toEqual([])
  })

  test('a drawing that answers after New charge writes no file', async () => {
    await allow()
    await mount()
    await toPaid()
    let drawn!: (png: string) => void
    await printPaper(done => (drawn = done))
    const image = heldImage()
    await press('merchant.newCharge')
    await ReactTestRenderer.act(async () => drawn(PNG))
    await settle()
    expect(image.file()).toBeUndefined()
  })

  test('an image written after New charge opens no print screen, and is removed', async () => {
    await allow()
    await mount()
    await toPaid()
    const image = heldImage()
    await printPaper()
    await press('merchant.newCharge')
    await image.written()
    expect(printer.jobs()).toEqual([])
    expect(await RNFS.exists(image.file()!)).toBe(false)
    expect(button('merchant.charge')).toBeDefined()
  })

  test('a phone pinned while the image is written opens no print screen', async () => {
    await allow()
    await mount()
    await toPaid()
    const image = heldImage()
    await printPaper()
    phone.lock('pinned')
    await image.written()
    expect(printer.jobs()).toEqual([])
    expect(said()).toEqual([])
    expectPaid()
  })

  // A read of the lock for the print that was left would replace the one Send waits on.
  test('a drawing that answers while Send reads the lock does not take that read from it', async () => {
    await allow()
    await mount()
    await toPaid()
    let drawn!: (png: string) => void
    await printPaper(done => (drawn = done))
    const lock = phone.holdsLock()
    await press('merchant.sendReceipt')
    const before = phone.reads
    await ReactTestRenderer.act(async () => drawn(PNG))
    await settle()
    expect(phone.reads).toBe(before)
    await ReactTestRenderer.act(async () => lock('none'))
    await settle()
    expect(tree!.root.findAllByType(PaperReceipt).length).toBeGreaterThan(0)
    expect(button('merchant.sendPhoto')).toBeDefined()
    expect(printer.jobs()).toEqual([])
  })

  test('a press on Print while Send reads the lock starts none', async () => {
    await allow()
    await mount()
    await toPaid()
    const lock = phone.holdsLock()
    await press('merchant.sendReceipt')
    await press('merchant.printReceipt')
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
    expect(spins('merchant.printReceipt')).toBe(false)
    await ReactTestRenderer.act(async () => lock('none'))
    await settle()
    expect(button('merchant.sendPhoto')).toBeDefined()
    expect(printer.jobs()).toEqual([])
  })

  test('a lock that answers after New charge opens no print screen over the keypad', async () => {
    await allow()
    await mount()
    await toPaid()
    await press('merchant.printReceipt')
    const answer = phone.holdsLock()
    await drawsPaper()
    await press('merchant.newCharge')
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(printer.jobs()).toEqual([])
    expect(button('merchant.charge')).toBeDefined()
  })

  test('a drawing that fails, and a file that is not written, are a receipt that could not be made', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid()
    await printPaper(() => {
      throw new Error('no context')
    })
    expect(said()).toEqual(['merchant.receiptFailed'])
    expect(button('merchant.printReceipt')).toBeDefined()
    expectPaid()

    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('/data/user/0/cache/share ENOSPC'))
    await printPaper()
    expect(said()).toEqual(['merchant.receiptFailed'])
    expect(printer.jobs()).toEqual([])
    expect(JSON.stringify(warn.mock.calls)).not.toContain('/data/')
    expectPaid()
    await printPaper()
    expect(said()).toEqual(['receipt.sentToPrinter'])
  })

  test('a paper that is never laid out gives up after 5 s, and leaves New charge free meanwhile', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid()
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
    try {
      await press('merchant.printReceipt')
      expect(spins('merchant.printReceipt')).toBe(true)
      expectPaid()
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(5_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(said()).toEqual(['merchant.receiptFailed'])
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(0)
    expectPaid()
    await press('merchant.newCharge')
    expect(button('merchant.charge')).toBeDefined()
  })

  test('a receipt that cannot be built says so and leaves Paid', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid({ madeAt: Number.MAX_SAFE_INTEGER })
    await press('merchant.printReceipt')
    expect(said()).toEqual(['merchant.receiptFailed'])
    expect(printer.jobs()).toEqual([])
    expectPaid()
  })
})

// Chosen before Start, on an iPhone. It prints with no screen of the phone's, so neither the owner's switch
// nor the lock keeps it back, and nothing it does opens one.
describe('the printer the owner chose', () => {
  const COUNTER = { url: 'ipps://counter.local.:631/ipp/print', name: 'Counter' }
  const choose = (phoneScreens = false): Promise<void> =>
    settings.saveReceiptPrefs(WALLET, { printer: COUNTER, phoneScreens })
  const sentTo = (): (string | undefined)[] => printer.jobs().map(job => job.url)

  afterEach(() => expect(picked.lists()).toEqual([]))

  test.each<[boolean, string, string[]]>([
    [false, 'none', ['merchant.printReceipt']],
    [false, 'guided', ['merchant.printReceipt']],
    [true, 'guided', ['merchant.printReceipt']],
    [true, 'unknown', ['merchant.printReceipt']],
    [true, 'none', BOTH],
  ])('with the switch %s and the phone %s, Paid offers %j, and the print goes to it', async (on, lock, offers) => {
    await choose(on)
    phone.lock(lock)
    await mount()
    await toPaid()
    expect(offered()).toEqual(offers)
    await printPaper()
    expect(sentTo()).toEqual([COUNTER.url])
    expect(said()).toEqual(['receipt.sentToPrinter'])
    expect(shares()).toBe(0)
    expectPaid()
  })

  test('prints without waiting on a lock that never answers', async () => {
    await choose(true)
    const answer = phone.holdsLock()
    await mount()
    await toPaid()
    expect(offered()).toEqual(['merchant.printReceipt'])
    await printPaper()
    expect(sentTo()).toEqual([COUNTER.url])
    // Ends the read, whose wait would outlive the test.
    await ReactTestRenderer.act(async () => answer('guided'))
  })

  test('is not there until the settings are read, nor when that read fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await choose()
    let refuse!: (err: Error) => void
    jest.spyOn(settings, 'loadReceiptPrefs').mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
    await mount()
    await toPaid()
    expect(offered()).toEqual([])
    await ReactTestRenderer.act(async () => refuse(new Error('EIO')))
    await settle()
    expect(offered()).toEqual([])
  })

  // With the switch on and the phone free, the print screen could open, and it still does not.
  test('one that cannot be reached says so, opens nothing, and is tried again at the press alone', async () => {
    await choose(true)
    await mount()
    await toPaid()
    picked.gone()
    await printPaper()
    expect(said()).toEqual(['receipt.printerUnavailable'])
    expect(tree!.root.findAllByType(Notice).map(node => node.props.tone)).toEqual(['danger'])
    expect(labels()).toEqual([t('receipt.printAgain'), t('merchant.sendReceipt'), t('merchant.newCharge')])
    expectPaid()
    await settle()
    expect(picked.reached()).toEqual([COUNTER.url])
    await printPaper()
    expect(picked.reached()).toEqual([COUNTER.url, COUNTER.url])
    expect(printer.jobs()).toEqual([])
    expect(shares()).toBe(0)
  })

  test.each<[string, () => void]>([
    ['does not start', () => printer.fails()],
    ['fails', () => printer.answers('failed')],
  ])('a print that %s did not print, and opens no print screen', async (_, arrange) => {
    await choose(true)
    await mount()
    await toPaid()
    arrange()
    await printPaper()
    expect(said()).toEqual(['receipt.notPrinted'])
    expect(sentTo()).toEqual([COUNTER.url])
    expectPaid()
  })

  test('a second press while it is being reached sends no second copy, and Paid stays free', async () => {
    await choose()
    await mount()
    await toPaid()
    const reach = picked.holdsReach()
    await printPaper()
    expect(spins('merchant.printReceipt')).toBe(true)
    expectPaid()
    await ReactTestRenderer.act(async () => button('merchant.printReceipt')!.props.onPress())
    await settle()
    await ReactTestRenderer.act(async () => reach(true))
    await settle()
    expect(picked.reached()).toHaveLength(1)
    expect(sentTo()).toEqual([COUNTER.url])
    expect(said()).toEqual(['receipt.sentToPrinter'])
  })

  test('New charge pressed as the drawing answers still brings the paper', async () => {
    await choose()
    await mount()
    await toPaid()
    await pastSwapGuard(() =>
      printPaper(done => {
        done(PNG)
        button('merchant.newCharge')!.props.onPress()
      }),
    )
    expect(button('merchant.charge')).toBeDefined()
    expect(sentTo()).toEqual([COUNTER.url])
  })

  test('the paper still comes after New charge, and says nothing under the next Paid', async () => {
    await choose()
    await mount()
    await toPaid()
    const reach = picked.holdsReach()
    await printPaper()
    await press('merchant.newCharge')
    await toPaid({}, 'lnbc78520n1second')
    await ReactTestRenderer.act(async () => reach(true))
    await settle()
    expect(sentTo()).toEqual([COUNTER.url])
    expect(said()).toEqual([])
    expect(spins('merchant.printReceipt')).toBe(false)
  })
})

describe('the PDF', () => {
  test('leaves in the brand’s orange, by the day of the payment, with its text and a subject for a mail app', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
    await allow()
    await mount()
    await toPaid({ madeAt: Date.UTC(2026, 11, 6, 12) / 1000 })
    await toReceipt()
    expect(tree!.root.findAllByType(PaperReceipt).map(node => node.props.mark)).toEqual(['brand'])
    await press('merchant.sendPdf')
    const [shared, ...others] = shareSheet.shared()
    expect(others).toEqual([])
    expect(shared!.path).toMatch(/\/voltz-receipt-2026-12-06\.pdf$/)
    expect(shared).toMatchObject({
      mime: 'application/pdf',
      title: t('receipt.share'),
      subject: t('receipt.counterTitle'),
    })
    expect(shared!.text.split('\n')).toEqual(expect.arrayContaining([FIGURE(), t('receipt.notTax')]))
    expect(shared!.text).not.toContain('lnbc')
    expect(pdf.written().map(({ image, widthMm }) => ({ image, widthMm }))).toEqual([
      { image: PNG, widthMm: receiptOut.RECEIPT_WIDTH_MM },
    ])
    expect(said()).toEqual([])
    expect(tree!.root.findAllByType(PaperReceipt).length).toBe(1)
  })

  test('a phone locked while it is written shares nothing and closes the receipt', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const write = pdf.holds()
    await press('merchant.sendPdf')
    expect(spins('merchant.sendPdf')).toBe(true)
    phone.lock('pinned')
    await ReactTestRenderer.act(async () => write())
    await settle()
    expect(shares()).toBe(0)
    expect(said()).toEqual([])
    expectPaid()
  })

  test.each([
    ['Back', () => pressBack()],
    ['Exit', pressExit],
  ])('one written after %s is not shared', async (_name, leave) => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const write = pdf.holds()
    await press('merchant.sendPdf')
    await leave()
    await ReactTestRenderer.act(async () => write())
    await settle()
    expect(shares()).toBe(0)
    expect(said()).toEqual([])
  })

  test('one that is not written says so, keeps the receipt, and goes again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    pdf.fails()
    await press('merchant.sendPdf')
    expect(said()).toEqual(['merchant.receiptFailed'])
    expect(shares()).toBe(0)
    phone.reset()
    await press('merchant.sendPdf')
    expect(said()).toEqual([])
    expect(shares()).toBe(1)
    await pressBack()
    expectPaid()
  })

  test('one at a time with the photo', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    const write = pdf.holds()
    await press('merchant.sendPdf')
    await press('merchant.sendPhoto')
    expect(shares()).toBe(0)
    await ReactTestRenderer.act(async () => write())
    await settle()
    expect(iosShares).toHaveBeenCalledTimes(1)
    expect(iosShares.mock.calls[0]![0].url).toMatch(/\.pdf$/)
  })
})
