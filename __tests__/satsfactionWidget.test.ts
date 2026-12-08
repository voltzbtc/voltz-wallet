import RNFS from 'react-native-fs'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bech32m } from '@scure/base'
import { connect, ReceivePaymentMethod } from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { ReceiveHeldByExit } from '../src/wallet/errors'
import { forgetExitPlan, saveExitPlan } from '../src/wallet/exitPlan'
import { getSatsfactionPartnerId, satsfactionPartnerIdFor } from '../src/config'
import { connectSpark, disconnectSpark, sparkSatsfactionLink, sparkSignMessage } from '../src/wallet/spark'
import {
  isWidgetStatement,
  sparkAddressKey,
  widgetLang,
  widgetLink,
  widgetStatement,
  WIDGET_RETURN_URL,
} from '../src/wallet/satsfactionWidget'
import { planOf } from './support/exitFixtures'

// The wallet signs one statement under Satsfaction's prefix, in one template, compact, with the identity
// key of the connected wallet's own Spark address. Satsfaction checks it against the key the address
// carries, so a variant signed here could carry the key's word over something the exchange reads
// differently.

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => 'usevoltz.app',
  getSatsfactionPartnerId: jest.fn(() => 'wp_p1vector'),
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

// The format was measured on Breez SDK Spark 0.29.0 on 02/12/2026 (docs/satsfaction-widget.md): the
// identity key the address carries signs SHA-256 of the UTF-8 bytes once, compact `r || s` in hex with a
// low S. The vector here is made in that format for a throwaway key, so it names no wallet: the address
// is bech32m over the Spark payload, field 1 holding the 33-byte key.
const utf8 = (s: string) => new TextEncoder().encode(s)
const toHex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map(b => parseInt(b, 16)))
const PRIVATE = sha256(utf8('voltz satsfaction-widget throwaway key'))
const KEY = secp256k1.getPublicKey(PRIVATE, true)
const P1 = {
  to: bech32m.encode('spark', bech32m.toWords(Uint8Array.of(0x0a, 0x21, ...KEY)), 1000),
  pubkey: toHex(KEY),
  ts: 1796232381,
}
const signAsSdk = (message: string) =>
  toHex(secp256k1.sign(sha256(utf8(message)), PRIVATE, { prehash: false, lowS: true, format: 'compact' }))
// The key the address carries, read back from the address, which is what Satsfaction checks against.
const keyIn = (address: string) => bech32m.fromWords(bech32m.decode(address as `${string}1${string}`, 1000).words).slice(2)
const verifies = (message: string, signature: string) =>
  secp256k1.verify(hex(signature), sha256(utf8(message)), keyIn(P1.to), { prehash: false })
const STATEMENT = `satsfaction-widget:v1:wp_p1vector:btc:spark:${P1.to}:${P1.ts}`
// A plain address of another key, for a wallet whose address and signing key would not match.
const OTHER_KEY = secp256k1.getPublicKey(sha256(utf8('another throwaway key')), true)
const OTHER_TO = bech32m.encode('spark', bech32m.toWords(Uint8Array.of(0x0a, 0x21, ...OTHER_KEY)), 1000)
const SIG = signAsSdk(STATEMENT)
const SIG_ANY = signAsSdk(`satsfaction-widget:v1:wp_p1vector:*:spark:${P1.to}:${P1.ts}`)

describe('the statement', () => {
  // The template is the app's; the signature half writes the SDK's measured format down with noble, so it
  // documents what Satsfaction checks rather than testing app code.
  test('is the template, byte for byte, in the format a signature over it checks against the address key', () => {
    for (const asset of ['btc', 'usdb', 'depix', undefined] as const) {
      const message = widgetStatement({ partnerId: 'wp_p1vector', asset, to: P1.to, ts: P1.ts })
      expect(message).toBe(`satsfaction-widget:v1:wp_p1vector:${asset ?? '*'}:spark:${P1.to}:${P1.ts}`)
      expect(isWidgetStatement(message)).toBe(true)
      const signature = signAsSdk(message)
      expect(signature).toMatch(/^[0-9a-f]{128}$/)
      expect(verifies(message, signature)).toBe(true)
    }
    expect(toHex(keyIn(P1.to))).toBe(P1.pubkey)
    // The same signature over the next second does not check, so the check above can fail.
    expect(verifies(STATEMENT.replace(`:${P1.ts}`, `:${P1.ts + 1}`), SIG)).toBe(false)
  })

  test('takes the address in lowercase', () => {
    expect(widgetStatement({ partnerId: 'wp_p1vector', asset: 'btc', to: P1.to.toUpperCase(), ts: P1.ts })).toBe(STATEMENT)
  })

  test.each([
    ['a partner id with a colon', { partnerId: 'wp:x' }],
    ['a partner id with an ampersand', { partnerId: 'wp&to=spark1x' }],
    ['an empty partner id', { partnerId: '' }],
    ['an asset the page does not sell', { asset: 'usdt' }],
    ['a Lightning invoice for an address', { to: 'lnbc1qqqqqqqq' }],
    ['a regtest address', { to: P1.to.replace('spark1', 'sparkrt1') }],
    ['an address with a colon in it', { to: `${P1.to}:evil` }],
    ['milliseconds', { ts: P1.ts * 1000 * 1000 }],
    ['a fraction of a second', { ts: P1.ts + 0.5 }],
    ['zero', { ts: 0 }],
    ['a time before 1970', { ts: -1 }],
  ])('refuses %s', (_name, over) => {
    const base = { partnerId: 'wp_p1vector', asset: 'btc', to: P1.to, ts: P1.ts }
    expect(() => widgetStatement({ ...base, ...over } as never)).toThrow()
  })
})

// Every message with Satsfaction's prefix that is not the template, close to it or not.
describe('the guard', () => {
  test.each([
    ['the prefix alone', 'satsfaction-widget:'],
    ['another version', STATEMENT.replace(':v1:', ':v2:')],
    ['an amount added', `${STATEMENT}:amt:15000`],
    ['a field added in the middle', STATEMENT.replace(':btc:', ':btc:15000:')],
    ['an asset left empty', STATEMENT.replace(':btc:', '::')],
    ['an asset the page does not sell', STATEMENT.replace(':btc:', ':usdt:')],
    ['another network', STATEMENT.replace(':spark:spark1', ':lightning:spark1')],
    ['an address in capitals', STATEMENT.replace(P1.to, P1.to.toUpperCase())],
    ['a regtest address', STATEMENT.replace('spark1', 'sparkrt1')],
    ['a Bitcoin address', STATEMENT.replace(P1.to, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')],
    ['a time with a leading zero', STATEMENT.replace(`:${P1.ts}`, `:0${P1.ts}`)],
    ['a time in milliseconds', STATEMENT.replace(`:${P1.ts}`, `:${P1.ts}000`)],
    ['a trailing newline', `${STATEMENT}\n`],
    ['a leading space', ` ${STATEMENT}`],
    ['a second statement after it', `${STATEMENT}\n${STATEMENT}`],
    ['a partner id with a percent sign', STATEMENT.replace('wp_p1vector', 'wp%3Ap1')],
    ['the prefix in capitals', STATEMENT.replace('satsfaction-widget', 'Satsfaction-widget')],
  ])('refuses %s', (_name, message) => {
    expect(isWidgetStatement(message)).toBe(false)
  })
})

describe('the key an address carries', () => {
  test('is the 33-byte key of a plain Spark address, in capitals or not', () => {
    expect(sparkAddressKey(P1.to)).toBe(P1.pubkey)
    expect(sparkAddressKey(P1.to.toUpperCase())).toBe(P1.pubkey)
    expect(sparkAddressKey(OTHER_TO)).toBe(toHex(OTHER_KEY))
  })

  const payload = (bytes: number[]) => bech32m.encode('spark', bech32m.toWords(Uint8Array.from(bytes)), 1000)
  test.each([
    ['an invoice, with fields after the key', payload([0x0a, 0x21, ...KEY, 0x12, 0x01, 0x00])],
    ['a key field of another length', payload([0x0a, 0x20, ...KEY.slice(1)])],
    ['another field first', payload([0x12, 0x21, ...KEY])],
    ['a key that is not compressed', payload([0x0a, 0x21, 0x04, ...KEY.slice(1)])],
    ['a regtest address', P1.to.replace('spark1', 'sparkrt1')],
    ['a broken checksum', `${P1.to.slice(0, -1)}${P1.to.endsWith('q') ? 'p' : 'q'}`],
  ])('is none for %s', (_name, address) => {
    expect(() => sparkAddressKey(address)).toThrow()
  })
})

describe('the link', () => {
  test('carries the signed fields in order in the fragment, lang unsigned before the signature, which is last', () => {
    const statement = { partnerId: 'wp_p1vector', asset: 'btc' as const, to: P1.to, ts: P1.ts }
    expect(widgetLink(statement, SIG, 'pt-BR')).toBe(
      `https://compra.satsfaction.app/#v=1&p=wp_p1vector&a=btc&n=spark&to=${P1.to}&ts=${P1.ts}&lang=pt-BR&sig=${SIG}`,
    )
  })

  test('leaves the asset to the page when none is asked', () => {
    const link = widgetLink({ partnerId: 'wp_p1vector', to: P1.to, ts: P1.ts }, SIG_ANY)
    expect(link).toBe(`https://compra.satsfaction.app/#v=1&p=wp_p1vector&n=spark&to=${P1.to}&ts=${P1.ts}&sig=${SIG_ANY}`)
    expect(link).not.toContain('&a=')
  })

  test.each([
    ['DER', `3044${'0'.repeat(136)}`],
    ['capitals', SIG.toUpperCase()],
    ['a signature cut short', SIG.slice(0, 126)],
  ])('refuses a signature in %s', (_name, signature) => {
    expect(() => widgetLink({ partnerId: 'wp_p1vector', asset: 'btc', to: P1.to, ts: P1.ts }, signature)).toThrow()
  })

  test.each([['French', 'fr'], ['a region', 'pt-PT'], ['capitals', 'EN']])('refuses a page language in %s', (_n, lang) => {
    const statement = { partnerId: 'wp_p1vector', asset: 'btc' as const, to: P1.to, ts: P1.ts }
    expect(() => widgetLink(statement, SIG, lang as never)).toThrow('language')
  })

  test.each([
    ['pt-BR', 'pt-BR'],
    ['pt-PT', 'pt-BR'],
    ['en-US', 'en'],
    ['en-GB', 'en'],
    ['es', undefined],
    ['zh-TW', undefined],
  ])('the page reads %s as %s', (app, page) => {
    expect(widgetLang(app)).toBe(page)
  })

  // The return the page offers is the Voltz's App Link: www, never the apex, a fixed path, no query.
  test('the return is a fixed https path on www', () => {
    const url = new URL(WIDGET_RETURN_URL)
    expect(url.protocol).toBe('https:')
    expect(url.host).toBe('www.usevoltz.app')
    expect(url.search).toBe('')
    expect(url.hash).toBe('')
  })
})

type Sdk = Record<'getInfo' | 'receivePayment' | 'signMessage', jest.Mock>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk }).__sdkInstance

describe('signing on the connected wallet', () => {
  const MNEMONIC = `${'abandon '.repeat(11)}about`

  beforeEach(async () => {
    __setEmergencyExitLiveForTests(true)
    await disconnectSpark()
    jest.clearAllMocks()
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    jest.mocked(connect).mockResolvedValue(sdk as never)
    sdk.getInfo.mockResolvedValue({ identityPubkey: P1.pubkey, balanceSats: 0n, tokenBalances: new Map() })
    sdk.receivePayment.mockResolvedValue({ paymentRequest: P1.to, fee: 0n })
    sdk.signMessage = jest.fn(async () => ({ pubkey: P1.pubkey, signature: SIG }))
    await forgetExitPlan('primary')
    await connectSpark(MNEMONIC)
  })

  afterEach(() => {
    __setEmergencyExitLiveForTests(null)
  })

  test('signs the template, compact, and opens on the link it makes', async () => {
    const link = await sparkSatsfactionLink('btc', 'pt-BR', P1.ts * 1000 + 999)

    expect(sdk.signMessage).toHaveBeenCalledTimes(1)
    expect(sdk.signMessage).toHaveBeenCalledWith({ message: STATEMENT, compact: true })
    expect(link).toBe(
      `https://compra.satsfaction.app/#v=1&p=wp_p1vector&a=btc&n=spark&to=${P1.to}&ts=${P1.ts}&lang=pt-BR&sig=${SIG}`,
    )
  })

  test('takes the address of the Spark rail', async () => {
    await sparkSatsfactionLink(undefined, undefined, P1.ts * 1000)
    expect(sdk.receivePayment).toHaveBeenCalledTimes(1)
    expect(sdk.receivePayment.mock.calls[0][0].paymentMethod).toBeInstanceOf(ReceivePaymentMethod.SparkAddress)
    expect(sdk.receivePayment.mock.calls[0][0].paymentMethod).not.toBeInstanceOf(ReceivePaymentMethod.SparkInvoice)
  })

  test('refuses a signature the SDK says another key made', async () => {
    sdk.signMessage.mockResolvedValueOnce({ pubkey: `02${'c'.repeat(64)}`, signature: SIG })
    await expect(sparkSatsfactionLink('btc', undefined, P1.ts * 1000)).rejects.toThrow('does not carry')
  })

  // Satsfaction checks against the key in the address, so a link whose address carries another key than
  // the one that signed is refused here rather than at the page.
  test('refuses an address that carries another key than the one that signed', async () => {
    sdk.receivePayment.mockResolvedValueOnce({ paymentRequest: OTHER_TO, fee: 0n })
    await expect(sparkSatsfactionLink(undefined, undefined, P1.ts * 1000)).rejects.toThrow('does not carry')
  })

  // An address the SDK answered out of shape would make a statement that is not the template.
  test('signs nothing over an address out of shape', async () => {
    sdk.receivePayment.mockResolvedValueOnce({ paymentRequest: `${P1.to}:evil`, fee: 0n })
    await expect(sparkSatsfactionLink('btc', undefined, P1.ts * 1000)).rejects.toThrow()
    expect(sdk.signMessage).not.toHaveBeenCalled()
  })

  test('signs nothing and reads no address while no partner id is set', async () => {
    jest.mocked(getSatsfactionPartnerId).mockReturnValueOnce(null)
    await expect(sparkSatsfactionLink('btc', undefined, P1.ts * 1000)).rejects.toThrow('not configured')
    expect(sdk.receivePayment).not.toHaveBeenCalled()
    expect(sdk.signMessage).not.toHaveBeenCalled()
  })

  test('is held by a live exit, before the address is read or anything signed', async () => {
    await saveExitPlan(planOf({ walletId: 'primary' }))
    const refusal = await sparkSatsfactionLink('btc', undefined, P1.ts * 1000).catch((e: unknown) => e)
    expect(refusal).toBeInstanceOf(ReceiveHeldByExit)
    expect(sdk.receivePayment).not.toHaveBeenCalled()
    expect(sdk.signMessage).not.toHaveBeenCalled()
  })

  // The generic signer signs requests to the Voltz gateway and the LNURL server. It never signs under
  // Satsfaction's prefix, the template included, so a caller cannot get a statement signed DER and
  // shaped as it likes.
  test.each([
    ['the template itself', STATEMENT],
    ['a variant of it', `${STATEMENT}:amt:15000`],
    ['the prefix alone', 'satsfaction-widget:'],
  ])('the generic signer refuses %s before asking the SDK', async (_name, message) => {
    await expect(sparkSignMessage(message, P1.pubkey)).rejects.toThrow('not signed here')
    expect(sdk.signMessage).not.toHaveBeenCalled()
  })

  // The generic signer still signs what is not under the prefix, so the refusal above is the prefix's.
  test('the generic signer still signs the gateway statement', async () => {
    await sparkSignMessage('voltz-push:v4:x', P1.pubkey)
    expect(sdk.signMessage).toHaveBeenCalledWith({ message: 'voltz-push:v4:x', compact: false })
  })
})

// The stand-in id a development .env may name never reaches a release build.
describe('the partner id', () => {
  const actual = jest.requireActual('../src/config') as { satsfactionPartnerIdFor: typeof satsfactionPartnerIdFor }
  test.each([
    ['a release build ignores the stand-in', null, 'wp_dev', false, null],
    ['a release build ships the id it carries', 'wp_live', 'wp_dev', false, 'wp_live'],
    ['a development build takes the stand-in', null, 'wp_dev', true, 'wp_dev'],
    ['a development build without one keeps the shipped id', 'wp_live', undefined, true, 'wp_live'],
    ['an empty stand-in is none', null, '', true, null],
    ['a stand-in out of the id\'s shape is none', 'wp_live', 'wp:x', true, 'wp_live'],
  ] as const)('%s', (_name, shipped, dev, isDev, expected) => {
    expect(actual.satsfactionPartnerIdFor(shipped, dev, isDev)).toBe(expected)
  })

  // The id ships in the source, so a typo in it would refuse every link at the tap, not at build time.
  test('the id a release build carries is one the statement takes', () => {
    const source = jest.requireActual<typeof import('fs')>('fs').readFileSync(`${__dirname}/../src/config.ts`, 'utf8')
    const shipped = /const SATSFACTION_PARTNER_ID: string \| null = '([^']*)'/.exec(source)?.[1]
    expect(shipped).toMatch(/^wp_/)
    expect(widgetStatement({ partnerId: shipped!, to: P1.to, ts: P1.ts })).toBe(
      `satsfaction-widget:v1:${shipped}:*:spark:${P1.to}:${P1.ts}`,
    )
  })
})

// The wallet never calls Satsfaction's API: its host is named in one module, which sends nothing.
test('Satsfaction is reached only by the link', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs')
  const path = jest.requireActual<typeof import('path')>('path')
  const root = path.join(__dirname, '../src')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        files.push(full)
      }
    }
  }
  walk(root)
  const naming = files.filter(f => fs.readFileSync(f, 'utf8').includes('satsfaction.app'))
  expect(naming.map(f => path.relative(root, f))).toEqual(['wallet/satsfactionWidget.ts'])
  const widget = fs.readFileSync(naming[0], 'utf8')
  expect(widget).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|from '\.\.?\//)
  expect(files.length).toBeGreaterThan(50)
})
