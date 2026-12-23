import { connect } from '@breeztech/breez-sdk-spark-react-native'
import * as exitHold from '../src/wallet/exitHold'
import { connectSpark, sparkReadCard } from '../src/wallet/spark'
import { CardNotPayable, CardRefused, ReceiveHeldByExit } from '../src/wallet/errors'

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'parse' | 'lnurlWithdraw' | 'receivePayment', jest.Mock>
  }
).__sdkInstance

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const CARD = 'lnurlw://card.example.com/ln?p=A&c=B'

const DETAILS = {
  url: 'https://card.example.com/ln?p=A&c=B',
  callback: 'https://card.example.com/cb?id=7',
  k1: 'k-1',
  defaultDescription: 'Card',
  minWithdrawable: 1_000n,
  maxWithdrawable: 100_000_500n,
}

// What the binding throws for a failed parse: the message is only the class name, and the SDK's
// sentence rides in inner.
const thrown = (tag: string, words: string): Error =>
  Object.assign(new Error(`SdkError.${tag}`), { tag, inner: Object.freeze([words]) })

const failure = (): Promise<unknown> => sparkReadCard(CARD).catch((cause: unknown) => cause)

beforeEach(async () => {
  jest.clearAllMocks()
  sdk.parse.mockReset()
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await connectSpark(MNEMONIC)
})

afterEach(() => {
  jest.restoreAllMocks()
})

test("the SDK is handed the card's lnurlw text exactly, never an https URL (I13)", async () => {
  sdk.parse.mockResolvedValue({ tag: 'LnurlWithdraw', inner: [DETAILS] })

  await sparkReadCard(CARD)

  expect(sdk.parse.mock.calls).toEqual([[CARD]])
})

test("the answer comes back as the card's server gave it, in millisats", async () => {
  sdk.parse.mockResolvedValue({ tag: 'LnurlWithdraw', inner: [DETAILS] })

  expect(await sparkReadCard(CARD)).toEqual({
    url: 'https://card.example.com/ln?p=A&c=B',
    callback: 'https://card.example.com/cb?id=7',
    k1: 'k-1',
    minMsat: 1_000n,
    maxMsat: 100_000_500n,
  })
})

test('a read makes no invoice and starts no withdrawal of its own', async () => {
  sdk.parse.mockResolvedValue({ tag: 'LnurlWithdraw', inner: [DETAILS] })

  await sparkReadCard(CARD)

  expect(sdk.lnurlWithdraw).not.toHaveBeenCalled()
  expect(sdk.receivePayment).not.toHaveBeenCalled()
})

test.each(['LnurlPay', 'LnurlAuth', 'Bolt11Invoice', 'LightningAddress'])(
  'a card that answers as %s is not a card that pays',
  async tag => {
    sdk.parse.mockResolvedValue({ tag, inner: [DETAILS] })
    expect(await failure()).toBeInstanceOf(CardNotPayable)
  },
)

// `parse` files an LNURL server's refusal under InvalidInput. The other two shapes are the same words
// under the variant an LNURL payment throws, and with no reason after them.
test.each([
  ['InvalidInput', 'Lnurl error: endpoint error: Daily limit REACHED', 'Daily limit REACHED'],
  ['LnurlError', 'endpoint error: Card is disabled', 'Card is disabled'],
  ['InvalidInput', 'Lnurl error: endpoint error: ', ''],
])("a server's refusal keeps its own words (%s, %s)", async (tag, words, reason) => {
  sdk.parse.mockRejectedValue(thrown(tag, words))

  const cause = await failure()

  expect(cause).toBeInstanceOf(CardRefused)
  expect((cause as CardRefused).reason).toBe(reason)
})

test("the server's words stay out of the error's message, which can reach a log", async () => {
  sdk.parse.mockRejectedValue(thrown('InvalidInput', 'Lnurl error: endpoint error: call +1 555 0100'))
  expect(String(await failure())).not.toContain('555')
})

test.each([
  'invalid input',
  'input is longer than 32768 bytes',
  'Lnurl error: lnurl missing k1 parameter',
])('a link the SDK refuses before asking any server is not a card that pays: %s', async words => {
  sdk.parse.mockRejectedValue(thrown('InvalidInput', words))
  expect(await failure()).toBeInstanceOf(CardNotPayable)
})

test.each([
  ['InvalidInput', 'Lnurl error: error calling lnurl endpoint: Timeout error: operation timed out'],
  ['InvalidInput', 'Lnurl error: error calling lnurl endpoint: Request error: error sending request'],
  // The page of a proxy or of a captive network, with the refusal's words inside it.
  ['InvalidInput', 'Lnurl error: error calling lnurl endpoint: Json error: endpoint error: no'],
  ['NetworkError', 'connection reset'],
])('a server that was not read says nothing of the card (%s, %s)', async (tag, words) => {
  const cause = thrown(tag, words)
  sdk.parse.mockRejectedValue(cause)
  expect(await failure()).toBe(cause)
})

test('no card is read while the wallet exit holds it', async () => {
  jest.spyOn(exitHold, 'exitHoldOnSigner').mockResolvedValue('exit')
  await expect(sparkReadCard(CARD)).rejects.toBeInstanceOf(ReceiveHeldByExit)
  expect(sdk.parse).not.toHaveBeenCalled()
})
