import fs from 'fs'
import { connect } from '@breeztech/breez-sdk-spark-react-native'
import path from 'path'
import {
  connectSpark,
  readerStateOf,
  sparkConnectedIdentity,
  sparkReadReader,
  sparkReaderHeldByExit,
  sparkSetVoltzReader,
} from '../src/wallet/spark'
import * as exitHold from '../src/wallet/exitHold'
import { ReaderHeldByExit, ReaderTaken, ReaderUnread } from '../src/wallet/errors'

// The build's reader and a retired Voltz key, both invented. The wallet's own identity is the mock's.
const VOLTZ = '03' + 'a1'.repeat(32)
const RETIRED = '02' + 'b2'.repeat(32)
const OTHER = '02' + 'c3'.repeat(32)
const IDENTITY = '02' + 'd4'.repeat(32)

jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
  getSparkReaderPubkey: jest.fn(() => '03' + 'a1'.repeat(32)),
  getRetiredSparkReaders: jest.fn(() => ['02' + 'b2'.repeat(32)]),
}))
jest.mock('../src/wallet/seed', () => ({
  ...jest.requireActual('../src/wallet/seed'),
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'),
  loadPassphraseFor: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  ...jest.requireActual('../src/wallet/walletRegistry'),
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'getInfo' | 'getUserSettings' | 'updateUserSettings', jest.Mock>
  }
).__sdkInstance

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const naming = (reader: string | undefined) => ({
  sparkPrivateModeEnabled: true,
  stableBalanceActiveLabel: undefined,
  sparkMasterIdentityPublicKey: reader,
})

const settle = () => new Promise(resolve => setImmediate(resolve))

beforeEach(async () => {
  jest.clearAllMocks()
  jest.useRealTimers()
  sdk.getInfo.mockResolvedValue({ identityPubkey: IDENTITY, balanceSats: 0n, tokenBalances: new Map() })
  sdk.getUserSettings.mockResolvedValue(naming(undefined))
  sdk.updateUserSettings.mockResolvedValue(undefined)
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await connectSpark(MNEMONIC)
  await settle()
  expect(await sparkConnectedIdentity()).toEqual({ walletId: 'primary', pubkey: IDENTITY })
  sdk.getUserSettings.mockClear()
  sdk.updateUserSettings.mockClear()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('which reader a wallet names', () => {
  test('none, the build key, a retired one and anyone else, case and space aside', () => {
    expect(readerStateOf(undefined, VOLTZ, [RETIRED])).toBe('none')
    expect(readerStateOf('', VOLTZ, [RETIRED])).toBe('none')
    expect(readerStateOf(` ${VOLTZ.toUpperCase()} `, VOLTZ, [RETIRED])).toBe('voltz')
    expect(readerStateOf(RETIRED, VOLTZ, [RETIRED])).toBe('retired')
    expect(readerStateOf(OTHER, VOLTZ, [RETIRED])).toBe('other')
  })

  test('a read that gives no answer in ten seconds is unread, never none', async () => {
    jest.useFakeTimers()
    sdk.getUserSettings.mockReturnValueOnce(new Promise(() => undefined))
    const read = sparkReadReader(IDENTITY).catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(await read).toBeInstanceOf(ReaderUnread)
  })

  test('a read that fails is unread', async () => {
    sdk.getUserSettings.mockRejectedValueOnce(new Error('network'))
    await expect(sparkReadReader(IDENTITY)).rejects.toBeInstanceOf(ReaderUnread)
  })

  test('another wallet connected is refused before any read', async () => {
    await expect(sparkReadReader(OTHER)).rejects.toThrow('another identity')
    expect(sdk.getUserSettings).not.toHaveBeenCalled()
  })
})

// What the row says of a turn-off still owed: the exit's own words only for an exit, never for a plan that
// could not be read, and only for the connected wallet.
describe('whether an exit holds the reader', () => {
  test.each([
    ['exit', true],
    ['unread', false],
    ['none', false],
  ] as const)('a hold of %s answers %s, asked of the connected wallet', async (hold, held) => {
    const asked = jest.spyOn(exitHold, 'exitHoldOnSigner').mockResolvedValueOnce(hold)
    await expect(sparkReaderHeldByExit(IDENTITY)).resolves.toBe(held)
    expect(asked).toHaveBeenCalledWith('primary')
  })

  test('another wallet connected is refused before any read', async () => {
    const asked = jest.spyOn(exitHold, 'exitHoldOnSigner')
    await expect(sparkReaderHeldByExit(OTHER)).rejects.toThrow('another identity')
    expect(asked).not.toHaveBeenCalled()
  })
})

// The one write of a defined key passes the build's key, and never over another reader (I1, I8).
describe('naming the Voltz reader', () => {
  test('over no reader: Set with the build key and nothing else changed', async () => {
    await expect(sparkSetVoltzReader(IDENTITY, true)).resolves.toBe('answered')
    expect(sdk.updateUserSettings).toHaveBeenCalledTimes(1)
    const request = sdk.updateUserSettings.mock.calls[0][0]
    expect(request.sparkPrivateModeEnabled).toBeUndefined()
    expect(request.stableBalanceActiveLabel).toBeUndefined()
    expect(request.sparkMasterIdentityPublicKey.tag).toBe('Set')
    expect(request.sparkMasterIdentityPublicKey.inner).toEqual({ publicKey: VOLTZ })
  })

  test('over a retired Voltz key: replaced by the build key', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(RETIRED))
    await sparkSetVoltzReader(IDENTITY, true)
    expect(sdk.updateUserSettings.mock.calls[0][0].sparkMasterIdentityPublicKey.inner).toEqual({ publicKey: VOLTZ })
  })

  test('over another reader: refused, nothing written', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(OTHER))
    await expect(sparkSetVoltzReader(IDENTITY, true)).rejects.toBeInstanceOf(ReaderTaken)
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })

  test('a wallet that already names it is left alone', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(VOLTZ))
    await expect(sparkSetVoltzReader(IDENTITY, true)).resolves.toBe('answered')
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })

  test('an unread setting writes nothing', async () => {
    sdk.getUserSettings.mockRejectedValue(new Error('network'))
    await expect(sparkSetVoltzReader(IDENTITY, true)).rejects.toBeInstanceOf(ReaderUnread)
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })

  test('held while an exit is alive or its plan unreadable, before any read', async () => {
    for (const hold of ['exit', 'unread'] as const) {
      jest.spyOn(exitHold, 'exitHoldOnSigner').mockResolvedValueOnce(hold)
      await expect(sparkSetVoltzReader(IDENTITY, true)).rejects.toBeInstanceOf(ReaderHeldByExit)
    }
    expect(sdk.getUserSettings).not.toHaveBeenCalled()
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })

  test('a write with no answer in its wait says so, and says nothing about whether it landed', async () => {
    jest.useFakeTimers()
    sdk.updateUserSettings.mockReturnValueOnce(new Promise(() => undefined))
    const write = sparkSetVoltzReader(IDENTITY, true)
    await jest.advanceTimersByTimeAsync(15_000)
    await expect(write).resolves.toBe('noAnswer')
  })

  test('another wallet connected is refused before any write', async () => {
    await expect(sparkSetVoltzReader(OTHER, true)).rejects.toThrow('another identity')
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })
})

describe('removing the Voltz reader', () => {
  test('the build key: Unset', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(VOLTZ))
    await sparkSetVoltzReader(IDENTITY, false)
    expect(sdk.updateUserSettings.mock.calls[0][0].sparkMasterIdentityPublicKey.tag).toBe('Unset')
  })

  test('a retired Voltz key: Unset', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(RETIRED))
    await sparkSetVoltzReader(IDENTITY, false)
    expect(sdk.updateUserSettings.mock.calls[0][0].sparkMasterIdentityPublicKey.tag).toBe('Unset')
  })

  test('another reader is never removed', async () => {
    sdk.getUserSettings.mockResolvedValue(naming(OTHER))
    await expect(sparkSetVoltzReader(IDENTITY, false)).rejects.toBeInstanceOf(ReaderTaken)
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })

  test('no reader: nothing written', async () => {
    await expect(sparkSetVoltzReader(IDENTITY, false)).resolves.toBe('answered')
    expect(sdk.updateUserSettings).not.toHaveBeenCalled()
  })
})

// One call in spark.ts passes a defined master identity key, and it is the build's (I1, read at the source).
test('spark.ts passes a defined master identity key in one call only, from config', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/wallet/spark.ts'), 'utf8')
  const fields = [...source.matchAll(/sparkMasterIdentityPublicKey:\s*([^,\n]+)/g)].map(match => match[1].trim())
  const defined = fields.filter(value => value !== 'undefined')
  expect(fields.filter(value => value === 'undefined')).toHaveLength(3)
  expect(defined).toEqual(['on'])
  expect(source).toContain('new SparkMasterIdentityPublicKey.Set({ publicKey: voltz })')
  expect(source.match(/SparkMasterIdentityPublicKey\.Set\(/g)).toHaveLength(1)
  // The key comes from config and nowhere else.
  expect(source).toMatch(/const voltz = getSparkReaderPubkey\(\)/)
})
