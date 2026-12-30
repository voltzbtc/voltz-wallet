import type React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, BackHandler, Text } from 'react-native'
import NfcManager from 'react-native-nfc-manager'
import RNFS from 'react-native-fs'
import i18n from '../../src/i18n'
import { CHARGE_EXPIRY_SECS, type ChargeRecord } from '../../src/wallet/merchant'
import { startChargeMode } from '../../src/wallet/merchantMode'
import { saveReceiptPrefs } from '../../src/wallet/settings'
import type * as Receipt from '../../specs/__mocks__/NativeVoltzReceipt'

// The charge screen driven to each of its steps, for the tests that ask how a step stands and not what it
// decides. The SDK is a double, the clock is Jest's, and the reader takes a tag that is no card, which is
// answered with no server.
//
// A test file mocks the SDK's module by `sdkDouble` and mounts the screen itself.

type Tree = ReactTestRenderer.ReactTestRenderer
type Node = ReactTestRenderer.ReactTestInstance

export const WALLET = 'b1bd'
export const NOW = 1_796_750_000_000
export const INVOICE = 'lnbc78520n1shown'
const RATE = 267_445.65339

const sdk = {
  rate: RATE as number | null,
  sync: 'synced' as 'synced' | 'stale',
  create: async (): Promise<string> => INVOICE,
  onRecord: null as ((record: ChargeRecord) => void) | null,
}

export const sdkDouble = () => ({
  SYNC_WAIT_MS: 12_000,
  connectActiveSpark: jest.fn(async () => undefined),
  onSparkConnected: jest.fn((heard: () => void) => {
    heard()
    return () => undefined
  }),
  onSparkSynced: jest.fn(() => () => undefined),
  sparkSyncState: jest.fn(() => sdk.sync),
  sparkGetFiatRates: jest.fn(async (coins: string[]) => (sdk.rate === null ? {} : { [coins[0]!]: sdk.rate })),
  sparkCreateCharge: jest.fn(() => sdk.create()),
  sparkWatchCharges: jest.fn(async (onRecord: (record: ChargeRecord) => void) => {
    sdk.onRecord = onRecord
    return () => undefined
  }),
  sparkFindChargeRecords: jest.fn(async () => []),
  sparkReadCard: jest.fn(() => new Promise(() => undefined)),
})

export const say = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values) as string

export async function act(work: () => unknown): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await work()
    for (let i = 0; i < 8; i++) {
      await new Promise(resolve => setImmediate(resolve))
    }
  })
}
export const pass = (ms: number): Promise<void> => act(() => jest.advanceTimersByTime(ms))

export async function openCounter(): Promise<void> {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  Object.assign(sdk, { rate: RATE, sync: 'synced', create: async () => INVOICE, onRecord: null })
  await startChargeMode(WALLET, NOW)
  await saveReceiptPrefs(WALLET, { phoneScreens: true, shopName: 'Padaria 21' })
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  jest.mocked(NfcManager.isSupported).mockResolvedValue(true)
  jest.mocked(NfcManager.isEnabled).mockResolvedValue(true)
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: () => undefined })) as never)
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((() => ({ remove: () => undefined })) as never)
}

export function closeCounter(): void {
  jest.useRealTimers()
  jest.restoreAllMocks()
}

const target = (tree: Tree, label: string): Node | undefined =>
  tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .find(
      node =>
        node.props.accessibilityLabel === label || node.findAllByType(Text).some(text => text.props.children === label),
    )
export const offers = (tree: Tree, label: string): boolean => target(tree, label) !== undefined

// A press made after the guard on a button that just took another's place.
export async function press(tree: Tree, label: string): Promise<void> {
  await pass(500)
  const found = target(tree, label)
  if (!found) {
    throw new Error(`not found: ${label}`)
  }
  // Nothing waits on what the press started, which a step can leave in flight.
  await act(() => {
    found.props.onPress()
  })
}

export async function type(tree: Tree, digits: string): Promise<void> {
  for (const digit of digits) {
    await press(tree, digit)
  }
}

export const words = (tree: Tree): string[] =>
  tree.root
    .findAllByType(Text)
    .flatMap(node => node.props.children as React.ReactNode)
    .filter((child): child is string => typeof child === 'string')

const completed = (invoice: string): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice,
  amountSat: 7852,
  paymentHash: '21'.repeat(32),
  preimage: null,
  madeAt: NOW / 1000,
})
export const receives = (invoice = INVOICE): Promise<void> => act(() => sdk.onRecord!(completed(invoice)))

// A tag that holds no card, held to an Android phone.
export async function tag(): Promise<void> {
  const last = jest.mocked(NfcManager.setEventListener).mock.calls.at(-1)
  await act(() => (last?.[1] as unknown as (found: unknown) => void)?.({ ndefMessage: [] }))
}

const native = () => jest.requireMock('../../specs/NativeVoltzReceipt') as typeof Receipt

/** Every step of a sale, from one that is reached by the one before it. */
export const STEPS: Record<string, (tree: Tree) => Promise<void>> = {
  amount: async () => undefined,
  typed: tree => type(tree, '21'),
  failed: async tree => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    sdk.create = async () => {
      throw new Error('operators down')
    }
    await press(tree, say('merchant.charge'))
  },
  creating: async tree => {
    sdk.create = () => new Promise(resolve => (answerCreate = resolve))
    await press(tree, say('merchant.charge'))
  },
  code: () => comesUp(INVOICE),
  offline: async () => {
    sdk.sync = 'stale'
    await pass(1000)
  },
  card: async () => {
    sdk.sync = 'synced'
    await pass(1000)
    await tag()
  },
  // The clock is set ahead, since ten minutes of ticks would draw the screen six hundred times.
  expired: () => {
    jest.setSystemTime(NOW + CHARGE_EXPIRY_SECS * 1000 + 60_000)
    return pass(1000)
  },
  paid: () => receives(),
  notice: async tree => {
    native().printer.answers('failed')
    await press(tree, say('merchant.printReceipt'))
    const [copy] = tree.root.findAll(node => node.props.testID === 'paper-copy' && typeof node.type === 'string')
    drawEachSvg(tree)
    await act(() => copy!.props.onLayout())
  },
  receipt: tree => press(tree, say('merchant.sendReceipt')),
  notMade: async tree => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    drawEachSvg(tree, '')
    await press(tree, say('merchant.sendPhoto'))
  },
}
export type Step = keyof typeof STEPS
let answerCreate: (invoice: string) => void = () => undefined
/** The invoice asked for at `creating` comes back. */
export const comesUp = (invoice: string): Promise<void> => act(() => answerCreate(invoice))

/** Has every drawing on screen answer `png`, since react-native-svg draws in its native view. */
export function drawEachSvg(tree: Tree, png = 'iVBORw0KGgo='): void {
  tree.root
    .findAll(node => typeof (node.instance as { toDataURL?: unknown } | null)?.toDataURL === 'function')
    .forEach(node => {
      node.instance.toDataURL = (done: (drawn: string) => void) => done(png)
    })
}

export const resetReceipt = (): void => native().phone.reset()

/** Walks a sale to `last`, and hands each step on the way to `at`. */
export async function walkTo(tree: Tree, last: Step, at: (step: Step) => void = () => undefined): Promise<void> {
  for (const step of Object.keys(STEPS)) {
    await STEPS[step]!(tree)
    at(step)
    if (step === last) {
      return
    }
  }
}
