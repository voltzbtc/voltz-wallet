import { BitcoinNetwork, connect } from '@breeztech/breez-sdk-spark-react-native'
import { connectSpark, disconnectSpark, sparkReadSparkAddress } from '../src/wallet/spark'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'w_a'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Record<'parse', jest.Mock> }
).__sdkInstance

const SPARK = 'spark1pgss9qe7ugrhm5qmz8ctjqhwcknq9vtg7zc2k8n4w'

const sparkAddress = (address: string, network = BitcoinNetwork.Bitcoin) => ({
  tag: 'SparkAddress',
  inner: [{ address, identityPublicKey: '02ab', network, source: { bip21Uri: undefined, bip353Address: undefined } }],
})

beforeEach(async () => {
  jest.clearAllMocks()
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon', 'w_a')
})

describe('a contact Spark address field (I3)', () => {
  test('a mainnet Spark address is read, and kept in lower case', async () => {
    sdk.parse.mockResolvedValue(sparkAddress(SPARK))

    expect(await sparkReadSparkAddress(`  ${SPARK.toUpperCase()} `)).toEqual({ status: 'ok', address: SPARK })
  })

  test('a Spark address of another network is wrong', async () => {
    sdk.parse.mockResolvedValue(sparkAddress(SPARK, BitcoinNetwork.Regtest))

    expect(await sparkReadSparkAddress(SPARK)).toEqual({ status: 'wrong' })
  })

  test.each(['sparkrt', 'sparkt', 'sparks'])('the SDK is asked about %s, the prefix of another network', async prefix => {
    const address = SPARK.replace(/^spark(?=1)/, prefix)
    sdk.parse.mockResolvedValue(sparkAddress(address, BitcoinNetwork.Regtest))

    expect(await sparkReadSparkAddress(address)).toEqual({ status: 'wrong' })
    expect(sdk.parse.mock.calls).toEqual([[address]])
  })

  test('a Spark invoice is wrong', async () => {
    sdk.parse.mockResolvedValue({ tag: 'SparkInvoice', inner: [{ invoice: SPARK, network: BitcoinNetwork.Bitcoin }] })

    expect(await sparkReadSparkAddress(SPARK)).toEqual({ status: 'wrong' })
  })

  test('text the SDK refuses is wrong', async () => {
    sdk.parse.mockRejectedValue(new Error('invalid input'))

    expect(await sparkReadSparkAddress(SPARK)).toEqual({ status: 'wrong' })
  })

  test.each([
    ['a Lightning address', 'ana@example.com'],
    ['a Bitcoin address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['an invoice', 'lnbc10u1pjexampleinvoice'],
    ['a URI carrying a Spark address', `bitcoin:?spark=${SPARK}`],
    ['a prefix no Spark network has', SPARK.replace('spark1', 'sparkabc1')],
    ['garbage', 'hello world'],
  ])('%s is wrong without asking the SDK, so no network is ever asked', async (_label, text) => {
    expect(await sparkReadSparkAddress(text)).toEqual({ status: 'wrong' })
    expect(sdk.parse).not.toHaveBeenCalled()
  })

  test('with no wallet connected nothing is called wrong', async () => {
    await disconnectSpark()

    expect(await sparkReadSparkAddress(SPARK)).toEqual({ status: 'unread' })
  })
})
