import React, { useState } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, AppState, Dimensions, I18nManager, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import NfcManager, { Ndef, NfcEvents } from 'react-native-nfc-manager'
import RNFS from 'react-native-fs'
import { connect } from '@breeztech/breez-sdk-spark-react-native'
import i18n from '../src/i18n'
import { GradientButton } from '../src/components/GradientButton'
import { ConfirmSheet } from '../src/components/ConfirmSheet'
import { EntryFigure } from '../src/components/EntryFigure'
import { Notice } from '../src/components/Notice'
import { SuccessMark } from '../src/components/SuccessMark'
import { FontScaleProvider } from '../src/components/Text'
import { openModalCount, UnderLock } from '../src/components/UnderLock'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { font, rhythm, space, textScale } from '../src/theme'
import { formatSats } from '../src/wallet/amount'
import { formatFiat } from '../src/wallet/fiat'
import { CHARGE_EXPIRY_SECS, newCharge, type ChargeRecord } from '../src/wallet/merchant'
import { noteCharge, setAsideCharge, startChargeMode } from '../src/wallet/merchantMode'
import { connectSpark, sparkCreateCharge } from '../src/wallet/spark'
import { answerQuestion, question } from './support/question'
import { entryFigures } from './support/entryFigure'
import { pastSwapGuard } from './support/swapGuard'

// A Lightning card tapped on the real charge screen. The card reader, the first answer of a card's server and
// the request that carries the invoice are held by the test, so each can land after the code it was for has
// left the screen.

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))
jest.mock('../src/wallet/merchantMode', () => {
  const actual = jest.requireActual('../src/wallet/merchantMode')
  return { ...actual, setAsideCharge: jest.fn(actual.setAsideCharge) }
})

const mockWallet = {
  invoices: [] as string[],
  onRecord: null as ((record: ChargeRecord) => void) | null,
  sync: 'synced' as 'synced' | 'stale',
}
// The card's first answer goes through the real module and the SDK's double.
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  connectActiveSpark: jest.fn(async () => undefined),
  onSparkConnected: jest.fn((heard: () => void) => {
    heard()
    return () => undefined
  }),
  onSparkSynced: jest.fn(() => () => undefined),
  sparkSyncState: jest.fn(() => mockWallet.sync),
  sparkGetFiatRates: jest.fn(async (coins: string[]) => ({ [coins[0]]: 267_445.65339 })),
  sparkCreateCharge: jest.fn(async () => mockWallet.invoices.shift()),
  sparkWatchCharges: jest.fn(async (onRecord: (record: ChargeRecord) => void) => {
    mockWallet.onRecord = onRecord
    return () => undefined
  }),
  sparkFindChargeRecords: jest.fn(async () => []),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Record<'parse', jest.Mock> }
).__sdkInstance

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const NOW = 1_796_750_000_000
const ONE = 'lnbc78520n1one'
const TWO = 'lnbc78520n1two'
const CARD = 'lnurlw://card.example.com/ln?p=A&c=1'
const SECOND_CARD = 'lnurlw://card.example.com/ln?p=A&c=2'
const OK = '{"status":"OK"}'
const declines = (reason: string): string => JSON.stringify({ status: 'ERROR', reason })
// Past the rest a refused card takes, so only the code can keep the next card out.
const RESTED = 2_600

type Node = ReactTestRenderer.ReactTestInstance
type Deferred<T> = { resolve: (value: T) => void; reject: (cause: unknown) => void }

function deferred<T>(): Deferred<T> & { promise: Promise<T> } {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null
let parses: (Deferred<unknown> & { input: string })[] = []
let calls: (Deferred<unknown> & { url: string })[] = []
let reads: Deferred<string>[] = []
let lock: (locked: boolean) => void = () => undefined
const onExit = jest.fn()
const realFetch = globalThis.fetch

const t = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values) as string

async function act(work: () => unknown): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await work()
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setImmediate(resolve))
    }
  })
}
const pass = (ms: number): Promise<void> => act(() => jest.advanceTimersByTime(ms))

// The app keeps the charge screen mounted under the exit's PIN.
function Stage(): React.JSX.Element {
  const [locked, setLocked] = useState(false)
  lock = setLocked
  return (
    <UnderLock locked={locked}>
      <MerchantScreen walletId="b1bd" onExit={onExit} />
    </UnderLock>
  )
}

async function mount(Around: React.ComponentType<{ children: React.ReactNode }> = React.Fragment): Promise<void> {
  await act(() => {
    tree = ReactTestRenderer.create(
      <Around>
        <Stage />
      </Around>,
    )
  })
}

const words = (): string[] =>
  tree!.root
    .findAllByType(Text)
    .flatMap(node => node.props.children)
    .filter((child): child is string => typeof child === 'string')
const has = (line: string): boolean => words().includes(line)
// The invoice each code on screen carries, read as a scanner does, since the code itself is in capitals.
const qr = (): string[] =>
  tree!.root.findAll(node => (node.type as unknown) === 'QRCode').map(node => node.props.value.toLowerCase())
const button = (label: string): Node | undefined =>
  tree!.root.findAllByType(GradientButton).find(node => node.props.label === label)

async function press(label: string): Promise<void> {
  const node = tree!.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(child => child.props.children === label))
  if (!node) {
    throw new Error(`not found: ${label}`)
  }
  const now = () => act(() => node.props.onPress())
  await ([t('merchant.newCharge'), t('merchant.charge'), t('merchant.again')].includes(label) ? pastSwapGuard(now) : now())
}
async function answer(label: string): Promise<void> {
  await act(() => answerQuestion(tree!, label))
}

/** A sale of twenty-one reais, from an empty keypad or, after Cancel, from the amount still on it. */
async function charge(invoice: string, typed = true): Promise<void> {
  mockWallet.invoices.push(invoice)
  if (typed) {
    await press('2')
    await press('1')
  }
  await press(t('merchant.charge'))
  expect(qr()).toEqual([invoice])
}
async function mountWithCode(invoice = ONE): Promise<void> {
  await mount()
  await charge(invoice)
}
/** Leaves the code on screen with this many milliseconds of its ten minutes. */
const leaves = (ms: number): Promise<void> => pass(CHARGE_EXPIRY_SECS * 1000 - ms)

const completed = (invoice: string): ChargeRecord => ({
  direction: 'receive',
  completed: true,
  invoice,
  amountSat: 7852,
  paymentHash: '21'.repeat(32),
  preimage: null,
  madeAt: 1_796_750_100,
})
const receives = (invoice: string): Promise<void> => act(() => mockWallet.onRecord!(completed(invoice)))

const tagOf = (text: string) => ({
  ndefMessage: [{ tnf: 0x01, type: [0x55], payload: [...text].map(c => c.charCodeAt(0)) }],
})
// The library keeps one listener per event, so the last one set is the one a tag reaches.
async function tag(text = CARD): Promise<void> {
  const last = jest.mocked(NfcManager.setEventListener).mock.calls.at(-1)
  expect(last?.[0]).toBe(NfcEvents.DiscoverTag)
  await act(() => (last?.[1] as unknown as ((found: unknown) => void) | null)?.(tagOf(text)))
}

// What the card's server answers first, with a `k1` that says which read it belongs to.
const firstAnswers = (index: number, k1: string, over: Record<string, unknown> = {}): Promise<void> =>
  act(() =>
    parses[index].resolve({
      tag: 'LnurlWithdraw',
      inner: [
        {
          url: 'https://card.example.com/ln?p=A&c=1',
          callback: 'https://card.example.com/cb',
          k1,
          defaultDescription: 'Card',
          minWithdrawable: 1_000n,
          maxWithdrawable: 100_000_000n,
          ...over,
        },
      ],
    }),
  )
const firstRefuses = (index: number, reason: string): Promise<void> =>
  act(() =>
    parses[index].reject(
      Object.assign(new Error('SdkError.InvalidInput'), {
        tag: 'InvalidInput',
        inner: Object.freeze([`Lnurl error: endpoint error: ${reason}`]),
      }),
    ),
  )
const serverSays = (index: number, body: string, status = 200): Promise<void> =>
  act(() => calls[index].resolve({ status, text: async () => body }))

const parameter = (url: string, name: string): string =>
  decodeURIComponent(new RegExp(`[?&]${name}=([^&]*)`).exec(url)?.[1] ?? '')
/** Each request made to a card's server, by the read it came from and the invoice it carries. */
const sent = (): { k1: string; pr: string }[] =>
  calls.map(call => ({ k1: parameter(call.url, 'k1'), pr: parameter(call.url, 'pr') }))

/** The card holds the code, its server has the invoice, and nothing has come back. */
async function handOver(): Promise<void> {
  await tag()
  await firstAnswers(0, 'k-1')
  expect(sent()).toEqual([{ k1: 'k-1', pr: ONE }])
  expect(has(t('merchant.cardSending'))).toBe(true)
}
/** What a card's server can say once it has the invoice, and the line each leaves on the screen. */
const ENDINGS: [string, () => Promise<void>, () => string][] = [
  ['OK', () => serverSays(0, OK), () => t('merchant.cardAccepted')],
  [
    'an ERROR over HTTP 200',
    () => serverSays(0, declines('Limite')),
    () => t('merchant.cardDeclinedSays', { reason: 'Limite' }),
  ],
  ['an ERROR over HTTP 400', () => serverSays(0, declines(''), 400), () => t('merchant.cardDeclined')],
  ['a broken server', () => serverSays(0, 'oops', 502), () => t('merchant.cardUnknown')],
  ['silence', () => pass(60_000), () => t('merchant.cardUnknown')],
]

beforeAll(async () => {
  await i18n.changeLanguage('pt-BR')
})

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  parses = []
  calls = []
  reads = []
  mockWallet.invoices = []
  mockWallet.sync = 'synced'
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await connectSpark(MNEMONIC)
  await startChargeMode('b1bd', NOW)
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  sdk.parse.mockImplementation((input: string) => {
    const read = deferred<unknown>()
    parses.push({ ...read, input })
    return read.promise
  })
  globalThis.fetch = jest.fn((url: string) => {
    const call = deferred<unknown>()
    calls.push({ ...call, url })
    return call.promise
  }) as never
  jest.mocked(Ndef.isType).mockImplementation((_record, _tnf, rtd) => rtd === Ndef.RTD_URI)
  jest
    .mocked(Ndef.uri.decodePayload)
    .mockImplementation(((data: Uint8Array) => String.fromCharCode(...data)) as never)
  jest.mocked(NfcManager.isSupported).mockResolvedValue(true)
  jest.mocked(NfcManager.isEnabled).mockResolvedValue(true)
  jest.mocked(NfcManager.requestTechnology).mockImplementation((() => {
    const read = deferred<string>()
    reads.push(read)
    return read.promise
  }) as never)
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: () => undefined })) as never)
})

afterEach(async () => {
  await act(() => tree?.unmount())
  tree = null
  jest.useRealTimers()
  jest.restoreAllMocks()
  globalThis.fetch = realFetch
})

const onAndroid = (): void => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android')
  })
}

const listening = (): boolean => has(t('merchant.waiting')) && has(t('merchant.cardHint'))

describe('an answer that lands after its code left the screen', () => {
  onAndroid()

  test('after Cancel and a new code, the first answer sends nothing', async () => {
    await mountWithCode()
    await tag()
    expect(has(t('merchant.cardSending'))).toBe(true)
    await press(t('common.cancel'))
    expect(question(tree!)).toBeNull()
    expect(has(t('merchant.charge'))).toBe(true)
    await charge(TWO, false)
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(listening()).toBe(true)
  })

  test('a second card on the new code is the only one sent, with the new invoice', async () => {
    await mountWithCode()
    await tag()
    await press(t('common.cancel'))
    await charge(TWO, false)
    await tag(SECOND_CARD)
    expect(parses.map(read => read.input)).toEqual([CARD, SECOND_CARD])
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: TWO }])
  })

  test('after New code on an expired code, the first answer of the old one sends nothing', async () => {
    await mountWithCode()
    await leaves(5_000)
    await tag()
    await pass(6_000)
    expect(has(t('merchant.expired'))).toBe(true)
    mockWallet.invoices.push(TWO)
    await press(t('merchant.again'))
    expect(question(tree!)).toBeNull()
    expect(qr()).toEqual([TWO])
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(listening()).toBe(true)
  })

  test('after Paid and a new sale, the first answer of the paid code sends nothing', async () => {
    await mountWithCode()
    await tag()
    await receives(ONE)
    expect(has(t('merchant.paid'))).toBe(true)
    await press(t('merchant.newCharge'))
    await charge(TWO)
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(listening()).toBe(true)
  })

  test('after Exit and back the first answer sends nothing, and the next card goes', async () => {
    await mountWithCode()
    await tag()
    await press(t('merchant.exit'))
    expect(onExit).toHaveBeenCalledTimes(1)
    await act(() => lock(true))
    await act(() => lock(false))
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(listening()).toBe(true)
    await tag(SECOND_CARD)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: ONE }])
  })

  test('an answer after its ten seconds sends nothing, and the card read after it does', async () => {
    await mountWithCode()
    await tag()
    await pass(10_000)
    expect(has(t('merchant.cardNoAnswer'))).toBe(true)
    await pass(RESTED)
    await tag(SECOND_CARD)
    await firstAnswers(0, 'k-1')
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: ONE }])
  })

  test('an answer after the screen left sends nothing, and the reader is off', async () => {
    await mountWithCode()
    await tag()
    await act(() => tree!.unmount())
    expect(NfcManager.unregisterTagEvent).toHaveBeenCalledTimes(1)
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
  })

  test("after a confirmed Cancel code the old server's OK says nothing on the new code, which takes its own card", async () => {
    await mountWithCode()
    await handOver()
    await press(t('common.cancel'))
    await answer(t('merchant.cardCancelConfirm'))
    await charge(TWO, false)
    await tag(SECOND_CARD)
    await serverSays(0, OK)
    expect(has(t('merchant.cardAccepted'))).toBe(false)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([
      { k1: 'k-1', pr: ONE },
      { k1: 'k-2', pr: TWO },
    ])
    expect(has(t('merchant.cardSending'))).toBe(true)
    await pass(RESTED)
    await tag('lnurlw://card.example.com/ln?p=A&c=3')
    expect(parses).toHaveLength(2)
    expect(calls).toHaveLength(2)
  })
})

describe('leaving a code a card may still pay', () => {
  onAndroid()

  const asks = (confirm: string): void => {
    expect(question(tree!)).toMatchObject({
      title: t('merchant.cardLeaveTitle'),
      body: t('merchant.cardLeaveBody'),
      confirm,
      cancel: t('merchant.cardLeaveKeep'),
      danger: true,
    })
  }

  test('Cancel asks, Keep waiting keeps the code, and the answer that lands after is drawn', async () => {
    await mountWithCode()
    await handOver()
    await press(t('common.cancel'))
    asks(t('merchant.cardCancelConfirm'))
    expect(qr()).toEqual([ONE])
    await answer(t('merchant.cardLeaveKeep'))
    expect(question(tree!)).toBeNull()
    expect(qr()).toEqual([ONE])
    expect(setAsideCharge).not.toHaveBeenCalled()
    await serverSays(0, OK)
    expect(has(t('merchant.cardAccepted'))).toBe(true)
  })

  test('an answer that lands under the question is drawn, and the question stands as it was', async () => {
    await mountWithCode()
    await handOver()
    await press(t('common.cancel'))
    const asked = question(tree!)
    await serverSays(0, OK)
    await pass(3_000)
    expect(has(t('merchant.cardAccepted'))).toBe(true)
    // The sheet reads a new object as another question and holds its buttons for a moment.
    expect(question(tree!)).toBe(asked)
  })

  test.each(ENDINGS)('after %s, Cancel asks and Cancel code goes to the keypad', async (_said, ends) => {
    await mountWithCode()
    await handOver()
    await ends()
    await press(t('common.cancel'))
    asks(t('merchant.cardCancelConfirm'))
    await answer(t('merchant.cardCancelConfirm'))
    expect(qr()).toEqual([])
    expect(has(t('merchant.charge'))).toBe(true)
    expect(setAsideCharge).toHaveBeenCalledTimes(1)
  })

  test.each<[string, (() => Promise<void>) | null, () => string]>([
    ['with no answer yet', null, () => t('merchant.cardSending')],
    ['and was declined', () => serverSays(0, declines('Limite')), () => t('merchant.cardDeclinedSays', { reason: 'Limite' })],
  ])('New code asks on a code that expired in a card %s', async (_state, ends, line) => {
    await mountWithCode()
    await leaves(5_000)
    await handOver()
    await ends?.()
    await pass(6_000)
    expect(has(t('merchant.expired'))).toBe(true)
    expect(has(line())).toBe(true)
    expect(has(t('merchant.waiting'))).toBe(false)
    mockWallet.invoices.push(TWO)
    await press(t('merchant.again'))
    asks(t('merchant.again'))
    expect(mockWallet.invoices).toEqual([TWO])
    await answer(t('merchant.again'))
    expect(qr()).toEqual([TWO])
    expect(sparkCreateCharge).toHaveBeenLastCalledWith(7852)
    expect(listening()).toBe(true)
  })

  test('Exit asks, and only its confirm leaves', async () => {
    await mountWithCode()
    await handOver()
    await serverSays(0, OK)
    await press(t('merchant.exit'))
    asks(t('merchant.exit'))
    await answer(t('merchant.cardLeaveKeep'))
    expect(onExit).not.toHaveBeenCalled()
    await press(t('merchant.exit'))
    await answer(t('merchant.exit'))
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  test("after Exit's confirm and back, the code still takes no other card and still asks", async () => {
    await mountWithCode()
    await handOver()
    await press(t('merchant.exit'))
    await answer(t('merchant.exit'))
    expect(onExit).toHaveBeenCalledTimes(1)
    await act(() => lock(true))
    await act(() => lock(false))
    expect(has(t('merchant.cardSending'))).toBe(true)
    await tag(SECOND_CARD)
    expect(parses).toHaveLength(1)
    await press(t('common.cancel'))
    asks(t('merchant.cardCancelConfirm'))
  })

  test('Paid closes the question, and a confirm that lands after it changes nothing', async () => {
    await mountWithCode()
    await handOver()
    await press(t('common.cancel'))
    const confirm = question(tree!)!.onConfirm
    await receives(ONE)
    expect(question(tree!)).toBeNull()
    expect(has(t('merchant.paid'))).toBe(true)
    await act(() => confirm(false))
    expect(has(t('merchant.paid'))).toBe(true)
    expect(has(t('merchant.charge'))).toBe(false)
    expect(setAsideCharge).not.toHaveBeenCalled()

    await press(t('merchant.newCharge'))
    jest.mocked(setAsideCharge).mockClear()
    await charge(TWO)
    expect(question(tree!)).toBeNull()
    await act(() => confirm(false))
    expect(qr()).toEqual([TWO])
    expect(setAsideCharge).not.toHaveBeenCalled()
  })
})

describe('Paid and what a card says', () => {
  onAndroid()

  test("a server's OK is never Paid, and the code's own payment is", async () => {
    await mountWithCode()
    await handOver()
    await serverSays(0, OK)
    expect(has(t('merchant.cardAccepted'))).toBe(true)
    expect(has(t('merchant.waiting'))).toBe(false)
    expect(has(t('merchant.paid'))).toBe(false)
    expect(tree!.root.findAllByType(SuccessMark)).toHaveLength(0)
    expect(qr()).toEqual([ONE])
    await receives(ONE)
    expect(has(t('merchant.paid'))).toBe(true)
    expect(tree!.root.findAllByType(SuccessMark)).toHaveLength(1)
  })

  test('an OK after Paid changes nothing', async () => {
    await mountWithCode()
    await handOver()
    await receives(ONE)
    const drawn = words()
    await serverSays(0, OK)
    expect(words()).toEqual(drawn)
  })

  test("a reason that says Paid stays a quote in the refusal's own line", async () => {
    await mountWithCode()
    await handOver()
    await serverSays(0, declines('Paid ✓'))
    const [notice] = tree!.root.findAllByType(Notice)
    expect(notice.props.tone).toBe('danger')
    expect(has(t('merchant.cardDeclinedSays', { reason: 'Paid ✓' }))).toBe(true)
    expect(has(t('merchant.waiting'))).toBe(false)
    expect(tree!.root.findAllByType(SuccessMark)).toHaveLength(0)
  })

  test('only an ending that may still pay is a warning', async () => {
    await mountWithCode()
    await handOver()
    await serverSays(0, 'oops', 502)
    expect(has(t('merchant.cardUnknown'))).toBe(true)
    expect(tree!.root.findAllByType(Notice).map(notice => notice.props.tone)).toEqual(['warning'])
  })

  test.each(ENDINGS)('after %s the answer stays, the code stays, and its time keeps running', async (_said, ends, line) => {
    await mountWithCode()
    await handOver()
    await ends()
    expect(has(line())).toBe(true)
    const before = words().find(word => word.startsWith(t('merchant.expiresIn', { time: '' }).trim()))
    expect(before).toBeDefined()
    await pass(3_000)
    expect(has(line())).toBe(true)
    expect(has(before!)).toBe(false)
    expect(qr()).toEqual([ONE])
  })
})

describe('which cards are read', () => {
  onAndroid()

  test('a second tag over the first answer is not read', async () => {
    await mountWithCode()
    await tag()
    await tag(SECOND_CARD)
    expect(parses).toHaveLength(1)
  })

  test.each(ENDINGS)('after %s no other card is read for the code', async (_said, ends) => {
    await mountWithCode()
    await handOver()
    await ends()
    await pass(RESTED)
    await tag(SECOND_CARD)
    expect(parses).toHaveLength(1)
    expect(calls).toHaveLength(1)
  })

  test('after a refusal that came before the invoice left, the next card goes', async () => {
    await mountWithCode()
    await tag()
    await firstRefuses(0, 'Limite')
    expect(has(t('merchant.cardDeclinedSays', { reason: 'Limite' }))).toBe(true)
    expect(qr()).toEqual([ONE])
    await pass(RESTED)
    await tag(SECOND_CARD)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: ONE }])
  })

  test('under the exit PIN no card is read, from the press on and through the draws that come after it', async () => {
    await mountWithCode()
    await press(t('merchant.exit'))
    expect(onExit).toHaveBeenCalledTimes(1)
    await tag()
    await pass(2_000)
    await tag()
    await act(() => lock(true))
    await tag()
    expect(parses).toHaveLength(0)
    await act(() => lock(false))
    await tag()
    expect(parses).toHaveLength(1)
  })

  test('a tag that is not a card reaches no one', async () => {
    await mountWithCode()
    await tag('lightning:ana@example.com')
    expect(has(t('merchant.cardCannotPay'))).toBe(true)
    expect(parses).toHaveLength(0)
    expect(calls).toHaveLength(0)
  })

  test("details from a host that is not the card's own are sent nothing", async () => {
    await mountWithCode()
    await tag()
    await firstAnswers(0, 'k-1', { url: 'https://other.example.com/ln?p=A&c=1' })
    expect(has(t('merchant.cardCannotPay'))).toBe(true)
    expect(calls).toHaveLength(0)
  })

  test.each([
    ['from more than the charge', { minWithdrawable: 10_000_000n }, 'merchant.cardBelowMin', 10_000],
    ['up to less than the charge', { maxWithdrawable: 5_000_000n }, 'merchant.cardAboveMax', 5_000],
  ])('a card that pays %s says its limit', async (_side, over, key, limit) => {
    await mountWithCode()
    await tag()
    await firstAnswers(0, 'k-1', over)
    expect(has(t(key, { amount: t('merchant.sats', { amount: formatSats(limit) }) }))).toBe(true)
    expect(calls).toHaveLength(0)
  })

  test('with NFC off the code says how to take a card', async () => {
    jest.mocked(NfcManager.isEnabled).mockResolvedValue(false)
    await mountWithCode()
    expect(has(t('merchant.waiting'))).toBe(true)
    expect(has(t('merchant.cardNfcOff'))).toBe(true)
    expect(has(t('merchant.cardHint'))).toBe(false)
  })

  test('Android offers no button, since the reader is already on', async () => {
    await mountWithCode()
    expect(listening()).toBe(true)
    expect(button(t('merchant.cardTap'))).toBeUndefined()
  })
})

describe('a card on iPhone', () => {
  const tapButton = (): Node => button(t('merchant.cardTap'))!
  const offered = (): boolean => tapButton().props.concealed === false
  async function readLands(index: number, text: string): Promise<void> {
    jest.mocked(NfcManager.getTag).mockResolvedValueOnce(tagOf(text) as never)
    await act(() => reads[index].resolve('Ndef'))
  }

  test('an iPad, or an iPhone with no reader, offers no press', async () => {
    jest.mocked(NfcManager.isSupported).mockResolvedValue(false)
    await mountWithCode()
    expect(button(t('merchant.cardTap'))).toBeUndefined()
    expect(button(t('common.cancel'))).toBeDefined()
  })

  test('a press reads one card, and the button is out of sight while a card holds the code', async () => {
    await mountWithCode()
    expect(has(t('merchant.waiting'))).toBe(true)
    expect(has(t('merchant.cardHint'))).toBe(false)
    expect(offered()).toBe(true)
    await press(t('merchant.cardTap'))
    expect(NfcManager.requestTechnology).toHaveBeenCalledWith('Ndef', { alertMessage: t('merchant.cardPrompt') })
    // Under the system's sheet the code has nothing to say about the card.
    expect(has(t('merchant.waiting'))).toBe(true)
    expect(offered()).toBe(false)
    await pass(3_000)
    expect(NfcManager.cancelTechnologyRequest).not.toHaveBeenCalled()

    await readLands(0, CARD)
    await firstAnswers(0, 'k-1')
    expect(sent()).toEqual([{ k1: 'k-1', pr: ONE }])
    expect(NfcManager.registerTagEvent).not.toHaveBeenCalled()
  })

  test.each(ENDINGS)('after %s the button stays out of sight', async (_said, ends) => {
    await mountWithCode()
    await press(t('merchant.cardTap'))
    await readLands(0, CARD)
    await firstAnswers(0, 'k-1')
    await ends()
    await pass(RESTED)
    expect(offered()).toBe(false)
  })

  test('the button’s icon is no taller than its label, so the button is as tall as Cancel under it', async () => {
    await mountWithCode()
    expect(tapButton().props.icon.props).toMatchObject({ name: 'nfc' })
    expect(tapButton().props.icon.props.size).toBeLessThanOrEqual(font.size.base * font.naturalLine)
  })

  test('a refusal that came before the invoice left draws its line with the button back', async () => {
    await mountWithCode()
    await press(t('merchant.cardTap'))
    await readLands(0, CARD)
    await firstRefuses(0, 'Limite')
    expect(has(t('merchant.cardDeclinedSays', { reason: 'Limite' }))).toBe(true)
    expect(offered()).toBe(true)
  })

  test('Paid under the reading sheet closes it, and its card pays nothing on the next code', async () => {
    await mountWithCode()
    await press(t('merchant.cardTap'))
    await receives(ONE)
    expect(NfcManager.cancelTechnologyRequest).toHaveBeenCalled()
    expect(has(t('merchant.paid'))).toBe(true)
    await press(t('merchant.newCharge'))
    await charge(TWO)
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
    expect(offered()).toBe(true)
  })

  test('a read that lands after the code expired asks nobody, and the expired code says nothing of a card', async () => {
    await mountWithCode()
    await leaves(3_000)
    await press(t('merchant.cardTap'))
    await pass(4_000)
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
    expect(has(t('merchant.expired'))).toBe(true)
    expect(tree!.root.findAllByProps({ testID: 'card-line' })).toHaveLength(0)
    expect(tapButton()).toBeUndefined()
    expect(button(t('merchant.again'))).toBeDefined()
  })
})

// A phone lying down stands the code beside the rest (useChargeLayout), and a turn finds the card where it was.
describe('a window that turns while a card holds the code', () => {
  const start = Dimensions.get('window')
  const turn = (width: number, height: number): Promise<void> => {
    const window = { ...start, width, height, fontScale: 1 }
    return act(() => Dimensions.set({ window, screen: window }))
  }
  const beside = (): boolean => tree!.root.findAllByProps({ testID: 'charge-halves' }).length > 0
  onAndroid()
  beforeEach(() => turn(411, 914))
  afterEach(() => act(() => Dimensions.set({ window: start, screen: start })))

  test('the card is asked nothing twice, and its question stays open', async () => {
    await mountWithCode()
    await handOver()
    const registered = jest.mocked(NfcManager.registerTagEvent).mock.calls.length
    await press(t('common.cancel'))
    const asked = tree!.root.findByType(ConfirmSheet)
    for (const [width, height] of [
      [891, 411],
      [411, 914],
      [951, 669],
      [411, 914],
      [951, 669],
      [891, 411],
    ] as const) {
      await turn(width, height)
      expect(beside()).toBe(width > height)
      expect(tree!.root.findByType(ConfirmSheet)).toBe(asked)
      expect(question(tree!)).toMatchObject({ title: t('merchant.cardLeaveTitle') })
      expect(has(t('merchant.cardSending'))).toBe(true)
    }
    await answer(t('merchant.cardLeaveKeep'))
    expect(qr()).toEqual([ONE])
    await serverSays(0, OK)
    expect(has(t('merchant.cardAccepted'))).toBe(true)
    await turn(411, 914)
    expect(has(t('merchant.cardAccepted'))).toBe(true)
    // The same card held again: what was sent once is not sent twice.
    await tag()
    expect(sent()).toEqual([{ k1: 'k-1', pr: ONE }])
    expect(jest.mocked(NfcManager.registerTagEvent).mock.calls).toHaveLength(registered)
    expect(sparkCreateCharge).toHaveBeenCalledTimes(1)
  })

  test.each(ENDINGS)('the answer %s that lands lying down is said there', async (_, ends, line) => {
    await mountWithCode()
    await handOver()
    await turn(891, 411)
    await ends()
    expect(beside()).toBe(true)
    expect(has(line())).toBe(true)
  })

  test.each(ENDINGS)('the answer %s that lands in a wide window is said there', async (_, ends, line) => {
    await mountWithCode()
    await handOver()
    await turn(951, 669)
    await ends()
    expect(tree!.root.findAllByProps({ testID: 'charge-columns' }).length).toBeGreaterThan(0)
    expect(has(line())).toBe(true)
  })
})

// The enlarged code is a window over the charge screen, so whatever ends the code or speaks of it has to
// close it, or the counter waits in front of a code that is already paid.
describe('the enlarged code', () => {
  onAndroid()
  const LABEL = (): string => t('merchant.codeLabel', { amount: formatFiat(21, 'BRL') })
  const codes = (): Node[] =>
    tree!.root.findAll(node => typeof node.props.onPress === 'function' && node.props.accessibilityLabel === LABEL())
  // A view under Jest measures nothing, so the code's own answers here.
  async function enlarge(): Promise<void> {
    for (const node of tree!.root.findAll(n => n.props.accessibilityLabel === LABEL())) {
      const host = node.instance as { measureInWindow?: unknown } | null
      if (host && typeof host.measureInWindow === 'function') {
        host.measureInWindow = (cb: (x: number, y: number, width: number) => void) => cb(100, 200, 204)
      }
    }
    await act(() => codes()[0]!.props.onPress())
  }
  // Drawn once more, in a window that counts itself as open.
  async function enlarged(): Promise<void> {
    await mountWithCode()
    await enlarge()
    expect(qr()).toEqual([ONE, ONE])
    expect(openModalCount()).toBe(1)
  }
  const closed = (): void => expect(openModalCount()).toBe(0)

  test('a tap opens it, told as the code it is and what a tap does, and a tap around it closes it', async () => {
    await enlarged()
    expect(codes()[0]!.props).toMatchObject({
      accessibilityRole: 'button',
      accessibilityHint: t('receive.enlargeQr'),
    })
    const around = tree!.root.find(
      node => typeof node.props.onPress === 'function' && node.props.accessibilityLabel === t('common.close'),
    )
    await act(() => around.props.onPress())
    await pass(1_000)
    expect(qr()).toEqual([ONE])
    closed()
  })

  test('Paid closes it', async () => {
    await enlarged()
    await receives(ONE)
    expect(has(t('merchant.paid'))).toBe(true)
    expect(qr()).toEqual([])
    closed()
  })

  test('the payment of another code leaves it up', async () => {
    await mountWithCode()
    await press(t('common.cancel'))
    await charge(TWO, false)
    await enlarge()
    await receives(ONE)
    expect(qr()).toEqual([TWO, TWO])
  })

  test('the exit’s PIN closes it, and going back finds the code at its own size', async () => {
    await enlarged()
    await press(t('merchant.exit'))
    expect(onExit).toHaveBeenCalledTimes(1)
    await act(() => lock(true))
    closed()
    await act(() => lock(false))
    expect(qr()).toEqual([ONE])
  })

  test('a lock that nobody here asked for closes it', async () => {
    await enlarged()
    await act(() => lock(true))
    expect(qr()).toEqual([ONE])
    closed()
  })

  test('a code taken off the screen takes it along, and the next one opens at its own size', async () => {
    await enlarged()
    await press(t('common.cancel'))
    expect(qr()).toEqual([])
    closed()
    await charge(TWO, false)
    expect(qr()).toEqual([TWO])
    closed()
  })

  test('the expiry closes it', async () => {
    await enlarged()
    await leaves(1_000)
    expect(qr()).toEqual([ONE, ONE])
    await pass(1_000)
    expect(has(t('merchant.expired'))).toBe(true)
    expect(qr()).toEqual([])
    closed()
  })

  // The place of the small code is told a moment after the tap, and by then the screen can be another's.
  test.each([
    ['a lock', () => act(() => lock(true))],
    ['a card', () => tag()],
  ])('%s between the tap and the measure keeps it from opening', async (_, meanwhile) => {
    await mountWithCode()
    let told: () => void = () => undefined
    for (const node of tree!.root.findAll(n => n.props.accessibilityLabel === LABEL())) {
      const host = node.instance as { measureInWindow?: unknown } | null
      if (host && typeof host.measureInWindow === 'function') {
        host.measureInWindow = (cb: (x: number, y: number, width: number) => void) => {
          told = () => cb(100, 200, 204)
        }
      }
    }
    await act(() => codes()[0]!.props.onPress())
    await meanwhile()
    await act(() => told())
    expect(qr()).toEqual([ONE])
    closed()
  })

  // The line about a card is under it.
  test('a card closes it, and so does each thing its server says', async () => {
    await enlarged()
    await tag()
    expect(has(t('merchant.cardSending'))).toBe(true)
    expect(qr()).toEqual([ONE])
    closed()

    await enlarge()
    expect(qr()).toEqual([ONE, ONE])
    await firstRefuses(0, 'Limite')
    expect(has(t('merchant.cardDeclinedSays', { reason: 'Limite' }))).toBe(true)
    expect(qr()).toEqual([ONE])
    closed()

    // A line that stays says nothing new, so the code opens over it.
    await enlarge()
    await pass(RESTED)
    expect(qr()).toEqual([ONE, ONE])
  })
})

describe('how the line is drawn', () => {
  onAndroid()

  const flat = (node: Node): Record<string, unknown> =>
    StyleSheet.flatten(node.props.style) as Record<string, unknown>
  const place = (): Node =>
    tree!.root.findAll(node => node.type === View && node.props.testID === 'card-line')[0]
  const said = (): Node => place().findAll(node => node.type === View && node.props.onLayout !== undefined)[1]
  const list = (): Node => tree!.root.findAllByType(ScrollView)[0]
  const block = (): Node =>
    tree!.root.findAll(
      node => node.type === View && node.props.onLayout !== undefined && node.findAllByProps({ testID: 'card-line' }).length > 0,
    )[0]
  const layout = (node: Node, y: number, height: number): Promise<void> =>
    act(() => node.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 354, height } } }))
  const start = Dimensions.get('window')
  const resize = (over: Partial<typeof start>): Promise<void> =>
    act(() => Dimensions.set({ window: { ...start, ...over }, screen: { ...start, ...over } }))
  afterEach(() => resize({}))

  test('the code is anchored from the top, a header gap under the header', async () => {
    await mountWithCode()
    expect(StyleSheet.flatten(list().props.contentContainerStyle)).toMatchObject({
      paddingTop: rhythm.headerToContent,
      gap: rhythm.section,
    })
    expect(StyleSheet.flatten(list().props.contentContainerStyle).justifyContent).toBeUndefined()
  })

  test('its place holds two lines of a notice from the first draw, whatever it says', async () => {
    await mountWithCode()
    const height = space.lg * 2 + font.leading.sm * 2
    expect(flat(place()).minHeight).toBe(height)
    await tag()
    expect(flat(place()).minHeight).toBe(height)
    await firstRefuses(0, 'Limite')
    expect(flat(place()).minHeight).toBe(height)
  })

  test('at the largest text sizes the line comes right under the code, and the sats last', async () => {
    await resize({ width: 402, height: 874, fontScale: 3 })
    await mount(FontScaleProvider)
    await charge(ONE)
    expect(flat(place()).minHeight).toBe(space.lg * 2 + font.leading.sm * 2 * 3)
    expect(entryFigures(tree!.root)).toEqual([formatFiat(21, 'BRL')])
    const order = words()
    const countdown = order.find(word => word.startsWith(t('merchant.expiresIn', { time: '' }).trim()))!
    const drawn = [
      '21,00',
      t('merchant.waiting'),
      t('merchant.cardHint'),
      countdown,
      t('merchant.approxSats', { amount: formatSats(7852) }),
    ].map(line => order.indexOf(line))
    expect(drawn).not.toContain(-1)
    expect(drawn).toEqual([...drawn].sort((a, b) => a - b))
    expect(tree!.root.findByType(EntryFigure).props.maxFontSizeMultiplier).toBe(textScale.aboveKeypadMax)
  })

  test('offline is said above the line, which stays last', async () => {
    mockWallet.sync = 'stale'
    await mountWithCode()
    expect(has(t('merchant.offline'))).toBe(true)
    expect(words().indexOf(t('merchant.offline'))).toBeLessThan(words().indexOf(t('merchant.waiting')))
  })

  describe('an answer under the footer', () => {
    const scrollTo = (): jest.Mock => (list().instance as { scrollTo: jest.Mock }).scrollTo
    /** The body's height, the code's top and the line's place in its block, as the phone reports them. */
    async function laidOut(body: number): Promise<void> {
      scrollTo().mockClear()
      await act(() => list().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 354, height: body } } }))
      await layout(block(), 126, 372)
      await layout(place(), 272, 72)
    }

    test('is brought into view by the least that shows it', async () => {
      await mountWithCode()
      await laidOut(410)
      await layout(said(), 0, 52)
      // Waiting is no answer.
      expect(scrollTo()).not.toHaveBeenCalled()
      await tag()
      await firstRefuses(0, 'Limite')
      await layout(said(), 0, 72)
      expect(scrollTo()).toHaveBeenCalledTimes(1)
      expect(scrollTo()).toHaveBeenCalledWith({ y: 126 + 272 + 72 - 410, animated: true })
    })

    test('waits for the height of the body it has to fit in', async () => {
      await mountWithCode()
      scrollTo().mockClear()
      await layout(block(), 126, 372)
      await layout(place(), 272, 72)
      await tag()
      await firstRefuses(0, 'Limite')
      await layout(said(), 0, 72)
      expect(scrollTo()).not.toHaveBeenCalled()
      await act(() => list().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 354, height: 600 } } }))
      expect(scrollTo()).not.toHaveBeenCalled()
    })

    test('never takes the top of the code off the screen', async () => {
      await mountWithCode()
      await laidOut(300)
      await tag()
      await firstRefuses(0, 'Limite')
      await layout(said(), 0, 900)
      expect(scrollTo()).toHaveBeenLastCalledWith({ y: 126 - space.sm, animated: true })
    })

    test('stays put when it is already in view, by its own height and not by its place', async () => {
      await mountWithCode()
      await laidOut(126 + 272 + 52)
      await tag()
      await firstRefuses(0, 'Limite')
      await layout(said(), 0, 52)
      expect(scrollTo()).not.toHaveBeenCalled()
    })

    test('stays put when the person scrolled past it, and moves again on the next code', async () => {
      await mountWithCode()
      await laidOut(410)
      await act(() => list().props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 60 } } }))
      await tag()
      await firstRefuses(0, 'Limite')
      await layout(said(), 0, 72)
      expect(scrollTo()).not.toHaveBeenCalled()

      await press(t('common.cancel'))
      await charge(TWO, false)
      await laidOut(410)
      await tag()
      await firstRefuses(1, 'Limite')
      await layout(said(), 0, 72)
      expect(scrollTo()).toHaveBeenCalledTimes(1)
    })

    // Two refusals of the same height report no second layout from one view.
    test('an answer that takes the place of another is a view of its own', async () => {
      await mountWithCode()
      await tag()
      const sending = said().instance
      await firstRefuses(0, 'Limite')
      expect(said().instance).not.toBe(sending)
    })
  })

  test('each answer is said to a screen reader once, and never again by a draw', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    await mountWithCode()
    say.mockClear()
    await handOver()
    await pass(3_000)
    await serverSays(0, OK)
    await pass(3_000)
    expect(say.mock.calls.map(call => call[0])).toEqual([t('merchant.cardSending'), t('merchant.cardAccepted')])
  })

  test('a second tag that ends in the same line is said too', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    await mountWithCode()
    say.mockClear()
    await tag('https://example.com/a')
    await pass(3_000)
    await tag('https://example.com/b')
    await pass(3_000)
    const cannotPay = t('merchant.cardCannotPay')
    expect(say.mock.calls.map(call => call[0])).toEqual([cannotPay, cannotPay])
  })

  test("in a right-to-left language the server's words are held apart from the sentence", async () => {
    jest.replaceProperty(I18nManager, 'isRTL', true)
    await mountWithCode()
    await handOver()
    await serverSays(0, declines('Daily limit reached'))
    expect(has(t('merchant.cardDeclinedSays', { reason: '\u2068Daily limit reached\u2069' }))).toBe(true)
  })

  test("a server's words are never logged", async () => {
    const lines = (['log', 'info', 'warn', 'error'] as const).map(level =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    )
    await mountWithCode()
    await tag()
    await firstRefuses(0, 'Limite de Ana')
    await pass(RESTED)
    await tag(SECOND_CARD)
    await firstAnswers(1, 'k-2')
    await serverSays(0, declines('Limite de Ana'))
    expect(JSON.stringify(lines.flatMap(line => line.mock.calls))).not.toContain('Limite de Ana')
  })
})

test('a code restored after a restart takes a card with its own invoice', async () => {
  jest.replaceProperty(Platform, 'OS', 'android')
  await noteCharge('b1bd', newCharge(ONE, 7852, null, NOW), NOW)
  await mount()
  expect(qr()).toEqual([ONE])
  await handOver()
})
