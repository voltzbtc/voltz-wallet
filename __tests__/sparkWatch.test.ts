import * as Keychain from 'react-native-keychain'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { LANGUAGES } from '../src/i18n/languages'
import { sparkReadReader, sparkReaderHeldByExit, sparkSetVoltzReader } from '../src/wallet/spark'
import { ReaderHeldByExit, ReaderTaken } from '../src/wallet/errors'
import { TEMPLATE_SEPARATOR } from '../src/wallet/push'
import { StepTimedOut, __resetRegistrationTurnForTests } from '../src/wallet/pushTurn'
import * as deletionMark from '../src/wallet/deletionMark'
import {
  forgetStatement,
  keepSparkWatch,
  loadWatchForgets,
  readSparkNotice,
  registerSparkWatch,
  retireSparkNoticeForDeletion,
  sendSparkWatchForgets,
  settleSparkNotice,
  sparkWatchTemplates,
  turnSparkNoticeOff,
  turnSparkNoticeOn,
  turningOff,
  watchStatement,
  type WatchDeps,
} from '../src/wallet/sparkWatch'

const READER = '03' + 'a1'.repeat(32)
const PUBKEY = '02' + 'd4'.repeat(32)
const DOMAIN = 'usevoltz.app'

jest.mock('../src/config', () => ({
  getBreezLnurlDomain: jest.fn(() => 'usevoltz.app'),
  getSparkReaderPubkey: jest.fn(() => '03' + 'a1'.repeat(32)),
  getRetiredSparkReaders: jest.fn(() => []),
}))
jest.mock('../src/wallet/spark', () => ({
  sparkReadReader: jest.fn(async () => 'none'),
  sparkSetVoltzReader: jest.fn(async () => 'answered'),
  sparkReaderHeldByExit: jest.fn(async () => false),
}))

const config = jest.requireMock('../src/config') as { getSparkReaderPubkey: jest.Mock; getBreezLnurlDomain: jest.Mock }
const read = jest.mocked(sparkReadReader)
const write = jest.mocked(sparkSetVoltzReader)
const exitHeld = jest.mocked(sparkReaderHeldByExit)

// The Keychain as a store, in the order its writes happened, so a case can tell what came first.
const keychain = new Map<string, string>()
const order: string[] = []

// DER hex, as the SDK signs, with the statement's length in it so two statements sign apart.
const signer = { pubkey: PUBKEY, sign: jest.fn(async (message: string) => `3044${message.length.toString(16).padStart(8, '0')}`) }

const render = (key: string, lng: string) => i18n.t(key, { lng })

function okResponse(status = 200, body: unknown = { watching: true }): Response {
  return { status, ok: status === 200, json: async () => body } as unknown as Response
}

function deps(over: Partial<WatchDeps> = {}): WatchDeps {
  return {
    gatewayUrl: `https://${DOMAIN}`,
    domain: DOMAIN,
    platform: 'ios',
    token: 'fcm-token',
    signer,
    locale: 'en-US',
    render,
    plain: false,
    now: () => 1_800_000_000_000,
    request: jest.fn(async () => okResponse()),
    ...over,
  }
}

// No case reaches the network: the forgets a turn-off sends at once go here.
const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => okResponse(500))
global.fetch = fetchMock as unknown as typeof fetch

beforeEach(() => {
  __resetRegistrationTurnForTests()
  jest.clearAllMocks()
  fetchMock.mockResolvedValue(okResponse(500))
  keychain.clear()
  order.length = 0
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  config.getSparkReaderPubkey.mockReturnValue(READER)
  config.getBreezLnurlDomain.mockReturnValue(DOMAIN)
  read.mockResolvedValue('none')
  exitHeld.mockResolvedValue(false)
  write.mockImplementation(async () => {
    order.push('write')
    return 'answered'
  })
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    const value = keychain.get(options?.service ?? '')
    return value === undefined ? false : ({ username: 'sparkwatch', password: value, service: options?.service ?? '', storage: 'x' } as never)
  })
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (_user, password, options) => {
    order.push(`set ${options?.service}`)
    keychain.set(options?.service ?? '', password)
    return false
  })
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => {
    order.push(`reset ${options?.service}`)
    keychain.delete(options?.service ?? '')
    return true
  })
})

describe('the statements', () => {
  test('watch and forget, newline joined, timestamp last, in their own namespace', () => {
    expect(watchStatement('d', 'p', 'r', 'ios', 't', 'pt-BR', 'a\u001fb', 'c\u001fd', 7)).toBe(
      'voltz-spark-watch:v1\nwatch\nd\np\nr\nios\nt\npt-BR\na\u001fb\nc\u001fd\n7',
    )
    expect(forgetStatement('d', 'p', 7)).toBe('voltz-spark-watch:v1\nforget\nd\np\n7')
  })
})

// Three parts in the order the gateway reads them, bitcoin with a proven amount, bitcoin without one, and
// a token (D2, I13).
describe('the wording', () => {
  const parts = (joined: string) => joined.split(TEMPLATE_SEPARATOR)
  // The markers each part may carry, as the gateway's wordingProblem allows them, and none in a plain set.
  const MARKER = /\{[^{}\s]*\}/g
  const ALLOWED = [['{amount}'], [], ['{amount}', '{token}']]
  const markersOf = (part: string) => part.match(MARKER) ?? []

  test('a proven bitcoin amount and a token state the amount, the unproven notice states nothing', () => {
    const text = sparkWatchTemplates('en-US', render, false)!
    const [btcTitle, unprovenTitle, tokenTitle] = parts(text.titles)
    const [btcBody, unprovenBody, tokenBody] = parts(text.bodies)
    expect(btcBody).toContain('{amount}')
    expect(tokenBody).toContain('{amount}')
    expect(markersOf(unprovenTitle + unprovenBody)).toEqual([])
    expect(unprovenBody).toBe(i18n.t('push.sparkReceivedBodyPlain', { lng: 'en-US' }))
    expect(tokenTitle + tokenBody).toContain('{token}')
    expect(btcTitle + btcBody).not.toContain('{token}')
    expect(btcTitle + unprovenTitle + tokenTitle).not.toContain('{amount}')
  })

  test('the plain set, while a decoy PIN exists, carries no marker in any of the three parts', () => {
    const text = sparkWatchTemplates('pt-BR', render, true)!
    expect(markersOf(text.titles + text.bodies)).toEqual([])
    expect(parts(text.bodies)).toEqual(['Abra a Voltz para ver.', 'Abra a Voltz para ver.', 'Abra a Voltz para ver.'])
    expect(parts(text.titles)).toEqual(['Chegou dinheiro pela Spark', 'Chegou dinheiro pela Spark', 'Chegou dinheiro pela Spark'])
  })

  test('every locale words both sets in three parts that the gateway accepts', () => {
    for (const { code } of LANGUAGES) {
      for (const plain of [false, true]) {
        const text = sparkWatchTemplates(code, render, plain)
        expect([code, plain, text === null]).toEqual([code, plain, false])
        const titles = parts(text!.titles)
        const bodies = parts(text!.bodies)
        expect([code, plain, titles.length, bodies.length]).toEqual([code, plain, 3, 3])
        for (const [i, part] of [...titles, ...bodies].entries()) {
          expect(part.length).toBeGreaterThan(0)
          expect(part.length).toBeLessThanOrEqual(120)
          expect(part).not.toContain('\n')
          const allowed = plain ? [] : ALLOWED[i % 3]
          for (const marker of markersOf(part)) {
            expect([code, plain, i, allowed.includes(marker)]).toEqual([code, plain, i, true])
          }
        }
      }
    }
  })

  test('an unproven body that gained an amount falls back to English, in either set', () => {
    const broken = (key: string, lng: string) =>
      lng === 'xx' && key === 'push.sparkReceivedBodyPlain' ? 'Mais {amount} sats' : render(key, 'en-US')
    const english = i18n.t('push.sparkReceivedBodyPlain', { lng: 'en-US' })
    expect(parts(sparkWatchTemplates('xx', broken, false)!.bodies)[1]).toBe(english)
    expect(parts(sparkWatchTemplates('xx', broken, true)!.bodies)).toEqual([english, english, english])
  })

  test('a bitcoin body that names a token falls back to English for that part', () => {
    const broken = (key: string, lng: string) =>
      lng === 'xx' && key === 'push.sparkReceivedBody' ? '{amount} {token} arrived' : render(key, 'en-US')
    expect(parts(sparkWatchTemplates('xx', broken, false)!.bodies)[0]).toBe(
      i18n.t('push.sparkReceivedBody', { lng: 'en-US' }),
    )
  })

  test('a translation that lost its amount falls back to English for that part', () => {
    const broken = (key: string, lng: string) => (lng === 'xx' && key === 'push.sparkReceivedBody' ? 'Money arrived' : render(key, 'en-US'))
    const [btcBody] = parts(sparkWatchTemplates('xx', broken, false)!.bodies)
    expect(btcBody).toBe(i18n.t('push.sparkReceivedBody', { lng: 'en-US' }))
  })

  // The gateway refuses with 400 any marker it does not fill, which would end every notice of the phone.
  test.each([
    ['a title', 'push.tokenReceivedTitle', 'titles', 2, 'Chegou {montant}'],
    ['a body that kept its amount', 'push.tokenReceivedBody', 'bodies', 2, 'Mais {amount} {jeton}'],
    ['a plain body', 'push.sparkReceivedBodyPlain', 'bodies', 1, 'Abra a {app}'],
    ['an empty pair of braces', 'push.sparkReceivedBody', 'bodies', 0, 'Mais {amount} sats {}'],
  ] as const)('%s with a marker the gateway does not fill falls back to English for that part', (_case, key, side, i, text) => {
    const broken = (k: string, lng: string) => (lng === 'xx' && k === key ? text : render(k, 'en-US'))
    const english = sparkWatchTemplates('en-US', render, false)!
    expect(parts(sparkWatchTemplates('xx', broken, false)![side])[i]).toBe(parts(english[side])[i])
  })

  test('null when even English breaks a rule', () => {
    expect(sparkWatchTemplates('en-US', () => 'no amount here', false)).toBeNull()
  })
})

// The registration carries the wallet's public key and the build's reader, and nothing else of the wallet (I1).
describe('registering the watch', () => {
  test('posts the signed statement with exactly its fields', async () => {
    const d = deps()
    await expect(registerSparkWatch(d)).resolves.toBe(true)
    const [url, init] = jest.mocked(d.request!).mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`https://${DOMAIN}/api/spark/watch`)
    const body = JSON.parse(String(init.body))
    expect(Object.keys(body).sort()).toEqual(
      ['bodies', 'locale', 'platform', 'pubkey', 'reader', 'signature', 'timestamp', 'titles', 'token'].sort(),
    )
    expect(body.reader).toBe(READER)
    expect(body.pubkey).toBe(PUBKEY)
    expect(body.timestamp).toBe(1_800_000_000)
    const signed = signer.sign.mock.calls[0][0]
    expect(signed).toBe(
      watchStatement(DOMAIN, PUBKEY, READER, 'ios', 'fcm-token', 'en-US', body.titles, body.bodies, 1_800_000_000),
    )
  })

  // The gateway can drop the row where this process cannot see it, so nothing here stands in for its answer.
  test('an unchanged registration is sent again on every call', async () => {
    const d = deps()
    await expect(registerSparkWatch(d)).resolves.toBe(true)
    await expect(registerSparkWatch(d)).resolves.toBe(true)
    expect(d.request).toHaveBeenCalledTimes(2)
  })

  // The body is read inside the registration turn, so one that never completes would hold every later
  // registration and the decoy save.
  test('a 409 whose body never completes throws at 30 s', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'Date'] })
    try {
      const d = deps({
        request: jest.fn(async () => ({ status: 409, ok: false, json: () => new Promise(() => undefined) }) as unknown as Response),
      })
      const outcome = registerSparkWatch(d).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(30_000)
      expect(await outcome).toBeInstanceOf(StepTimedOut)
    } finally {
      jest.useRealTimers()
    }
  })

  test('a refusal throws and is sent again next time', async () => {
    const d = deps({ request: jest.fn(async () => okResponse(409, { error: 'device' })) })
    await expect(registerSparkWatch(d)).rejects.toThrow('409 device')
    await expect(registerSparkWatch(d)).rejects.toThrow('409 device')
    expect(d.request).toHaveBeenCalledTimes(2)
  })

  test('a 409 deleted is noted, so the status read writes the mark that holds the wallet', async () => {
    const noted = jest.spyOn(deletionMark, 'noteGatewayDeleted')
    const d = deps({ request: jest.fn(async () => okResponse(409, { error: 'deleted' })) })
    await expect(registerSparkWatch(d)).rejects.toThrow()
    expect(noted).toHaveBeenCalledWith({ pubkey: PUBKEY })
    noted.mockRestore()
  })

  test('a wallet held by a deletion signs and sends nothing', async () => {
    const holds = jest.spyOn(deletionMark, 'deletionHolds').mockResolvedValueOnce(true)
    const d = deps()
    await expect(registerSparkWatch(d)).resolves.toBe(false)
    expect(holds).toHaveBeenCalledWith({ pubkey: PUBKEY })
    expect(signer.sign).not.toHaveBeenCalled()
    expect(d.request).not.toHaveBeenCalled()
    holds.mockRestore()
  })

  // A forget removes rows signed at or before its second, so a turn-on in that second would be removed by it.
  describe('signed after a forget still queued', () => {
    const signedAt = async (d: WatchDeps) => {
      await registerSparkWatch(d)
      const [, init] = jest.mocked(d.request!).mock.calls.at(-1) as [string, RequestInit]
      return JSON.parse(String(init.body)).timestamp as number
    }

    test('the control: with none queued, the registration is signed now', async () => {
      await expect(signedAt(deps({ now: () => 1_800_000_000_400 }))).resolves.toBe(1_800_000_000)
    })

    test('an off and an on in the same second sign the registration one second after the forget', async () => {
      await turnSparkNoticeOff(signer, () => 1_800_000_000_100)
      expect((await loadWatchForgets()).map(entry => entry.timestamp)).toEqual([1_800_000_000])
      const d = deps({ now: () => 1_800_000_000_400 })
      const at = await signedAt(d)
      expect(at).toBe(1_800_000_001)
      const body = JSON.parse(String((jest.mocked(d.request!).mock.calls[0][1] as RequestInit).body))
      expect(signer.sign).toHaveBeenLastCalledWith(
        watchStatement(DOMAIN, PUBKEY, READER, 'ios', 'fcm-token', 'en-US', body.titles, body.bodies, 1_800_000_001),
      )
    })

    test('a forget of another wallet, or an older one, moves nothing', async () => {
      const other = { pubkey: '03' + 'b2'.repeat(32), sign: signer.sign }
      // Each signed by an earlier process, whose last signed second the next one does not carry.
      await turnSparkNoticeOff(other, () => 1_800_000_000_100)
      __resetRegistrationTurnForTests()
      await turnSparkNoticeOff(signer, () => 1_799_999_990_000)
      __resetRegistrationTurnForTests()
      await expect(signedAt(deps({ now: () => 1_800_000_000_400 }))).resolves.toBe(1_800_000_000)
    })

    // The forget removes rows signed at or before its own second, so it has to land past a watch the
    // process signed in the same wall-clock second, or that watch outlives the turn-off.
    test('a turn-off in the same second as a watch registration signs its forget past it', async () => {
      await expect(signedAt(deps({ now: () => 1_800_000_000_400 }))).resolves.toBe(1_800_000_000)
      await turnSparkNoticeOff(signer, () => 1_800_000_000_500)
      expect((await loadWatchForgets()).map(entry => entry.timestamp)).toEqual([1_800_000_001])
    })

    test('a queue that cannot be read signs now, since it sends no forget', async () => {
      keychain.set('com.voltz.wallet.sparkwatch.forget', 'not json')
      await expect(signedAt(deps({ now: () => 1_800_000_000_400 }))).resolves.toBe(1_800_000_000)
    })
  })

  test('a build without a reader sends nothing', async () => {
    config.getSparkReaderPubkey.mockReturnValue(null)
    const d = deps()
    await expect(keepSparkWatch(d)).resolves.toBe(false)
    expect(d.request).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  })

  test('on connect, only a wallet that names the Voltz reader registers', async () => {
    for (const reader of ['none', 'other'] as const) {
      read.mockResolvedValueOnce(reader)
      const d = deps()
      await expect(keepSparkWatch(d)).resolves.toBe(false)
      expect(d.request).not.toHaveBeenCalled()
    }
    read.mockResolvedValueOnce('voltz')
    const d = deps()
    await expect(keepSparkWatch(d)).resolves.toBe(true)
    expect(d.request).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
  })

  test('a retired Voltz key is moved to the current one before registering', async () => {
    read.mockResolvedValueOnce('retired').mockResolvedValueOnce('voltz')
    await expect(keepSparkWatch(deps())).resolves.toBe(true)
    expect(write).toHaveBeenCalledWith(PUBKEY, true)
  })
})

// Off ends the watching, and the row never says off before a read shows no Voltz reader (I3).
describe('turning the notice off', () => {
  test('the marker is written before the reader is removed', async () => {
    read.mockResolvedValue('none')
    await expect(turnSparkNoticeOff(signer)).resolves.toBe('off')
    const marker = order.indexOf('set com.voltz.wallet.sparkwatch.off')
    expect(marker).toBeGreaterThanOrEqual(0)
    expect(marker).toBeLessThan(order.indexOf('write'))
    expect(write).toHaveBeenCalledWith(PUBKEY, false)
    // The read showed no Voltz reader, so the marker went.
    expect(await turningOff(PUBKEY)).toBe(false)
  })

  test('a read that still shows the Voltz reader says turning off, and the marker stays', async () => {
    write.mockResolvedValue('noAnswer')
    read.mockResolvedValue('voltz')
    await expect(turnSparkNoticeOff(signer)).resolves.toBe('turningOff')
    expect(await turningOff(PUBKEY)).toBe(true)
    await expect(readSparkNotice(signer)).resolves.toBe('turningOff')
  })

  test('a read that does not answer says turning off, never off', async () => {
    read.mockRejectedValue(new Error('unread'))
    await expect(turnSparkNoticeOff(signer)).resolves.toBe('turningOff')
    expect(await turningOff(PUBKEY)).toBe(true)
  })

  test('during an exit the removal waits, says it ends with the exit, and the marker stays for the next connect', async () => {
    write.mockRejectedValueOnce(new ReaderHeldByExit('exit'))
    read.mockResolvedValue('voltz')
    await expect(turnSparkNoticeOff(signer)).resolves.toBe('turningOffExit')
    expect(await turningOff(PUBKEY)).toBe(true)
    // The row read again while the exit lives says the same.
    exitHeld.mockResolvedValue(true)
    await expect(readSparkNotice(signer)).resolves.toBe('turningOffExit')
    exitHeld.mockResolvedValue(false)

    // The next connect, with the exit over, finishes it.
    write.mockResolvedValue('answered')
    read.mockResolvedValue('none')
    await settleSparkNotice(signer)
    expect(write).toHaveBeenLastCalledWith(PUBKEY, false)
    expect(await turningOff(PUBKEY)).toBe(false)
  })

  // A plan that could not be read holds the removal too, but may be no exit, so the row does not say one.
  test('an unreadable exit plan holds the removal and says turning off', async () => {
    write.mockRejectedValueOnce(new ReaderHeldByExit('unread'))
    read.mockResolvedValue('voltz')
    await expect(turnSparkNoticeOff(signer)).resolves.toBe('turningOff')
    expect(await turningOff(PUBKEY)).toBe(true)
  })

  test('a turn-off still owed reads as ending with the exit only while one is under way', async () => {
    write.mockResolvedValue('noAnswer')
    read.mockResolvedValue('voltz')
    await turnSparkNoticeOff(signer)
    await expect(readSparkNotice(signer)).resolves.toBe('turningOff')
    exitHeld.mockResolvedValue(true)
    await expect(readSparkNotice(signer)).resolves.toBe('turningOffExit')
    expect(exitHeld).toHaveBeenLastCalledWith(PUBKEY)
    // No answer for the reader either: still owed, still the exit's.
    read.mockRejectedValue(new Error('unread'))
    await expect(readSparkNotice(signer)).resolves.toBe('turningOffExit')
    // An exit read that fails says the next open, as before.
    exitHeld.mockRejectedValue(new Error('spark connected as another identity'))
    await expect(readSparkNotice(signer)).resolves.toBe('turningOff')
  })

  test('the control: with no turn-off owed, an exit under way changes no read', async () => {
    exitHeld.mockResolvedValue(true)
    for (const [reader, state] of [['none', 'off'], ['voltz', 'on'], ['other', 'other']] as const) {
      read.mockResolvedValue(reader)
      await expect(readSparkNotice(signer)).resolves.toBe(state)
    }
  })

  test('while a turn-off is owed, a connect registers nothing', async () => {
    read.mockResolvedValue('voltz')
    write.mockResolvedValue('noAnswer')
    await turnSparkNoticeOff(signer)
    const d = deps()
    await expect(keepSparkWatch(d)).resolves.toBe(false)
    expect(d.request).not.toHaveBeenCalled()
  })

  test('the forget is signed now and queued until the gateway answers 200', async () => {
    fetchMock.mockResolvedValue(okResponse(500))
    await turnSparkNoticeOff(signer, () => 1_800_000_123_000)
    await sendSparkWatchForgets()
    const queued = await loadWatchForgets()
    expect(queued).toEqual([
      { pubkey: PUBKEY, domain: DOMAIN, signature: expect.any(String), timestamp: 1_800_000_123 },
    ])
    expect(signer.sign).toHaveBeenCalledWith(forgetStatement(DOMAIN, PUBKEY, 1_800_000_123))
    const [url, init] = fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit]
    expect(url).toBe(`https://${DOMAIN}/api/spark/watch/forget`)
    expect(JSON.parse(String(init.body))).toEqual({ pubkey: PUBKEY, signature: queued[0].signature, timestamp: 1_800_000_123 })

    fetchMock.mockResolvedValue(okResponse(200, { forgotten: true }))
    await sendSparkWatchForgets()
    expect(await loadWatchForgets()).toEqual([])
  })

  test('the records survive an unparseable read by refusing, never by writing over', async () => {
    keychain.set('com.voltz.wallet.sparkwatch.off', 'not json')
    await expect(turningOff(PUBKEY)).rejects.toThrow('does not parse')
    await expect(turnSparkNoticeOff(signer)).rejects.toThrow('does not parse')
    expect(write).not.toHaveBeenCalled()
    expect(keychain.get('com.voltz.wallet.sparkwatch.off')).toBe('not json')
  })
})

describe('turning the notice on', () => {
  test('a wallet that names another reader stays as it is', async () => {
    write.mockRejectedValueOnce(new ReaderTaken())
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('other')
  })

  test('a write with no answer and a read that shows none is unknown, never off', async () => {
    write.mockResolvedValueOnce('noAnswer')
    read.mockResolvedValue('none')
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('unread')
  })

  test('a write that failed and a read that shows none is off', async () => {
    write.mockRejectedValueOnce(new Error('network'))
    read.mockResolvedValue('none')
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('off')
  })

  // Trying again cannot help while the exit lives, so the row says what it waits for, not "nothing changed".
  test('a turn-on an exit refused says so, and a plan that could not be read says off', async () => {
    read.mockResolvedValue('none')
    write.mockRejectedValueOnce(new ReaderHeldByExit('exit'))
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('exitHeld')
    write.mockRejectedValueOnce(new ReaderHeldByExit('unread'))
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('off')
    // A wallet that already names the reader is on, whatever held the write.
    read.mockResolvedValue('voltz')
    write.mockRejectedValueOnce(new ReaderHeldByExit('exit'))
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('on')
  })

  test('on once the read shows the Voltz reader, and a turn-off still owed is dropped', async () => {
    read.mockResolvedValue('voltz')
    write.mockResolvedValue('noAnswer')
    await turnSparkNoticeOff(signer)
    expect(await turningOff(PUBKEY)).toBe(true)
    write.mockResolvedValue('answered')
    await expect(turnSparkNoticeOn(signer)).resolves.toBe('on')
    expect(await turningOff(PUBKEY)).toBe(false)
  })
})

describe('the row as read', () => {
  test.each([
    ['none', 'off'],
    ['voltz', 'on'],
    ['retired', 'on'],
    ['other', 'other'],
  ] as const)('a wallet naming %s reads %s', async (reader, state) => {
    read.mockResolvedValue(reader)
    await expect(readSparkNotice(signer)).resolves.toBe(state)
  })

  test('no answer reads unread', async () => {
    read.mockRejectedValue(new Error('unread'))
    await expect(readSparkNotice(signer)).resolves.toBe('unread')
  })

  test('absent in a build without a reader', async () => {
    config.getSparkReaderPubkey.mockReturnValue(null)
    await expect(readSparkNotice(signer)).resolves.toBe('absent')
  })
})

// Deleting the wallet's data at Voltz removes the Voltz reader too (I10).
describe('before a data deletion', () => {
  test('a wallet naming the Voltz reader has it removed, with the marker first', async () => {
    read.mockResolvedValueOnce('voltz').mockResolvedValue('none')
    await retireSparkNoticeForDeletion(PUBKEY)
    expect(write).toHaveBeenCalledWith(PUBKEY, false)
    expect(order.indexOf('set com.voltz.wallet.sparkwatch.off')).toBeLessThan(order.indexOf('write'))
    expect(await turningOff(PUBKEY)).toBe(false)
  })

  test('a wallet naming a retired Voltz key has it removed too', async () => {
    read.mockResolvedValueOnce('retired').mockResolvedValue('none')
    await retireSparkNoticeForDeletion(PUBKEY)
    expect(write).toHaveBeenCalledWith(PUBKEY, false)
    expect(order.indexOf('set com.voltz.wallet.sparkwatch.off')).toBeLessThan(order.indexOf('write'))
    expect(await turningOff(PUBKEY)).toBe(false)
  })

  test('a wallet naming no reader, or another one, is left alone', async () => {
    for (const reader of ['none', 'other'] as const) {
      read.mockResolvedValueOnce(reader)
      await retireSparkNoticeForDeletion(PUBKEY)
    }
    expect(write).not.toHaveBeenCalled()
  })

  test('an unread setting leaves the marker, so the next connect removes it', async () => {
    read.mockRejectedValue(new Error('unread'))
    write.mockRejectedValue(new Error('network'))
    await retireSparkNoticeForDeletion(PUBKEY)
    expect(await turningOff(PUBKEY)).toBe(true)
  })
})
