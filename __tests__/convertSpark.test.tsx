import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Animated, Dimensions, ScrollView, StyleSheet, Text } from 'react-native'
import i18n from '../src/i18n'
import { SdkError } from '@breeztech/breez-sdk-spark-react-native'
import { SpendHeldByExit } from '../src/wallet/errors'
import { ConvertSpark } from '../src/screens/ConvertSpark'
import { AmountSheet } from '../src/components/AmountSheet'
import { FigureRow } from '../src/components/FigureRow'
import { Sheet } from '../src/components/Sheet'
import { Txt } from '../src/components/Txt'
import { AssetIcon } from '../src/components/AssetIcon'
import { figuresHeldOut, figuresIn, hostParent, textOf } from './support/figureFit'
import { markedInOpenPicker } from './support/pickerMark'
import { palettes, touch } from '../src/theme'
import {
  sparkGetWalletInfo,
  sparkGetFiatRates,
  sparkPrepareConvert,
  sparkPrepareConvertBySpend,
  sparkConfirmConvert,
  sparkConversionLimits,
  sparkConversionsInFlight,
  sparkDiscardConvertQuote,
  sparkGetStableBalance,
  sparkListFiatCurrencies,
  sparkRefreshWallet,
} from '../src/wallet/spark'
import { KNOWN_SPARK_TOKENS, SPARK_BTC } from '../src/wallet/sparkConvert'
import { AssetPickerSheet } from '../src/components/AssetPickerSheet'
import { ReceivedOverlay } from '../src/components/ReceivedOverlay'
import { addToken } from '../src/wallet/tokenPrefs'
import { DEPIX, USDB } from '../src/wallet/tokens'
import { BITCOIN_ASSET_ID } from '../src/wallet/assets'
import { saveDisplayCurrency } from '../src/wallet/settings'
import RNFS from 'react-native-fs'
import { getCurrencies } from 'react-native-localize'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// The stock mock's region answer, made settable so a test can place the device outside the US.
const STOCK_DEVICE_CURRENCIES = ['USD', 'EUR']
jest.mock('react-native-localize', () => ({
  ...jest.requireActual('react-native-localize/mock'),
  // src/i18n reads it once when it loads, before any beforeEach runs, as the app does at boot.
  getCurrencies: jest.fn(() => ['USD', 'EUR']),
}))

let mockDollarMode = false
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => mockDollarMode,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})

// The suites about a peg in reais and about an 18 place figure offer a token that does not convert today,
// since USDB, the one that does, has neither.
const mockAlsoConverts = new Set<string>()
jest.mock('../src/wallet/tokens', () => {
  const actual = jest.requireActual('../src/wallet/tokens')
  return {
    ...actual,
    isConvertible: (id: string) => actual.isConvertible(id) || mockAlsoConverts.has(id),
  }
})

// The screen's first-sync listeners, called by a test to stand for the connection's first Synced.
const mockSynced = new Set<() => void>()
jest.mock('../src/wallet/spark', () => ({
  onSparkConnected: () => () => undefined,
  onSparkSynced: (cb: () => void) => {
    mockSynced.add(cb)
    return () => mockSynced.delete(cb)
  },
  sparkSyncWaitLeftMs: () => 0,
  sparkGetWalletInfo: jest.fn(),
  sparkGetFiatRates: jest.fn(),
  sparkPrepareConvert: jest.fn(),
  sparkPrepareConvertBySpend: jest.fn(),
  sparkConfirmConvert: jest.fn(),
  sparkDiscardConvertQuote: jest.fn(),
  sparkConversionLimits: jest.fn(async () => ({})),
  sparkConversionsInFlight: jest.fn(async () => new Set()),
  sparkRefreshWallet: jest.fn(async () => undefined),
  sparkGetStableBalance: jest.fn(async () => false),
  sparkSubscribeToPayments: jest.fn().mockResolvedValue(() => undefined),
  sparkListFiatCurrencies: jest.fn(async () => []),
}))

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ConvertSpark />)
  })
  return tree
}

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await Promise.resolve()
  })
}

// The cards quote on a debounce, so the timer has to run before Convert enables.
async function settleQuote(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(500)
  })
}

async function pressBtn(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const btn = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === label))
  if (!btn) {
    throw new Error(`button not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    btn.props.onPress()
  })
  await flush()
}

// Sats arrive through AmountSheet.onConfirm. A token's sheet hands on the base units typed, so its
// figure goes in through the keypad, as typed.
async function enterSide(
  tree: ReactTestRenderer.ReactTestRenderer,
  side: 'Send' | 'Receive',
  value: number | string,
): Promise<void> {
  const trigger = tree.root
    .findAll(n => n.props.accessibilityLabel === side && typeof n.props.onPress === 'function')
    .at(-1)
  await ReactTestRenderer.act(async () => {
    trigger?.props.onPress()
  })
  const sheet = tree.root.findByType(AmountSheet)
  if (!sheet.props.tokenBounds) {
    await ReactTestRenderer.act(async () => {
      sheet.props.onConfirm(value)
    })
    return
  }
  for (const key of [...String(value), i18n.t('receive.confirmAmount')]) {
    const button = sheet
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(txt => txt.props.children === key))
    if (!button) {
      throw new Error(`key not found: ${key}`)
    }
    await ReactTestRenderer.act(async () => {
      button.props.onPress()
    })
  }
}

async function enterReceive(tree: ReactTestRenderer.ReactTestRenderer, value: number | string): Promise<void> {
  await enterSide(tree, 'Receive', value)
}

async function enterSend(tree: ReactTestRenderer.ReactTestRenderer, value: number | string): Promise<void> {
  await enterSide(tree, 'Send', value)
}

function textStrings(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(n => {
    const c = n.props.children
    return (Array.isArray(c) ? c : [c]).filter((x): x is string => typeof x === 'string')
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getCurrencies).mockReturnValue(STOCK_DEVICE_CURRENCIES)
  jest.useFakeTimers()
  // With no held tokens the To side falls back to USDB, the only known token.
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 0, tokens: [] })
  jest.mocked(sparkGetFiatRates).mockResolvedValue({ USD: 100_000, BRL: 550_000 })
  jest.mocked(sparkPrepareConvert).mockResolvedValue({
    handle: 'h1',
    spentBaseUnits: 210_000,
    receivedBaseUnits: 10_000_000,
    feeBaseUnits: 500,
  })
  jest.mocked(sparkConfirmConvert).mockResolvedValue('complete')
  jest.mocked(sparkConversionsInFlight).mockReset().mockResolvedValue(new Set())
  jest.mocked(sparkRefreshWallet).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  jest.useRealTimers()
})

test('the receive side waits for the assets, since bitcoin on both sides is no conversion', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<ConvertSpark />)
  })
  const marks = () => tree.root.findAllByType(AssetIcon).length
  expect(marks()).toBe(1)
  await flush()
  await flush()
  expect(marks()).toBe(2)
})

test('an empty side says the amount is a tap away, and a filled one stops saying it', async () => {
  const tree = await render()
  await flush()
  const shown = () => tree.root.findAllByType(Text).filter(n => n.props.children === i18n.t('convert.tapToEnter'))
  expect(shown()).toHaveLength(2)

  await enterReceive(tree, 10)
  expect(shown().length).toBeLessThan(2)
})

test('the words that say to tap open the amount, as the figure above them does', async () => {
  const tree = await render()
  await flush()

  await pressBtn(tree, i18n.t('convert.tapToEnter'))

  expect(tree.root.findByType(AmountSheet).props.visible).toBe(true)
})

test('the line under a filled amount answers no tap', async () => {
  const tree = await render()
  await flush()
  await enterReceive(tree, 10)
  await settleQuote()

  const invitations = tree.root
    .findAll(n => typeof n.props.onPress === 'function' && n.props.accessibilityRole === 'button')
    .filter(n => n.findAllByType(Text).some(t => String(t.props.children).startsWith('≈')))
  expect(invitations).toHaveLength(0)
})

test('the review writes sats one way on every line, with the app\'s spaces', async () => {
  jest.mocked(sparkPrepareConvert).mockResolvedValue({
    handle: 'h2',
    spentBaseUnits: 1_000,
    receivedBaseUnits: 1_000_000,
    feeBaseUnits: 0,
  })
  const tree = await render()
  await flush()
  await enterReceive(tree, 1)
  await settleQuote()
  await pressBtn(tree, 'Convert')

  const shown = textStrings(tree)
  expect(shown).toContain('1\u00a0000 sats')
  expect(shown).toContain('1\u00a0USDB = 1\u00a0000\u00a0sats')
  expect(shown.join(' ')).not.toContain('1,000')
})

// A known minimum with no balance has nothing to say, and the 8pt of an empty line moved the swap
// button each time the quote came and went.
describe('the line between the card and the swap button', () => {
  const limitsLines = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(
      n => typeof n.type === 'string' && StyleSheet.flatten(n.props.style)?.minHeight === 24,
    )

  afterEach(() => {
    jest.mocked(sparkConversionLimits).mockResolvedValue({})
  })

  test('a minimum known with no balance draws no line', async () => {
    jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 800 })
    const tree = await render()
    await flush()

    expect(limitsLines(tree)).toHaveLength(0)
  })

  test.each([
    ['a price', { USD: 100_000, BRL: 550_000 }],
    ['no price', {}],
  ])('a balance holds the line with %s, chips or none', async (_, rates) => {
    jest.mocked(sparkGetFiatRates).mockResolvedValue(rates)
    jest
      .mocked(sparkGetWalletInfo)
      .mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 5_000, tokens: [] })
    const tree = await render()
    await flush()

    expect(limitsLines(tree)).toHaveLength(1)
  })
})

test('receive-driven: the live quote prepares the desired token output and drives the review', async () => {
  const tree = await render()
  await flush()

  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')

  // USDB carries 6 decimals, so 10 USDB is 10_000_000 base units.
  expect(sparkPrepareConvert).toHaveBeenCalledWith(undefined, KNOWN_SPARK_TOKENS[0].id, 10_000_000n)
})

test('the review shows the effective cost, never the SDK fee field', async () => {
  // feeBaseUnits can report far more than a convert costs, so the review computes the effective
  // cost from the amounts instead of trusting that field.
  jest.mocked(sparkPrepareConvert).mockResolvedValue({
    handle: 'h2',
    spentBaseUnits: 210_000,
    receivedBaseUnits: 207_900_000,
    feeBaseUnits: 99_999,
  })
  const tree = await render()
  await flush()

  await enterReceive(tree, 207.9)
  await settleQuote()
  await pressBtn(tree, 'Convert')

  const shown = tree.root.findAllByType(Text).flatMap(n => {
    const c = n.props.children
    return (Array.isArray(c) ? c : [c]).filter((x): x is string => typeof x === 'string')
  })
  expect(shown.some(s => s.includes('%'))).toBe(true)
  expect(shown.join(' ')).not.toContain('99999')
  expect(shown.some(s => s.includes('USDB =') && s.includes('sats'))).toBe(true)
})

// The unit word comes from the locale with the figure, never as a literal beside it.
test('the review rate in sats is written through the locale', async () => {
  jest.mocked(sparkPrepareConvert).mockResolvedValue({
    handle: 'h2',
    spentBaseUnits: 210_000,
    receivedBaseUnits: 207_900_000,
    feeBaseUnits: 0,
  })
  i18n.addResource(i18n.language, 'translation', 'convert.rateSats', '{{ticker}} at {{amount}} satoshis')
  try {
    const tree = await render()
    await flush()
    await enterReceive(tree, 207.9)
    await settleQuote()
    await pressBtn(tree, 'Convert')

    const shown = tree.root.findAllByType(Text).flatMap(n => {
      const c = n.props.children
      return (Array.isArray(c) ? c : [c]).filter((x): x is string => typeof x === 'string')
    })
    expect(shown.some(s => /^USDB at .+ satoshis$/.test(s))).toBe(true)
  } finally {
    i18n.addResource(i18n.language, 'translation', 'convert.rateSats', '1 {{ticker}} = {{amount}} sats')
  }
})

test('send-driven: the card shows the executed spend, not the typed amount (card == review)', async () => {
  // Whole-output rounding executes an 800 sat spend at 797, and a card showing 800 would contradict
  // the review, which reads the same quote.
  jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({
    handle: 'hs',
    spentBaseUnits: 797,
    receivedBaseUnits: 640_000,
    feeBaseUnits: 0,
  })
  const tree = await render()
  await flush()

  await enterSend(tree, 800)
  await settleQuote()

  const cards = textStrings(tree)
  expect(cards).toContain('797')
  expect(cards).not.toContain('800')

  await pressBtn(tree, 'Convert')
  expect(textStrings(tree).some(s => s.includes('797'))).toBe(true)
})

// 100 USDB at 100 000 USD a bitcoin, from a pool that costs 0.4% with 1% of slippage allowed, so the
// quote receives its floor of 98 604 sats.
test('USDB into sats states the pool cost, never the slippage allowed', async () => {
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 0,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 100_000_000 },
    ],
  })
  jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({
    handle: 'hf',
    spentBaseUnits: 100_000_000,
    receivedBaseUnits: 98_604,
    expectedBaseUnits: 99_600,
    feeBaseUnits: 0,
  })
  const tree = await render()
  await flush()
  const sendCard = () => tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
  await ReactTestRenderer.act(async () => sendCard().props.onPickAsset())
  await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))

  await enterSend(tree, 100)
  await settleQuote()
  await pressBtn(tree, 'Convert')

  expect(textStrings(tree)).toContain(i18n.t('convert.feeApprox', { pct: '0.4' }))
})

test('confirms the prepared conversion through its handle', async () => {
  const tree = await render()
  await flush()

  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')
  await pressBtn(tree, 'Confirm conversion')

  expect(sparkConfirmConvert).toHaveBeenCalledWith('h1')
  // The call resolving means the swap was accepted, not that the other asset arrived: it lands as a
  // separate Spark transfer tens of seconds later. So the screen holds rather than celebrating, and
  // the form is still there. Celebrating here would show the success over the old balance and then
  // leave that old number on screen, which reads as a failure and invites a second attempt on a path
  // that moves money.
  const hasConvert = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .some(n => n.findAllByType(Text).some(t => t.props.children === 'Convert'))
  expect(hasConvert).toBe(true)
})

// A conversion with no end yet is drawn with the clock, never called converted, and points at the
// balance, since no record follows it to tell its end.
// The pending line is two sentences, so its overlay stays 10 s, and a completed one keeps the default.
test.each([
  ['pending', 'convert.onTheWay', 'convert.pendingLine', 10_000],
  ['complete', 'convert.done', undefined, undefined],
] as const)('a conversion the SDK calls %s is drawn as such', async (status, label, line, hold) => {
  jest.mocked(sparkConfirmConvert).mockImplementation(async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 0,
      tokens: [
        { identifier: KNOWN_SPARK_TOKENS[0]!.id, ticker: 'USDB', name: 'Bitcoin USD', decimals: 6, balanceBaseUnits: 10_000_000 },
      ],
    })
    return status
  })
  const tree = await render()
  await flush()
  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')
  await pressBtn(tree, 'Confirm conversion')
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(2100)
  })

  const overlay = tree.root.findByType(ReceivedOverlay)
  expect(overlay.props.label).toBe(i18n.t(label))
  expect(overlay.props.pending).toBe(line === undefined ? undefined : i18n.t(line))
  expect(overlay.props.holdMs).toBe(hold)
})

// The SDK waits up to a minute for the provider (DEFAULT_CONVERSION_TIMEOUT_SECS at 0.32.0), and the line
// says that, and where the amount shows, in every language.
test('the pending line says how long a conversion usually takes and where it shows', () => {
  expect(i18n.t('convert.pendingLine')).toBe(
    'It usually takes under a minute. It shows in your balance once it arrives.',
  )
})

// The amounts belong to the conversion that just ran; left in place they read as a second one waiting,
// behind a disabled button, once the balance they came from is spent.
test('closing the success starts an empty form', async () => {
  jest.mocked(sparkConfirmConvert).mockImplementation(async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 0,
      tokens: [
        { identifier: KNOWN_SPARK_TOKENS[0]!.id, ticker: 'USDB', name: 'Bitcoin USD', decimals: 6, balanceBaseUnits: 10_000_000 },
      ],
    })
    return 'complete'
  })
  const tree = await render()
  await flush()
  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')
  await pressBtn(tree, 'Confirm conversion')
  // The success waits for the balance, which is first read after one settle delay.
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(2100)
  })

  const overlay = tree.root.findByType(ReceivedOverlay)
  await ReactTestRenderer.act(async () => overlay.props.onDone())

  const values = tree.root
    .findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)
    .map(card => card.props.value)
  expect(values).toEqual(['', ''])
})

// With the mode on the SDK sweeps loose sats back into USDB, so a leg into bitcoin would cost its fee
// and leave nothing in bitcoin. The context can lag the SDK, which is why the confirm asks it.
describe('a token into bitcoin, on the SDK\'s answer', () => {
  const NEEDS_BITCOIN =
    'With the dollar wallet on, a token can only be converted into dollars, because the bitcoin in between would turn back into dollars.'

  afterEach(() => {
    jest.mocked(sparkGetStableBalance).mockResolvedValue(false)
  })

  async function underReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 5_000,
      tokens: [
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 10_000_000 },
      ],
    })
    const tree = await render()
    await flush()
    const send = tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
    await ReactTestRenderer.act(async () => send.props.onPickAsset())
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))
    await enterReceive(tree, 10)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    return tree
  }

  test('the leg runs when the SDK says the mode is off', async () => {
    const tree = await underReview()
    jest.mocked(sparkGetStableBalance).mockClear()
    await pressBtn(tree, 'Confirm conversion')

    expect(sparkGetStableBalance).toHaveBeenCalledTimes(1)
    expect(sparkConfirmConvert).toHaveBeenCalledWith('h1')
  })

  test('the mode on at the SDK, off in the context: the leg does not run and the screen says why', async () => {
    const tree = await underReview()
    jest.mocked(sparkGetStableBalance).mockResolvedValue(true)
    await pressBtn(tree, 'Confirm conversion')

    expect(sparkConfirmConvert).not.toHaveBeenCalled()
    expect(sparkDiscardConvertQuote).toHaveBeenCalledWith('h1')
    expect(textStrings(tree)).toContain(NEEDS_BITCOIN)
    expect(tree.root.findAll(n => n.props.label === 'Confirm conversion')).toHaveLength(0)
  })

  test('a read that fails runs nothing, and offers Convert again on a fresh quote', async () => {
    const tree = await underReview()
    jest.mocked(sparkGetStableBalance).mockRejectedValue(new Error('network'))
    await pressBtn(tree, 'Confirm conversion')
    await settleQuote()

    expect(sparkConfirmConvert).not.toHaveBeenCalled()
    expect(sparkDiscardConvertQuote).toHaveBeenCalledWith('h1')
    expect(textStrings(tree)).toContain('Could not convert.')
    expect(textStrings(tree)).not.toContain(NEEDS_BITCOIN)
  })

  test('while the read is in flight the leg waits, a second press does nothing, and Cancel stays shut', async () => {
    const tree = await underReview()
    let answer: (on: boolean) => void = () => undefined
    jest.mocked(sparkGetStableBalance).mockReturnValue(new Promise(resolve => (answer = resolve)))
    jest.mocked(sparkGetStableBalance).mockClear()
    await pressBtn(tree, 'Confirm conversion')
    await pressBtn(tree, 'Confirm conversion')
    await pressBtn(tree, 'Cancel')
    await settleQuote()

    expect(sparkConfirmConvert).not.toHaveBeenCalled()
    expect(sparkDiscardConvertQuote).not.toHaveBeenCalled()
    expect(sparkGetStableBalance).toHaveBeenCalledTimes(1)

    await ReactTestRenderer.act(async () => answer(false))
    await flush()

    expect(sparkConfirmConvert).toHaveBeenCalledTimes(1)
  })
})

test('sats into a token ask nothing, since nothing is left loose', async () => {
  const tree = await render()
  await flush()
  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')
  jest.mocked(sparkGetStableBalance).mockClear()
  jest.mocked(sparkGetStableBalance).mockRejectedValueOnce(new Error('network'))
  await pressBtn(tree, 'Confirm conversion')

  expect(sparkGetStableBalance).not.toHaveBeenCalled()
  expect(sparkConfirmConvert).toHaveBeenCalledWith('h1')
  jest.mocked(sparkGetStableBalance).mockReset().mockResolvedValue(false)
})

// Cancel drops the prepared quote, and the amounts stay on the cards, so without a fresh quote they
// sit behind a disabled Convert until something is retyped.
test.each(['the Cancel button', 'closing the sheet'])(
  'cancelling the review by %s quotes the same amounts again, so Convert works without retyping',
  async how => {
    const tree = await render()
    await flush()
    await enterReceive(tree, 10)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    jest.mocked(sparkPrepareConvert).mockClear()

    if (how === 'the Cancel button') {
      await pressBtn(tree, 'Cancel')
    } else {
      const sheet = tree.root.findAll(n => n.props.closeLabel === 'Cancel' && typeof n.props.onClose === 'function')[0]!
      await ReactTestRenderer.act(async () => sheet.props.onClose())
    }
    await settleQuote()

    expect(sparkDiscardConvertQuote).toHaveBeenCalledWith('h1')
    expect(sparkPrepareConvert).toHaveBeenCalledTimes(1)
    const convert = tree.root.findAll(n => n.props.label === 'Convert' && 'disabled' in n.props)[0]!
    expect(convert.props.disabled).toBe(false)
  },
)

// spark.ts refuses a conversion while an exit holds the wallet, and the screen says so in Send's words.
test.each([
  ['exit', 'emergencyExit.spendHeld'],
  ['unread', 'emergencyExit.spendHeldUnread'],
] as const)('a conversion an exit holds (%s) says why, not that it failed', async (hold, key) => {
  jest.mocked(sparkConfirmConvert).mockRejectedValueOnce(new SpendHeldByExit(hold))
  const tree = await render()
  await flush()

  await enterReceive(tree, 10)
  await settleQuote()
  await pressBtn(tree, 'Convert')
  await pressBtn(tree, 'Confirm conversion')

  const texts = tree.root.findAllByType(Text).map(n => n.props.children)
  expect(texts).toContain(i18n.t(key))
  expect(texts).not.toContain('Could not convert.')
})

// The SDK pays the provider first and waits for it to deliver, so a throw can come with the value gone.
describe('a confirm that ends without an arrival', () => {
  const generic = (words: string) => new SdkError.Generic(words)
  const sdkError = (tag: string) => Object.assign(new Error(`SdkError.${tag}`), { tag, inner: ['said something'] })
  const OLD = 'leg-from-before'
  const NEW = 'leg-of-this-one'

  // What the wallet has in flight before the confirm, and after it. Null is a read that failed.
  const legs = (before: string[] | null, after: string[] | null) => {
    const set = (ids: string[] | null) => (ids === null ? null : new Set(ids))
    jest.mocked(sparkConversionsInFlight).mockResolvedValueOnce(set(before)).mockResolvedValueOnce(set(after))
  }
  const convertButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => n.props.label === 'Convert' && 'disabled' in n.props)[0]
  const overlays = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(ReceivedOverlay)
  const prepares = () => jest.mocked(sparkPrepareConvert).mock.calls.length
  const values = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined).map(card => card.props.value)

  async function underReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
    const tree = await render()
    await flush()
    await enterReceive(tree, 10)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    return tree
  }

  // Long enough for every debounce and every wait on the balance to have run.
  const settleAll = () =>
    ReactTestRenderer.act(async () => {
      await jest.advanceTimersByTimeAsync(60_000)
    })

  const throwing = (cause: unknown) => () => jest.mocked(sparkConfirmConvert).mockRejectedValueOnce(cause)
  // The last one is an answer and not a throw: the status is the arriving side's, so by then the deposit left.
  const UNKNOWN: [string, () => unknown][] = [
    ['Conversion pending', throwing(generic('Conversion pending: quote q1 has not settled'))],
    ['Deposit failed', throwing(generic('Deposit failed: the operators did not answer'))],
    ['Timeout waiting', throwing(generic('Timeout waiting for conversion to complete: no transfer'))],
    ['a Generic of no known words', throwing(generic('something else'))],
    ['a storage error', throwing(new SdkError.StorageError('disk full'))],
    ['an answer that the delivery failed', () => jest.mocked(sparkConfirmConvert).mockResolvedValueOnce('failed')],
  ]

  describe.each(UNKNOWN)('with "%s"', (_what, end) => {
    test('and a new leg in flight is on its way, with no Convert and no new quote', async () => {
      legs([OLD], [OLD, NEW])
      end()
      const tree = await underReview()
      const quoted = prepares()
      await pressBtn(tree, 'Confirm conversion')
      await settleAll()

      expect(overlays(tree)).toHaveLength(1)
      expect(overlays(tree)[0]!.props.label).toBe(i18n.t('convert.onTheWay'))
      expect(overlays(tree)[0]!.props.pending).toBe(i18n.t('convert.pendingLine'))
      expect(convertButton(tree)).toBeUndefined()
      expect(prepares()).toBe(quoted)
      expect(textStrings(tree)).not.toContain('Could not convert.')

      await ReactTestRenderer.act(async () => overlays(tree)[0]!.props.onDone())
      await settleAll()
      expect(values(tree)).toEqual(['', ''])
      expect(prepares()).toBe(quoted)
    })

    test.each([
      ['no leg found', [], []],
      ['only the leg that was there before', [OLD], [OLD]],
      ['the leg from before gone', [OLD], []],
      ['the read before it failed', null, [NEW]],
      ['the read after it failed', [], null],
    ] as [string, string[] | null, string[] | null][])(
      'and %s asks to check the balance, with no Convert and no new quote',
      async (_found, before, after) => {
        legs(before, after)
        end()
        const tree = await underReview()
        const quoted = prepares()
        await pressBtn(tree, 'Confirm conversion')
        await settleAll()

        const shown = textStrings(tree)
        expect(shown).toContain(i18n.t('convert.checkBalance'))
        expect(shown).not.toContain('Could not convert.')
        expect(overlays(tree)).toHaveLength(0)
        expect(convertButton(tree)?.props.disabled).toBe(true)
        expect(prepares()).toBe(quoted)
        expect(sparkConfirmConvert).toHaveBeenCalledTimes(1)
      },
    )
  })

  // A balance that moved may be anything that arrived, so it never becomes a place for the value.
  test('a balance that moved meanwhile does not say where the value is', async () => {
    legs([], [])
    jest.mocked(sparkConfirmConvert).mockImplementationOnce(async () => {
      jest.mocked(sparkGetWalletInfo).mockResolvedValue({
        sync: 'synced',
        recoverableSat: 0,
        balanceSat: 0,
        tokens: [{ identifier: USDB.identifier, ticker: 'USDB', name: 'Bitcoin USD', decimals: 6, balanceBaseUnits: 10_000_000 }],
      })
      throw generic('Conversion pending: quote q1 has not settled')
    })
    const tree = await underReview()
    await pressBtn(tree, 'Confirm conversion')
    await settleAll()

    expect(overlays(tree)).toHaveLength(0)
    expect(textStrings(tree)).toContain(i18n.t('convert.checkBalance'))
  })

  // Each of these comes before the deposit, so it is a failure and Convert comes back.
  test.each([
    ['InvalidInput', sdkError('InvalidInput')],
    ['InsufficientFunds', sdkError('InsufficientFunds')],
    ['NetworkError', sdkError('NetworkError')],
    [
      'ConversionAmountOutOfRange',
      new SdkError.ConversionAmountOutOfRange({ reason: 'under', tooSmall: true, boundAmount: 1_000n, docsUrl: '' }),
    ],
    ['the price moved', generic('The price moved: the quote delivers at least 5, below the 6 required')],
    ['a handle that was not prepared', new Error('spark conversion not prepared')],
    ['an exit that holds the wallet', new SpendHeldByExit('exit')],
  ])('%s is a failure, never in progress, and a fresh quote of the same amounts confirms', async (_what, cause) => {
    // A leg that shows up meanwhile belongs to something else, since this one never left.
    legs([], [NEW])
    jest.mocked(sparkConfirmConvert).mockRejectedValueOnce(cause)
    const tree = await underReview()
    const quoted = prepares()
    await pressBtn(tree, 'Confirm conversion')
    await settleAll()

    const shown = textStrings(tree)
    expect(overlays(tree)).toHaveLength(0)
    expect(shown).not.toContain(i18n.t('convert.checkBalance'))
    expect(shown).not.toContain(i18n.t('convert.onTheWay'))
    expect(prepares()).toBe(quoted + 1)
    const calls = jest.mocked(sparkPrepareConvert).mock.calls
    expect(calls.at(-1)).toEqual(calls.at(-2))
    expect(convertButton(tree)?.props.disabled).toBe(false)

    // Nothing moved, so the fresh quote of the same amounts confirms like the first.
    jest.mocked(sparkConfirmConvert).mockResolvedValueOnce('complete')
    await pressBtn(tree, 'Convert')
    await pressBtn(tree, 'Confirm conversion')
    expect(sparkConfirmConvert).toHaveBeenCalledTimes(2)
  })

  // The wallet lists the leg that left only once it syncs.
  test('the legs are read before the confirm, and again after a sync', async () => {
    const order: string[] = []
    jest.mocked(sparkConversionsInFlight).mockImplementation(async () => {
      order.push('legs')
      return new Set()
    })
    jest.mocked(sparkRefreshWallet).mockImplementation(async () => {
      order.push('sync')
    })
    jest.mocked(sparkConfirmConvert).mockImplementationOnce(async () => {
      order.push('confirm')
      throw generic('Conversion pending: quote q1 has not settled')
    })
    const tree = await underReview()
    await pressBtn(tree, 'Confirm conversion')
    await settleAll()
    expect(order).toEqual(['legs', 'confirm', 'sync', 'legs'])
  })

  test('a sync that fails ends in checking the balance, not in a sheet that never settles', async () => {
    legs([], [NEW])
    jest.mocked(sparkRefreshWallet).mockRejectedValueOnce(new Error('offline'))
    jest.mocked(sparkConfirmConvert).mockRejectedValueOnce(generic('Conversion pending: quote q1 has not settled'))
    const tree = await underReview()
    await pressBtn(tree, 'Confirm conversion')
    await settleAll()
    expect(textStrings(tree)).toContain(i18n.t('convert.checkBalance'))
    expect(convertButton(tree)?.props.disabled).toBe(true)
  })

  test('the sheet stays busy while the legs are read after the throw', async () => {
    let answer!: (ids: ReadonlySet<string>) => void
    jest.mocked(sparkConversionsInFlight)
      .mockResolvedValueOnce(new Set())
      .mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    jest.mocked(sparkConfirmConvert).mockRejectedValueOnce(generic('Conversion pending: quote q1 has not settled'))
    const tree = await underReview()
    await pressBtn(tree, 'Confirm conversion')
    await pressBtn(tree, 'Cancel')
    await settleQuote()

    const sheet = () => tree.root.findAll(n => n.props.closeLabel === 'Cancel')[0]!
    expect(sheet().props.visible).toBe(true)
    expect(textStrings(tree)).not.toContain(i18n.t('convert.checkBalance'))

    await ReactTestRenderer.act(async () => answer(new Set([NEW])))
    expect(overlays(tree)[0]!.props.label).toBe(i18n.t('convert.onTheWay'))
  })

  // The rates are read again when the language or the mode changes, which asks for a quote by itself.
  test('rates that land while the confirm runs bring no quote, so none outlives an unknown end', async () => {
    legs([], [])
    let fail!: (cause: unknown) => void
    jest.mocked(sparkConfirmConvert).mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const tree = await underReview()
    const quoted = prepares()
    await pressBtn(tree, 'Confirm conversion')
    jest.mocked(sparkGetFiatRates).mockResolvedValue({ USD: 101_000, BRL: 550_000 })
    mockDollarMode = true
    try {
      await ReactTestRenderer.act(async () => tree.update(<ConvertSpark />))
      await settleQuote()
      expect(prepares()).toBe(quoted)

      await ReactTestRenderer.act(async () => fail(generic('Conversion pending: quote q1 has not settled')))
      await settleAll()
      expect(prepares()).toBe(quoted)
      expect(textStrings(tree)).toContain(i18n.t('convert.checkBalance'))
      expect(convertButton(tree)?.props.disabled).toBe(true)
    } finally {
      mockDollarMode = false
    }
  })

  // The second press would find the handle spent, and that refusal would offer Convert over the first.
  test('two presses before the next render confirm once', async () => {
    jest.mocked(sparkConfirmConvert).mockReturnValue(new Promise(() => undefined))
    const tree = await underReview()
    const button = tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(txt => txt.props.children === 'Confirm conversion'))!
    await ReactTestRenderer.act(async () => {
      button.props.onPress()
      button.props.onPress()
    })
    await flush()
    expect(sparkConfirmConvert).toHaveBeenCalledTimes(1)
  })
})

test('the waiting zero is not the same as a typed one', async () => {
  // Both fields read "0" before anything is entered. If the placeholder draws in the same colour as
  // a real value, there is no way to tell an untouched field from one holding zero, and this screen
  // has two of them side by side.
  const tree = await render()
  const zeroStyle = () => {
    const node = tree.root.findAllByType(Text).find(n => n.props.children === '0')!
    return Object.assign(
      {},
      ...[node.props.style].flat(Infinity).filter(x => x && typeof x === 'object'),
    )
  }
  expect(zeroStyle().color).toBe(colors.textSecondary)

  await enterSend(tree, 21_000)
  const typed = tree.root.findAllByType(Text).find(n => String(n.props.children).includes('21'))!
  const style = Object.assign(
    {},
    ...[typed.props.style].flat(Infinity).filter(x => x && typeof x === 'object'),
  )
  expect(style.color).toBe(colors.text)
})

describe('display currency', () => {
  // A device in Brazil, so the region default (BRL) and the choices below differ. Rates put 2,000 sats
  // at US$ 2.00, R$ 11.00 and € 1.80, so each currency draws a figure of its own. Only the coins asked
  // for are answered, as sparkGetFiatRates does.
  const RATES: Record<string, number> = { USD: 100_000, BRL: 550_000, EUR: 90_000 }
  beforeEach(() => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    jest.mocked(getCurrencies).mockReturnValue(['BRL'])
    jest
      .mocked(sparkGetFiatRates)
      .mockImplementation(async coins => Object.fromEntries(coins.filter(c => c in RATES).map(c => [c, RATES[c]])))
  })
  afterEach(() => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
  })

  async function fiatLines(): Promise<string[]> {
    const tree = await render()
    await flush()
    await enterSend(tree, 2000)
    await flush()
    return textStrings(tree).filter(s => s.startsWith('≈ '))
  }

  test('both cards price in the currency chosen in Settings, not the device region', async () => {
    await saveDisplayCurrency('USD')

    const lines = await fiatLines()

    expect(lines).toEqual(['≈ $2.00', '≈ $2.00'])
  })

  // No peg is in euros, so the rate is there only when the screen asks for the chosen currency, and
  // the symbol only when the SDK's list has configured the formatter.
  test('a chosen currency beyond the pegs gets its rate and its symbol', async () => {
    jest
      .mocked(sparkListFiatCurrencies)
      .mockResolvedValue([{ id: 'EUR', name: 'Euro', symbol: '€', fractionSize: 2 }])
    await saveDisplayCurrency('EUR')

    const lines = await fiatLines()

    expect(lines).toEqual(['≈ €1.80', '≈ €1.80'])
  })

  test('with nothing chosen the cards price in the device region currency', async () => {
    const lines = await fiatLines()

    expect(lines).toEqual(['≈ R$11.00', '≈ R$11.00'])
  })
})

// No provider converts DePix, so Convert offers it on neither side, and the wallet that holds it opens on a
// pair that works.
describe('DePix is held and not converted', () => {
  const held = (dollars: number) =>
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 100_000,
      tokens: [
        { identifier: DEPIX.identifier, ticker: DEPIX.ticker, name: DEPIX.name, decimals: 8, balanceBaseUnits: 5_000_000_000 },
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: dollars },
      ],
    })
  beforeEach(async () => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    // Added to the list as well as held, the two ways a token reaches the pickers.
    await RNFS.writeFile(`${RNFS.DocumentDirectoryPath}/wallets.json`, JSON.stringify({ active: 'w_test', wallets: [{ id: 'w_test', fingerprint: 'fp-test' }] }), 'utf8')
    await addToken({ identifier: DEPIX.identifier, name: DEPIX.name, ticker: DEPIX.ticker, decimals: DEPIX.decimals })
    held(10_000_000)
  })
  afterEach(() => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    mockDollarMode = false
  })

  const cards = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)
  const sides = (tree: ReactTestRenderer.ReactTestRenderer) => cards(tree).map(card => card.props.asset.id)
  const offered = async (tree: ReactTestRenderer.ReactTestRenderer, side: 0 | 1): Promise<string[]> => {
    await ReactTestRenderer.act(async () => cards(tree)[side]!.props.onPickAsset())
    return tree.root.findByType(AssetPickerSheet).props.items.map((i: { assetId: string }) => i.assetId)
  }

  test('neither side offers it, and bitcoin with USDB stays both ways', async () => {
    const tree = await render()
    await flush()
    expect(sides(tree)).toEqual(['btc', USDB.identifier])
    // Bitcoin is spent, so the receive side has one token and opens no list.
    expect(cards(tree)[1]!.props.onPickAsset).toBeUndefined()
    expect(await offered(tree, 0)).toEqual(['btc', USDB.identifier])
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))
    expect(sides(tree)).toEqual([USDB.identifier, 'btc'])
  })

  test('the dollar wallet does not open on it, which it did as a held token', async () => {
    mockDollarMode = true
    const tree = await render()
    await flush()
    expect(sides(tree)).toEqual(['btc', USDB.identifier])
    expect(sparkConversionLimits).not.toHaveBeenCalledWith(DEPIX.identifier, expect.anything())
    expect(sparkConversionLimits).not.toHaveBeenCalledWith(DEPIX.identifier, undefined)
  })
})

describe('a token with another peg, should one convert', () => {
  beforeEach(() => {
    mockAlsoConverts.add(DEPIX.identifier)
  })
  afterEach(() => {
    mockAlsoConverts.clear()
  })

  // Answers only the coins asked for, as sparkGetFiatRates does, so a convert that never asks for the
  // real cannot price DePix.
  const RATES: Record<string, number> = { USD: 100_000, BRL: 500_000 }
  beforeEach(async () => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    // Token lists belong to the wallet in front.
    await RNFS.writeFile(`${RNFS.DocumentDirectoryPath}/wallets.json`, JSON.stringify({ active: 'w_test', wallets: [{ id: 'w_test', fingerprint: 'fp-test' }] }), 'utf8')
    await addToken({ identifier: DEPIX.identifier, name: DEPIX.name, ticker: DEPIX.ticker, decimals: DEPIX.decimals })
    jest
      .mocked(sparkGetFiatRates)
      .mockImplementation(async coins => Object.fromEntries(coins.filter(c => c in RATES).map(c => [c, RATES[c]])))
    jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({
      handle: 'hd',
      spentBaseUnits: 100_000,
      receivedBaseUnits: 49_500_000_000,
      feeBaseUnits: 0,
    })
  })
  afterEach(() => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
  })

  async function chooseReceive(tree: ReactTestRenderer.ReactTestRenderer, id: string): Promise<void> {
    const recvCard = tree.root.findAll(n => 'onPickAsset' in n.props).at(-1)!
    await ReactTestRenderer.act(async () => recvCard.props.onPickAsset())
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(id))
  }

  // 100_000 sats is 500 reais at 500_000 BRL per bitcoin, so the search starts at 500 DePix and not
  // at 100_000 base units, which would be a thousandth of a real.
  test('an added DePix is a destination, and the spend search starts from its price in reais', async () => {
    const tree = await render()
    await flush()
    const items = tree.root.findByType(AssetPickerSheet).props.items.map((i: { assetId: string }) => i.assetId)
    expect(items).toContain(DEPIX.identifier)

    await chooseReceive(tree, DEPIX.identifier)
    await enterSend(tree, 100_000)
    await settleQuote()

    expect(sparkPrepareConvertBySpend).toHaveBeenCalledWith(undefined, DEPIX.identifier, 100_000, 50_000_000_000)
  })

  test('the review reads a DePix convert cost against the real', async () => {
    const tree = await render()
    await flush()
    await chooseReceive(tree, DEPIX.identifier)
    await enterSend(tree, 100_000)
    await settleQuote()
    await pressBtn(tree, 'Convert')

    // 495 DePix for 500 reais of bitcoin is a 1% cost.
    const shown = textStrings(tree)
    expect(shown.some(text => /1([.,]0+)?\s?%/.test(text))).toBe(true)
  })
})

// A spend of sats into a token is searched from the token's price. Without it the only seed left would
// be the sats read as the token's base units, which starts the search orders of magnitude off.
describe('a spend of sats into a token with no price for it', () => {
  const sendCard = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
  const hasButton = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
    tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .some(n => n.findAllByType(Text).some(t => t.props.children === label))

  test.each([
    ['no price', {}, false],
    ['a price', { USD: 100_000, BRL: 550_000 }, true],
  ])('with %s for the token, the spend field and Max follow it', async (_, rates, offered) => {
    jest.mocked(sparkGetFiatRates).mockResolvedValue(rates)
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 5_000, tokens: [] })
    const tree = await render()
    await flush()

    expect(sendCard(tree).props.asset.id).toBe(SPARK_BTC.id)
    expect(sendCard(tree).props.editable).toBe(offered)
    expect(sendCard(tree).props.note).toBe(offered ? undefined : 'Rate unavailable')
    expect(hasButton(tree, 'Max')).toBe(offered)
  })

  // A swap carries a typed receive of sats over as the spend, which asks for nothing here.
  test('a spend carried over by a swap asks for no quote', async () => {
    jest.mocked(sparkGetFiatRates).mockResolvedValue({})
    const tree = await render()
    await flush()
    const swap = async () => {
      const button = tree.root.findAll(
        n => n.props.accessibilityLabel === 'Swap direction' && typeof n.props.onPress === 'function',
      )[0]!
      await ReactTestRenderer.act(async () => button.props.onPress())
    }
    await swap()
    await enterReceive(tree, 1_000)
    await settleQuote()
    await swap()
    await settleQuote()

    expect(sendCard(tree).props.asset.id).toBe(SPARK_BTC.id)
    expect(sendCard(tree).props.value).toBe('1000')
    expect(sparkPrepareConvertBySpend).not.toHaveBeenCalled()
    expect(textStrings(tree)).not.toContain('Could not quote this conversion.')
  })

  // The receive is quoted by its exact output, which needs no price.
  test('the receive is still quoted', async () => {
    jest.mocked(sparkGetFiatRates).mockResolvedValue({})
    const tree = await render()
    await flush()
    await enterReceive(tree, 10)
    await settleQuote()

    expect(sparkPrepareConvert).toHaveBeenCalledWith(undefined, USDB.identifier, 10_000_000n)
  })
})

describe('the balance before the first sync', () => {
  const held = (sync: 'synced' | 'waiting' | 'stale') => ({
    sync,
    recoverableSat: 0,
    balanceSat: 5_000,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
    ],
  })
  const cards = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)
  const hasButton = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
    tree.root
      .findAll(n => typeof n.props.onPress === 'function')
      .some(n => n.findAllByType(Text).some(t => t.props.children === label))
  async function sendSubtitles(tree: ReactTestRenderer.ReactTestRenderer): Promise<(string | undefined)[]> {
    const sendCard = tree.root.findAll(n => 'onPickAsset' in n.props)[0]!
    await ReactTestRenderer.act(async () => sendCard.props.onPickAsset())
    return tree.root
      .findByType(AssetPickerSheet)
      .props.items.map((i: { subtitle?: string }) => i.subtitle)
  }

  test('a read before the sync offers no Max and no amounts in the picker', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue(held('waiting'))
    const tree = await render()
    await flush()

    expect(hasButton(tree, 'Max')).toBe(false)
    expect(await sendSubtitles(tree)).toEqual([undefined, undefined])
  })

  test('past the wait the stored balance is still not offered as spendable', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue(held('stale'))
    const tree = await render()
    await flush()

    expect(hasButton(tree, 'Max')).toBe(false)
  })

  test('the sync brings Max and the amounts, and keeps the sides', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue(held('waiting'))
    const tree = await render()
    await flush()
    const sides = () => cards(tree).map(card => card.props.asset.id)
    const before = sides()

    jest.mocked(sparkGetWalletInfo).mockResolvedValue(held('synced'))
    await ReactTestRenderer.act(async () => {
      mockSynced.forEach(cb => cb())
    })
    await flush()

    expect(hasButton(tree, 'Max')).toBe(true)
    expect(sides()).toEqual(before)
    expect((await sendSubtitles(tree)).every(sub => typeof sub === 'string')).toBe(true)
  })
})

// The keypad on the send side is what Send's is: past the balance it says so and Confirm does nothing,
// so an amount the wallet cannot spend never reaches a quote and Convert never stands ready for it.
describe('the amount sheet weighs the send side against the balance', () => {
  const sheet = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findByType(AmountSheet)
  async function open(tree: ReactTestRenderer.ReactTestRenderer, side: 'Send' | 'Receive'): Promise<void> {
    const trigger = tree.root
      .findAll(n => n.props.accessibilityLabel === side && typeof n.props.onPress === 'function')
      .at(-1)
    await ReactTestRenderer.act(async () => trigger?.props.onPress())
  }
  async function key(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
    const target = sheet(tree)
      .findAll(n => typeof n.props.onPress === 'function')
      .find(n => n.findAllByType(Text).some(t => t.props.children === label))
    if (!target) {
      throw new Error(`key not found: ${label}`)
    }
    await ReactTestRenderer.act(async () => target.props.onPress())
  }

  test('with nothing held, 50 000 sats typed says so and cannot be confirmed', async () => {
    const tree = await render()
    await flush()
    await open(tree, 'Send')
    expect(sheet(tree).props.available).toBe(0)

    for (const digit of '50000') {
      await key(tree, digit)
    }
    expect(textStrings(tree)).toContain(i18n.t('errors.insufficientFunds'))
    await key(tree, i18n.t('receive.confirmAmount'))
    expect(sheet(tree).props.visible).toBe(true)
    await settleQuote()
    expect(sparkPrepareConvertBySpend).not.toHaveBeenCalled()
  })

  test('a token balance is offered in the token, and the receive side is not weighed', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 5_000,
      tokens: [
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 2_500_000 },
      ],
    })
    const tree = await render()
    await flush()
    await open(tree, 'Send')
    expect(sheet(tree).props.available).toBe(5_000)
    await ReactTestRenderer.act(async () => sheet(tree).props.onClose())

    const swap = tree.root.find(n => n.props.label === i18n.t('convert.swap') && typeof n.props.onPress === 'function')
    await ReactTestRenderer.act(async () => swap.props.onPress())
    await open(tree, 'Send')
    expect(sheet(tree).props.unit).toBe('USDB')
    // Weighed in base units, so the balance reaches the sheet as held.
    expect(sheet(tree).props.tokenBounds.available).toBe(2_500_000n)
    expect(sheet(tree).props.available).toBeUndefined()
    await ReactTestRenderer.act(async () => sheet(tree).props.onClose())

    await open(tree, 'Receive')
    expect(sheet(tree).props.available).toBeUndefined()
  })

  // A short window holds the line's place from the opening (useAmountLayout), so it moves no key.
  test('the send side says the balance may still come, and the receive side that it never does', async () => {
    let answer: (info: Awaited<ReturnType<typeof sparkGetWalletInfo>>) => void = () => undefined
    jest.mocked(sparkGetWalletInfo).mockReturnValue(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    await flush()
    await open(tree, 'Receive')
    expect(sheet(tree).props.mayCome).toEqual({ available: false })
    await ReactTestRenderer.act(async () => sheet(tree).props.onClose())
    await open(tree, 'Send')
    expect(sheet(tree).props.available).toBeUndefined()
    expect(sheet(tree).props.mayCome).toEqual({ available: true })
    await ReactTestRenderer.act(async () =>
      answer({ sync: 'synced', recoverableSat: 0, balanceSat: 5_000, tokens: [] }),
    )
    await flush()
    expect(sheet(tree).props.available).toBe(5_000)
  })

  test('a balance not read from a synced connection locks nothing', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'stale', recoverableSat: 0, balanceSat: 0, tokens: [] })
    const tree = await render()
    await flush()
    await open(tree, 'Send')

    expect(sheet(tree).props.available).toBeUndefined()
  })
})

// The picker keys a row's logo by its icon id; Bitcoin's asset id is 'btc', which no logo answers to.
test('the send list draws the Bitcoin mark, not a letter', async () => {
  // Two held assets, since a side with one choice is a fact and opens no list.
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 5_000,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
    ],
  })
  const tree = await render()
  await flush()
  const sendCard = tree.root.findAll(n => 'onPickAsset' in n.props)[0]!
  await ReactTestRenderer.act(async () => sendCard.props.onPickAsset())
  const btc = tree.root.findByType(AssetPickerSheet).props.items.find((i: { assetId: string }) => i.assetId === 'btc')
  expect(btc?.iconId).toBe(BITCOIN_ASSET_ID)
})

test('the bitcoin card is titled Bitcoin, and sats stays its unit', async () => {
  const tree = await render()
  await flush()
  const card = tree.root.findAll(
    n => 'onPickAsset' in n.props && n.props.asset?.id === 'btc',
  )[0]!
  const shown = card.findAllByType(Text).map(n => n.props.children)
  expect(shown).toContain('Bitcoin')
  expect(shown.filter(text => text === 'sats')).toHaveLength(1)
})

// A token's ticker is its unit, so it is named once, in the selector, where Bitcoin is named by its
// name and keeps sats as the unit under the amount.
test('a token card names its ticker once', async () => {
  const tree = await render()
  await flush()
  const card = tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset?.ticker === 'USDB')[0]!
  const shown = card.findAllByType(Text).map(n => n.props.children)
  expect(shown.filter(text => text === 'USDB')).toHaveLength(1)
})

// The label replaces what the selector shows, so it carries the asset as well as the action.
test('an asset selector a screen reader reaches names the asset and what the tap does', async () => {
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 5_000,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
    ],
  })
  const tree = await render()
  await flush()
  const labels = tree.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.accessibilityLabel === 'string')
    .map(n => n.props.accessibilityLabel as string)
  expect(labels).toContain(`Bitcoin, ${i18n.t('receive.chooseAsset')}`)
})

// Min and Max sit a gap apart, so a slop to the sides would lay one's target over the other.
test('Min and Max reach the touch floor up and down, never into each other', async () => {
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 5_000,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
    ],
  })
  const tree = await render()
  await flush()
  const chip = tree.root
    .findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(t => t.props.children === 'Max'))!
  const slop = chip.props.hitSlop
  expect(slop.top).toBeGreaterThan(0)
  expect(slop.bottom).toBeGreaterThan(0)
  expect(slop.left ?? 0).toBe(0)
  expect(slop.right ?? 0).toBe(0)
})

// The send list opens on the asset the convert spends, and follows a new choice.
test('the send list marks the asset the convert spends, then the one picked', async () => {
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 5_000,
    tokens: [
      { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
    ],
  })
  const tree = await render()
  await flush()
  const sendCard = () => tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
  const spending = sendCard().props.asset.id
  await ReactTestRenderer.act(async () => sendCard().props.onPickAsset())
  expect(markedInOpenPicker(tree.root)).toEqual([spending])

  const other = spending === SPARK_BTC.id ? USDB.identifier : SPARK_BTC.id
  await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(other))
  expect(sendCard().props.asset.id).toBe(other)
  await ReactTestRenderer.act(async () => sendCard().props.onPickAsset())
  expect(markedInOpenPicker(tree.root)).toEqual([other])
})

// The SDK converts only between bitcoin and a token, so USDB to DePix runs as USDB to bitcoin and then
// bitcoin to DePix. At 100_000 USD and 500_000 BRL per bitcoin, 10 USDB is 10_000 sats and 50 DePix.
// Under reduced motion the arrow between the sides does not turn, and the sides still swap.
// A quote refused for an amount under the minimum says so with the figure the range line starts at, and no
// Convert follows it. The minimum is the one the screen read (sparkConversionLimits), with the sats margin.
describe('an amount under the minimum', () => {
  const TOO_SMALL = new SdkError.ConversionAmountOutOfRange({ reason: 'under', tooSmall: true, boundAmount: 800n, docsUrl: '' })
  const convertButtons = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => n.props.label === 'Convert' && 'disabled' in n.props)
  const belowLine = (min: string) => i18n.t('convert.belowMinimum', { min })

  beforeEach(() => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 47_112, tokens: [] })
    jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 800 })
  })

  afterEach(() => {
    jest.mocked(sparkConversionLimits).mockResolvedValue({})
  })

  async function refused(side: 'send' | 'recv', value: number | string, limits = true) {
    if (!limits) {
      jest.mocked(sparkConversionLimits).mockResolvedValue({})
    }
    jest.mocked(sparkPrepareConvertBySpend).mockRejectedValue(TOO_SMALL)
    jest.mocked(sparkPrepareConvert).mockRejectedValue(TOO_SMALL)
    const tree = await render()
    await flush()
    await flush()
    await (side === 'send' ? enterSend(tree, value) : enterReceive(tree, value))
    await settleQuote()
    return tree
  }

  test('a typed spend under it reads the minimum, and no Convert is offered', async () => {
    const tree = await refused('send', 210)

    expect(textStrings(tree)).toContain(belowLine('840\u00a0sats'))
    expect(textStrings(tree)).not.toContain(i18n.t('convert.reviewFailed'))
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test('a typed receive whose spend comes to less reads it too', async () => {
    // 0.1 USDB at 100 000 dollars a bitcoin is about 100 sats.
    const tree = await refused('recv', 0.1)

    expect(textStrings(tree)).toContain(belowLine('840\u00a0sats'))
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test('a refusal above it keeps the quote failure and Convert', async () => {
    const tree = await refused('send', 900)

    expect(textStrings(tree)).toContain(i18n.t('convert.reviewFailed'))
    expect(textStrings(tree)).not.toContain(belowLine('840\u00a0sats'))
    expect(convertButtons(tree)).toHaveLength(1)
  })

  test('with no minimum read, nothing names one', async () => {
    const tree = await refused('send', 210, false)

    expect(textStrings(tree)).toContain(i18n.t('convert.reviewFailed'))
    expect(textStrings(tree)).not.toContain(belowLine('840\u00a0sats'))
    expect(textStrings(tree)).not.toContain(belowLine('800\u00a0sats'))
    expect(convertButtons(tree)).toHaveLength(1)
  })

  test('a new amount takes the line away and brings Convert back', async () => {
    const tree = await refused('send', 210)
    jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({
      handle: 'h9',
      spentBaseUnits: 900,
      receivedBaseUnits: 850_000,
      feeBaseUnits: 0,
    })
    await enterSend(tree, 900)
    await settleQuote()

    expect(textStrings(tree)).not.toContain(belowLine('840\u00a0sats'))
    expect(convertButtons(tree)).toHaveLength(1)
    expect(convertButtons(tree)[0]!.props.disabled).toBe(false)
  })

  test('a token spent under its own minimum reads it in the token', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 5_000,
      tokens: [
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 10_000_000 },
      ],
    })
    jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 500_000 })
    jest.mocked(sparkPrepareConvertBySpend).mockRejectedValue(TOO_SMALL)
    const tree = await render()
    await flush()
    const send = tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
    await ReactTestRenderer.act(async () => send.props.onPickAsset())
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))
    await flush()
    await enterSend(tree, '0.2')
    await settleQuote()

    expect(textStrings(tree)).toContain(belowLine('0.50\u00a0USDB'))
    expect(convertButtons(tree)).toHaveLength(0)
  })
})

describe('the swap under reduced motion', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test.each([
    [true, 0],
    [false, 1],
  ])('reduced %s turns the arrow %i times', async (reduced, turns) => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced)
    const timing = jest.spyOn(Animated, 'timing')
    const tree = await render()
    await flush()
    const sides = () =>
      tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined).map(n => n.props.asset.id)
    const before = sides()
    const swapButton = tree.root.findAll(
      n => n.props.accessibilityLabel === 'Swap direction' && typeof n.props.onPress === 'function',
    )[0]!
    timing.mockClear()
    await ReactTestRenderer.act(async () => swapButton.props.onPress())

    expect(sides()).toEqual([...before].reverse())
    const spins = timing.mock.calls.filter(([, config]) => (config as { toValue?: unknown }).toValue === 180)
    expect(spins).toHaveLength(turns)
  })
})

describe('bitcoin in its own units', () => {
  test('the range keeps sats grouped with a no-break space', async () => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 47_112, tokens: [] })
    jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 800 })
    const tree = await render()
    await flush()
    await flush()

    expect(textStrings(tree)).toContain('Between 840 and 47\u00a0112 sats')
    jest.mocked(sparkConversionLimits).mockResolvedValue({})
  })

  // The range starts at the minimum plus a margin, 840 here, but Max may quote down to the SDK's own 800.
  test.each([
    ['between the SDK minimum and its margin offers the balance as the range', 820, 'Between 820 and 820\u00a0sats'],
    ['under the SDK minimum reads below the minimum', 790, i18n.t('convert.belowMinBalance')],
  ])('a balance %s', async (_what, balanceSat, line) => {
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat, tokens: [] })
    jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 800 })
    const tree = await render()
    await flush()
    await flush()

    expect(textStrings(tree)).toContain(line)
    jest.mocked(sparkConversionLimits).mockResolvedValue({})
  })

  // The range is a sentence of amounts, and a cap of one line cut it mid-figure at the largest sizes
  // ("80…" in Turkish), so it wraps between words, and the chips go under it once they no longer fit.
  describe('the range line at every text size', () => {
    const start = Dimensions.get('window')
    const setScale = (fontScale: number) => {
      const window = { ...start, fontScale }
      ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    }
    afterEach(async () => {
      setScale(start.fontScale)
      jest.mocked(sparkConversionLimits).mockResolvedValue({})
      await i18n.changeLanguage('en-US')
    })

    async function opened(): Promise<ReactTestRenderer.ReactTestRenderer> {
      jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 47_112, tokens: [] })
      jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 800 })
      const tree = await render()
      await flush()
      await flush()
      return tree
    }
    const RANGE = 'Between 840 and 47\u00a0112 sats'
    const hintOf = (tree: ReactTestRenderer.ReactTestRenderer) =>
      tree.root.findAllByType(Txt).find(n => n.props.children === RANGE)!
    // The box the sentence and the chips are laid out in, and the order of its two children.
    function line(tree: ReactTestRenderer.ReactTestRenderer) {
      const text = hintOf(tree).findByType(Text)
      const box = hostParent(text)!
      const style = StyleSheet.flatten(box.props.style)
      const order = box.children.map(child =>
        typeof child !== 'string' && child.findAllByType(Text).some(n => n.props.children === RANGE)
          ? 'hint'
          : typeof child !== 'string' && child.findAllByType(Text).some(n => n.props.children === 'Max')
            ? 'chips'
            : '?',
      )
      return { row: style.flexDirection === 'row', order, hintStyle: StyleSheet.flatten(text.props.style) }
    }

    test('the sentence has no line cap and wraps between whole words', async () => {
      const tree = await opened()
      const hint = hintOf(tree)
      expect(hint.props.lines).toBeUndefined()
      expect(hint.props.wholeWords).toBe(true)
      expect(hint.findByType(Text).props.numberOfLines).toBeUndefined()
    })

    test('the chips sit beside the sentence while both fit, and go under it at the largest sizes', async () => {
      const wide = line(await opened())
      expect(wide).toMatchObject({ row: true, order: ['hint', 'chips'] })
      expect(wide.hintStyle.flex).toBe(1)

      setScale(3.12)
      const tall = line(await opened())
      expect(tall).toMatchObject({ row: false, order: ['hint', 'chips'] })
      // A zero basis in a column would lay the sentence out at no height.
      expect(tall.hintStyle.flex).toBeUndefined()
    })

    // Kept across the change, the sentence would carry its height in the column as its width beside
    // the chips (see Regroup). The two layouts are two component types, which mounts each afresh.
    test('a size change that regroups the line mounts it again, and only then', async () => {
      setScale(3.12)
      const tree = await opened()
      const boxOf = () => hostParent(hintOf(tree).findByType(Text))!
      const stacked = boxOf()
      await ReactTestRenderer.act(async () => setScale(1))
      const beside = boxOf()
      expect(line(tree).row).toBe(true)
      expect(beside === stacked).toBe(false)
      await ReactTestRenderer.act(async () => setScale(1.1))
      expect(boxOf() === beside).toBe(true)
    })

    test('stacked, Min and Max still spend the range the sentence shows', async () => {
      setScale(3.12)
      const tree = await opened()
      expect(line(tree).row).toBe(false)
      jest.mocked(sparkPrepareConvertBySpend).mockClear()
      await pressBtn(tree, 'Min')
      await settleQuote()
      await pressBtn(tree, 'Max')
      await settleQuote()
      expect(jest.mocked(sparkPrepareConvertBySpend).mock.calls.map(call => call[2])).toEqual([840, 47_112])
    })

    test('a grouped amount in the range has no space a line can break at', async () => {
      await i18n.changeLanguage('fr')
      jest.mocked(sparkGetWalletInfo).mockResolvedValue({
        sync: 'synced',
        recoverableSat: 0,
        balanceSat: 0,
        tokens: [
          { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 12_345_670_000 },
        ],
      })
      jest.mocked(sparkConversionLimits).mockResolvedValue({ minFromBaseUnits: 2_500_000_000 })
      const tree = await render()
      await flush()
      const sendCard = tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[0]!
      await ReactTestRenderer.act(async () => sendCard.props.onPickAsset())
      await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))
      await flush()
      await flush()
      const hint = tree.root
        .findAllByType(Txt)
        .map(n => n.props.children)
        .find((c): c is string => typeof c === 'string' && /\d.*\u00a0USDB$/.test(c))
      expect(hint).toBeDefined()
      // Both figures are grouped, so the check has a group to look at.
      expect(hint).toMatch(/2\u202f500/)
      expect(hint).toMatch(/12\u202f345/)
      expect(hint).not.toMatch(/\d \d/)
    })
  })

  // The card says Bitcoin, so the list it opens says the same, on the network it lives on.
  test('the picker titles bitcoin Bitcoin and names no rail', async () => {
    // Two held assets, since a side with one choice is a fact and opens no list.
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 5_000,
      tokens: [
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 1_000_000 },
      ],
    })
    const tree = await render()
    await flush()
    const sendCard = tree.root.findAll(n => 'onPickAsset' in n.props)[0]!
    await ReactTestRenderer.act(async () => sendCard.props.onPickAsset())
    const btc = tree.root
      .findByType(AssetPickerSheet)
      .props.items.find((i: { assetId: string }) => i.assetId === 'btc')
    expect(btc).toMatchObject({ ticker: 'Bitcoin', name: '' })
  })
})

// In dollar mode the wallet turns loose sats into USDB by itself, so a token becomes dollars by its first
// leg alone, and the mode runs the second. At 100_000 USD and 500_000 BRL per bitcoin, 1 DePix is 200 sats.
describe('the dollar wallet, and the mode changing under the screen', () => {
  const DEPIX_HELD = { identifier: DEPIX.identifier, ticker: DEPIX.ticker, name: DEPIX.name, decimals: 8, balanceBaseUnits: 100_000_000 }
  const wallet = (usdb: number, sats: number) =>
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: sats,
      tokens: [
        { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: usdb },
        DEPIX_HELD,
      ],
    })

  beforeEach(() => {
    wallet(10_000_000, 500_000)
    jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({
      handle: 'h1',
      spentBaseUnits: 5_000_000,
      receivedBaseUnits: 4_950,
      feeBaseUnits: 0,
    })
  })
  afterEach(() => {
    mockDollarMode = false
  })

  const cards = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined && 'onPressAmount' in n.props)
  const sides = (tree: ReactTestRenderer.ReactTestRenderer) => cards(tree).map(card => card.props.asset.id)
  const swapButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAll(
      n => n.props.accessibilityLabel === 'Swap direction' && typeof n.props.onPress === 'function',
    )[0]!

  async function opened(): Promise<ReactTestRenderer.ReactTestRenderer> {
    const tree = await render()
    await flush()
    await flush()
    return tree
  }

  async function sendUsdb(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
    await ReactTestRenderer.act(async () => cards(tree)[0]!.props.onPickAsset())
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(USDB.identifier))
  }

  async function turnOn(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
    mockDollarMode = true
    await ReactTestRenderer.act(async () => tree.update(<ConvertSpark />))
    await flush()
    await flush()
  }

  // The mode turns loose sats into dollars by itself, so the form has that one direction.
  test('in dollar mode it goes from bitcoin into dollars, with nothing to pick and no swap', async () => {
    mockDollarMode = true
    const tree = await opened()
    expect(sides(tree)).toEqual([SPARK_BTC.id, USDB.identifier])
    expect(cards(tree).map(card => card.props.onPickAsset)).toEqual([undefined, undefined])
    expect(swapButton(tree).props.disabled).toBe(true)
  })

  test('with the mode off a held token does not change where it opens, and the swap works', async () => {
    const tree = await opened()
    expect(sides(tree)).toEqual([SPARK_BTC.id, USDB.identifier])
    expect(swapButton(tree).props.disabled).toBeFalsy()
  })

  // A side whose list holds only what it shows is drawn as a fact, without the chevron a picker carries.
  test('the side with a choice draws the chevron, and the side with one asset does not', async () => {
    const tree = await opened()
    const chevrons = cards(tree).map(card => card.findAll(n => n.props.name === 'chevron').length > 0)
    expect(chevrons).toEqual([true, false])
  })

  // The load only settles the receive side, so the typed spend keeps its meaning.
  test('an amount typed while the wallet loads stays once it has loaded', async () => {
    let release!: () => void
    const loaded = new Promise<void>(resolve => {
      release = resolve
    })
    const info = jest.mocked(sparkGetWalletInfo).getMockImplementation()!
    jest.mocked(sparkGetWalletInfo).mockImplementation(async () => {
      await loaded
      return info()
    })
    const tree = await render()
    await enterSend(tree, 1)
    release()
    await flush()
    await flush()

    expect(cards(tree)[0]!.props.value).toBe('1')
  })

  // The sides change under whatever was typed or under review, so both go rather than pair with the
  // new sides.
  test('the mode turning on with USDB under review moves to bitcoin into dollars and drops the review', async () => {
    const tree = await opened()
    await sendUsdb(tree)
    await enterSend(tree, 5)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    await turnOn(tree)

    expect(sides(tree)).toEqual([SPARK_BTC.id, USDB.identifier])
    expect(cards(tree).map(card => card.props.value)).toEqual(['', ''])
    expect(tree.root.findAll(n => n.props.closeLabel === 'Cancel')[0]!.props.visible).toBe(false)
    expect(sparkDiscardConvertQuote).toHaveBeenCalledWith('h1')
  })

  // The loading effect runs again when the context catches up, and the review it would drop is the one
  // being confirmed.
  test('the mode catching up during a confirm leaves the review and the amounts alone', async () => {
    let land!: () => void
    jest.mocked(sparkConfirmConvert).mockImplementation(
      () =>
        new Promise(resolve => {
          land = () => {
            wallet(20_000_000, 0)
            resolve('complete')
          }
        }),
    )
    const tree = await opened()
    await enterReceive(tree, 10)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    await pressBtn(tree, 'Confirm conversion')
    await turnOn(tree)
    expect(tree.root.findAll(n => n.props.closeLabel === 'Cancel')[0]!.props.visible).toBe(true)
    expect(cards(tree)[1]!.props.value).toBe('10')

    await ReactTestRenderer.act(async () => land())
    await ReactTestRenderer.act(async () => {
      await jest.advanceTimersByTimeAsync(2100)
    })
    expect(tree.root.findByType(ReceivedOverlay).props.amount).toMatchObject({ value: 10, unit: 'USDB' })
  })

  // The range reads at two places, the minimum up and the maximum down, while the chips spend what
  // each one means: Min the figure on the line, which clears the real minimum, and Max the whole balance.
  describe('the range line', () => {
    beforeEach(() => {
      wallet(7_911_441, 500_000)
      jest.mocked(sparkConversionLimits).mockImplementation(async (fromId, toId) =>
        fromId === USDB.identifier && toId === undefined ? { minFromBaseUnits: 816_327 } : {},
      )
    })
    afterEach(() => {
      jest.mocked(sparkConversionLimits).mockResolvedValue({})
    })

    test('reads the minimum rounded up and the balance rounded down, at two places', async () => {
      const tree = await opened()
      await sendUsdb(tree)
      expect(textStrings(tree)).toContain('Between 0.82 and 7.91\u00a0USDB')
    })

    test.each([
      ['Min', 'the minimum the line shows', 820_000n],
      ['Max', 'the whole balance, not the figure on the line', 7_911_441n],
    ])('%s spends %s', async (chip, _what, base) => {
      const tree = await opened()
      await sendUsdb(tree)
      jest.mocked(sparkPrepareConvertBySpend).mockClear()
      await pressBtn(tree, chip)
      await settleQuote()
      expect(jest.mocked(sparkPrepareConvertBySpend).mock.calls[0]?.[2]).toBe(base)
    })
  })
})

// A label and the figure it names share one row by one rule, so a long label at the largest text
// size cannot squeeze the amount beside it to a few points.
describe('the rows at large text', () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number) => {
    const window = { ...start, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
  }
  afterEach(() => setScale(start.fontScale))

  async function reviewing(): Promise<ReactTestRenderer.ReactTestRenderer> {
    const tree = await render()
    await flush()
    await enterReceive(tree, 10)
    await settleQuote()
    await pressBtn(tree, 'Convert')
    return tree
  }

  test('every figure on the screen and in the confirm sheet sits in a FigureRow', async () => {
    const tree = await reviewing()
    const inRows = new Set(tree.root.findAllByType(FigureRow).flatMap(row => figuresIn(row)))
    const figures = figuresIn(tree.root)
    // The two fields' amounts and fiat lines, and the four confirm rows.
    expect(figures.length).toBeGreaterThanOrEqual(8)
    expect(figures.filter(figure => !inRows.has(figure)).map(textOf)).toEqual([])
    expect(figuresHeldOut(tree.root)).toEqual([])
  })

  // Stacked, the four rows outgrow the sheet's cap, so outside the scroll Confirm would sit below the
  // sheet and could not be reached.
  test('the confirm sheet scrolls, so Confirm stays in reach when the rows stack', async () => {
    setScale(3.571)
    const tree = await reviewing()
    const sheet = tree.root.findAllByType(Sheet).find(node => node.props.visible)!
    const scroll = sheet
      .findAllByType(ScrollView)
      .find(node => node.findAllByType(FigureRow).some(row => row.props.label === 'You receive'))
    expect(scroll).toBeDefined()
    expect(scroll!.findAll(node => node.props.label === 'Confirm conversion').length).toBeGreaterThan(0)
  })

  test('at the largest text size each confirm figure goes under its label', async () => {
    setScale(3.571)
    const tree = await reviewing()
    const labels = ['You send', 'You receive', 'Rate', 'Fee']
    const rows = tree.root
      .findAllByType(FigureRow)
      .filter(row => labels.includes(row.props.label as string))
    expect(rows.map(row => row.props.label)).toEqual(labels)
    for (const row of rows) {
      const [figure] = figuresIn(row)
      const box = hostParent(hostParent(figure)!)!
      expect(StyleSheet.flatten(box.props.style).flexDirection).toBe('column')
    }
    expect(figuresHeldOut(tree.root)).toEqual([])
  })
})

// The asset selector takes the label's share of a field's row and the amount the figure's, so each
// keeps to its own target: the selector to its own width, the amount never under a touch target.
test('a field keeps the selector to its own width and the amount at least a touch target wide', async () => {
  const tree = await render()
  await flush()
  const amount = tree.root.find(
    n => n.props.accessibilityLabel === 'Receive' && typeof n.props.onPress === 'function' && n.props.style,
  )
  expect(StyleSheet.flatten(amount.props.style)).toMatchObject({ minWidth: touch.min })
  // The two fields' rows, whose label is the selector.
  const fields = tree.root
    .findAllByType(FigureRow)
    .filter(row => row.findAllByType(AssetIcon).length > 0)
  expect(fields).toHaveLength(2)
  for (const field of fields) {
    const { style } = (field.props.label as React.ReactElement<{ style: unknown }>).props
    const own = typeof style === 'function' ? style({ pressed: false }) : style
    expect(StyleSheet.flatten(own)).toMatchObject({ alignSelf: 'flex-start' })
    const name = field.findAllByType(Txt).find(n => n.props.role === 'subheading')!
    expect(name.props.wholeWords).toBe(true)
  }
})

// A double carries about 15 significant digits, so a token at 18 places typed as 1.000000000000000001
// would be converted as 1 if the figure passed through one. Six places are the control.
describe('a typed token amount is converted as typed', () => {
  // Held past the safe integers, so no balance locks the keypad and the figure alone is weighed.
  const EIGHTEEN = { identifier: 'btkn1eighteen', ticker: 'EIGHT', name: 'Eighteen', decimals: 18, balanceBaseUnits: 5e18 }
  const HELD_USDB = { identifier: USDB.identifier, ticker: USDB.ticker, name: USDB.name, decimals: 6, balanceBaseUnits: 5e18 }
  const QUOTE = { handle: 'q', spentBaseUnits: 1, receivedBaseUnits: 1, feeBaseUnits: 0 }
  const CASES: [number, string, string, bigint][] = [
    [18, EIGHTEEN.identifier, '1.000000000000000001', 1_000_000_000_000_000_001n],
    [6, USDB.identifier, '1.000001', 1_000_001n],
  ]

  beforeEach(() => {
    mockAlsoConverts.add(EIGHTEEN.identifier)
    jest.mocked(sparkGetWalletInfo).mockResolvedValue({
      sync: 'synced',
      recoverableSat: 0,
      balanceSat: 100_000,
      tokens: [EIGHTEEN, HELD_USDB],
    })
    jest.mocked(sparkPrepareConvert).mockResolvedValue(QUOTE)
    jest.mocked(sparkPrepareConvertBySpend).mockResolvedValue({ ...QUOTE, expectedBaseUnits: 1 })
  })
  afterEach(() => {
    mockAlsoConverts.clear()
  })

  async function choose(tree: ReactTestRenderer.ReactTestRenderer, side: 0 | 1, id: string): Promise<void> {
    const card = tree.root.findAll(n => 'onPickAsset' in n.props && n.props.asset !== undefined)[side]!
    await ReactTestRenderer.act(async () => card.props.onPickAsset())
    await ReactTestRenderer.act(async () => tree.root.findByType(AssetPickerSheet).props.onSelect(id))
  }

  test.each(CASES)('at %i places a token bought with sats is asked for exactly as typed', async (_places, id, typed, base) => {
    const tree = await render()
    await flush()
    await choose(tree, 1, id)
    await enterReceive(tree, typed)
    await settleQuote()

    expect(sparkPrepareConvert).toHaveBeenLastCalledWith(undefined, id, base)
  })

  test.each(CASES)('at %i places a token spent into sats goes in exactly as typed', async (_places, id, typed, base) => {
    const tree = await render()
    await flush()
    await choose(tree, 0, id)
    await choose(tree, 1, SPARK_BTC.id)
    await enterSend(tree, typed)
    await settleQuote()

    expect(jest.mocked(sparkPrepareConvertBySpend).mock.lastCall?.slice(0, 3)).toEqual([id, undefined, base])
  })

  // The quote's figures went through a double, so the cards and the review draw the SDK's exact
  // ones.
  const EXACT = 1_000_000_000_000_000_001n
  const drawn = '1.000000000000000001'

  test('a token bought with sats is drawn as the SDK quoted it', async () => {
    jest
      .mocked(sparkPrepareConvert)
      .mockResolvedValue({ ...QUOTE, receivedBaseUnits: Number(EXACT), receivedExact: EXACT })
    const tree = await render()
    await flush()
    await choose(tree, 1, EIGHTEEN.identifier)
    await enterReceive(tree, drawn)
    await settleQuote()
    await pressBtn(tree, 'Convert')

    expect(textStrings(tree)).toContain(`${drawn} EIGHT`)
  })

  test('a token spent into sats is drawn as the SDK quoted it', async () => {
    jest
      .mocked(sparkPrepareConvertBySpend)
      .mockResolvedValue({
        ...QUOTE,
        spentBaseUnits: Number(EXACT),
        spentExact: EXACT,
        expectedBaseUnits: 1,
      })
    const tree = await render()
    await flush()
    await choose(tree, 0, EIGHTEEN.identifier)
    await choose(tree, 1, SPARK_BTC.id)
    await enterSend(tree, drawn)
    await settleQuote()
    await pressBtn(tree, 'Convert')

    expect(textStrings(tree)).toContain(`${drawn} EIGHT`)
  })
})
