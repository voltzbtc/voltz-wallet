import { Platform } from 'react-native'
import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import { AuthorizationStatus, hasPermission } from '@react-native-firebase/messaging'
import { ensurePushRegistered, recheckNotifications } from '../src/wallet/pushToken'
import { clearDeletionMark, writeDeletionMark } from '../src/wallet/deletionMark'
import {
  retireSparkNoticeForDeletion,
  sparkWatchTemplates,
  turnSparkNoticeOff,
  turnSparkNoticeOn,
} from '../src/wallet/sparkWatch'
import { sparkReadReader, sparkSetVoltzReader, sparkSignMessage } from '../src/wallet/spark'
import { ReaderUnread } from '../src/wallet/errors'
import * as pin from '../src/wallet/pin'
import i18n from '../src/i18n'

// Every path that removes this phone's watch row at the gateway is followed by a new registration the next
// time the wallet names the Voltz reader and notifications are allowed (I11). Each case drives the real
// ensurePushRegistered, the real sparkWatch and push modules, and counts what reaches the watch route.

const DOMAIN = 'usevoltz.app'
const PUB = '02' + 'd4'.repeat(32)
const WATCH_URL = `https://${DOMAIN}/api/spark/watch`

jest.mock('../src/config', () => ({
  getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
  getBreezSparkApiKey: jest.fn(() => 'key'),
  getBreezApiKey: jest.fn(() => 'key'),
  getSparkReaderPubkey: jest.fn(() => '03' + 'a1'.repeat(32)),
  getRetiredSparkReaders: jest.fn(() => []),
}))

jest.mock('../src/wallet/spark', () => ({
  sparkGetIdentityPubkey: jest.fn(async () => '02' + 'd4'.repeat(32)),
  sparkConnectedIdentity: jest.fn(async () => ({ walletId: 'w1', pubkey: '02' + 'd4'.repeat(32) })),
  sparkSignMessage: jest.fn(async (message: string) => `3044${message.length.toString(16).padStart(8, '0')}`),
  sparkWebhookSession: jest.fn(() => ({
    list: async () => [],
    register: async () => 'hook-1',
    unregister: async () => undefined,
  })),
  sparkReadReader: jest.fn(),
  sparkSetVoltzReader: jest.fn(),
}))

// The reader the operators hold for the wallet, which every phone of the wallet reads and writes.
let operator: 'none' | 'voltz' = 'none'

const signer = { pubkey: PUB, sign: (message: string) => sparkSignMessage(message, PUB) }

const keychain = new Map<string, string>()

let fetchMock: jest.Mock

function answer(status: number, body: unknown): Response {
  return { status, ok: status === 200, json: async () => body } as unknown as Response
}

const watchRegistrations = (): number => fetchMock.mock.calls.filter(([url]) => url === WATCH_URL).length

// Lets the passes ensurePushRegistered starts without awaiting (forgets, the turn-off still owed) finish.
async function drain(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

async function connect(): Promise<void> {
  await ensurePushRegistered(false)
  await drain()
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  keychain.clear()
  operator = 'voltz'
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  jest.mocked(sparkReadReader).mockImplementation(async () => operator)
  jest.mocked(sparkSetVoltzReader).mockImplementation(async (_pubkey: string, on: boolean) => {
    operator = on ? 'voltz' : 'none'
    return 'answered'
  })
  fetchMock = jest.fn(async (url: string) => {
    if (url === `https://${DOMAIN}/api/device`) {
      return answer(200, { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv' })
    }
    if (url === WATCH_URL) {
      return answer(200, { watching: true })
    }
    return answer(200, {})
  })
  global.fetch = fetchMock as unknown as typeof fetch
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    const value = keychain.get(options?.service ?? '')
    return value === undefined ? false : ({ username: 'x', password: value, service: options?.service ?? '', storage: 'x' } as never)
  })
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (_user, password, options) => {
    keychain.set(options?.service ?? '', password)
    return false
  })
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => {
    keychain.delete(options?.service ?? '')
    return true
  })
})

test('the control: a connect of a wallet naming the Voltz reader registers its watch', async () => {
  await connect()
  expect(watchRegistrations()).toBe(1)
})

test('turning on after turning off, in the same process, registers again', async () => {
  await connect()
  expect(await turnSparkNoticeOff(signer)).toBe('off')
  await drain()
  // The forget took the row at the gateway; with the reader gone nothing registers.
  expect(fetchMock.mock.calls.some(([url]) => url === `${WATCH_URL}/forget`)).toBe(true)
  await connect()
  expect(watchRegistrations()).toBe(1)
  expect(await turnSparkNoticeOn(signer)).toBe('on')
  // What the Notificações row runs once the operators answer on.
  await connect()
  expect(watchRegistrations()).toBe(2)
})

test('notifications allowed again in the system settings register again', async () => {
  await connect()
  // Off in the system: the device row goes at the gateway, and the watch rows with it.
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.DENIED)
  await recheckNotifications()
  await drain()
  expect(watchRegistrations()).toBe(1)
  jest.mocked(hasPermission).mockResolvedValue(AuthorizationStatus.AUTHORIZED)
  await recheckNotifications()
  await drain()
  expect(watchRegistrations()).toBe(2)
})

test('a wallet that comes back after a data deletion and turns the notice on registers again', async () => {
  await connect()
  // The deletion removes the reader before its request leaves, and the gateway erases the watch rows.
  await retireSparkNoticeForDeletion(PUB)
  expect(operator).toBe('none')
  await writeDeletionMark('w1', { pubkey: PUB, state: 'pending', askedAt: 1_800_000_000 })
  await connect()
  expect(watchRegistrations()).toBe(1)
  // The wallet comes back, so the mark is dropped, and its owner turns the notice on again.
  await clearDeletionMark('w1')
  expect(await turnSparkNoticeOn(signer)).toBe('on')
  await connect()
  expect(watchRegistrations()).toBe(2)
})

test('a connect after another phone turned the notice off and on again registers again', async () => {
  await connect()
  // Another phone turns it off, which unsets the reader and has the watcher withdraw every row of the
  // wallet, then on, which names it again and registers that phone's row only. This phone runs nothing in
  // between.
  await sparkSetVoltzReader(PUB, false)
  await sparkSetVoltzReader(PUB, true)
  await connect()
  expect(watchRegistrations()).toBe(2)
})

// Receive's open, a decoy change and a language change all reach the gateway through the same call.
test('an unchanged registration is sent again on every call, never answered from memory', async () => {
  await connect()
  await connect()
  await connect()
  expect(watchRegistrations()).toBe(3)
})

// The reader read rides on a device registration that already landed, so its failure ends neither that
// registration nor the decoy change it may carry (LIMPEZA-395 item 1).
describe('a reader setting the operators did not answer', () => {
  test.each([
    ['no answer in time', new ReaderUnread()],
    ['the connection is another wallet', new Error('spark connected as another identity')],
  ])('%s: the device registration still answers, and no watch goes', async (_case, failure) => {
    jest.mocked(sparkReadReader).mockRejectedValue(failure)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(ensurePushRegistered(false)).resolves.toBe(true)
    await drain()
    expect(fetchMock.mock.calls.some(([url]) => url === `https://${DOMAIN}/api/device`)).toBe(true)
    expect(watchRegistrations()).toBe(0)
    warn.mockRestore()
  })

  test('a retired key whose move fails is no failure either', async () => {
    jest.mocked(sparkReadReader).mockResolvedValue('retired')
    jest.mocked(sparkSetVoltzReader).mockRejectedValue(new ReaderUnread())
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(ensurePushRegistered(false)).resolves.toBe(true)
    expect(watchRegistrations()).toBe(0)
    warn.mockRestore()
  })

  test('the control: a watch the gateway did not take still fails the call, so a decoy change stays owed', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === WATCH_URL ? answer(503, {}) : answer(200, { registered: true, webhookId: 'AbCdEfGhIjKlMnOpQrStUv' }),
    )
    await expect(ensurePushRegistered(false)).rejects.toThrow('spark watch registration failed with 503')
  })
})

// The watch is worded with the same decoy answer and the same language as the device registration it rides
// on (LIMPEZA-395 item 10).
describe('the wording the watch carries', () => {
  const render = (key: string, lng: string) => i18n.t(key, { lng })
  const watchBodies = () =>
    fetchMock.mock.calls
      .filter(([url]) => url === WATCH_URL)
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>)
  let language: string

  beforeEach(async () => {
    language = i18n.language
    await i18n.changeLanguage('pt-BR')
  })

  afterEach(async () => {
    await i18n.changeLanguage(language)
  })

  test('the app language, and the amount only while no decoy PIN exists or could exist', async () => {
    const decoy = jest.spyOn(pin, 'hasDecoyPin')
    decoy.mockResolvedValueOnce(false)
    await connect()
    decoy.mockResolvedValueOnce(true)
    await connect()
    decoy.mockRejectedValueOnce(new Error('unreadable'))
    await connect()
    decoy.mockRestore()
    const [full, plain, unknown] = watchBodies()
    expect([full.locale, plain.locale, unknown.locale]).toEqual(['pt-BR', 'pt-BR', 'pt-BR'])
    expect(full).toMatchObject(sparkWatchTemplates('pt-BR', render, false)!)
    expect(plain).toMatchObject(sparkWatchTemplates('pt-BR', render, true)!)
    expect(unknown).toMatchObject(sparkWatchTemplates('pt-BR', render, true)!)
    expect(String(full.bodies)).toContain('{amount}')
    expect(String(plain.bodies)).not.toContain('{amount}')
  })
})
