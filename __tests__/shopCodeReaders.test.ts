import fs from 'node:fs'
import path from 'node:path'
import { connect } from '@breeztech/breez-sdk-spark-react-native'
import { SHOP_CODE_READERS, connectSpark } from '../src/wallet/spark'
import { SDK_READERS, readerUrlFor, type ReaderConfig } from './support/sdkReaders'

// The outside readers a text is sent to when the SDK does not read it (SHOP_CODE_READERS). They answer the same
// codes as the SDK's own two, and take the dots of a shop's name for dots.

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

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const PACKAGE = 'node_modules/@breeztech/breez-sdk-spark-react-native'
const ROOT = path.join(__dirname, '..')

let config: ReaderConfig
beforeAll(async () => {
  await connectSpark(MNEMONIC, 'primary')
  config = (jest.mocked(connect).mock.calls.at(-1)![0] as unknown as { config: ReaderConfig }).config
})

describe("the list is the SDK's, with the dots of each name escaped", () => {
  const exact = (inputRegex: string) => {
    const [, name] = /^\(\.\*\)\((.+)\)\(\.\*\)$/.exec(inputRegex)!
    return `(.*)(${name.replace(/(?<!\\)\./g, '\\.')})(.*)`
  }

  test('same readers, ids, hosts and order', () => {
    expect(SHOP_CODE_READERS).toEqual(SDK_READERS.map(item => ({ ...item, inputRegex: exact(item.inputRegex) })))
  })

  // CI installs the package without its native library, so there the version stands for the list. A new
  // version turns this red until its list is read again, in sdkReaders.ts, and the version here moved.
  test('the list was read at the SDK version the lockfile installs', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'))
    expect(lock.packages[PACKAGE].version).toBe('0.32.0')
  })

  const library = path.join(ROOT, PACKAGE, 'android/src/main/jniLibs/arm64-v8a/libbreez_sdk_spark_bindings.so')
  const whereInstalled = fs.existsSync(library) ? test : test.skip
  whereInstalled('the native library carries these readers and no other', () => {
    const bytes = fs.readFileSync(library)
    const urls = new Set<string>()
    for (let at = bytes.indexOf('<input>'); at !== -1; at = bytes.indexOf('<input>', at + 1)) {
      const before = bytes.subarray(Math.max(0, at - 200), at).toString('latin1')
      const url = before.slice(Math.max(before.lastIndexOf('https://'), before.lastIndexOf('http://')))
      if (/^https?:\/\/[\x21-\x7e]*$/.test(url)) {
        urls.add(`${url}<input>`)
      }
    }
    expect([...urls].sort()).toEqual(SDK_READERS.map(item => item.parserUrl).sort())
    // The compiler lays a reader's pattern and its URL side by side.
    for (const { inputRegex, parserUrl } of SDK_READERS) {
      expect(bytes.includes(`${inputRegex}${parserUrl}`)).toBe(true)
    }
  })
})

// Codes published with the wallets and the tests that read them.
const CODES = [
  '00020129530023za.co.electrum.picknpay0122RD2HAK3KTI53EC/confirm520458125303710540115802ZA5916cryptoqrtestscan6002CT63049BE2',
  '00020126260008za.co.mp0110248723666427530023za.co.electrum.picknpay0122ydgKJviKSomaVw0297RaZw5303710540571.406304CE9C',
  '00020126260008za.co.mp0110990417643427530023za.co.electrum.picknpay0122/LBatCP+Q/qjr3eBlnqHbA53037105406211.106304F1A7',
  'https://za.wigroup.co/bill/415267598',
  'https://rad2.yoyogroup.co/bill/125468',
]

test.each(CODES)("%s is sent where the SDK's own readers send it", code => {
  const url = readerUrlFor(config, code)
  expect(url).toMatch(/^https:\/\/cryptoqr\.net\/\.well-known\/lnurl[pw]\//)
  expect(url).toBe(readerUrlFor({}, code))
})

test('the character a dot of a name stands for is a dot', () => {
  const names = ['za.co.electrum.picknpay', 'wigroup.co', 'yoyogroup.co']
  const near = names.flatMap(name =>
    [...name].flatMap((char, i) => (char === '.' ? [`${name.slice(0, i)}-${name.slice(i + 1)}`] : [])),
  )
  expect(near).toHaveLength(5)
  for (const text of near) {
    expect(readerUrlFor(config, `0002${text}0122`)).toBeUndefined()
  }
  // The SDK's own list takes the three of the first name, so the check above can fail.
  expect(near.filter(text => readerUrlFor({}, `0002${text}0122`) !== undefined)).toHaveLength(3)
})

// The SDK asks a reader only after its own formats (parse_core), and none of them has a name in it either.
test.each([
  ['an invoice', 'lnbc110n1p38q3gtpp5ypz09jrd8p993snjwnm68cph4ftwp22le34xd4r8ftspwshxhmnsdqqxqyjw5qcqpxsp5htlg8ydpywvsa7h3u4hdn77ehs4z4e844em0apjyvmqfkzqhhd2q9qgsqqqyssqszpxzxt9uuqzymr7zxcdccj5g69s8q7zzjs7sgxn9ejhnvdh6gqjcy22mss2yexunagm5r2gqczh8k24cwrqml3njskm548aruhpwssq9nvrvz'],
  ['a segwit address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
  ['a base58 address', '3CJ7cNxChpcUykQztFSqKFrMVQDN4zTTsp'],
  ['an LNURL', 'lnurl1dp68gurn8ghj7mr0vdskc6r0wd6z7mrww4excttsv9un7um9wdekjmmw84jxywf5x43rvv35xgmr2enrxanr2cfcvsmnwe3jxcukvde48qukgdec89snwde3vfjxvepjxpjnjvtpxd3kvdnxx5crxwpjvyunsephsz36jf'],
  ['a Spark address', 'spark1pgss9qf5m8zrcx2h4uxsfjc3vjkzwm9q6rsc0m3j9qkp8dhu0y5jl9xy2w8r'],
])('%s matches no reader', (_kind, text) => {
  expect(readerUrlFor(config, text)).toBeUndefined()
  expect(readerUrlFor(config, text.toUpperCase())).toBeUndefined()
})
