import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, AppState, Dimensions, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import RNFS from 'react-native-fs'
import * as SafeArea from 'react-native-safe-area-context'
import i18n from '../src/i18n'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { formatSats } from '../src/wallet/amount'
import { readChargeMode, startChargeMode, noteCharge } from '../src/wallet/merchantMode'
import { CHARGE_EXPIRY_SECS, MAX_CHARGE_SATS, newCharge, type ChargeRecord } from '../src/wallet/merchant'
import { fiatToSats } from '../src/wallet/fiat'
import { saveReceiptPrefs } from '../src/wallet/settings'
import { font, radius, space, textScale, touch } from '../src/theme'
import { FontScaleProvider } from '../src/components/Text'
import { FooterAnswer } from '../src/components/Screen'
import { GradientButton } from '../src/components/GradientButton'
import { AmountKeypad } from '../src/components/AmountKeypad'
import { PadKey } from '../src/components/PadKey'
import { Skeleton } from '../src/components/Skeleton'
import { pastSwapGuard, touchReaches } from './support/swapGuard'

// The phone is held by nothing here, so what keeps a receipt button off is the screen alone.
jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))

// Every render of a button, in order, so a test can read what a press would have done in a frame that
// later renders replaced.
const mockFrames: { label: string; disabled: boolean; onPress: () => unknown }[] = []
jest.mock('../src/components/GradientButton', () => {
  const react = require('react')
  const actual = jest.requireActual('../src/components/GradientButton')
  return {
    ...actual,
    GradientButton: (props: { label: string; disabled?: boolean; onPress: () => unknown }) => {
      mockFrames.push({ label: props.label, disabled: props.disabled === true, onPress: props.onPress })
      return react.createElement(actual.GradientButton, props)
    },
  }
})

type Sync = 'synced' | 'waiting' | 'stale'
const mockSdk = {
  sync: 'synced' as Sync,
  rates: [267_445.65339] as (number | null | Error)[],
  invoices: [] as (string | Error)[],
  records: [] as ChargeRecord[],
  onRecord: null as ((r: ChargeRecord) => void) | null,
  onSynced: null as (() => void) | null,
  // Whether a connection is up, what each connect answers, and a gate a connect waits on when set.
  live: true,
  connects: [] as Error[],
  gate: null as Promise<void> | null,
  onConnected: new Set<() => void>(),
}

jest.mock('../src/wallet/spark', () => ({
  SYNC_WAIT_MS: 12_000,
  // As the module does: a listener hears a connection that is already up at once, and every one hears
  // a connection that lands, but not a connect that keeps the one up.
  connectActiveSpark: jest.fn(async () => {
    if (mockSdk.gate) {
      await mockSdk.gate
    }
    const next = mockSdk.connects.shift()
    if (next) {
      throw next
    }
    if (!mockSdk.live) {
      mockSdk.live = true
      mockSdk.onConnected.forEach(cb => cb())
    }
  }),
  onSparkConnected: jest.fn((cb: () => void) => {
    mockSdk.onConnected.add(cb)
    if (mockSdk.live) {
      cb()
    }
    return () => mockSdk.onConnected.delete(cb)
  }),
  onSparkSynced: jest.fn((cb: () => void) => {
    mockSdk.onSynced = cb
    return () => undefined
  }),
  sparkSyncState: jest.fn(() => mockSdk.sync),
  sparkGetFiatRates: jest.fn(async (coins: string[]) => {
    const next = mockSdk.rates.length > 1 ? mockSdk.rates.shift()! : mockSdk.rates[0]
    if (next instanceof Error) {
      throw next
    }
    return next === null ? {} : { [coins[0]]: next }
  }),
  sparkCreateCharge: jest.fn(async () => {
    const next = mockSdk.invoices.shift() ?? 'lnbc78520n1default'
    if (next instanceof Error) {
      throw next
    }
    return next
  }),
  sparkWatchCharges: jest.fn(async (onRecord: (r: ChargeRecord) => void) => {
    mockSdk.onRecord = onRecord
    return () => {
      mockSdk.onRecord = null
    }
  }),
  sparkFindChargeRecords: jest.fn(async () => mockSdk.records),
}))

const spark = jest.requireMock('../src/wallet/spark') as Record<string, jest.Mock>

type Tree = ReactTestRenderer.ReactTestRenderer
const NOW = 1_796_750_000_000
let wall = NOW
let tree: Tree | null = null
let appListeners: ((state: string) => void)[] = []

async function foreground(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    appListeners.slice().forEach(listener => listener('active'))
  })
  await settle()
}

// Only the interval is faked, since the helpers wait on real timeouts.
function fakeInterval(): void {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
}

async function retryTick(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    jest.advanceTimersByTime(30_000)
  })
  await settle()
}

function allText(t: Tree): string[] {
  return t.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

const text = (): string[] => allText(tree!)
const has = (line: string): boolean => text().includes(line)
const labelled = (key: string): ReactTestRenderer.ReactTestInstance =>
  tree!.root.findAllByType(GradientButton).find(node => node.props.label === t(key))!
// The invoice each code on screen carries, read as a scanner does, since the code itself is in capitals.
const qr = (): string[] =>
  tree!.root.findAll(node => (node.type as unknown) === 'QRCode').map(node => node.props.value.toLowerCase())

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
}

async function mount(walletId = 'b1bd'): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<MerchantScreen walletId={walletId} onExit={() => undefined} />)
  })
  await settle()
}

async function keys(...labels: string[]): Promise<void> {
  for (const label of labels) {
    const [key] = tree!.root.findAll(
      node => typeof node.props.onPress === 'function' && node.findAllByType(Text).some(t => t.props.children === label),
    )
    await ReactTestRenderer.act(async () => {
      key.props.onPress()
    })
  }
}

async function press(label: string): Promise<void> {
  const node = tree!.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === label))
  if (!node) {
    throw new Error(`not found: ${label}`)
  }
  const now = () =>
    ReactTestRenderer.act(async () => {
      node.props.onPress()
    })
  await (label === t('merchant.newCharge') ? pastSwapGuard(now) : now())
  await settle()
}

async function hear(record: ChargeRecord): Promise<void> {
  await ReactTestRenderer.act(async () => {
    mockSdk.onRecord!(record)
  })
  await settle()
}

const completed = (invoice: string | null, over: Partial<ChargeRecord> = {}): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice,
  amountSat: 7852,
  paymentHash: '21'.repeat(32),
  madeAt: 1_796_750_100,
  ...over,
})

const t = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values) as string
const SATS_7852 = (): string => t('merchant.approxSats', { amount: formatSats(7852) })

beforeAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  wall = NOW
  jest.spyOn(Date, 'now').mockImplementation(() => wall)
  mockSdk.sync = 'synced'
  mockSdk.rates = [267_445.65339]
  mockSdk.invoices = []
  mockSdk.records = []
  mockSdk.onRecord = null
  mockSdk.live = true
  mockSdk.connects = []
  mockSdk.gate = null
  mockSdk.onConnected.clear()
  mockFrames.length = 0
  appListeners = []
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
    appListeners.push(cb)
    return { remove: () => appListeners.splice(appListeners.indexOf(cb), 1) }
  }) as never)
  await startChargeMode('b1bd', NOW)
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree?.unmount())
  tree = null
  jest.restoreAllMocks()
})

async function chargeTwentyOne(invoice = 'lnbc78520n1shown'): Promise<void> {
  mockSdk.invoices = [invoice]
  await keys('2', '1')
  await press(t('merchant.charge'))
}

describe('typing and charging (I4)', () => {
  test('types in the display currency, shows the sats at the rate, and charges exactly that', async () => {
    await mount()
    await keys('2', '1', ',', '0', '0')
    expect(has('R$ 21,00')).toBe(true)
    expect(has(SATS_7852())).toBe(true)

    mockSdk.invoices = ['lnbc78520n1shown']
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
    expect(qr()).toEqual(['lnbc78520n1shown'])
    expect(tree!.root.findAll(node => (node.type as unknown) === 'QRCode')[0]!.props.value).toBe('LNBC78520N1SHOWN')
    expect(has(t('merchant.waiting'))).toBe(true)
    expect(has(t('merchant.expiresIn', { time: '10:00' }))).toBe(true)
  })

  test('reads the rate again at the press, and the charge keeps the rate it was made at', async () => {
    mockSdk.rates = [267_445.65339, 300_000]
    await mount()
    await chargeTwentyOne()
    expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(2)
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(Math.round((21 / 300_000) * 1e8))
    const read = await readChargeMode()
    expect(read.kind === 'on' && read.record.charges[0].fiat).toEqual({ typed: '21', currency: 'BRL', rate: 300_000 })
  })

  test('with no price the keypad is in sats, says so, and charges the sats typed', async () => {
    mockSdk.rates = [null]
    await mount()
    expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(true)
    mockSdk.invoices = ['lnbc1sats']
    await keys('7', '8', '5', '2')
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
  })

  test('a price missing at the start is asked again, and the keypad turns to the currency from nothing', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null, 300_000]
      await mount()
      expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(true)
      await keys('7', '8')
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(30_000)
      })
      await settle()
      expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(false)
      // Seventy-eight sats are not seventy-eight reais.
      expect(has('R$ 78')).toBe(false)
      expect(has('R$ 0')).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  test('a price lost at the press turns the keypad to sats and charges nothing', async () => {
    mockSdk.rates = [267_445.65339, new Error('offline')]
    await mount()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(true)
    expect(qr()).toEqual([])
  })

  test('a charge that fails says so and keeps the value', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    mockSdk.invoices = [new Error('operators down')]
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(has(t('merchant.createFailed'))).toBe(true)
    expect(has('R$ 21')).toBe(true)
    expect(qr()).toEqual([])
  })

  // A press is dispatched to the handler of the frame on screen, so no frame may pair the digits typed in
  // one unit with the other.
  test('digits typed in sats never show or charge in the currency, not even in the frame the unit changes in', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null, 300_000]
      await mount()
      await keys('7', '8')
      const before = mockFrames.length
      await retryTick()
      expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(false)
      const frames = mockFrames.slice(before).filter(frame => frame.label === t('merchant.charge'))
      expect(frames.length).toBeGreaterThan(0)
      expect(frames.map(frame => frame.disabled)).toEqual(frames.map(() => true))
      for (const frame of frames) {
        await ReactTestRenderer.act(async () => {
          await frame.onPress()
        })
      }
      await settle()
      expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  test('an amount that comes to no sat at the rate cannot be charged', async () => {
    mockSdk.rates = [3_000_000_000]
    await mount()
    await keys('0', ',', '0', '1')
    expect(has('R$ 0,01')).toBe(true)
    expect(fiatToSats(0.01, 3_000_000_000)).toBe(0)
    const charge = (): { disabled: boolean } => mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!
    expect(charge().disabled).toBe(true)
  })

  test('the sats typed are grouped as every sats figure on the screen is', async () => {
    mockSdk.rates = [null]
    await mount()
    await keys('7', '8', '5', '2')
    expect(has(formatSats(7852))).toBe(true)
    expect(has('7.852')).toBe(false)
  })
  test('a code that answers after the limit is dropped: never shown, kept or Paid', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    await keys('2', '1')
    let answer!: (invoice: string) => void
    spark.sparkCreateCharge.mockImplementationOnce(() => new Promise<string>(resolve => (answer = resolve)))
    const [button] = tree!.root.findAll(
      node => node.props.label === t('merchant.charge') && typeof node.props.onPress === 'function',
    )
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'Date'] })
    try {
      await ReactTestRenderer.act(async () => {
        button.props.onPress()
        await jest.advanceTimersByTimeAsync(0)
      })
      expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(20_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(has(t('merchant.createFailed'))).toBe(true)
    await ReactTestRenderer.act(async () => answer('lnbc1late'))
    await settle()
    expect(qr()).toEqual([])
    const read = await readChargeMode()
    expect(read.kind === 'on' && read.record.charges).toEqual([])
    await hear(completed('lnbc1late'))
    expect(has(t('merchant.paid'))).toBe(false)
  })

  test('a connection that lands after the currency reads the rate then', async () => {
    mockSdk.live = false
    let open!: () => void
    mockSdk.gate = new Promise<void>(resolve => {
      open = resolve
    })
    await mount()
    await keys('2', '1')
    expect(spark.sparkGetFiatRates).not.toHaveBeenCalled()
    expect(has(SATS_7852())).toBe(false)
    await ReactTestRenderer.act(async () => open())
    await settle()
    expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(1)
    expect(has(SATS_7852())).toBe(true)
  })
})

// Neither the SDK nor its server refuses an invoice above any amount, so the screen does.
describe('the most a charge takes', () => {
  const CHEAP = 100_000
  const lastCharge = (): { disabled: boolean } =>
    mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!
  const approx = (sats: number): string => t('merchant.approxSats', { amount: formatSats(sats) })

  test('a digit past it is refused at a known rate, and what is left is charged', async () => {
    mockSdk.rates = [CHEAP]
    await mount()
    await keys('9', '9', '9', '9', '9', '9', '9')
    expect(has('R$ 999.999')).toBe(true)
    expect(has(approx(999_999_000))).toBe(true)
    expect(lastCharge().disabled).toBe(false)
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(999_999_000)
  })

  test('an amount typed before the rate keeps its real conversion, and no charge until a digit goes', async () => {
    mockSdk.live = false
    let open!: () => void
    mockSdk.gate = new Promise<void>(resolve => {
      open = resolve
    })
    mockSdk.rates = [CHEAP]
    await mount()
    await keys('9', '9', '9', '9', '9', '9', '9')
    await ReactTestRenderer.act(async () => open())
    await settle()
    const sats = fiatToSats(9_999_999, CHEAP)
    expect(sats).toBeGreaterThan(MAX_CHARGE_SATS)
    expect(has('R$ 9.999.999')).toBe(true)
    expect(has(approx(sats))).toBe(true)
    expect(lastCharge().disabled).toBe(true)

    await ReactTestRenderer.act(async () => {
      tree!.root.findByProps({ accessibilityLabel: t('common.backspace'), accessibilityRole: 'button' }).props.onPress()
    })
    expect(has('R$ 999.999')).toBe(true)
    expect(lastCharge().disabled).toBe(false)
  })

  test('the rate read at the press may put the amount past it: nothing is created and the digits stay', async () => {
    mockSdk.rates = [267_445.65339, CHEAP]
    await mount()
    await keys('2', '1', '0', '0', '0', '0', '0')
    expect(lastCharge().disabled).toBe(false)
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect(qr()).toEqual([])
    expect(has('R$ 2.100.000')).toBe(true)
    expect(has(approx(fiatToSats(2_100_000, CHEAP)))).toBe(true)
    expect(has(t('merchant.createFailed'))).toBe(false)
    expect(lastCharge().disabled).toBe(true)
  })
})

// The connection is tried at the start; one that failed is tried again, one at a time, before a code is
// made, on a return to the foreground and on the retry tick.
describe('a connection that failed at the start', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockSdk.live = false
    mockSdk.connects = [new Error('offline')]
  })

  test('Charge connects again before it makes the code', async () => {
    await mount()
    expect(spark.connectActiveSpark).toHaveBeenCalledTimes(1)
    expect(spark.sparkGetFiatRates).not.toHaveBeenCalled()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(spark.connectActiveSpark).toHaveBeenCalledTimes(2)
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
    expect(jest.mocked(spark.connectActiveSpark).mock.invocationCallOrder[1]).toBeLessThan(
      jest.mocked(spark.sparkCreateCharge).mock.invocationCallOrder[0],
    )
    expect(qr()).toEqual(['lnbc78520n1default'])
  })

  test('Charge says it failed when the connect fails again, and keeps the value', async () => {
    mockSdk.connects = [new Error('offline'), new Error('still offline')]
    await mount()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect(has(t('merchant.createFailed'))).toBe(true)
    expect(has('R$ 21')).toBe(true)
  })

  test('a return to the foreground connects again, and never while a connect is under way', async () => {
    await mount()
    let open!: () => void
    mockSdk.gate = new Promise<void>(resolve => {
      open = resolve
    })
    await foreground()
    expect(spark.connectActiveSpark).toHaveBeenCalledTimes(2)
    await foreground()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(spark.connectActiveSpark).toHaveBeenCalledTimes(2)
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => open())
    await settle()
    expect(spark.connectActiveSpark).toHaveBeenCalledTimes(2)
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
    expect(qr()).toEqual(['lnbc78520n1default'])
  })

  test('the retry tick connects again, and the rate it then reads leaves the skeleton', async () => {
    fakeInterval()
    try {
      await mount()
      await retryTick()
      expect(spark.connectActiveSpark).toHaveBeenCalledTimes(2)
      await keys('2', '1')
      expect(has(SATS_7852())).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('the retry tick', () => {
  test('reads a known rate no more', async () => {
    fakeInterval()
    try {
      await mount()
      expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(1)
      await retryTick()
      await retryTick()
      expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(1)
      expect(spark.connectActiveSpark).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  test('stops with the screen', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null]
      await mount()
      await retryTick()
      expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(2)
      await ReactTestRenderer.act(async () => tree?.unmount())
      tree = null
      await retryTick()
      expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(2)
      expect(spark.connectActiveSpark).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('Paid (I3)', () => {
  test('only for a completed receive of the charge’s own invoice', async () => {
    await mount()
    await chargeTwentyOne()

    await hear(completed('lnbc78520n1shown', { completed: false }))
    await hear(completed('lnbc78520n1other'))
    // A Spark transfer of the same amount names no invoice.
    await hear(completed(null))
    await hear(completed('lnbc78520n1shown', { direction: 'send' }))
    expect(has(t('merchant.paid'))).toBe(false)
    expect(qr()).toEqual(['lnbc78520n1shown'])

    await hear(completed('LNBC78520N1SHOWN'))
    expect(has(t('merchant.paid'))).toBe(true)
    expect(has(t('merchant.received'))).toBe(true)
    expect(has('R$ 21,00')).toBe(true)
    expect(qr()).toEqual([])
    // A restart never shows it again.
    const read = await readChargeMode()
    expect(read.kind === 'on' && read.record.charges).toEqual([])
  })

  test('the history read after a Synced finds it too', async () => {
    await mount()
    await chargeTwentyOne()
    mockSdk.records = [completed('lnbc78520n1other'), completed('lnbc78520n1shown')]
    await ReactTestRenderer.act(async () => mockSdk.onSynced!())
    await settle()
    expect(has(t('merchant.paid'))).toBe(true)
    expect(spark.sparkFindChargeRecords).toHaveBeenCalledWith(Math.floor(NOW / 1000))
  })

  test('a payment of a code no longer on screen never takes it, the keypad or another code', async () => {
    await mount()
    await chargeTwentyOne('lnbc1first')
    await press(t('common.cancel'))
    await hear(completed('lnbc1first'))
    expect(has(t('merchant.paid'))).toBe(false)
    expect(has(t('merchant.charge'))).toBe(true)

    await chargeTwentyOne('lnbc1second')
    await press(t('common.cancel'))
    await chargeTwentyOne('lnbc1third')
    await hear(completed('lnbc1second'))
    expect(has(t('merchant.paid'))).toBe(false)
    expect(qr()).toEqual(['lnbc1third'])

    await hear(completed('lnbc1third'))
    expect(has(t('merchant.paid'))).toBe(true)
  })

  test('Received says what the payment brought, which a payment over the amount makes more', async () => {
    await mount()
    await chargeTwentyOne()
    await hear(completed('lnbc78520n1shown', { amountSat: 7900 }))
    expect(has(t('merchant.paid'))).toBe(true)
    expect(has(t('merchant.sats', { amount: formatSats(7900) }))).toBe(true)
    expect(has(t('merchant.sats', { amount: formatSats(7852) }))).toBe(false)
  })

  test('New charge starts from nothing', async () => {
    await mount()
    await chargeTwentyOne()
    await hear(completed('lnbc78520n1shown'))
    await press(t('merchant.newCharge'))
    expect(has('R$ 0')).toBe(true)
  })

  // New charge stands where Cancel stood, so a payment that lands under a finger on its way to Cancel
  // puts New charge there.
  test('a press as Paid comes up leaves Paid on screen, and one past the half second starts a charge', async () => {
    await mount()
    await chargeTwentyOne()
    await hear(completed('lnbc78520n1shown'))
    const pressNow = () => ReactTestRenderer.act(async () => labelled('merchant.newCharge').props.onPress())
    await pressNow()
    expect(has(t('merchant.paid'))).toBe(true)
    await pastSwapGuard(pressNow)
    expect(has(t('merchant.paid'))).toBe(false)
    expect(has('R$ 0')).toBe(true)
  })

  // A press fires as the finger lifts, so timing the press alone lets a slow one through.
  test('a touch meant for one step never reaches the button the next one put there', async () => {
    await mount()
    await pastSwapGuard(() => expect(touchReaches(labelled('merchant.charge'))).toBe(true))
    await chargeTwentyOne()
    expect(touchReaches(labelled('common.cancel'))).toBe(false)
    await pastSwapGuard(() => expect(touchReaches(labelled('common.cancel'))).toBe(true))
    // A second tap on Cancel would make another code for the same amount.
    await press(t('common.cancel'))
    expect(touchReaches(labelled('merchant.charge'))).toBe(false)
    mockSdk.invoices = ['lnbc78520n1again']
    await press(t('merchant.charge'))
    await hear(completed('lnbc78520n1again'))
    expect(touchReaches(labelled('merchant.newCharge'))).toBe(false)
    await pastSwapGuard(() => expect(touchReaches(labelled('merchant.newCharge'))).toBe(true))
  })

  test('a Cancel that runs after the payment is heard and before Paid is drawn leaves Paid', async () => {
    await mount()
    await chargeTwentyOne()
    const cancel = labelled('common.cancel').props.onPress
    await ReactTestRenderer.act(async () => {
      mockSdk.onRecord!(completed('lnbc78520n1shown'))
      cancel()
    })
    await settle()
    expect(has(t('merchant.paid'))).toBe(true)
  })
})

// A receipt speaks of a payment, so only Paid offers one, with the owner's switch on all along.
test('no receipt button stands in any state but Paid', async () => {
  const RECEIPT_BUTTONS = [
    'merchant.printReceipt',
    'receipt.printAgain',
    'merchant.sendReceipt',
    'merchant.sendPhoto',
    'merchant.sendPdf',
  ]
  const send = (): boolean => RECEIPT_BUTTONS.some(key => has(t(key)))
  await saveReceiptPrefs('b1bd', { phoneScreens: true })
  const shown = newCharge('lnbc78520n1shown', 7852, null, NOW)
  await noteCharge('b1bd', shown, NOW)
  let history!: (records: ChargeRecord[]) => void
  spark.sparkFindChargeRecords.mockImplementationOnce(() => new Promise(resolve => (history = resolve)))
  await mount()
  expect(qr()).toEqual([])
  expect(send()).toBe(false)
  await ReactTestRenderer.act(async () => history([]))
  await settle()
  expect(qr()).toEqual(['lnbc78520n1shown'])
  expect(send()).toBe(false)
  await foreground()
  expect(send()).toBe(false)
  await press(t('common.cancel'))
  expect(has(t('merchant.charge'))).toBe(true)
  expect(send()).toBe(false)

  await keys('2', '1')
  let answer!: (invoice: string) => void
  spark.sparkCreateCharge.mockImplementationOnce(() => new Promise<string>(resolve => (answer = resolve)))
  await press(t('merchant.charge'))
  expect(send()).toBe(false)
  await ReactTestRenderer.act(async () => answer('lnbc78520n1next'))
  await settle()
  wall = NOW + CHARGE_EXPIRY_SECS * 1000
  await ReactTestRenderer.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 1100))
  })
  expect(has(t('merchant.expired'))).toBe(true)
  expect(send()).toBe(false)

  await hear(completed('lnbc78520n1next'))
  expect(has(t('merchant.paid'))).toBe(true)
  expect(send()).toBe(true)
  // The next sale, with the phone last read as held by nothing.
  await press(t('merchant.newCharge'))
  expect(send()).toBe(false)
  await chargeTwentyOne('lnbc78520n1after')
  expect(qr()).toEqual(['lnbc78520n1after'])
  expect(send()).toBe(false)
})

describe('time and the connection (I7)', () => {
  async function tick(): Promise<void> {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 1100))
    })
  }

  test('offline the code says a payment shows once the connection is back, never that it is unpaid', async () => {
    await mount()
    await chargeTwentyOne()
    expect(has(t('merchant.offline'))).toBe(false)
    mockSdk.sync = 'stale'
    await tick()
    expect(has(t('merchant.offline'))).toBe(true)
    expect(qr()).toEqual(['lnbc78520n1shown'])
  })

  test('an expired code says so, offers a new one, and a late payment of it still shows Paid', async () => {
    await mount()
    await chargeTwentyOne()
    wall = NOW + CHARGE_EXPIRY_SECS * 1000
    mockSdk.sync = 'stale'
    await tick()
    expect(has(t('merchant.expired'))).toBe(true)
    expect(has(t('merchant.offline'))).toBe(true)
    expect(qr()).toEqual([])

    await hear(completed('lnbc78520n1shown'))
    expect(has(t('merchant.paid'))).toBe(true)
  })

  test('New code charges the same amount again at a fresh rate', async () => {
    await mount()
    await chargeTwentyOne()
    wall = NOW + CHARGE_EXPIRY_SECS * 1000
    await tick()
    mockSdk.invoices = ['lnbc1again']
    await press(t('merchant.again'))
    expect(spark.sparkCreateCharge).toHaveBeenLastCalledWith(7852)
    expect(qr()).toEqual(['lnbc1again'])

    // The code it replaced is no longer on screen, so its late payment leaves the new one up.
    await hear(completed('lnbc78520n1shown'))
    expect(has(t('merchant.paid'))).toBe(false)
    expect(qr()).toEqual(['lnbc1again'])
  })

  // A fall in the rate can lift the same amount over what one charge may ask for, and the keypad then
  // has to hold that amount for the person to change it.
  test('New code that no longer fits one charge brings the keypad back with its amount', async () => {
    // A code kept from before a restart, so the keypad itself never had this amount typed on it.
    await noteCharge('b1bd', newCharge('lnbc1kept', 785_206_120, { typed: '2100000', currency: 'BRL', rate: 267_445.65339 }, NOW), NOW)
    mockSdk.rates = [100_000]
    await mount()
    expect(qr()).toEqual(['lnbc1kept'])
    wall = NOW + CHARGE_EXPIRY_SECS * 1000
    await tick()
    await press(t('merchant.again'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect(qr()).toEqual([])
    expect(has('R$\u00a02.100.000')).toBe(true)
    expect(has(t('merchant.createFailed'))).toBe(false)
  })
}, )

describe('a restart in the middle of a sale', () => {
  test('shows the open code again', async () => {
    await noteCharge('b1bd', newCharge('lnbc1kept', 7852, { typed: '21', currency: 'BRL', rate: 267_445.65339 }, NOW), NOW)
    wall = NOW + 60_000
    await mount()
    expect(qr()).toEqual(['lnbc1kept'])
  })

  test('shows Paid for a code paid while the app was closed', async () => {
    await noteCharge('b1bd', newCharge('lnbc1kept', 7852, null, NOW), NOW)
    mockSdk.records = [completed('lnbc1kept')]
    await mount()
    expect(has(t('merchant.paid'))).toBe(true)
    expect(qr()).toEqual([])
  })

  test('a code cancelled before the restart is not drawn again, nor Paid for it', async () => {
    await mount()
    await chargeTwentyOne('lnbc1cancelled')
    await press(t('common.cancel'))
    await settle()
    await ReactTestRenderer.act(async () => tree?.unmount())
    await mount()
    expect(qr()).toEqual([])
    expect(has(t('merchant.charge'))).toBe(true)
    await hear(completed('lnbc1cancelled'))
    expect(has(t('merchant.paid'))).toBe(false)
  })

  test('an expired code is not drawn again, nor Paid for it once the keypad is up', async () => {
    await noteCharge('b1bd', newCharge('lnbc1old', 7852, null, NOW), NOW)
    wall = NOW + CHARGE_EXPIRY_SECS * 1000 + 1
    await mount()
    expect(qr()).toEqual([])
    await hear(completed('lnbc1old'))
    expect(has(t('merchant.paid'))).toBe(false)
  })
})

// A word that fits at no size above the default goes under it, as the title of any other screen does.
// Thai is written without spaces and wraps where the system finds its words, so a break there is not
// one inside a word.
test('its heading never breaks inside a word', async () => {
  await mount()
  const heading = tree!.root.findByProps({ role: 'titleStrong', accessibilityRole: 'header' })
  expect(heading.props.wholeWords).toBe(true)
  expect(heading.props.leastScale).toBe(textScale.wordLeast)
  expect(heading.props.unspacedWraps).toBe(true)
})

test('its header wraps, so Exit drops under a title that needs the whole width', async () => {
  await mount()
  const row = tree!.root
    .findAllByType(View)
    .filter(n => n.findAllByProps({ role: 'titleStrong', accessibilityRole: 'header' }).length > 0)
    .map(n => ({ node: n, style: StyleSheet.flatten(n.props.style) }))
    .filter(({ style }) => style?.flexDirection === 'row')
    .pop()!
  expect(row.node.findAllByType(Text).some(n => n.props.children === t('merchant.exit'))).toBe(true)
  expect(row.style.flexWrap).toBe('wrap')
})

// Its target is wider than a short word, and at the start of it the word would end short of the margin.
test('Exit ends at the margin, beside its title and under it', async () => {
  await mount()
  const [exit] = tree!.root.findAll(
    n =>
      typeof n.type === 'string' &&
      n.props.accessibilityRole === 'button' &&
      n.findAllByType(Text).some(child => child.props.children === t('merchant.exit')),
  )
  expect(StyleSheet.flatten(exit.props.style)).toMatchObject({ alignItems: 'flex-end', marginStart: 'auto' })
})

// Jest measures nothing, so what follows reads the styles that decide each height and does the sum the
// layout engine does with them.
describe('the keypad, the amount and the button at any text size', () => {
  type Node = ReactTestRenderer.ReactTestInstance
  type Window = { width: number; height: number; fontScale: number; top: number; bottom: number }
  const LARGEST = 3.571
  const TALL: Window = { width: 402, height: 874, fontScale: LARGEST, top: 62, bottom: 34 }
  const SHORT: Window = { width: 375, height: 667, fontScale: LARGEST, top: 20, bottom: 0 }
  const start = Dimensions.get('window')

  const flat = (node: Node): Record<string, number> => StyleSheet.flatten(node.props.style) as Record<string, number>

  async function mountAt(window: Window): Promise<void> {
    const size = { ...start, width: window.width, height: window.height, fontScale: window.fontScale }
    await ReactTestRenderer.act(async () => {
      Dimensions.set({ window: size, screen: size })
      tree = ReactTestRenderer.create(
        <FontScaleProvider>
          <MerchantScreen walletId="b1bd" onExit={() => undefined} />
        </FontScaleProvider>,
      )
    })
    await settle()
  }

  afterEach(async () => {
    await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
  })

  const area = (): Node => tree!.root.find(n => n.type === ScrollView && n.props.testID === 'charge-figures')
  const pad = (): Node =>
    tree!.root
      .findByType(AmountKeypad)
      .findAllByType(View)
      .find(n => n.props.accessibilityState !== undefined)!
  const rows = (): Node[] => pad().findAllByType(View).filter(n => flat(n)?.flexDirection === ('row' as never))
  const body = (): Node => {
    let node = area().parent!
    while (node.type !== View) {
      node = node.parent!
    }
    return node
  }

  // A charge still being made, and the call that answers it.
  function holdCharge(): () => Promise<void> {
    let resolve!: (invoice: string) => void
    spark.sparkCreateCharge.mockImplementationOnce(() => new Promise<string>(done => (resolve = done)))
    return async () => {
      resolve('lnbc78520n1held')
      await settle()
    }
  }

  async function fail(): Promise<void> {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockSdk.invoices = [new Error('operators down')]
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(has(t('merchant.createFailed'))).toBe(true)
  }

  // The area above the keypad and the keypad, out of the height between the header and the footer. The
  // keypad gives first, down to its floor, and the area the rest.
  const shares = (space_: number) => {
    const gap = flat(body()).gap
    const full = rows().reduce((sum, row) => sum + flat(row).flexBasis, 0) + 3 * flat(pad()).gap
    const basis = flat(area()).flexBasis
    const short = Math.max(0, basis + gap + full - space_)
    const keypad = Math.max(flat(pad()).minHeight, full - short)
    return { area: space_ - gap - keypad, gap, key: (keypad - 3 * flat(pad()).gap) / 4, keypad }
  }

  // A line of type with no line height of its own takes 1.193 of its size on iOS.
  const line = (size: number, scale: number): number => size * 1.193 * scale
  const between = (window: Window): number => {
    const header = line(font.size.xxl, textScale.aboveKeypadMax) + font.leading.sm * window.fontScale
    const footer = 2 * space.xl + 28 + line(font.size.base, window.fontScale)
    return window.height - window.top - window.bottom - header - footer
  }

  test('the keys give up height together and never under the touch floor, keeping their width and shape', async () => {
    for (const window of [{ ...TALL, fontScale: 1 }, TALL]) {
      await mountAt(window)
      expect(rows()).toHaveLength(4)
      for (const row of rows()) {
        expect(flat(row)).toMatchObject({ flexBasis: 72, flexShrink: 1, minHeight: touch.min, gap: space.md })
        expect(row.findAllByType(PadKey)).toHaveLength(3)
      }
      expect(flat(pad())).toMatchObject({
        flexShrink: 1,
        minHeight: 4 * touch.min + 3 * space.md,
        width: 3 * 72 + 2 * space.md,
        direction: 'ltr',
      })
      for (const key of tree!.root.findAllByType(PadKey)) {
        const face = key.findAllByType(View).find(n => flat(n)?.overflow === ('hidden' as never))!
        expect(flat(face)).toMatchObject({ width: 72, flex: 1, borderRadius: radius.full })
        expect(flat(face).height).toBeUndefined()
      }
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
  })

  test('on 402 by 874 at the largest size the twelve keys end at the button, with the figures whole above them', async () => {
    await mountAt(TALL)
    const room = between(TALL)
    const { area: above, gap, key, keypad } = shares(room)
    expect(room).toBeCloseTo(505.2, 0)
    expect(key).toBeCloseTo(59.5, 0)
    expect(above + gap + keypad).toBeCloseTo(room)
    expect(above).toBeCloseTo(flat(area()).flexBasis)
  })

  test('on 375 by 667 at the largest size the keys keep 44 and the amount is whole above them', async () => {
    await mountAt(SHORT)
    const room = between(SHORT)
    const { area: above, gap, key, keypad } = shares(room)
    expect(room).toBeCloseTo(374.1, 0)
    expect(key).toBe(touch.min)
    expect(above + gap + keypad).toBeCloseTo(room)
    const box = flat(area().findAllByType(View).find(n => flat(n)?.height === 96)!)
    const top = StyleSheet.flatten(area().props.contentContainerStyle).paddingTop as number
    expect(top + box.height).toBeLessThan(above)
  })

  test('at the default size a short window takes from the keys, then from the figures, never from the button', async () => {
    await mountAt({ ...SHORT, fontScale: 1 })
    expect(flat(area()).flexGrow).toBe(0)
    expect(flat(area()).flexBasis).toBeUndefined()
    expect(flat(area()).flexShrink).toBeGreaterThan(0)
    expect(flat(area()).flexShrink).toBeLessThan(0.001)
    expect(flat(body())).toMatchObject({ paddingTop: space.xl, justifyContent: 'space-around', gap: space.xxl })
    expect(StyleSheet.flatten(area().props.contentContainerStyle)).toMatchObject({
      paddingTop: space.xl,
      paddingBottom: space.xxl,
      gap: space.sm,
    })
  })

  test('at the largest size nothing above the keypad decides how tall a key is', async () => {
    await mountAt(TALL)
    const height = flat(area()).flexBasis
    expect(height).toBeCloseTo(space.xl + 96 + space.sm + font.leading.sm * LARGEST)
    const same = (): void => {
      expect(flat(area())).toMatchObject({ flexBasis: height, flexGrow: 1 })
      expect(flat(area()).flexShrink).toBeLessThan(0.001)
      expect(flat(body())).toMatchObject({ paddingTop: 0, gap: space.xxl })
    }
    same()
    await keys('1', '2', '3', '4', '5', '6', '7')
    same()
    await fail()
    same()
    await ReactTestRenderer.act(async () => tree?.unmount())
    mockSdk.rates = [null]
    await mountAt(TALL)
    expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(true)
    same()
  })

  test('the figure stops growing at twice its size and keeps one box, in a currency and in sats', async () => {
    await mountAt(TALL)
    const box = (): Node => area().findAllByType(View).find(n => flat(n)?.height === font.leading.display * 2)!
    const capped = (): boolean =>
      box()
        .findAllByType(Text)
        .some(n => n.props.numberOfLines === 1 && n.props.adjustsFontSizeToFit && n.props.maxFontSizeMultiplier === 2)
    expect(textScale.aboveKeypadMax).toBe(2)
    expect(capped()).toBe(true)
    await keys('1', '2', '3', '4', '5', '6', '7')
    expect(capped()).toBe(true)
    await ReactTestRenderer.act(async () => tree?.unmount())
    mockSdk.rates = [null]
    await mountAt(TALL)
    expect(capped()).toBe(true)
  })

  test('while a code is made, its placeholder stands where the keypad was', async () => {
    await mountAt(TALL)
    const answer = holdCharge()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(tree!.root.findAllByType(AmountKeypad)).toHaveLength(0)
    const placeholder = tree!.root.findAllByType(Skeleton).pop()!
    expect(StyleSheet.flatten(placeholder.props.style)).toMatchObject({
      flexBasis: 4 * 72 + 3 * space.md,
      flexShrink: 1,
      minHeight: 4 * touch.min + 3 * space.md,
    })
    await answer()
  })

  describe('a sentence that runs past the figures area', () => {
    const scroller = () => area().instance as { flashScrollIndicators: jest.Mock }
    const grow = (content: number): Promise<void> =>
      ReactTestRenderer.act(async () => {
        area().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 354, height: 199 } } })
        area().props.onContentSizeChange(354, content)
      })

    test('flashes the indicator once at the largest size, so the cut line shows that it scrolls', async () => {
      mockSdk.rates = [null]
      await mountAt(TALL)
      scroller().flashScrollIndicators.mockClear()
      await grow(340)
      expect(has(t('merchant.noRate', { currency: 'BRL' }))).toBe(true)
      expect(scroller().flashScrollIndicators).toHaveBeenCalledTimes(1)
      await grow(340)
      expect(scroller().flashScrollIndicators).toHaveBeenCalledTimes(1)
    })

    test('flashes nothing while the content fits, or at a size that is not the largest', async () => {
      await mountAt(TALL)
      scroller().flashScrollIndicators.mockClear()
      await grow(150)
      expect(scroller().flashScrollIndicators).not.toHaveBeenCalled()
      await ReactTestRenderer.act(async () => tree!.unmount())
      await mountAt({ ...TALL, fontScale: 1 })
      scroller().flashScrollIndicators.mockClear()
      await grow(340)
      expect(scroller().flashScrollIndicators).not.toHaveBeenCalled()
    })
  })

  describe('a charge that failed', () => {
    const noticeBox = (): Node | undefined =>
      area().findAllByType(View).find(n => n.props.onLayout !== undefined && n.findAllByType(Text).length > 0)
    const layout = (node: Node, y: number, height: number): Promise<void> =>
      ReactTestRenderer.act(async () => node.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 354, height } } }))
    const scroller = () => area().instance as { scrollTo: jest.Mock; flashScrollIndicators: jest.Mock }

    test('at the largest size it is told under the figures, scrolled to its top, and the next key brings the amount back', async () => {
      await mountAt(TALL)
      await layout(area(), 0, 199)
      await fail()
      expect(tree!.root.findAllByType(FooterAnswer)).toHaveLength(0)
      const { scrollTo, flashScrollIndicators } = scroller()
      scrollTo.mockClear()
      flashScrollIndicators.mockClear()
      await layout(noticeBox()!, 215, 246)
      expect(scrollTo).toHaveBeenCalledTimes(1)
      expect(scrollTo).toHaveBeenCalledWith({ y: 215, animated: false })
      expect(flashScrollIndicators).toHaveBeenCalledTimes(1)
      scrollTo.mockClear()
      await keys('5')
      expect(has(t('merchant.createFailed'))).toBe(false)
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
    })

    test('a notice shorter than the area stops at the end of it, never past', async () => {
      await mountAt(TALL)
      await layout(area(), 0, 199)
      await fail()
      scroller().scrollTo.mockClear()
      await layout(noticeBox()!, 215, 100)
      expect(scroller().scrollTo).toHaveBeenCalledWith({ y: 116, animated: false })
    })

    test('on Android the bar stays drawn, so nothing flashes', async () => {
      const os = Platform.OS
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' })
      try {
        await mountAt(TALL)
        await fail()
        scroller().flashScrollIndicators.mockClear()
        await layout(noticeBox()!, 215, 246)
        expect(area().props.persistentScrollbar).toBe(true)
        expect(scroller().flashScrollIndicators).not.toHaveBeenCalled()
      } finally {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: os })
      }
    })

    test('pressing the button again takes the notice and brings the amount back too', async () => {
      await mountAt(TALL)
      await fail()
      scroller().scrollTo.mockClear()
      const answer = holdCharge()
      await press(t('merchant.charge'))
      expect(noticeBox()).toBeUndefined()
      expect(scroller().scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
      await answer()
    })

    test('any key brings the amount back into view', async () => {
      await mountAt(SHORT)
      scroller().scrollTo.mockClear()
      for (const label of ['2', '1', '0']) {
        await keys(label)
        expect(scroller().scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
      }
      expect(scroller().scrollTo).toHaveBeenCalledTimes(3)
    })

    test('at the default size it stays in the footer, over the button', async () => {
      await mountAt({ ...TALL, fontScale: 1 })
      await fail()
      const answer = tree!.root.findByType(FooterAnswer)
      expect(answer.findAllByType(Text).some(n => n.props.children === t('merchant.createFailed'))).toBe(true)
      expect(noticeBox()).toBeUndefined()
    })

    test('a screen reader hears it once at either size', async () => {
      for (const fontScale of [1, LARGEST]) {
        await mountAt({ ...TALL, fontScale })
        const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
        await fail()
        expect(said.mock.calls).toEqual([[t('merchant.createFailed')]])
        said.mockRestore()
        await ReactTestRenderer.act(async () => tree?.unmount())
      }
    })
  })

  test('the button keeps its label on one line only where a second one would take the amount from a short window', async () => {
    const chargeButton = (): Node => tree!.root.findAllByType(GradientButton).find(n => n.props.label === t('merchant.charge'))!
    await mountAt(SHORT)
    expect(chargeButton().props.singleLine).toBe(true)
    await ReactTestRenderer.act(async () => tree?.unmount())
    await mountAt({ ...SHORT, fontScale: 1 })
    expect(chargeButton().props.singleLine).toBe(false)
  })

  // The stage's header, so its two ends keep to the window's usable edges, whatever the content is held to.
  test('the title and Exit clear each side inset by its own value, and stay at the edges of a wide window', async () => {
    const header = (): Record<string, unknown> =>
      tree!.root
        .findAllByType(View)
        .filter(n => n.findAllByProps({ role: 'titleStrong', accessibilityRole: 'header' }).length > 0)
        .map(flat)
        .filter(style => style?.paddingHorizontal === space.xl && style?.minHeight === touch.min)
        .pop()!
    await mountAt({ ...TALL, width: 390, fontScale: 1 })
    expect(header().paddingStart).toBeUndefined()
    await ReactTestRenderer.act(async () => tree?.unmount())

    const insets = jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 10, right: 62 })
    try {
      for (const width of [466, 1024]) {
        await mountAt({ ...TALL, width, fontScale: 1 })
        expect(header()).toMatchObject({ paddingStart: 10 + space.xl, paddingEnd: 62 + space.xl })
        await ReactTestRenderer.act(async () => tree?.unmount())
      }
    } finally {
      insets.mockRestore()
    }
  })

  test('at the largest size the title keeps one capped line and Exit drops under it at its whole size', async () => {
    await mountAt(TALL)
    const title = tree!.root.findByProps({ role: 'titleStrong', accessibilityRole: 'header' })
    expect(title.props).toMatchObject({ lines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: textScale.aboveKeypadMax })
    expect(title.props.wholeWords).toBeUndefined()
    const row = tree!.root
      .findAllByType(View)
      .filter(n => n.findAllByProps({ role: 'titleStrong', accessibilityRole: 'header' }).length > 0)
      .map(flat)
      .filter(style => style?.paddingHorizontal === space.xl)
      .pop()!
    expect(row).toMatchObject({ flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start' })
    const exit = tree!.root.findAllByType(Text).find(n => n.props.children === t('merchant.exit'))!
    expect(exit.props.maxFontSizeMultiplier).toBeUndefined()
    expect(exit.props.numberOfLines).toBeUndefined()
  })
})

// Every line any state draws is the mode's own or a figure, so nothing of the wallet can show.
test('draws nothing of the wallet in any state (I5)', async () => {
  const own = new Set(
    Object.values(i18n.getResourceBundle('pt-BR', 'translation').merchant as Record<string, string>).concat([
      t('common.cancel'),
      t('common.sats'),
    ]),
  )
  const figure = /^[R$ \d.,≈ sats:]+$/
  const check = (): void => {
    const stray = text().filter(
      line => !own.has(line) && !figure.test(line) && ![...own].some(o => o.includes('{{') && sameShape(o, line)),
    )
    expect(stray).toEqual([])
  }
  const sameShape = (template: string, line: string): boolean =>
    new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\{\w+\}\}/g, '.+')}$`).test(line)

  await mount()
  check()
  await chargeTwentyOne()
  check()
  mockSdk.sync = 'stale'
  wall = NOW + CHARGE_EXPIRY_SECS * 1000
  await ReactTestRenderer.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 1100))
  })
  check()
  await hear(completed('lnbc78520n1shown'))
  check()
})
