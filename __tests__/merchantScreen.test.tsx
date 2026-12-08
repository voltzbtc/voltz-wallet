import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { formatSats } from '../src/wallet/amount'
import { readChargeMode, startChargeMode, noteCharge } from '../src/wallet/merchantMode'
import { CHARGE_EXPIRY_SECS, newCharge, type ChargeRecord } from '../src/wallet/merchant'

jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))

type Sync = 'synced' | 'waiting' | 'stale'
const mockSdk = {
  sync: 'synced' as Sync,
  rates: [267_445.65339] as (number | null | Error)[],
  invoices: [] as (string | Error)[],
  records: [] as ChargeRecord[],
  onRecord: null as ((r: ChargeRecord) => void) | null,
  onSynced: null as (() => void) | null,
}

jest.mock('../src/wallet/spark', () => ({
  SYNC_WAIT_MS: 12_000,
  connectActiveSpark: jest.fn(async () => undefined),
  onSparkConnected: jest.fn((cb: () => void) => {
    cb()
    return () => undefined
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
    // Only the interval is faked, since the helpers wait on real timeouts.
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'Date'] })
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
