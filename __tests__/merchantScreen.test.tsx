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
import { entryFigures } from './support/entryFigure'
import { font, palettes, qrFrame, radius, space, textScale, touch } from '../src/theme'
import { FontScaleProvider } from '../src/components/Text'
import { FooterAnswer } from '../src/components/Screen'
import { HeaderTitle } from '../src/components/HeaderTitle'
import { GradientButton } from '../src/components/GradientButton'
import { AmountKeypad } from '../src/components/AmountKeypad'
import { Card } from '../src/components/Card'
import { EntryFigure } from '../src/components/EntryFigure'
import { RECEIVE_QR_SIZE } from '../src/components/receiveStyles'
import { SegmentedControl } from '../src/components/SegmentedControl'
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
// The amount on screen as it reads, with its currency or its unit.
const figure = (): string => {
  const [drawn, ...more] = entryFigures(tree!.root)
  expect(more).toEqual([])
  return drawn!
}
const drew = (amount: string): boolean => figure() === amount.replace(' ', '\u00a0')
const segments = (): string[] => {
  const control = tree!.root.findAllByType(SegmentedControl)[0]
  return control ? control.props.options.map((option: { label: string }) => option.label) : []
}
const picked = (): string => tree!.root.findByType(SegmentedControl).props.value
const MISSING = (): string => t('merchant.noRate', { currency: 'BRL' })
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
  await ([t('merchant.newCharge'), t('merchant.charge'), t('merchant.again')].includes(label) ? pastSwapGuard(now) : now())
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
  preimage: null,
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

// Charges what is typed, with the invoice it gets.
async function chargeWith(invoice: string): Promise<void> {
  mockSdk.invoices = [invoice]
  await press(t('merchant.charge'))
}

// The wall was moved, and the screen reads it once a second.
async function secondPasses(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 1100))
  })
}

async function chargeTwentyOne(invoice = 'lnbc78520n1shown'): Promise<void> {
  mockSdk.invoices = [invoice]
  await keys('2', '1')
  await press(t('merchant.charge'))
}

describe('typing and charging (I4)', () => {
  test('types in the display currency, shows the sats at the rate, and charges exactly that', async () => {
    await mount()
    await keys('2', '1', ',', '0', '0')
    expect(drew('R$ 21,00')).toBe(true)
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
      expect(has(MISSING())).toBe(true)
      expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC'], 'sats', '0\u00a0sats'])
      await retryTick()
      expect(has(MISSING())).toBe(false)
      expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC', 'R$'], 'fiat', 'R$\u00a00'])
    } finally {
      jest.useRealTimers()
    }
  })

  // The mode stays open for a day, and a pick converts by the price the screen holds.
  describe('the age of a price', () => {
    const later = async (ms: number, tick: () => Promise<void>): Promise<void> => {
      wall += ms
      await tick()
    }
    const APPROX = (amount: string): string => t('receive.approxFiat', { amount })

    test('a known price is read again each minute, and the line under sats follows it', async () => {
      fakeInterval()
      try {
        mockSdk.rates = [600_000, 570_000]
        await mount()
        await press(t('common.sats'))
        await keys('1', '0', '0', '0', '0', '0')
        expect(has(APPROX('R$\u00a0600,00'))).toBe(true)
        await later(30_000, retryTick)
        expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(1)
        await later(30_000, retryTick)
        expect(spark.sparkGetFiatRates).toHaveBeenCalledTimes(2)
        expect(has(APPROX('R$\u00a0570,00'))).toBe(true)
        expect(figure()).toBe('100\u00a0000\u00a0sats')
      } finally {
        jest.useRealTimers()
      }
    })

    test('back after a day, a pick converts by the price of now and the charge is worth what was typed', async () => {
      mockSdk.rates = [600_000, 570_000]
      await mount()
      wall += 36_000_000
      await foreground()
      await keys('1', '0', '0')
      await press(t('common.sats'))
      const sats = fiatToSats(100, 570_000)
      expect(figure()).toBe(`${formatSats(sats)}\u00a0sats`)
      await press(t('merchant.charge'))
      expect(spark.sparkCreateCharge).toHaveBeenLastCalledWith(sats)
    })

    test('while the read after a day is out nothing is converted or stated, and the currency stays selected', async () => {
      mockSdk.rates = [600_000]
      await mount()
      await keys('1', '0', '0')
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 600_000)) }))).toBe(true)
      let answer: (rates: Record<string, number>) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
      wall += 36_000_000
      await foreground()
      expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC', 'R$'], 'fiat', 'R$\u00a0100'])
      expect(text().filter(line => line.includes('≈'))).toEqual([])
      expect(has(MISSING())).toBe(false)
      expect(tree!.root.findByProps({ testID: 'charge-line' }).findAllByType(Skeleton)).toHaveLength(1)
      await ReactTestRenderer.act(async () => answer({ BRL: 570_000 }))
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 570_000)) }))).toBe(true)
    })

    test('reads that fail keep a price for its three minutes and no longer', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'Date'] })
      const pass = (ms: number) =>
        ReactTestRenderer.act(async () => {
          wall += ms
          await jest.advanceTimersByTimeAsync(ms)
        })
      try {
        mockSdk.rates = [600_000, new Error('offline')]
        await ReactTestRenderer.act(async () => {
          tree = ReactTestRenderer.create(<MerchantScreen walletId="b1bd" onExit={() => undefined} />)
          await jest.advanceTimersByTimeAsync(0)
        })
        await pass(1)
        await ReactTestRenderer.act(async () => tree!.root.findByType(SegmentedControl).props.onChange('sats'))
        for (const digit of ['1', '0', '0', '0', '0', '0']) {
          await keys(digit)
        }
        for (let at = 0; at < 170_000; at += 10_000) {
          await pass(10_000)
          expect(has(APPROX('R$\u00a0600,00'))).toBe(true)
        }
        await pass(10_000)
        expect(has(APPROX('R$\u00a0600,00'))).toBe(false)
        expect([has(MISSING()), segments(), figure()]).toEqual([true, ['sats', 'BTC', 'R$'], '100\u00a0000\u00a0sats'])
      } finally {
        jest.useRealTimers()
      }
    })

    test.each([
      ['with an amount typed', ['1', '5'], ['5', '0'], 1550],
      ['with nothing typed', [], ['5', '0'], 50],
    ])('a read that fails after a day moves no digit to sats, %s', async (_, before, after, amount) => {
      mockSdk.rates = [600_000, new Error('offline'), 570_000]
      await mount()
      await keys(...before)
      wall += 36_000_000
      await foreground()
      expect([has(MISSING()), segments(), picked()]).toEqual([true, ['sats', 'BTC', 'R$'], 'fiat'])
      await keys(...after)
      expect(text().filter(line => line.includes('≈'))).toEqual([])
      await press(t('merchant.charge'))
      expect(spark.sparkCreateCharge).toHaveBeenLastCalledWith(fiatToSats(amount, 570_000))
    })

    test('a read the phone slept through that fails before the return is told moves no digit either', async () => {
      mockSdk.rates = [600_000]
      await mount()
      await keys('1', '0', '0')
      wall += 61_000
      let fail: (err: Error) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
      await foreground()
      wall += 36_000_000
      await ReactTestRenderer.act(async () => fail(new Error('offline')))
      await settle()
      expect([figure(), segments()]).toEqual(['R$\u00a0100', ['sats', 'BTC', 'R$']])
      expect(text().filter(line => line.includes('≈'))).toEqual([])
      mockSdk.rates = [570_000]
      await foreground()
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 570_000)) }))).toBe(true)
    })

    test('a price that lands as the old one lapses still counts when the next read fails', async () => {
      mockSdk.rates = [600_000]
      await mount()
      await keys('1', '0', '0')
      let answer: (rates: Record<string, number>) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
      wall += 61_000
      await foreground()
      wall += 124_000
      mockSdk.rates = [new Error('offline')]
      // Both in one batch, so the return is told before a render has seen the answer.
      await ReactTestRenderer.act(async () => {
        answer({ BRL: 570_000 })
        await new Promise(resolve => setImmediate(resolve))
        await foreground()
      })
      await settle()
      expect(has(MISSING())).toBe(false)
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 570_000)) }))).toBe(true)
    })

    test('with the clock set back the price is read again, and a pick and a press go by the new one', async () => {
      mockSdk.rates = [600_000, 570_000, 560_000, 550_000]
      await mount()
      wall -= 3_600_000
      await foreground()
      await keys('1', '0', '0')
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 570_000)) }))).toBe(true)
      wall -= 3_600_000
      await press(t('merchant.charge'))
      expect(spark.sparkCreateCharge).toHaveBeenLastCalledWith(fiatToSats(100, 560_000))
      await pastSwapGuard(() => press(t('common.cancel')))
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 560_000)) }))).toBe(true)
    })

    test('an answer that comes after the phone slept through the read of a press charges nothing', async () => {
      mockSdk.rates = [600_000]
      await mount()
      await keys('1', '0', '0')
      let answer: (rates: Record<string, number>) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
      await press(t('merchant.charge'))
      wall += 36_000_000
      await ReactTestRenderer.act(async () => answer({ BRL: 600_000 }))
      await settle()
      expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
      expect(has(MISSING())).toBe(true)
    })

    test('a read that fails while a later one is out does not say the price is missing', async () => {
      let fail: (err: Error) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
      await mount()
      let answer: (rates: Record<string, number>) => void = () => undefined
      spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
      await foreground()
      await ReactTestRenderer.act(async () => fail(new Error('offline')))
      await settle()
      expect([has(MISSING()), segments(), picked()]).toEqual([false, ['sats', 'BTC', 'R$'], 'fiat'])
      await keys('1', '0', '0')
      await ReactTestRenderer.act(async () => answer({ BRL: 570_000 }))
      expect(has(t('merchant.approxSats', { amount: formatSats(fiatToSats(100, 570_000)) }))).toBe(true)
    })
  })

  test('a price lost at the press turns the keypad to sats and charges nothing', async () => {
    mockSdk.rates = [267_445.65339, new Error('offline')]
    await mount()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect(has(MISSING())).toBe(true)
    expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC'], 'sats', '0\u00a0sats'])
    expect(qr()).toEqual([])
  })

  test('the digits of a price lost at the press are gone, also once it is back', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [267_445.65339, new Error('offline'), 300_000]
      await mount()
      await keys('2', '1')
      await press(t('merchant.charge'))
      expect(figure()).toBe('0\u00a0sats')
      await retryTick()
      expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC', 'R$'], 'fiat', 'R$\u00a00'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('a charge that fails says so and keeps the value', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    mockSdk.invoices = [new Error('operators down')]
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(has(t('merchant.createFailed'))).toBe(true)
    expect(drew('R$ 21')).toBe(true)
    expect(qr()).toEqual([])
  })

  // A press is dispatched to the handler of the frame on screen, so no frame may pair the digits typed in
  // one unit with the other.
  test('digits typed in sats stay sats when a price lands, in every frame and in what each would charge', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null, 300_000]
      await mount()
      await keys('7', '8')
      const before = mockFrames.length
      await retryTick()
      expect(has(MISSING())).toBe(false)
      expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC', 'R$'], 'sats', '78\u00a0sats'])
      const frames = mockFrames.slice(before).filter(frame => frame.label === t('merchant.charge'))
      expect(frames.length).toBeGreaterThan(0)
      for (const frame of frames) {
        spark.sparkCreateCharge.mockClear()
        await ReactTestRenderer.act(async () => {
          await frame.onPress()
        })
        await settle()
        expect(spark.sparkCreateCharge.mock.calls).toEqual([[78]])
      }
    } finally {
      jest.useRealTimers()
    }
  })

  test('an amount that comes to no sat at the rate cannot be charged', async () => {
    mockSdk.rates = [3_000_000_000]
    await mount()
    await keys('0', ',', '0', '1')
    expect(drew('R$ 0,01')).toBe(true)
    expect(fiatToSats(0.01, 3_000_000_000)).toBe(0)
    const charge = (): { disabled: boolean } => mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!
    expect(charge().disabled).toBe(true)
    expect(has(t('receive.belowMin', { min: '1\u00a0sat' }))).toBe(true)
  })

  test('sats under the smallest step of the currency say its least, and come back whole', async () => {
    await mount()
    await press('sats')
    await keys('1')
    expect(has(t('receive.approxFiat', { amount: 'R$\u00a00,00' }))).toBe(true)
    await press('R$')
    expect(figure()).toBe('R$\u00a00')
    expect(has(t('receive.belowMin', { min: 'R$\u00a00,01' }))).toBe(true)
    expect(mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!.disabled).toBe(true)
    await press('sats')
    expect(figure()).toBe('1\u00a0sats')
    expect(has(t('receive.belowMin', { min: 'R$\u00a00,01' }))).toBe(false)
    await press('R$')
    await keys('2', '1')
    expect(figure()).toBe('R$\u00a021')
    expect(has(t('receive.belowMin', { min: 'R$\u00a00,01' }))).toBe(false)
  })

  test('the sats typed are grouped as every sats figure on the screen is', async () => {
    mockSdk.rates = [null]
    await mount()
    await keys('7', '8', '5', '2')
    expect(figure()).toBe(`${formatSats(7852)}\u00a0sats`)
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
    // The guard on Charge is timed on `performance`, which stays the one the mount was timed on.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'Date', 'performance'] })
    try {
      await pastSwapGuard(() =>
        ReactTestRenderer.act(async () => {
          button.props.onPress()
          await jest.advanceTimersByTimeAsync(0)
        }),
      )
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

// What the switch over the keys does to what is typed, and every other writer of it.
describe('the unit picked (I5)', () => {
  const screen = (): [string, string] => [picked(), figure()]

  test('converts what is typed, stays for the next charge, and starts over with the mode', async () => {
    await mount()
    expect(segments()).toEqual(['sats', 'BTC', 'R$'])
    expect(screen()).toEqual(['fiat', 'R$\u00a00'])
    await keys('2', '1')
    await press('BTC')
    expect(screen()).toEqual(['btc', '0,00007852\u00a0BTC'])
    await press('sats')
    expect(screen()).toEqual(['sats', '7\u00a0852\u00a0sats'])
    expect(has('≈ R$\u00a021,00')).toBe(true)
    await chargeWith('lnbc1picked')
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
    await hear(completed('lnbc1picked'))
    await press(t('merchant.newCharge'))
    expect(screen()).toEqual(['sats', '0\u00a0sats'])

    await ReactTestRenderer.act(async () => tree?.unmount())
    await mount()
    expect(screen()).toEqual(['fiat', 'R$\u00a00'])
  })

  test('bitcoin typed is charged to the sat, with no price asked for', async () => {
    await mount()
    await press('BTC')
    await keys('0', ',', '0', '0', '0', '0', '7', '8', '5', '2')
    expect(figure()).toBe('0,00007852\u00a0BTC')
    expect(has('≈ R$\u00a021,00')).toBe(true)
    spark.sparkGetFiatRates.mockClear()
    await chargeWith('lnbc1btc')
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(7852)
    expect(spark.sparkGetFiatRates).not.toHaveBeenCalled()
  })

  test('with no price, sats and bitcoin convert between them, and the pick outlives the price that lands', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null, 300_000]
      await mount()
      expect(segments()).toEqual(['sats', 'BTC'])
      await keys('7', '8', '5', '2')
      await press('BTC')
      expect(screen()).toEqual(['btc', '0,00007852\u00a0BTC'])
      expect(has(MISSING())).toBe(true)
      await retryTick()
      expect(segments()).toEqual(['sats', 'BTC', 'R$'])
      expect(screen()).toEqual(['btc', '0,00007852\u00a0BTC'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('a unit picked with nothing typed keeps the screen when the price lands', async () => {
    fakeInterval()
    try {
      mockSdk.rates = [null, 300_000]
      await mount()
      await press('sats')
      await retryTick()
      expect(segments()).toEqual(['sats', 'BTC', 'R$'])
      expect(screen()).toEqual(['sats', '0\u00a0sats'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('before the price is known, a currency’s digits have nothing to convert them, and clear', async () => {
    spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(() => undefined))
    await mount()
    await keys('2', '1')
    expect(screen()).toEqual(['fiat', 'R$\u00a021'])
    await press('sats')
    expect(screen()).toEqual(['sats', '0\u00a0sats'])
    await keys('5')
    await press('R$')
    expect(screen()).toEqual(['fiat', 'R$\u00a00'])
  })

  test('an amount over the limit by the switch says the limit in the unit on screen, and charges nothing', async () => {
    spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    let answer!: (rates: Record<string, number>) => void
    await mount()
    await keys('9', '9', '9', '9', '9', '9', '9')
    await ReactTestRenderer.act(async () => answer({ BRL: 100_000 }))
    await settle()
    await press('sats')
    expect(has(t('receive.aboveMax', { max: '999\u00a0999\u00a0999\u00a0sats' }))).toBe(true)
    await press('BTC')
    expect(has(t('receive.aboveMax', { max: '9,99999999\u00a0BTC' }))).toBe(true)
    expect(mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!.disabled).toBe(true)
  })

  test('a charge that fails gives back the digits and the unit they were typed in', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    await press('BTC')
    await keys('0', ',', '0', '0', '0', '0', '7', '8', '5', '2')
    mockSdk.invoices = [new Error('operators down')]
    await press(t('merchant.charge'))
    expect(has(t('merchant.createFailed'))).toBe(true)
    expect(screen()).toEqual(['btc', '0,00007852\u00a0BTC'])
    // The switch answers a failure as a key does.
    await press('sats')
    expect(has(t('merchant.createFailed'))).toBe(false)
    expect(screen()).toEqual(['sats', '7\u00a0852\u00a0sats'])
  })

  test('a code made again keeps the unit picked, also when it fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    await press('BTC')
    await keys('0', ',', '0', '0', '0', '0', '7', '8', '5', '2')
    await chargeWith('lnbc1btc')
    wall = NOW + CHARGE_EXPIRY_SECS * 1000
    await secondPasses()
    mockSdk.invoices = [new Error('operators down')]
    await press(t('merchant.again'))
    expect(spark.sparkCreateCharge.mock.calls).toEqual([[7852], [7852]])
    expect(screen()).toEqual(['btc', '0,00007852\u00a0BTC'])
  })

  test('a code from before a restart that cannot be made again leaves its amount on the keypad', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const [kept, left] of [
      [newCharge('lnbc1kept', 7852, { typed: '21', currency: 'BRL', rate: 267_445.65339 }, NOW), ['fiat', 'R$\u00a021']],
      [newCharge('lnbc1kept', 7852, null, NOW), ['sats', '7\u00a0852\u00a0sats']],
    ] as const) {
      wall = NOW
      await startChargeMode('b1bd', NOW)
      await noteCharge('b1bd', kept, NOW)
      await mount()
      expect(qr()).toEqual(['lnbc1kept'])
      wall = NOW + CHARGE_EXPIRY_SECS * 1000
      await secondPasses()
      mockSdk.invoices = [new Error('operators down')]
      await press(t('merchant.again'))
      expect(has(t('merchant.createFailed'))).toBe(true)
      expect(screen()).toEqual(left)
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
  })

  test('Cancel keeps the amount and the unit', async () => {
    await mount()
    await keys('2', '1')
    await press('sats')
    await chargeWith('lnbc1cancelled')
    await press(t('common.cancel'))
    expect(screen()).toEqual(['sats', '7\u00a0852\u00a0sats'])
  })
})

// What each read leaves on screen while it is in flight, and when it fails or never answers.
describe('what the amount shows for each read', () => {
  const currencyOf = jest.requireMock('../src/wallet/fiatDisplay') as { resolveDisplayCurrency: jest.Mock }
  const skeletons = (testID: string): number => tree!.root.findByProps({ testID }).findAllByType(Skeleton).length
  const inert = (): boolean => tree!.root.findByType(AmountKeypad).props.disabled

  test('with the currency still read, the figure, the line and the switch are held and no key types', async () => {
    let answer!: (currency: string) => void
    currencyOf.resolveDisplayCurrency.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    await mount()
    expect([skeletons('charge-figure'), skeletons('charge-line'), skeletons('charge-switch')]).toEqual([2, 1, 1])
    expect([entryFigures(tree!.root), segments(), inert()]).toEqual([[], [], true])
    await ReactTestRenderer.act(async () => tree!.root.findByType(AmountKeypad).props.onKey('5'))
    await ReactTestRenderer.act(async () => answer('BRL'))
    await settle()
    expect([skeletons('charge-figure'), skeletons('charge-switch'), inert()]).toEqual([0, 0, false])
    expect(figure()).toBe('R$\u00a00')
  })

  test('a currency that cannot be read is the phone’s own', async () => {
    currencyOf.resolveDisplayCurrency.mockImplementationOnce(async () => {
      throw new Error('unreadable')
    })
    await mount()
    expect(figure()).toBe('US$\u00a00')
  })

  test('with the mode’s file still being checked against the history, the amount is held too', async () => {
    await noteCharge('b1bd', newCharge('lnbc1kept', 7852, null, NOW), NOW)
    spark.sparkFindChargeRecords.mockImplementationOnce(() => new Promise(() => undefined))
    await mount()
    expect([skeletons('charge-figure'), skeletons('charge-switch'), inert()]).toEqual([2, 1, true])
  })

  test('with the price still read, the currency is picked and typed in, over a line to come', async () => {
    spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(() => undefined))
    await mount()
    expect([segments(), picked(), skeletons('charge-line'), inert()]).toEqual([['sats', 'BTC', 'R$'], 'fiat', 1, false])
    await keys('2', '1')
    expect(figure()).toBe('R$\u00a021')
    expect(skeletons('charge-line')).toBe(1)
    expect(mockFrames.at(-1)!.disabled).toBe(false)
  })

  test('a price that never answers is missing after the limit, and the digits typed in the currency stay', async () => {
    mockSdk.rates = [300_000, null]
    spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(() => undefined))
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'Date'] })
    try {
      await ReactTestRenderer.act(async () => {
        tree = ReactTestRenderer.create(<MerchantScreen walletId="b1bd" onExit={() => undefined} />)
        await jest.advanceTimersByTimeAsync(0)
      })
      await keys('2', '1')
      expect(figure()).toBe('R$\u00a021')
      await ReactTestRenderer.act(async () => {
        await jest.advanceTimersByTimeAsync(12_000)
      })
    } finally {
      jest.useRealTimers()
    }
    await settle()
    expect(has(MISSING())).toBe(true)
    expect([segments(), picked(), figure()]).toEqual([['sats', 'BTC', 'R$'], 'fiat', 'R$\u00a021'])
    // The press reads the price as any press does, and charges the currency by it.
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge.mock.calls).toEqual([[fiatToSats(21, 300_000)]])
  })

  test('digits typed before a price that failed are not charged while there is still none', async () => {
    let answer: (rates: unknown) => void = () => undefined
    spark.sparkGetFiatRates.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    mockSdk.rates = [null]
    await mount()
    await keys('2', '1')
    await ReactTestRenderer.act(async () => answer([]))
    await settle()
    expect([has(MISSING()), figure()]).toEqual([true, 'R$\u00a021'])
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).not.toHaveBeenCalled()
    expect([has(MISSING()), segments(), figure()]).toEqual([true, ['sats', 'BTC'], '0\u00a0sats'])
  })

  test('nothing typed has no conversion, and its place is held', async () => {
    await mount()
    const line = (): ReactTestRenderer.ReactTestInstance => tree!.root.findByProps({ testID: 'charge-line' })
    expect(line().findAllByType(Text)).toHaveLength(0)
    expect(line().props.style.minHeight).toBe(font.leading.sm)
    await keys('0')
    expect(line().findAllByType(Text)).toHaveLength(0)
    await keys('2', '1')
    expect(line().findAllByType(Text)).toHaveLength(1)
    expect(has(SATS_7852())).toBe(true)
  })
})

// The figure, the card and what is under it stand where the code puts them, so the code lands with no move.
describe('while a code is made', () => {
  function held(): (invoice: string | Error) => Promise<void> {
    let resolve!: (invoice: string) => void
    let reject!: (err: Error) => void
    spark.sparkCreateCharge.mockImplementationOnce(
      () =>
        new Promise<string>((done, failed) => {
          resolve = done
          reject = failed
        }),
    )
    return async answer => {
      await ReactTestRenderer.act(async () => (answer instanceof Error ? reject(answer) : resolve(answer)))
      await settle()
    }
  }
  const body = (): unknown => StyleSheet.flatten(tree!.root.findByType(ScrollView).props.contentContainerStyle)

  test('the code’s own layout is up, with a card to come in the code’s size and the button waiting', async () => {
    await mount()
    const answer = held()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(tree!.root.findAllByType(AmountKeypad)).toHaveLength(0)
    expect(tree!.root.findAllByType(SegmentedControl)).toHaveLength(0)
    expect(drew('R$ 21,00')).toBe(true)
    expect(has(SATS_7852())).toBe(true)
    const [card, ...more] = tree!.root.findAllByType(Skeleton)
    expect(more).toEqual([])
    const side = RECEIVE_QR_SIZE + 2 * space.md
    expect(card!.props).toMatchObject({ width: side, height: side, borderRadius: radius.md })
    const buttons = tree!.root.findAllByType(GradientButton).map(n => [n.props.label, n.props.loading])
    expect(buttons).toEqual([[t('merchant.charge'), true]])
    const before = body()

    await answer('lnbc78520n1made')
    expect(qr()).toEqual(['lnbc78520n1made'])
    expect(drew('R$ 21,00')).toBe(true)
    expect(body()).toEqual(before)
    expect(tree!.root.findAllByType(Skeleton)).toHaveLength(0)
  })

  test('bitcoin reads in sats, as its code does', async () => {
    await mount()
    await press('BTC')
    await keys('0', ',', '0', '0', '0', '0', '7', '8', '5', '2')
    const answer = held()
    await press(t('merchant.charge'))
    expect(figure()).toBe('7\u00a0852\u00a0sats')
    await answer('lnbc1btc')
    expect(figure()).toBe('7\u00a0852\u00a0sats')
  })

  test('with no rate yet, the sats are still to come', async () => {
    mockSdk.live = false
    mockSdk.gate = new Promise(() => undefined)
    await mount()
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(drew('R$ 21,00')).toBe(true)
    expect(tree!.root.findAllByType(Skeleton)).toHaveLength(2)
  })

  test('one that fails goes back to the amount as it was typed', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await mount()
    const answer = held()
    await keys('2', '1')
    await press(t('merchant.charge'))
    await answer(new Error('operators down'))
    expect(drew('R$ 21')).toBe(true)
    expect(has(t('merchant.createFailed'))).toBe(true)
    expect(tree!.root.findAllByType(AmountKeypad)).toHaveLength(1)
  })
})

// Neither the SDK nor its server refuses an invoice above any amount, so the screen does.
describe('the most a charge takes', () => {
  const CHEAP = 100_000
  const lastCharge = (): { disabled: boolean } =>
    mockFrames.filter(frame => frame.label === t('merchant.charge')).at(-1)!
  const approx = (sats: number): string => t('merchant.approxSats', { amount: formatSats(sats) })
  const MOST = (): string => t('receive.aboveMax', { max: 'R$\u00a0999.999,99' })

  test('a digit past it is refused at a known rate, and what is left is charged', async () => {
    mockSdk.rates = [CHEAP]
    await mount()
    await keys('9', '9', '9', '9', '9', '9', '9')
    expect(drew('R$ 999.999')).toBe(true)
    expect(has(approx(999_999_000))).toBe(true)
    expect(lastCharge().disabled).toBe(false)
    await press(t('merchant.charge'))
    expect(spark.sparkCreateCharge).toHaveBeenCalledWith(999_999_000)
  })

  test('an amount typed before the rate says the limit once the rate lands, and no charge until a digit goes', async () => {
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
    expect(drew('R$ 9.999.999')).toBe(true)
    // The line that would give its conversion says the limit, in the unit on screen.
    expect(has(approx(sats))).toBe(false)
    expect(has(MOST())).toBe(true)
    expect(lastCharge().disabled).toBe(true)

    await ReactTestRenderer.act(async () => {
      tree!.root.findByProps({ accessibilityLabel: t('common.backspace'), accessibilityRole: 'button' }).props.onPress()
    })
    expect(drew('R$ 999.999')).toBe(true)
    expect(has(MOST())).toBe(false)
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
    expect(drew('R$ 2.100.000')).toBe(true)
    expect(has(MOST())).toBe(true)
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
    expect(drew('R$ 21')).toBe(true)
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
  test('reads a rate known this minute no more', async () => {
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
    expect(drew('R$ 21,00')).toBe(true)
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
    expect(drew('R$ 0')).toBe(true)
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
    expect(drew('R$ 0')).toBe(true)
  })

  // A press from a screen reader or a keyboard comes with no touch, so no view can take it.
  test('a press with no touch right after Cancel makes no second code', async () => {
    await mount()
    await chargeTwentyOne()
    await press(t('common.cancel'))
    mockSdk.invoices = ['lnbc78520n1again']
    const pressNow = () => ReactTestRenderer.act(async () => labelled('merchant.charge').props.onPress())
    await pressNow()
    await settle()
    expect(spark.sparkCreateCharge).toHaveBeenCalledTimes(1)
    await pastSwapGuard(pressNow)
    await settle()
    expect(spark.sparkCreateCharge).toHaveBeenCalledTimes(2)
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

  test('the card to come, the code’s and the expired one’s are one height', async () => {
    const card = (): Record<string, number> =>
      StyleSheet.flatten(tree!.root.findByType(Card).findAllByType(View)[0]!.props.style)
    // What the code and its white frame take inside the card.
    const whole = RECEIVE_QR_SIZE + 2 * qrFrame.padding + 2 * space.lg
    let release = (): void => undefined
    await mount()
    await keys('2', '1')
    spark.sparkCreateCharge.mockImplementationOnce(
      () => new Promise(resolve => (release = () => resolve('lnbc78520n1shown'))),
    )
    await press(t('merchant.charge'))
    expect(qr()).toEqual([])
    expect(card()).toMatchObject({ minHeight: whole, padding: space.lg })
    await ReactTestRenderer.act(async () => release())
    expect(qr()).toEqual(['lnbc78520n1shown'])
    expect(card()).toMatchObject({ minHeight: whole, padding: space.lg })
    wall = NOW + CHARGE_EXPIRY_SECS * 1000
    await tick()
    expect(has(t('merchant.expired'))).toBe(true)
    expect(card().minHeight).toBe(whole)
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
    expect(drew('R$\u00a02.100.000')).toBe(true)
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

// The header's piece, so the title takes the size every header's title does and no screen draws its own.
const titlePiece = (): ReactTestRenderer.ReactTestInstance => {
  const title = tree!.root.findByType(HeaderTitle)
  expect(title.props.children).toBe(t('merchant.title'))
  return title
}
// The row or the column that holds the title and Exit.
const headerStyle = (): Record<string, unknown> => {
  let node = titlePiece().parent!
  while (!(node.type === View && StyleSheet.flatten(node.props.style)?.minHeight === touch.min)) {
    node = node.parent!
  }
  expect(node.findAllByType(Text).some(n => n.props.children === t('merchant.exit'))).toBe(true)
  return StyleSheet.flatten(node.props.style) as Record<string, unknown>
}

test('its title is the header’s piece, on one row with Exit, at the keypad, the code and Paid', async () => {
  await mount()
  const same = (): void => {
    expect(titlePiece().props.maxFontSizeMultiplier).toBeUndefined()
    expect(headerStyle()).toMatchObject({ flexDirection: 'row', alignItems: 'center', gap: space.md })
    expect(headerStyle().flexWrap).toBeUndefined()
  }
  same()
  await chargeTwentyOne()
  same()
  await hear(completed('lnbc78520n1shown'))
  expect(has(t('merchant.paid'))).toBe(true)
  same()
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
  type Window = { width: number; height: number; fontScale: number; top: number; bottom: number; right?: number }
  const LARGEST = 3.571
  const TALL: Window = { width: 402, height: 874, fontScale: LARGEST, top: 62, bottom: 34 }
  const SHORT: Window = { width: 375, height: 667, fontScale: LARGEST, top: 20, bottom: 0 }
  // Three navigation buttons are 48 at the bottom of an Android window.
  const PIXEL: Window = { width: 411, height: 914, fontScale: 1, top: 52, bottom: 24 }
  const TERMINAL: Window = { width: 360, height: 720, fontScale: 1, top: 24, bottom: 48 }
  const LOW: Window = { width: 360, height: 640, fontScale: 1, top: 24, bottom: 48 }
  // A phone that folds, closed, with its camera on a side.
  const CLOSED: Window = { width: 466, height: 678, fontScale: 1, top: 0, bottom: 34, right: 84 }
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
  const held = (testID: string): Node => tree!.root.find(n => n.type === View && n.props.testID === testID)
  const pad = (): Node =>
    tree!.root
      .findByType(AmountKeypad)
      .findAllByType(View)
      .find(n => flat(n)?.direction === ('ltr' as never))!
  const rows = (): Node[] => pad().findAllByType(View).filter(n => flat(n)?.flexDirection === ('row' as never))
  const body = (): Node => {
    let node = area().parent!
    while (node.type !== View) {
      node = node.parent!
    }
    return node
  }

  async function fail(): Promise<void> {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    mockSdk.invoices = [new Error('operators down')]
    await keys('2', '1')
    await press(t('merchant.charge'))
    expect(has(t('merchant.createFailed'))).toBe(true)
  }

  // A line of type with no line height of its own takes 1.193 of its size on iOS.
  const line = (size: number, scale: number): number => size * 1.193 * scale
  const between = (window: Window): number => {
    const { fontScale } = window
    const stacked = headerStyle().flexDirection === 'column'
    const exit = Math.max(touch.min, font.leading.sm * fontScale)
    const header = stacked ? line(font.size.lg, Math.min(fontScale, textScale.aboveKeypadMax)) + exit : exit
    const button = Math.max(touch.action, 2 * touch.actionPad + line(font.size.base, fontScale))
    return window.height - window.top - window.bottom - header - 2 * space.xl - button
  }

  // Where each part stands, out of the height between the header and the footer. The keypad gives first,
  // down to its floor, and the area the rest. What the area holds past its own height scrolls.
  const stand = (window: Window) => {
    const { fontScale } = window
    const { gap } = flat(body())
    const figurePlace = flat(held('charge-figure'))
    const inside = StyleSheet.flatten(area().props.contentContainerStyle) as { gap: number; flexGrow: number }
    const cap = tree!.root.findAllByType(EntryFigure)[0]?.props.maxFontSizeMultiplier ?? fontScale
    const digits = font.leading.display * Math.min(fontScale, cap)
    const holds =
      figurePlace.paddingTop + digits + figurePlace.gap + flat(held('charge-line')).minHeight + inside.gap +
      flat(held('charge-switch')).minHeight
    const full = flat(pad()).flexBasis ?? rows().reduce((sum, row) => sum + flat(row).flexBasis, 0) + 3 * flat(pad()).gap
    const room = between(window)
    const keypad = Math.max(flat(pad()).minHeight, full - Math.max(0, holds + gap + full - room))
    const above = room - gap - keypad
    return { above, holds, key: (keypad - 3 * flat(pad()).gap) / 4, digitsEnd: figurePlace.paddingTop + digits }
  }

  async function at<T>(window: Window, read: () => T): Promise<T> {
    const insets = jest
      .spyOn(SafeArea, 'useSafeAreaInsets')
      .mockReturnValue({ top: window.top, bottom: window.bottom, left: 0, right: window.right ?? 0 })
    try {
      await mountAt(window)
      return read()
    } finally {
      await ReactTestRenderer.act(async () => tree?.unmount())
      insets.mockRestore()
    }
  }

  test('the keys give up height together and never under the touch floor, three to a row across the width', async () => {
    for (const window of [{ ...TALL, fontScale: 1 }, TALL]) {
      await mountAt(window)
      expect(rows()).toHaveLength(4)
      for (const row of rows()) {
        expect(flat(row)).toMatchObject({ flexBasis: 56, flexShrink: 1, minHeight: touch.min, gap: space.sm })
        const keysOfRow = row.findAll(n => typeof n.props.onPress === 'function')
        expect(keysOfRow).toHaveLength(3)
        for (const key of keysOfRow) {
          const drawn = StyleSheet.flatten(key.props.style({ pressed: false }))
          expect(drawn).toMatchObject({ flex: 1, borderRadius: radius.md })
          expect(drawn.width).toBeUndefined()
          expect(drawn.height).toBeUndefined()
        }
      }
      expect(flat(pad())).toMatchObject({ minHeight: 4 * touch.min + 3 * space.sm })
      expect(flat(pad()).width).toBeUndefined()
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
  })

  // The keys have their full 56 wherever the window lets them, the amount and the switch are whole, and what
  // is left over is the figure's.
  test.each([
    ['411 by 914', PIXEL, 56, 266],
    ['402 by 874', { ...TALL, fontScale: 1 }, 56, 206],
    ['375 by 667', { ...SHORT, fontScale: 1 }, 56, 75],
    ['360 by 720 with navigation buttons', TERMINAL, 56, 76],
    ['360 by 640 with navigation buttons', LOW, 55, 0],
    ['466 by 678, closed, with the camera at a side', CLOSED, 56, 72],
  ])('at the default size on %s nothing is cut', async (_, window, key, spare) => {
    const { above, holds, key: drawn } = await at(window, () => stand(window))
    expect(drawn).toBeCloseTo(key)
    expect(above - holds).toBeCloseTo(spare)
  })

  // Larger text puts the keys at their floor. The amount is whole above them, and what the area cannot hold,
  // the switch last, scrolls.
  test.each([
    ['402 by 874, whole', TALL, true],
    ['375 by 667', SHORT, false],
    ['466 by 678, closed', { ...CLOSED, fontScale: LARGEST }, false],
    ['411 by 914 at twice the size, whole', { ...PIXEL, fontScale: 2 }, true],
    ['360 by 720 at twice the size', { ...TERMINAL, fontScale: 2 }, false],
    ['360 by 640 at twice the size', { ...LOW, fontScale: 2 }, false],
    ['360 by 640 at 1.3', { ...LOW, fontScale: 1.3 }, false],
  ])('at large text on %s the keys keep 44 with the amount whole above them', async (_, window, whole) => {
    const { above, holds, key, digitsEnd } = await at(window, () => stand(window))
    expect(key).toBe(touch.min)
    expect(digitsEnd).toBeLessThanOrEqual(above)
    expect(holds <= above).toBe(whole)
  })

  test('the switch, the keys and the button stand together at the bottom, and the figure in what is left', async () => {
    for (const fontScale of [1, LARGEST]) {
      await mountAt({ ...TALL, fontScale })
      expect(flat(body())).toMatchObject({ flex: 1, paddingTop: 0, gap: space.lg })
      expect(flat(area())).toMatchObject({ flexGrow: 1 })
      // The keys give all they can before what is above them gives a pixel, and what is above still gives.
      expect(flat(area()).flexShrink).toBeGreaterThan(0)
      expect(flat(area()).flexShrink).toBeLessThan(0.001)
      expect(StyleSheet.flatten(area().props.contentContainerStyle)).toEqual({ flexGrow: 1, gap: space.lg })
      expect(flat(held('charge-figure'))).toEqual({
        flexGrow: 1,
        justifyContent: 'center',
        gap: space.sm,
        paddingTop: space.xl,
      })
      expect(flat(held('charge-switch')).flexGrow).toBeUndefined()
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
  })

  // Everything whose height a key stands on, at whatever the screen says. No basis is named, since Yoga keeps
  // one from the first layout.
  const heights = () => ({
    body: flat(body()),
    area: flat(area()),
    inside: StyleSheet.flatten(area().props.contentContainerStyle),
    place: flat(held('charge-figure')),
    line: flat(held('charge-line')),
    switch: flat(held('charge-switch')),
    pad: { ...flat(pad()), opacity: 1 } as Record<string, number>,
  })

  test.each([1, LARGEST])('at a text size of %s no key moves, whatever the line says', async fontScale => {
    const window = { ...TALL, fontScale }
    const seen: { what: string; heights: ReturnType<typeof heights>; oneLine: boolean }[] = []
    const see = (what: string): void => {
      const said = held('charge-line').findAllByType(Text)
      const skeleton = held('charge-line').findAllByType(Skeleton)[0]
      // One line that shrinks is as tall as the place that waits for it, and so is what stands in for it.
      const oneLine = said.every(n => n.props.numberOfLines === 1 && n.props.adjustsFontSizeToFit === true)
      if (skeleton) {
        expect(skeleton.props.height).toBe(font.leading.sm * fontScale)
      }
      seen.push({ what, heights: heights(), oneLine })
    }
    const over = async (rates: (number | null)[], act: () => Promise<void>): Promise<void> => {
      mockSdk.rates = rates
      await mountAt(window)
      await act()
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
    const never = (): Promise<never> => new Promise(() => undefined)
    spark.sparkFindChargeRecords.mockImplementationOnce(never)
    await noteCharge('b1bd', newCharge('lnbc1kept', 7852, null, NOW), NOW)
    await over([300_000], async () => see('restoring'))
    await startChargeMode('b1bd', NOW)
    spark.sparkGetFiatRates.mockImplementationOnce(never)
    await over([300_000], async () => see('the price still read'))
    await over([267_445.65339], async () => {
      see('nothing typed')
      await keys('1', '2', '3', '4', '5', '6', '7')
      see('a conversion')
      await press('sats')
      see('sats')
      await press('BTC')
      see('bitcoin')
    })
    await over([267_445.65339, 100_000], async () => {
      await keys('2', '1', '0', '0', '0', '0', '0')
      await press(t('merchant.charge'))
      expect(has(t('receive.aboveMax', { max: 'R$\u00a0999.999,99' }))).toBe(true)
      see('over the limit')
    })
    await over([null], async () => {
      expect(has(MISSING())).toBe(true)
      see('no price')
    })
    await over([267_445.65339], async () => {
      await fail()
      see('a failure')
    })
    expect(seen).toHaveLength(9)
    for (const { heights: drawn } of seen) {
      expect(drawn).toEqual(seen[0]!.heights)
    }
    for (const style of Object.values(seen[0]!.heights)) {
      expect((style as { height?: number }).height).toBeUndefined()
    }
    if (fontScale === 1) {
      expect(seen.filter(({ oneLine }) => !oneLine)).toEqual([])
      expect(seen[0]!.heights.pad.flexBasis).toBeUndefined()
    } else {
      // A sentence wraps here, and the keys are at a floor that nothing above them takes from.
      expect(seen[0]!.heights.pad).toMatchObject({ flexBasis: 4 * touch.min + 3 * space.sm, flexShrink: 0 })
    }
    expect(seen[0]!.heights.area.flexBasis).toBeUndefined()
  })

  test('the switch to come is as tall as the switch', async () => {
    for (const fontScale of [1, 1.3, LARGEST]) {
      await mountAt({ ...TALL, fontScale })
      // The track's padding and a segment's, around one line of the label.
      const control = 2 * (space.xs + space.sm) + line(font.size.sm, fontScale)
      expect(flat(held('charge-switch')).minHeight).toBeGreaterThanOrEqual(Math.max(touch.selector, control))
      expect(flat(held('charge-switch')).minHeight - Math.max(touch.selector, control)).toBeLessThan(1)
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
  })

  // The figure sits on a named line, which is what its place is counted by. Left to itself, a 40pt paragraph is
  // taller on Android, where the line carries the font's padding, and shrank to fit a place of 48.
  test('the figure holds its own line and stops growing at twice its size, in a currency and in sats', async () => {
    expect(textScale.aboveKeypadMax).toBe(2)
    for (const [fontScale, cap] of [[1, undefined], [LARGEST, 2]] as const) {
      await mountAt({ ...TALL, fontScale })
      for (const unit of ['R$', 'sats', 'BTC']) {
        await press(unit)
        expect(tree!.root.findByType(EntryFigure).props).toMatchObject({ heldLine: true })
        expect(tree!.root.findByType(EntryFigure).props.maxFontSizeMultiplier).toBe(cap)
      }
      await ReactTestRenderer.act(async () => tree?.unmount())
    }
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
      expect(has(MISSING())).toBe(true)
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

  describe('a line that says what is wrong', () => {
    const lineAt = (y: number, height: number): Promise<void> => layout(held('charge-line'), y, height)
    const layout = (node: Node, y: number, height: number): Promise<void> =>
      ReactTestRenderer.act(async () => node.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 354, height } } }))
    const scroller = () => area().instance as { scrollTo: jest.Mock; flashScrollIndicators: jest.Mock }
    const said = (): Node => held('charge-line').findAllByType(Text)[0]!

    test('stands under the figure in the colour of danger, and nothing but Charge is in the footer', async () => {
      for (const fontScale of [1, LARGEST]) {
        await mountAt({ ...TALL, fontScale })
        await fail()
        expect(said().props.children).toBe(t('merchant.createFailed'))
        expect(StyleSheet.flatten(said().props.style)).toMatchObject({ color: palettes.dark.danger, textAlign: 'center' })
        expect(said().props.accessibilityRole).toBe('alert')
        expect(tree!.root.findAllByType(FooterAnswer)).toHaveLength(0)
        expect(tree!.root.findAllByType(GradientButton).map(n => n.props.label)).toEqual([t('merchant.charge')])
        await ReactTestRenderer.act(async () => tree?.unmount())
      }
    })

    test('at the largest size a failure is scrolled to its top, and the next key brings the amount back', async () => {
      await mountAt(TALL)
      await layout(area(), 0, 199)
      await fail()
      const { scrollTo, flashScrollIndicators } = scroller()
      scrollTo.mockClear()
      flashScrollIndicators.mockClear()
      await lineAt(128, 246)
      expect(scrollTo).toHaveBeenCalledTimes(1)
      expect(scrollTo).toHaveBeenCalledWith({ y: 128, animated: false })
      expect(flashScrollIndicators).toHaveBeenCalledTimes(1)
      scrollTo.mockClear()
      await keys('5')
      expect(has(t('merchant.createFailed'))).toBe(false)
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
      // The area is laid out again with no failure left to go to.
      scrollTo.mockClear()
      await layout(area(), 0, 199)
      expect(scrollTo).not.toHaveBeenCalled()
    })

    test('one shorter than the area stops at the end of it, never past, in whichever order the two are laid out', async () => {
      await mountAt(TALL)
      await fail()
      scroller().scrollTo.mockClear()
      await lineAt(215, 100)
      expect(scroller().scrollTo).not.toHaveBeenCalled()
      await layout(area(), 0, 199)
      expect(scroller().scrollTo.mock.calls).toEqual([[{ y: 116, animated: false }]])
    })

    test('a failure is not gone back to once another charge was made', async () => {
      await mountAt(TALL)
      await layout(area(), 0, 199)
      await fail()
      await lineAt(128, 246)
      await press(t('merchant.charge'))
      expect(qr()).toHaveLength(1)
      await press(t('common.cancel'))
      scroller().scrollTo.mockClear()
      await layout(area(), 0, 199)
      expect(scroller().scrollTo).not.toHaveBeenCalled()
    })

    test('on Android the bar stays drawn, so nothing flashes', async () => {
      const os = Platform.OS
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' })
      try {
        await mountAt(TALL)
        await layout(area(), 0, 199)
        await fail()
        scroller().flashScrollIndicators.mockClear()
        scroller().scrollTo.mockClear()
        await lineAt(128, 246)
        expect(scroller().scrollTo).toHaveBeenCalledTimes(1)
        expect(area().props.persistentScrollbar).toBe(true)
        expect(scroller().flashScrollIndicators).not.toHaveBeenCalled()
      } finally {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: os })
      }
    })

    test('any key and the switch bring the amount back into view', async () => {
      await mountAt(SHORT)
      scroller().scrollTo.mockClear()
      for (const label of ['2', '1', '0']) {
        await keys(label)
        expect(scroller().scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
      }
      await press('sats')
      expect(scroller().scrollTo).toHaveBeenCalledTimes(4)
      expect(scroller().scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false })
    })

    test('a screen reader hears each once at either size, and none of the lines that only inform', async () => {
      for (const fontScale of [1, LARGEST]) {
        mockSdk.rates = [267_445.65339]
        await mountAt({ ...TALL, fontScale })
        const spoken = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
        await fail()
        expect(spoken.mock.calls).toEqual([[t('merchant.createFailed')]])
        spoken.mockClear()
        // The digits it kept are 21, so this is 2 100 000.
        mockSdk.rates = [100_000]
        await keys('0', '0', '0', '0', '0')
        expect(spoken).not.toHaveBeenCalled()
        await press(t('merchant.charge'))
        expect(spoken.mock.calls).toEqual([[t('receive.aboveMax', { max: 'R$\u00a0999.999,99' })]])
        await ReactTestRenderer.act(async () => tree?.unmount())
        spoken.mockClear()
        mockSdk.rates = [null]
        await mountAt({ ...TALL, fontScale })
        expect(has(MISSING())).toBe(true)
        expect(spoken).not.toHaveBeenCalled()
        spoken.mockRestore()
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
    await mountAt({ ...TALL, width: 390, fontScale: 1 })
    expect(headerStyle().paddingStart).toBeUndefined()
    await ReactTestRenderer.act(async () => tree?.unmount())

    const insets = jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 10, right: 62 })
    try {
      for (const width of [466, 1024]) {
        await mountAt({ ...TALL, width, fontScale: 1 })
        expect(headerStyle()).toMatchObject({ paddingStart: 10 + space.xl, paddingEnd: 62 + space.xl })
        await ReactTestRenderer.act(async () => tree?.unmount())
      }
    } finally {
      insets.mockRestore()
    }
  })

  test('at the largest size the title keeps one capped line and Exit drops under it at its whole size', async () => {
    await mountAt(TALL)
    expect(titlePiece().props.maxFontSizeMultiplier).toBe(textScale.aboveKeypadMax)
    expect(headerStyle()).toMatchObject({ flexDirection: 'column', alignItems: 'flex-start', gap: 0 })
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
      'BTC',
    ]),
  )
  const amount = /^[R$ \d.,≈ sats:]+$/
  const check = (): void => {
    const stray = text().filter(
      line => !own.has(line) && !amount.test(line) && ![...own].some(o => o.includes('{{') && sameShape(o, line)),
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
