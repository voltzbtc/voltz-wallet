import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import i18n from '../src/i18n'
import Clipboard from '@react-native-clipboard/clipboard'
import { SendSpark } from '../src/screens/SendSpark'
import { AmountSheet } from '../src/components/AmountSheet'
import { GradientButton } from '../src/components/GradientButton'
import { SpendNotNoted, StreetCheckNeeded } from '../src/wallet/errors'
import {
  sparkConfirmLnurlPay,
  sparkConfirmSend,
  sparkConfirmSendHeld,
  sparkFollowSend,
  sparkGetWalletInfo,
  sparkInspectDestination,
  sparkParseLnurlPay,
  sparkPrepareLnurlPay,
  sparkPrepareSend,
  sparkRetryHeldSend,
  sparkSendTakesKey,
  sparkStreetCheck,
  type SparkSendQuote,
  type StreetPrecheck,
} from '../src/wallet/spark'
import { approveSend, type StreetApproval } from '../src/wallet/streetGuard'
import { getBiometryKind } from '../src/wallet/biometrics'
import { STREET_CAPTION, STREET_NOT_SENT, streetWord } from '../src/hooks/useStreetBiometry'

// Street protection on Send's review: the line over the limit, the biometric asked at the press, and the
// refusal that says nothing left. The SDK, the dollar mode and navigation are stood in for as
// sendReviewFlow.test.tsx does; the precheck and approveSend are stood in for here, since spark.ts and
// streetGuard.ts hold their own tests.

jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('../src/wallet/fiatDisplay', () => ({
  resolveDisplayCurrency: async () => 'USD',
}))
jest.mock('../src/wallet/spark', () => ({
  onSparkConnected: () => () => undefined,
  onSparkSynced: () => () => undefined,
  sparkSyncWaitLeftMs: () => 0,
  sparkSyncState: () => 'synced',
  sparkConnectedWalletId: () => 'primary',
  sparkClassify: jest.fn(async () => 'bolt11'),
  sparkInspectDestination: jest.fn(),
  sparkPrepareSend: jest.fn(),
  sparkPrepareCrossChainSend: jest.fn(),
  sparkDiscardSendQuote: jest.fn(),
  sparkConfirmSend: jest.fn(),
  sparkSendTakesKey: jest.fn(() => false),
  sparkConfirmSendHeld: jest.fn(),
  sparkRetryHeldSend: jest.fn(),
  sparkDropHeldSend: jest.fn(),
  sparkParseLnurlPay: jest.fn(),
  sparkPrepareLnurlPay: jest.fn(),
  sparkConfirmLnurlPay: jest.fn(),
  sparkFollowSend: jest.fn(),
  sparkSentRail: jest.fn(() => undefined),
  sparkGetWalletInfo: jest.fn(),
  sparkGetFiatRates: jest.fn(async () => ({})),
  sparkGetStableBalance: jest.fn(async () => false),
  sparkListFiatCurrencies: jest.fn(async () => []),
  sparkStreetCheck: jest.fn(),
}))
jest.mock('../src/wallet/streetGuard', () => ({
  approveSend: jest.fn(),
}))
jest.mock('../src/wallet/biometrics', () => ({
  ...jest.requireActual('../src/wallet/biometrics'),
  getBiometryKind: jest.fn(async () => 'face'),
}))
jest.mock('../src/wallet/nfc', () => ({
  nfcState: jest.fn(async () => 'unsupported'),
  openNfcSettings: jest.fn(async () => true),
  readNfcDestination: jest.fn(),
  cancelNfcRead: jest.fn(),
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => unknown) =>
    require('react').useEffect(() => {
      const cleanup = callback()
      return typeof cleanup === 'function' ? cleanup : undefined
    }, [callback]),
  useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate, replace: jest.fn(), setOptions: jest.fn() }),
  useRoute: () => ({ params: {} }),
  usePreventRemove: () => undefined,
}))

const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const TIERS = {
  fast: { minerSat: 1000, sparkSat: 500, totalSat: 1500 },
  medium: { minerSat: 500, sparkSat: 500, totalSat: 1000 },
  slow: { minerSat: 100, sparkSat: 300, totalSat: 400 },
  estimate: false,
}
const QUOTE: SparkSendQuote = { handle: 'oc1', amount: 200_000, fee: 1000, onchainFees: TIERS }
const KEY = 'oc1|sats:201000'
const ASKS: StreetPrecheck = { ask: true, reason: 'over', key: KEY }
const APPROVAL: StreetApproval = Object.freeze({ street: 'approval' as const })

const caption = () => i18n.t(STREET_CAPTION.face)
const refused = () => i18n.t(STREET_NOT_SENT.face)

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

let mounted: ReactTestRenderer.ReactTestRenderer | null = null
afterEach(() => {
  ReactTestRenderer.act(() => {
    mounted?.unmount()
  })
  mounted = null
})

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<SendSpark />)
  })
  await settle()
  mounted = tree
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

const button = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === label)

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(tree, label)
  if (!target) {
    throw new Error(`not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await settle()
}

async function pasteAndType(tree: ReactTestRenderer.ReactTestRenderer, text: string, amount: number) {
  jest.mocked(Clipboard.getString).mockResolvedValue(text)
  const paste = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(txt => txt.props.children === i18n.t('send.paste')))
  await ReactTestRenderer.act(async () => {
    paste?.props.onPress()
  })
  await settle()
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(AmountSheet).props.onConfirm(amount, 'sats')
  })
  await settle()
}

async function toReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
  const tree = await render()
  await pasteAndType(tree, ADDRESS, 200_000)
  expect(button(tree, i18n.t('send.confirm'))).toBeDefined()
  return tree
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getBiometryKind).mockResolvedValue('face')
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({ sync: 'synced', recoverableSat: 0, balanceSat: 500_000, tokens: [] })
  jest.mocked(sparkInspectDestination).mockResolvedValue({ kind: 'bitcoinAddress' })
  jest.mocked(sparkPrepareSend).mockResolvedValue(QUOTE)
  jest.mocked(sparkConfirmSend).mockResolvedValue('pending')
  jest.mocked(sparkFollowSend).mockResolvedValue('pending')
  jest.mocked(sparkStreetCheck).mockResolvedValue(ASKS)
  jest.mocked(approveSend).mockResolvedValue(APPROVAL)
  jest.mocked(sparkSendTakesKey).mockReturnValue(false)
})

describe('over the limit (A6, A7)', () => {
  test('the review says why the biometric is asked, and Confirm carries its mark', async () => {
    const tree = await toReview()
    expect(texts(tree)).toContain(caption())
    expect(button(tree, i18n.t('send.confirm'))?.props.icon?.props.name).toBe('faceid')
    expect(sparkStreetCheck).toHaveBeenCalledWith('oc1', 'medium')
  })

  test('Confirm asks the biometric and confirms with that approval (I1)', async () => {
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))

    expect(approveSend).toHaveBeenCalledTimes(1)
    expect(approveSend).toHaveBeenCalledWith(KEY, {
      title: i18n.t('street.promptSend'),
      cancel: i18n.t('common.cancel'),
    })
    expect(sparkConfirmSend).toHaveBeenCalledTimes(1)
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false, { approval: APPROVAL })
    expect(jest.mocked(approveSend).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(sparkConfirmSend).mock.invocationCallOrder[0],
    )
  })

  test('the tier the precheck read is the tier that is confirmed', async () => {
    const tree = await toReview()
    const review = tree.root.find(n => typeof n.props.onSpeedChange === 'function')
    await ReactTestRenderer.act(async () => {
      review.props.onSpeedChange('fast')
    })
    await settle()
    expect(sparkStreetCheck).toHaveBeenLastCalledWith('oc1', 'fast')
    await press(tree, i18n.t('send.confirm'))
    expect(sparkStreetCheck).toHaveBeenLastCalledWith('oc1', 'fast')
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'fast', undefined, false, { approval: APPROVAL })
  })
})

describe('a refusal (A8)', () => {
  test('a cancelled biometric shows the refusal and never reaches the confirm (I6)', async () => {
    jest.mocked(approveSend).mockResolvedValue(null)
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))

    expect(sparkConfirmSend).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(refused())
    expect(texts(tree)).not.toContain(caption())
    const retry = button(tree, i18n.t('common.retry'))
    expect(retry?.props.icon).toBeTruthy()
    expect(button(tree, i18n.t('send.confirm'))).toBeUndefined()
  })

  test('Try again asks the biometric again and sends the same handle once', async () => {
    jest.mocked(approveSend).mockResolvedValueOnce(null)
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))
    expect(sparkConfirmSend).not.toHaveBeenCalled()

    await press(tree, i18n.t('common.retry'))

    expect(approveSend).toHaveBeenCalledTimes(2)
    expect(sparkConfirmSend).toHaveBeenCalledTimes(1)
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false, { approval: APPROVAL })
    expect(texts(tree)).not.toContain(refused())
  })

  test("a confirm the gate turns away shows the refusal, and Try again sends once", async () => {
    jest.mocked(sparkConfirmSend).mockRejectedValueOnce(new StreetCheckNeeded('over'))
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))

    expect(texts(tree)).toContain(refused())
    expect(texts(tree)).not.toContain(i18n.t('send.checkHistory'))
    expect(button(tree, i18n.t('send.backToDestination'))).toBeUndefined()

    await press(tree, i18n.t('common.retry'))
    expect(sparkConfirmSend).toHaveBeenCalledTimes(2)
    expect(jest.mocked(sparkConfirmSend).mock.calls[1][0]).toBe('oc1')
  })

  // The ledger note comes before the SDK, so a note that failed sent nothing and spark.ts gave the send
  // back to its handle. A keyed send must not read as in doubt, whose Try again finds nothing held.
  test('a ledger note that failed is a plain failure, and Confirm sends the same handle', async () => {
    jest.mocked(sparkSendTakesKey).mockReturnValue(true)
    jest.mocked(sparkConfirmSendHeld)
      .mockRejectedValueOnce(new SpendNotNoted(new Error('keychain set failed')))
      .mockResolvedValueOnce('pending')
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))

    expect(texts(tree)).toContain(i18n.t('send.failed'))
    expect(texts(tree)).not.toContain(i18n.t('send.checkHistory'))
    expect(button(tree, i18n.t('common.retry'))).toBeUndefined()
    expect(button(tree, i18n.t('send.backToDestination'))).toBeUndefined()
    expect(sparkRetryHeldSend).not.toHaveBeenCalled()

    await press(tree, i18n.t('send.confirm'))
    expect(sparkConfirmSendHeld).toHaveBeenCalledTimes(2)
    expect(jest.mocked(sparkConfirmSendHeld).mock.calls[1][0]).toBe('oc1')
    expect(texts(tree)).not.toContain(i18n.t('send.failed'))
  })

  test('any other failure never says nothing was sent', async () => {
    jest.mocked(sparkConfirmSend).mockRejectedValueOnce(new Error('Network request failed'))
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))

    expect(texts(tree)).not.toContain(refused())
    expect(button(tree, i18n.t('common.retry'))).toBeUndefined()
  })
})

describe('the precheck (I2)', () => {
  test('under the limit nothing is asked and no line shows', async () => {
    jest.mocked(sparkStreetCheck).mockResolvedValue({ ask: false })
    const tree = await toReview()
    expect(texts(tree)).not.toContain(caption())
    expect(button(tree, i18n.t('send.confirm'))?.props.icon).toBeUndefined()

    await press(tree, i18n.t('send.confirm'))
    expect(approveSend).not.toHaveBeenCalled()
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false)
  })

  test('one still in flight shows no line, and the press runs its own check', async () => {
    jest.mocked(sparkStreetCheck).mockReturnValueOnce(new Promise(() => undefined))
    const tree = await toReview()
    expect(texts(tree)).not.toContain(caption())
    expect(button(tree, i18n.t('send.confirm'))?.props.disabled).toBe(false)

    await press(tree, i18n.t('send.confirm'))
    expect(approveSend).toHaveBeenCalledWith(KEY, expect.anything())
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false, { approval: APPROVAL })
  })

  test('one that fails shows no line and leaves the decision to the confirm, which refuses', async () => {
    jest.mocked(sparkStreetCheck).mockRejectedValue(new Error('rates unreadable'))
    jest.mocked(sparkConfirmSend).mockRejectedValueOnce(new StreetCheckNeeded('unknown'))
    const tree = await toReview()
    expect(texts(tree)).not.toContain(caption())

    await press(tree, i18n.t('send.confirm'))
    expect(approveSend).not.toHaveBeenCalled()
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false)
    expect(texts(tree)).toContain(refused())
  })

  test('a review answer that lands after the press changes nothing the press decided', async () => {
    let answer: (check: StreetPrecheck) => void = () => undefined
    jest.mocked(sparkStreetCheck).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const tree = await toReview()
    await press(tree, i18n.t('send.confirm'))
    await ReactTestRenderer.act(async () => {
      answer({ ask: false })
    })
    await settle()
    expect(sparkConfirmSend).toHaveBeenCalledTimes(1)
    expect(sparkConfirmSend).toHaveBeenCalledWith('oc1', 'medium', undefined, false, { approval: APPROVAL })
  })
})

test('a lightning address pays with its approval', async () => {
  jest.mocked(sparkInspectDestination).mockResolvedValue({ kind: 'lightningAddress' })
  jest.mocked(sparkParseLnurlPay).mockResolvedValue({
    handle: 'lnurl_1',
    minSat: 1000,
    maxSat: 500_000,
    commentAllowed: 0,
    payee: 'alice@example.com',
  })
  jest.mocked(sparkPrepareLnurlPay).mockResolvedValue({ handle: 'prep_1', amount: 200_000, fee: 10 })
  jest.mocked(sparkConfirmLnurlPay).mockResolvedValue({ status: 'complete' })
  jest.mocked(sparkStreetCheck).mockResolvedValue({ ask: true, reason: 'over', key: 'prep_1|sats:200010' })
  const tree = await render()
  await pasteAndType(tree, 'alice@example.com', 200_000)

  await press(tree, i18n.t('send.confirm'))
  expect(approveSend).toHaveBeenCalledWith('prep_1|sats:200010', expect.anything())
  expect(sparkConfirmLnurlPay).toHaveBeenCalledWith('prep_1', undefined, { approval: APPROVAL })
})

describe('the biometric word', () => {
  test('Face ID only on an iPhone face, the fingerprint by name, and plain biometrics otherwise', () => {
    expect(streetWord('face', 'ios')).toBe('face')
    expect(streetWord('face', 'android')).toBe('biometric')
    expect(streetWord('fingerprint', 'ios')).toBe('fingerprint')
    expect(streetWord('fingerprint', 'android')).toBe('fingerprint')
    expect(streetWord(null, 'ios')).toBe('biometric')
  })

  test('a fingerprint phone reads its own word in the refusal', async () => {
    jest.mocked(getBiometryKind).mockResolvedValue('fingerprint')
    jest.mocked(approveSend).mockResolvedValue(null)
    const tree = await toReview()
    expect(texts(tree)).toContain(i18n.t(STREET_CAPTION.fingerprint))
    expect(button(tree, i18n.t('send.confirm'))?.props.icon?.props.name).toBe('fingerprint')
    await press(tree, i18n.t('send.confirm'))
    expect(texts(tree)).toContain(i18n.t(STREET_NOT_SENT.fingerprint))
  })

  test('every key the maps name exists in en-US', () => {
    for (const key of [...Object.values(STREET_CAPTION), ...Object.values(STREET_NOT_SENT)]) {
      expect(i18n.exists(key)).toBe(true)
    }
  })
})
