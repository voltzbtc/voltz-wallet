import { connect } from '@breeztech/breez-sdk-spark-react-native'
import RNFS from 'react-native-fs'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import {
  SparkSignerMoved,
  connectSpark,
  disconnectSpark,
  sparkClassify,
  sparkForgetLnurlAuth,
  sparkLnurlAuth,
  sparkParseLnurlAuth,
  __forgetNameReadsForTests,
} from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { planOf } from './support/exitFixtures'

// A site's sign-in (LUD-04) through spark.ts: one read, one signature, by the wallet the read named,
// and "signed in" only on the site's own Ok.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => 'usevoltz.app',
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon '.repeat(11) + 'about'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/lnurlDomainPref', () => ({
  ...jest.requireActual('../src/wallet/lnurlDomainPref'),
  domainFor: jest.fn(async () => undefined),
}))

const PUB = `02${'b'.repeat(64)}`
const MNEMONIC = `${'abandon '.repeat(11)}about`
const K1 = 'e2af6254a8df433264fa23f67eb8188635d15ce883e8fc020989d5f82ae6f11e'
const CODE = `keyauth://stacker.news/api/lnauth?tag=login&k1=${K1}`

type Sdk = Record<'getInfo' | 'parse' | 'lnurlAuth', jest.Mock>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk })
  .__sdkInstance

const details = (action?: string) => ({
  k1: K1,
  action,
  domain: 'stacker.news',
  url: `https://stacker.news/api/lnauth?tag=login&k1=${K1}`,
})

function authRead(action?: string): void {
  sdk.parse.mockResolvedValueOnce({ tag: 'LnurlAuth', inner: [details(action)] })
}

beforeEach(async () => {
  __setEmergencyExitLiveForTests(true)
  await disconnectSpark()
  jest.clearAllMocks()
  __forgetNameReadsForTests()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(getActiveWalletId).mockResolvedValue('primary')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.getInfo.mockResolvedValue({ identityPubkey: PUB, balanceSats: 0n, tokenBalances: new Map() })
  sdk.lnurlAuth.mockResolvedValue({ tag: 'Ok' })
  await forgetExitPlan('primary')
  await connectSpark(MNEMONIC, 'primary')
})

afterEach(() => {
  __setEmergencyExitLiveForTests(null)
})

test('classifies a sign-in request as its own kind', async () => {
  authRead()
  await expect(sparkClassify(CODE)).resolves.toBe('lnurlAuth')
})

test('reads the domain, the action and the wallet that signs, and signs nothing', async () => {
  authRead('register')
  const read = await sparkParseLnurlAuth(`lightning:${CODE}`)
  expect(read).toEqual(expect.objectContaining({ domain: 'stacker.news', action: 'register', walletId: 'primary' }))
  // The scheme is the app's to take off, as for every other read.
  expect(sdk.parse).toHaveBeenCalledWith(CODE)
  expect(sdk.lnurlAuth).not.toHaveBeenCalled()
})

test('reads a request with no action as a sign-in', async () => {
  authRead(undefined)
  await expect(sparkParseLnurlAuth(CODE)).resolves.toEqual(expect.objectContaining({ action: 'login' }))
})

test('refuses text the SDK reads as anything else', async () => {
  sdk.parse.mockResolvedValueOnce({ tag: 'LnurlPay', inner: [{}] })
  await expect(sparkParseLnurlAuth('lnurl1pay')).rejects.toThrow('not an lnurl-auth request')
})

// A URL without tag=login is fetched, and a body with only k1 reads as a sign-in with no domain or url.
test.each([
  ['no domain', { domain: '' }],
  ['no url', { url: '' }],
])('refuses a sign-in with %s, which names no site and cannot be signed', async (_name, gap) => {
  sdk.parse.mockResolvedValueOnce({ tag: 'LnurlAuth', inner: [{ ...details(), ...gap }] })
  await expect(sparkParseLnurlAuth('lnurl1fetched')).rejects.toThrow('not an lnurl-auth request')
  expect(sdk.lnurlAuth).not.toHaveBeenCalled()
})

test('signs with the details the read kept and says Ok only on the site Ok', async () => {
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await expect(sparkLnurlAuth(handle)).resolves.toBe('ok')
  expect(sdk.lnurlAuth).toHaveBeenCalledTimes(1)
  expect(sdk.lnurlAuth).toHaveBeenCalledWith(details())
})

test("reads the site's refusal as refused", async () => {
  sdk.lnurlAuth.mockResolvedValueOnce({ tag: 'ErrorStatus', inner: { errorDetails: { reason: 'k1 used' } } })
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await expect(sparkLnurlAuth(handle)).resolves.toBe('refused')
})

// A call that failed may have reached the site, so it never reads as signed in, nor as refused.
test.each([
  ['a network error', () => Promise.reject(new Error('NetworkError: timed out'))],
  ['an answer that did not read', () => Promise.reject(new Error('Generic: expected value at line 1'))],
  ['a status the binding does not name', () => Promise.resolve({ tag: 'Unknown' })],
])('reads %s as unconfirmed', async (_name, answer) => {
  sdk.lnurlAuth.mockImplementationOnce(answer)
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await expect(sparkLnurlAuth(handle)).resolves.toBe('unconfirmed')
})

test('signs once for one read, however many taps', async () => {
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  const first = sparkLnurlAuth(handle)
  const second = sparkLnurlAuth(handle).catch((e: unknown) => e)
  await expect(first).resolves.toBe('ok')
  expect(await second).toEqual(new Error('lnurl-auth not parsed'))
  expect(sdk.lnurlAuth).toHaveBeenCalledTimes(1)
})

test('a forgotten read signs nothing', async () => {
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  sparkForgetLnurlAuth(handle)
  await expect(sparkLnurlAuth(handle)).rejects.toThrow('lnurl-auth not parsed')
  expect(sdk.lnurlAuth).not.toHaveBeenCalled()
})

// Another connection is another wallet, whose key is another account on the site.
test('refuses to sign when the connection changed after the read', async () => {
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await connectSpark(MNEMONIC, 'second')
  await expect(sparkLnurlAuth(handle)).rejects.toBeInstanceOf(SparkSignerMoved)
  expect(sdk.lnurlAuth).not.toHaveBeenCalled()
})

test('refuses to sign when the wallet was disconnected after the read', async () => {
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await disconnectSpark()
  await expect(sparkLnurlAuth(handle)).rejects.toBeInstanceOf(SparkSignerMoved)
  expect(sdk.lnurlAuth).not.toHaveBeenCalled()
})

test('refuses a read whose connection changed while it ran', async () => {
  let answer!: (value: unknown) => void
  sdk.parse.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
  const read = sparkParseLnurlAuth(CODE).catch((e: unknown) => e)
  await connectSpark(MNEMONIC, 'second')
  answer({ tag: 'LnurlAuth', inner: [details()] })
  expect(await read).toBeInstanceOf(SparkSignerMoved)
})

// A sign-in moves no funds, so a wallet whose emergency exit holds its funds may still sign in.
test.each([
  ['a live exit', async () => saveExitPlan(planOf({ walletId: 'primary' }))],
  [
    'a plan that cannot be read',
    async () => {
      await saveExitPlan(planOf({ walletId: 'primary' }))
      const real = RNFS.readFile
      jest
        .spyOn(RNFS, 'readFile')
        .mockImplementation((path: string, encoding?: string) =>
          path.includes('exit-plan-') ? Promise.reject(new Error('EACCES')) : real(path, encoding),
        )
    },
  ],
])('signs in while the wallet holds %s', async (_name, hold) => {
  await hold()
  authRead()
  const { handle } = await sparkParseLnurlAuth(CODE)
  await expect(sparkLnurlAuth(handle)).resolves.toBe('ok')
  expect(sdk.lnurlAuth).toHaveBeenCalledTimes(1)
  jest.restoreAllMocks()
})
