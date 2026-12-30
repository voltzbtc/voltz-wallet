import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text, TextInput } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import { SdkEvent_Tags, connect } from '@breeztech/breez-sdk-spark-react-native'
import i18n from '../src/i18n'
import { AmountSheet } from '../src/components/AmountSheet'
import { ScanScreen } from '../src/screens/ScanScreen'
import { SendSpark } from '../src/screens/SendSpark'
import { formatSats } from '../src/wallet/amount'
import { connectSpark } from '../src/wallet/spark'
import { parseLightningDeeplink } from '../src/wallet/deeplink'
import { readerUrlFor, type ReaderConfig } from './support/sdkReaders'

// A shop's till code, which the SDK does not read itself and asks one of its outside readers about. The real
// spark.ts and the real screens run against a double of the SDK that picks a reader by the config it was
// connected with, and answers what SDK 0.32.0 answered for a public test code of MoneyBadger's on 30/12/2026.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => null),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp-spark'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp-spark'),
}))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: async () => 'USD' }))
jest.mock('../src/wallet/nfc', () => ({
  nfcState: jest.fn(async () => 'unsupported'),
  openNfcSettings: jest.fn(async () => true),
  readNfcDestination: jest.fn(),
  cancelNfcRead: jest.fn(),
}))

const mockPopTo = jest.fn()
let mockRouteParams: { destination?: string; picked?: number } | undefined
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => unknown) =>
    require('react').useEffect(() => {
      const cleanup = callback()
      return typeof cleanup === 'function' ? cleanup : undefined
    }, [callback]),
  useIsFocused: () => true,
  useNavigation: () => ({
    goBack: jest.fn(),
    navigate: jest.fn(),
    replace: jest.fn(),
    setOptions: jest.fn(),
    popTo: mockPopTo,
  }),
  useRoute: () => ({ params: mockRouteParams }),
  usePreventRemove: jest.fn(),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'parse' | 'getInfo' | 'prepareLnurlPay' | 'addEventListener' | 'lnurlPay', jest.Mock>
  }
).__sdkInstance

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const NAME = 'za.co.electrum.picknpay'
const TILL_CODE = `00020129530023${NAME}0122RD2HAK3KTI53EC/confirm520458125303710540115802ZA5916cryptoqrtestscan6002CT63049BE2`
const ASKED = `https://cryptoqr.net/.well-known/lnurlp/00020129530023${NAME}0122RD2HAK3KTI53EC%2Fconfirm520458125303710540115802ZA5916cryptoqrtestscan6002CT63049BE2`
const PAY_REQUEST = {
  callback: ASKED,
  minSendable: 117_000n,
  maxSendable: 117_000n,
  metadataStr: '[["text/plain","Pick n Pay"]]',
  commentAllowed: 0,
  domain: 'cryptoqr.net',
  url: '',
  address: undefined,
  allowsNostr: undefined,
  nostrPubkey: undefined,
}
const PREPARED = {
  amountSats: 117n,
  feeSats: 3n,
  payRequest: PAY_REQUEST,
  invoiceDetails: { amountMsat: 117_000n, description: 'MBadger: cryptoqrtestscan - R1.00' },
}

// What left the phone, one URL for each time a reader was asked.
let asked: string[]
let readerAnswer: () => Promise<unknown>

const invalid = (words: string) =>
  Object.assign(new Error('SdkError.InvalidInput'), { tag: 'InvalidInput', inner: [words] })

async function parseAsTheSdk(input: string): Promise<unknown> {
  const config = (jest.mocked(connect).mock.calls.at(-1)![0] as unknown as { config: ReaderConfig }).config
  const url = readerUrlFor(config, input)
  if (url === undefined) {
    throw invalid('invalid input')
  }
  asked.push(url)
  return readerAnswer()
}

let listen: ((event: unknown) => Promise<void>) | undefined

beforeEach(async () => {
  jest.clearAllMocks()
  mockRouteParams = undefined
  asked = []
  readerAnswer = async () => ({ tag: 'LnurlPay', inner: [PAY_REQUEST] })
  sdk.parse.mockImplementation(parseAsTheSdk)
  sdk.prepareLnurlPay.mockResolvedValue(PREPARED)
  sdk.getInfo.mockResolvedValue({
    identityPubkey: '02ab',
    balanceSats: 50_000n,
    recoverableFundsSats: 0n,
    tokenBalances: new Map(),
    lastSyncError: undefined,
    lastSyncedAt: 1n,
  })
  sdk.addEventListener.mockImplementation(async (listener: { onEvent: (event: unknown) => Promise<void> }) => {
    listen = event => listener.onEvent(event)
    return 'listener_1'
  })
  jest.mocked(connect).mockResolvedValue(sdk as never)
  // A fresh connection per case, so each reads the config its own connect was handed.
  await connectSpark(MNEMONIC, 'other')
  await connectSpark(MNEMONIC, 'primary')
  await ReactTestRenderer.act(async () => {
    await listen?.({ tag: SdkEvent_Tags.Synced })
  })
})

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })
  }
}

type Tree = ReactTestRenderer.ReactTestRenderer

function texts(tree: Tree): string[] {
  return tree.root
    .findAllByType(Text)
    .flatMap(node => [node.props.children].flat())
    .filter((child): child is string => typeof child === 'string')
}

async function press(tree: Tree, label: string): Promise<void> {
  const target = tree.root
    .findAll(node => typeof node.props.onPress === 'function')
    .find(node => node.props.label === label || node.findAllByType(Text).some(text => text.props.children === label))
  if (!target) {
    throw new Error(`button not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await settle()
}

async function render(screen: React.JSX.Element): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(screen)
  })
  await settle()
  return tree
}

// The camera, a paste and the text box of Scan all hand their text to the one submit.
async function scan(code: string): Promise<Tree> {
  const tree = await render(<ScanScreen />)
  await press(tree, i18n.t('scan.enter'))
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(code)
  })
  await press(tree, i18n.t('scan.manualConfirm'))
  return tree
}

async function openSend(destination?: string): Promise<Tree> {
  mockRouteParams = destination === undefined ? undefined : { destination, picked: 1 }
  return render(<SendSpark />)
}

// The till's total is the only amount the reader takes, and the keypad asks for it.
async function typeTheTotal(tree: Tree): Promise<void> {
  const { visible, title, min, max } = tree.root.findByType(AmountSheet).props
  expect({ visible, title, min, max }).toEqual({
    visible: true,
    title: i18n.t('send.payAddress', { name: 'cryptoqr.net' }),
    min: 117,
    max: 117,
  })
  for (const digit of '117') {
    await press(tree, digit)
  }
  await press(tree, i18n.t('receive.confirmAmount'))
}

function expectReview(tree: Tree): void {
  const shown = texts(tree)
  expect(sdk.prepareLnurlPay).toHaveBeenCalledTimes(1)
  expect(sdk.prepareLnurlPay).toHaveBeenCalledWith(expect.objectContaining({ amount: 117n, payRequest: PAY_REQUEST }))
  // The payee is the reader's host, and the shop is named only by the words of the invoice.
  expect(shown).toContain(i18n.t('send.payAddress', { name: 'cryptoqr.net' }))
  expect(shown).toContain('MBadger: cryptoqrtestscan - R1.00')
  expect(shown).toContain(i18n.t('send.sats', { amount: formatSats(3) }))
  expect(shown).toContain(i18n.t('send.sats', { amount: formatSats(120) }))
  expect(shown).toContain(i18n.t('send.confirm'))
  expect(new Set(asked)).toEqual(new Set([ASKED]))
  expect(sdk.lnurlPay).not.toHaveBeenCalled()
}

test('a till code scanned reaches the review, with the host as payee and the total and fee of the reader', async () => {
  await scan(TILL_CODE)
  expect(asked).toEqual([ASKED])
  expect(mockPopTo).toHaveBeenCalledWith('Send', { destination: TILL_CODE, picked: expect.any(Number) })

  const tree = await openSend(mockPopTo.mock.calls[0][1].destination)
  await typeTheTotal(tree)

  expectReview(tree)
})

test('a till code pasted on Send reaches the same review', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValue(TILL_CODE)
  const tree = await openSend()
  await press(tree, i18n.t('send.paste'))
  await typeTheTotal(tree)

  expectReview(tree)
})

test('a till code typed on Send reaches the same review', async () => {
  const tree = await openSend()
  await ReactTestRenderer.act(async () => {
    tree.root.findAllByType(TextInput)[0].props.onChangeText(TILL_CODE)
    // Send asks once the typing has paused for 400 ms.
    await new Promise<void>(resolve => setTimeout(resolve, 450))
  })
  await settle()
  await typeTheTotal(tree)

  expectReview(tree)
})

test('a till code in a lightning: link reaches the same review, without the scheme', async () => {
  const tree = await openSend(parseLightningDeeplink(`lightning:${TILL_CODE}`) ?? undefined)
  await typeTheTotal(tree)

  expectReview(tree)
})

test('a text that only resembles the name of a till code asks no one, and is not recognised', async () => {
  const tree = await scan(TILL_CODE.replace(NAME, NAME.replace(/\./g, '-')))

  expect(asked).toEqual([])
  expect(mockPopTo).not.toHaveBeenCalled()
  expect(texts(tree)).toContain(i18n.t('errors.invalidInput'))
})
