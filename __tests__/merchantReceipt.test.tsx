import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, BackHandler, Linking, PermissionsAndroid, Platform, Share, Text } from 'react-native'
import Svg from 'react-native-svg'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { GradientButton } from '../src/components/GradientButton'
import { PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { palettes } from '../src/theme'
import { formatSats } from '../src/wallet/amount'
import { formatFiat } from '../src/wallet/fiat'
import { RECEIPT_PREFIX } from '../src/wallet/addressCard'
import { startChargeMode } from '../src/wallet/merchantMode'
import type { ChargeRecord, LockState } from '../src/wallet/merchant'
import * as settings from '../src/wallet/settings'

// The receipt at the counter of charge mode. It is offered only while the phone's own screens may open,
// it speaks of the charge that was paid, and nothing it does or fails to do reaches Paid.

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

const { phone } = jest.requireMock('../specs/NativeVoltzReceipt') as {
  phone: {
    reads: number
    lock: (state: string) => void
    lockFails: () => void
    holdsLock: () => (state: string) => void
    reset: () => void
  }
}
const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as {
  shareSheet: { shared: () => { path: string; text: string; title: string }[]; reset: () => void }
}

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
  await ReactTestRenderer.act(async () => {
    found.props.onPress()
  })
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

async function foreground(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    appListeners.slice().forEach(listener => listener('active'))
  })
  await settle()
}

const paidRecord = (invoice: string, over: Partial<ChargeRecord> = {}): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice,
  amountSat: 7852,
  paymentHash: HASH,
  madeAt: NOW / 1000,
  ...over,
})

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

const shares = (): number => iosShares.mock.calls.length + shareSheet.shared().length

const expectPaid = (): void => {
  expect(has(t('merchant.paid'))).toBe(true)
  expect(has(FIGURE())).toBe(true)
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

describe('what Paid offers (I7)', () => {
  test('Send, with the owner’s switch on and the phone held by nothing', async () => {
    await allow()
    await mount()
    await toPaid()
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeDefined()
  })

  test('nothing with the switch off, whatever the lock', async () => {
    await mount()
    await toPaid()
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
  })

  test.each(['pinned', 'locked', 'guided', 'unknown', 'somethingNew'])('nothing while the phone answers %s', async state => {
    await allow()
    phone.lock(state)
    await mount()
    await toPaid()
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
  })

  test('nothing when the lock cannot be read, and nothing until it answers', async () => {
    await allow()
    phone.lockFails()
    await mount()
    await toPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()

    const answer = phone.holdsLock()
    await foreground()
    expect(button('merchant.sendReceipt')).toBeUndefined()
    await ReactTestRenderer.act(async () => answer('none'))
    await settle()
    expect(button('merchant.sendReceipt')).toBeDefined()
  })

  test('nothing until the settings are read, and nothing when that read fails', async () => {
    let answer!: (prefs: settings.ReceiptPrefs) => void
    const read = jest
      .spyOn(settings, 'loadReceiptPrefs')
      .mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    await mount()
    await toPaid()
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
    await ReactTestRenderer.act(async () => answer({ shopName: null, phoneScreens: true }))
    await settle()
    expect(button('merchant.sendReceipt')).toBeDefined()

    await ReactTestRenderer.act(async () => tree?.unmount())
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    read.mockRejectedValueOnce(new Error('EIO'))
    await mount()
    await toPaid({}, 'lnbc78520n1second')
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
  })

  test('a phone pinned while Paid is up takes Send away on the return', async () => {
    await allow()
    await mount()
    await toPaid()
    phone.lock('pinned')
    await foreground()
    expectPaid()
    expect(button('merchant.sendReceipt')).toBeUndefined()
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
    expect(button('merchant.sendReceipt')).toBeUndefined()
  })

  test('not one frame of the next Paid keeps the answer of the last', async () => {
    await allow()
    await mount()
    await toPaid()
    expect(button('merchant.sendReceipt')).toBeDefined()
    await press('merchant.newCharge')
    phone.lock('pinned')
    mockFrames.length = 0
    await toPaid({}, 'lnbc78520n1second')
    expectPaid()
    expect(mockFrames).toContain(t('merchant.newCharge'))
    expect(mockFrames).not.toContain(t('merchant.sendReceipt'))
  })

  test('a press whose own read finds the phone pinned opens nothing, and Send goes', async () => {
    await allow()
    await mount()
    await toPaid()
    phone.lock('pinned')
    await press('merchant.sendReceipt')
    expectPaid()
    expect(tree!.root.findAllByType(PaperReceipt)).toHaveLength(0)
    expect(button('merchant.sendReceipt')).toBeUndefined()
    expect(has(t('merchant.receiptFailed'))).toBe(false)
  })

  test('no build prints yet, so no button says print and none says PDF', async () => {
    await allow()
    await mount()
    await toPaid()
    const labels = (): string[] => tree!.root.findAllByType(GradientButton).map(node => node.props.label as string)
    expect(labels()).toEqual([t('merchant.sendReceipt'), t('merchant.newCharge')])
    await toReceipt()
    expect(labels()).toEqual([t('merchant.sendPhoto'), t('common.back')])
  })
})

describe('the receipt', () => {
  const view = (): React.ComponentProps<typeof PaperReceipt>['view'] =>
    tree!.root.findAllByType(PaperReceipt)[0]!.props.view

  test('states the charge that was paid, at Paid’s own figure (I4)', async () => {
    await settings.saveReceiptPrefs(WALLET, { phoneScreens: true, shopName: 'Padaria 21' })
    await mount()
    await toPaid({ amountSat: 7860 })
    expect(has(FIGURE())).toBe(true)
    await toReceipt()
    expect(view().amount).toBe(FIGURE())
    expect(view().shop).toBe('Padaria 21')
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

  test('carries neither the invoice nor the wallet', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    await press('merchant.sendPhoto')
    const shared = JSON.stringify([view(), iosShares.mock.calls, shareSheet.shared()])
    expect(shared).not.toContain('lnbc')
    expect(shared).not.toContain(WALLET)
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

  test('Back and Android’s back return to its Paid', async () => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    expect(has(t('merchant.paid'))).toBe(false)
    await press('common.back')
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

describe('the phone’s lock over the receipt (I7)', () => {
  test.each<LockState>(['pinned', 'locked', 'guided', 'unknown'])('a return that answers %s closes it to Paid', async state => {
    await allow()
    await mount()
    await toPaid()
    await toReceipt()
    phone.lock(state)
    await foreground()
    expect(tree!.root.findAllByType(PaperReceipt)).toHaveLength(0)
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

describe('Paid stands whatever the receipt does (I1)', () => {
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
    await press('common.back')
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
      expect(button('common.back')!.props.disabled).toBeFalsy()
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(5_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(has(t('merchant.receiptFailed'))).toBe(true)
    await press('common.back')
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
    await press('common.back')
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
    expect(tree!.root.findAllByType(PaperReceipt)).toHaveLength(0)
    expect(button('merchant.charge')).toBeDefined()
  })

  test.each([
    ['Back', () => press('common.back')],
    [
      'Exit',
      async () => {
        const [exit] = tree!.root.findAll(
          node => typeof node.props.onPress === 'function' && node.findAllByType(Text).some(n => n.props.children === t('merchant.exit')),
        )
        await ReactTestRenderer.act(async () => exit.props.onPress())
        expect(onExit).toHaveBeenCalledTimes(1)
      },
    ],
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

  test('two presses in a row draw once and share once (I9)', async () => {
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
test('opens no setting, asks no permission and writes no setting through every receipt action (I6)', async () => {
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
  await toReceipt()
  await press('merchant.sendPhoto')
  iosShares.mockRejectedValue(new Error('no'))
  await press('merchant.sendPhoto')
  await press('common.back')
  phone.lock('pinned')
  await foreground()
  await press('merchant.newCharge')
  for (const spy of asked) {
    expect(spy).not.toHaveBeenCalled()
  }
})

// Nothing starts by itself: a Paid left alone reads the lock and does no more (I8).
test('a Paid nobody touches draws and shares nothing', async () => {
  await allow()
  await mount()
  await toPaid()
  await foreground()
  expect(tree!.root.findAllByType(PaperReceipt)).toHaveLength(0)
  expect(shares()).toBe(0)
})
