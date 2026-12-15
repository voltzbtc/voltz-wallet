import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, StyleSheet, Text, View } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { formatSats } from '../src/wallet/amount'
import { readChargeMode, startChargeMode, noteCharge } from '../src/wallet/merchantMode'
import { CHARGE_EXPIRY_SECS, MAX_CHARGE_SATS, newCharge, type ChargeRecord } from '../src/wallet/merchant'
import { fiatToSats } from '../src/wallet/fiat'
import { textScale } from '../src/theme'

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
const qr = (): string[] => tree!.root.findAll(node => (node.type as unknown) === 'QRCode').map(node => node.props.value)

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
  await ReactTestRenderer.act(async () => {
    node.props.onPress()
  })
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
