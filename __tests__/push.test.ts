import { createHash } from 'crypto'
import RNFS from 'react-native-fs'
import {
  TEMPLATE_MAX,
  TEMPLATE_SEPARATOR,
  expiryTemplates,
  isValidTemplate,
  joinExpiryTemplates,
  joinPaymentTemplates,
  paymentTemplates,
  receivedTemplates,
  registerDeviceMessageV5,
  registerDeviceMessageV6,
  registerPushDevice,
  type PushDeps,
  type PushEvery,
  type PushExpiryText,
  type PushPaymentText,
} from '../src/wallet/push'
import { StepTimedOut, __resetRegistrationTurnForTests } from '../src/wallet/pushTurn'
import { consoleLines } from './support/consoleLines'

const DOMAIN = 'lnurl.usevoltz.app'
const PUB = '02'.padEnd(66, 'a')

const SECRET = '0123456789abcdef'.repeat(4)
const WEBHOOK_ID = 'AbCdEfGhIjKlMnOpQrStUv'
const EPOCH = '00112233445566778899aabbccddeeff'
const LEGACY_FILE = `${RNFS.DocumentDirectoryPath}/push-registration.json`

// A gateway that answers every registration 200 with this body, keeping each request.
function gateway(answer: unknown = { registered: true, webhookId: WEBHOOK_ID, applied: true }) {
  const sent: string[] = []
  const request = (async (url: string, init: RequestInit) => {
    sent.push(`${url}|${String(init.body)}`)
    return { ok: true, status: 200, json: async () => answer } as unknown as Response
  }) as unknown as typeof fetch
  return { sent, request }
}

// Every notice worded, a secret drawn and a gateway that applies, as the app always registers.
function deps(over: Partial<PushDeps> = {}) {
  const signed: string[] = []
  const saved: [string, string | undefined][] = []
  const forgotten: number[] = []
  const g = gateway()
  const d: PushDeps = {
    gatewayUrl: 'https://lnurl.usevoltz.app/',
    domain: DOMAIN,
    platform: 'android',
    token: 'tok-1',
    identity: async () => PUB,
    sign: async message => {
      signed.push(message)
      return 'deadbeef'
    },
    text: fullText(),
    webhook: {
      secret: SECRET,
      save: async (id, epoch) => {
        saved.push([id, epoch])
      },
      forgotten: async () => {
        forgotten.push(1)
      },
    },
    now: () => 1_700_000_000_000,
    request: g.request,
    ...over,
  }
  return { d, signed, saved, forgotten, sent: g.sent }
}

const bodyOf = (sent: string): Record<string, unknown> => JSON.parse(sent.split('|')[1]!)

beforeEach(async () => {
  __resetRegistrationTurnForTests()
  if (await RNFS.exists(LEGACY_FILE)) {
    await RNFS.unlink(LEGACY_FILE)
  }
})

test('a registration signs and posts a v5 on every call, each a second past the last', async () => {
  // Nothing is skipped as unchanged: the gateway keeps the registration signed latest, so a repeat
  // changes nothing there, and only a registration on every connect brings back what it dropped.
  const { d, signed, sent, saved } = deps()
  expect(await registerPushDevice(d)).toBe('applied')
  expect(await registerPushDevice(d)).toBe('applied')
  expect(signed).toHaveLength(2)
  expect(signed[0]!.startsWith('voltz-push:v5\nregister-device\nlnurl.usevoltz.app\n')).toBe(true)
  expect(sent[0]).toContain('https://lnurl.usevoltz.app/api/device')
  expect(bodyOf(sent[0]!)).toMatchObject({ pubkey: PUB, platform: 'android', token: 'tok-1', signature: 'deadbeef' })
  expect(sent.map(line => bodyOf(line).timestamp)).toEqual([1_700_000_000, 1_700_000_001])
  expect(saved).toEqual([
    [WEBHOOK_ID, undefined],
    [WEBHOOK_ID, undefined],
  ])
})

test('a registration given the epoch signs a v6, sends the Spark wording and keeps the epoch beside the id', async () => {
  const { d, signed, sent, saved } = deps({ every: every() })
  expect(await registerPushDevice(d)).toBe('applied')
  expect(signed[0]!.startsWith('voltz-push:v6\n')).toBe(true)
  expect(signed[0]).toContain(`\n${EPOCH}\n${SECRET}\n`)
  expect(bodyOf(sent[0]!)).toMatchObject({ ...every(), webhookSecret: SECRET, paymentTitles: PAY_TITLES.join(US) })
  expect(saved).toEqual([[WEBHOOK_ID, EPOCH]])
})

// `applied` is what a decoy PIN's save waits for, and a 200 alone also answers a registration that lost
// to one signed later; a gateway from before the field proves nothing either. A v6 that lost keeps no
// epoch beside the id, since the gateway moves a wallet's row only into the phone's current epoch and the
// line under Notifications must not count the wallet as registered in this one.
test('only an answer that says applied true counts as applied, and only it keeps the epoch', async () => {
  const answers: [unknown, string][] = [
    [{ registered: true, webhookId: WEBHOOK_ID, applied: true }, 'applied'],
    [{ registered: true, webhookId: WEBHOOK_ID, applied: false }, 'lost'],
    [{ registered: true, webhookId: WEBHOOK_ID }, 'lost'],
    [{ registered: true, webhookId: WEBHOOK_ID, applied: 'true' }, 'lost'],
    [{ registered: true, webhookId: WEBHOOK_ID, applied: 1 }, 'lost'],
  ]
  for (const [answer, outcome] of answers) {
    const { d, saved } = deps({ every: every(), request: gateway(answer).request })
    expect(await registerPushDevice(d)).toBe(outcome)
    expect(saved).toEqual([[WEBHOOK_ID, outcome === 'applied' ? EPOCH : undefined]])
  }
})

// A registration without every part would be a v1 to v4, which puts the phone back in the mode that
// notifies one wallet and lets the gateway word a payment with its own defaults, amount included. A v6
// whose own parts are not whole is never sent as the v5 inside it, which would do the same.
test('no wording fallback produces a v1 to v4 statement, nor a v5 for a v6 that is not whole', async () => {
  const broken: Partial<PushDeps>[] = [
    { text: { locale: 'pt-BR', titleTemplate: 'Pagamento recebido', bodyTemplate: 'Voce recebeu {amount} sats' } },
    { text: v3Text() },
    { text: { ...fullText(), readyBody: undefined } },
    { text: { ...fullText(), paymentTitles: undefined } },
    { text: { ...fullText(), paymentBodies: undefined } },
    { webhook: { secret: 'not-hex', save: async () => undefined, forgotten: async () => undefined } },
    { every: { ...every(), epoch: EPOCH.toUpperCase() } },
    { every: { ...every(), epoch: EPOCH.slice(2) } },
    { every: { ...every(), sparkTitles: ['A', 'B'].join(US) } },
    { every: { ...every(), sparkBodies: ['A', '', 'C'].join(US) } },
  ]
  for (const over of broken) {
    const { d, signed, sent } = deps(over)
    await expect(registerPushDevice(d)).rejects.toThrow('device registration needs')
    expect(signed).toEqual([])
    expect(sent).toEqual([])
  }
})

test('the file an earlier build kept goes with the first registration', async () => {
  await RNFS.writeFile(LEGACY_FILE, JSON.stringify({ pubkey: PUB, platform: 'android', token: 'tok-1', domain: DOMAIN }), 'utf8')
  expect(await registerPushDevice(deps().d)).toBe('applied')
  expect(await RNFS.exists(LEGACY_FILE)).toBe(false)
})

test('a rejected registration keeps no id', async () => {
  const { d, saved } = deps({
    request: (async () => ({ ok: false, status: 401 }) as Response) as unknown as typeof fetch,
  })
  await expect(registerPushDevice(d)).rejects.toThrow('401')
  expect(saved).toEqual([])
})

test('an empty token is refused before anything is signed', async () => {
  const { d, signed, sent } = deps({ token: '   ' })
  await expect(registerPushDevice(d)).rejects.toThrow()
  expect(signed).toHaveLength(0)
  expect(sent).toHaveLength(0)
})

test('the namespace stays outside the one the SDK refuses to sign', () => {
  // breez/spark-sdk rejects any message whose prefix matches lnurl_models RESERVED_NAMESPACE
  // ("breez-lnurl:", ASCII case-insensitive), so a version string that drifted into it would make
  // every registration fail at signMessage rather than at the gateway.
  for (const message of [
    registerDeviceMessageV5(DOMAIN, PUB, 'android', 'tok-1', fullText(), SECRET, 1700),
    registerDeviceMessageV6(DOMAIN, PUB, 'android', 'tok-1', fullText(), every(), SECRET, 1700),
  ]) {
    expect(message.slice(0, 12).toLowerCase()).not.toBe('breez-lnurl:')
  }
})

describe('a step that never answers', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  test('a signature that never answers ends the work at 30 s with nothing sent', async () => {
    const { d, sent, saved } = deps({ sign: () => new Promise<string>(() => undefined) })
    const outcome = registerPushDevice(d).catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(29_999)
    expect(sent).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    expect(await outcome).toBeInstanceOf(StepTimedOut)
    expect(sent).toEqual([])
    expect(saved).toEqual([])
  })

  test('a request that never answers is abandoned at 30 s and keeps no id', async () => {
    const sent: string[] = []
    const request = (async (url: string, init: RequestInit) => {
      sent.push(`${url}|${String(init.body)}`)
      return new Promise<Response>(() => undefined)
    }) as unknown as typeof fetch
    const { d, saved } = deps({ request })
    const outcome = registerPushDevice(d).catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(30_000)
    expect(await outcome).toBeInstanceOf(StepTimedOut)
    expect(sent).toHaveLength(1)
    expect(saved).toEqual([])
  })

  // A refusal's body is read inside the registration turn, so one that never completes would hold every
  // later registration and the decoy save.
  test.each([409, 410])('a %i whose body never completes ends the work at 30 s, keeping nothing', async status => {
    const request = (async () =>
      ({ ok: false, status, json: () => new Promise(() => undefined) }) as unknown as Response) as unknown as typeof fetch
    const { d, saved, forgotten } = deps({ request })
    const outcome = registerPushDevice(d).catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(30_000)
    expect(await outcome).toBeInstanceOf(StepTimedOut)
    expect(saved).toEqual([])
    expect(forgotten).toEqual([])
  })
})

// The gateway fills {amount} in; i18next must not have eaten the braces on the way here.
it('every locale keeps the amount placeholder the gateway substitutes', () => {
  const fs = require('fs') as typeof import('fs')
  for (const file of fs.readdirSync('src/i18n/locales')) {
    const json = require(`../src/i18n/locales/${file}`)
    expect(typeof json.push?.receivedTitle).toBe('string')
    expect(json.push?.receivedBody).toContain('{amount}')
  }
})

// Unit separator, the byte that holds the five reminders apart inside one field of the statement.
// Spelled out here rather than imported, so a drift in the implementation moves only one side.
const US = '\u001f'
const STAGE_TITLES = ['T-month', 'T-week', 'T-lastDay', 'T-stopped', 'T-stillOff']
const STAGE_BODIES = ['B-month', 'B-week', 'B-lastDay', 'B-stopped', 'B-stillOff']

function v3Text(over: Partial<PushExpiryText> = {}): PushExpiryText {
  return {
    locale: 'pt-BR',
    titleTemplate: 'Pagamento recebido',
    bodyTemplate: 'Voce recebeu {amount} sats',
    expiryTitles: STAGE_TITLES.join(US),
    expiryBodies: STAGE_BODIES.join(US),
    ...over,
  }
}

const PAY_TITLES = ['T-lnReceived', 'T-lnSent', 'T-lnSendFailed', 'T-onchainSent', 'T-onchainReceived']
const PAY_BODIES = ['B-lnReceived', 'B-lnSent', 'B-lnSendFailed', 'B-onchainSent', 'B-onchainReceived']

function fullText(over: Partial<PushPaymentText> = {}): PushPaymentText {
  return {
    ...v3Text(),
    readyTitle: 'T-ready',
    readyBody: 'B-ready',
    paymentTitles: PAY_TITLES.join(US),
    paymentBodies: PAY_BODIES.join(US),
    ...over,
  }
}

function every(over: Partial<PushEvery> = {}): PushEvery {
  return {
    sparkTitles: ['T-sparkReceived', 'T-sparkReceivedPlain', 'T-tokenReceived'].join(US),
    sparkBodies: ['B-sparkReceived {amount}', 'B-sparkReceivedPlain', 'B-tokenReceived {amount} {token}'].join(US),
    epoch: EPOCH,
    ...over,
  }
}

describe('domain expiry reminders', () => {
  it('pins the ceiling and the separator to the values the gateway was built against', () => {
    // The gateway holds both as constants of its own, refusing a longer part and splitting the
    // field on this byte. A drift here is invisible to every other test, since they all read the
    // constant back: the wording would be signed, refused there, and the device left with no push
    // at all rather than with an English reminder.
    expect(TEMPLATE_MAX).toBe(120)
    expect(TEMPLATE_SEPARATOR).toHaveLength(1)
    expect(TEMPLATE_SEPARATOR.charCodeAt(0)).toBe(31)
    // The local US above stays a separate literal on purpose, so that a drift moves one side only.
    expect(TEMPLATE_SEPARATOR).toBe(US)
  })

  it('separates the statement by newline and the reminders by the unit separator', () => {
    // Swapping the two produces a statement that still looks fine here and that every device is
    // refused on, because the field count the gateway reads no longer matches.
    const fields = registerDeviceMessageV5(DOMAIN, PUB, 'android', 'tok-1', fullText(), SECRET, 1700).split('\n')
    expect(fields).toHaveLength(17)
    expect(fields[9]!.split(US)).toEqual(STAGE_TITLES)
    expect(fields[10]!.split(US)).toEqual(STAGE_BODIES)
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 15, 16]) {
      expect(fields[index]).not.toContain(US)
    }
  })

  it('keeps five elements even when one reminder is empty', () => {
    // The gateway picks the wording for a stage by position, so dropping an empty part would move
    // every later reminder one stage earlier.
    expect(joinExpiryTemplates(['a', '', 'c', 'd', 'e']).split(US)).toEqual(['a', '', 'c', 'd', 'e'])
  })

  it('refuses a set that is not exactly five', () => {
    expect(() => joinExpiryTemplates(['a', 'b', 'c', 'd'])).toThrow()
    expect(() => joinExpiryTemplates(['a', 'b', 'c', 'd', 'e', 'f'])).toThrow()
  })

  it('renders the reminders in stage order', () => {
    const rendered = expiryTemplates('pt-BR', key => key)
    expect(rendered?.expiryTitles.split(US)).toEqual([
      'push.domainMonthTitle',
      'push.domainWeekTitle',
      'push.domainLastDayTitle',
      'push.domainStoppedTitle',
      'push.domainStillOffTitle',
    ])
    expect(rendered?.expiryBodies.split(US)).toEqual([
      'push.domainMonthBody',
      'push.domainWeekBody',
      'push.domainLastDayBody',
      'push.domainStoppedBody',
      'push.domainStillOffBody',
    ])
  })

  it('accepts a translation that sits exactly on the ceiling', () => {
    const exact = 'x'.repeat(TEMPLATE_MAX)
    const rendered = expiryTemplates('de', (key, locale) =>
      key === 'push.domainWeekBody' && locale === 'de' ? exact : `${locale}:${key}`,
    )
    expect(rendered?.expiryBodies.split(US)[1]).toBe(exact)
  })

  it('falls back to English past the ceiling, and cuts nothing', () => {
    // Truncating would ship half a sentence to a lock screen for a year, and refusing the whole
    // registration would cost this device its payment notifications as well.
    const tooLong = 'x'.repeat(TEMPLATE_MAX + 1)
    const rendered = expiryTemplates('de', (key, locale) =>
      key === 'push.domainWeekBody' && locale === 'de' ? tooLong : `${locale}:${key}`,
    )
    const bodies = rendered!.expiryBodies.split(US)
    expect(bodies[1]).toBe('en-US:push.domainWeekBody')
    expect(bodies[0]).toBe('de:push.domainMonthBody')
    expect(rendered!.expiryBodies).not.toContain('xxx')
  })

  it('falls back to English for a translation carrying either separator', () => {
    // A separator inside a part forges a field boundary, so the signature would cover a different
    // set of fields than the gateway reads back out of it.
    const withUnit = expiryTemplates('de', (key, locale) =>
      key === 'push.domainStoppedTitle' && locale === 'de' ? `a${US}b` : `${locale}:${key}`,
    )
    expect(withUnit!.expiryTitles.split(US)[3]).toBe('en-US:push.domainStoppedTitle')
    const withNewline = expiryTemplates('de', (key, locale) =>
      key === 'push.domainStoppedTitle' && locale === 'de' ? 'a\nb' : `${locale}:${key}`,
    )
    expect(withNewline!.expiryTitles.split(US)[3]).toBe('en-US:push.domainStoppedTitle')
  })

  it('drops the reminders when English is unusable too', () => {
    expect(expiryTemplates('de', () => '')).toBeNull()
    expect(expiryTemplates('de', () => 'x'.repeat(TEMPLATE_MAX + 1))).toBeNull()
  })
})

// The gateway substitutes {domain} when it sends the reminder, months later. A renderer that
// resolved it here would store one owner's host and put it on everybody else's lock screen.
it('every locale renders five usable reminders that still carry the domain placeholder', () => {
  const i18n = require('../src/i18n').default as typeof import('../src/i18n').default
  const fs = require('fs') as typeof import('fs')
  for (const file of fs.readdirSync('src/i18n/locales')) {
    const locale = file.replace(/\.json$/, '')
    const rendered = expiryTemplates(locale, (key, lng) => i18n.t(key, { lng }))
    expect(rendered).not.toBeNull()
    const titles = rendered!.expiryTitles.split(US)
    const bodies = rendered!.expiryBodies.split(US)
    expect(titles).toHaveLength(5)
    expect(bodies).toHaveLength(5)
    for (const part of [...titles, ...bodies]) {
      expect(isValidTemplate(part)).toBe(true)
    }
    for (const title of titles) {
      expect(title).toContain('{domain}')
    }
  }
})

// Version 5 adds the payment notices and the secret the provider signs the wallet's payment events with,
// and version 6 the Spark wording and the install's epoch.
describe('the v5 and v6 statements', () => {
  it('the v5 statement matches the gateway byte for byte', () => {
    // The gateway's own test pins this same string and digest, written out on both sides rather than
    // rebuilt from helpers, so a field moved on either end fails here instead of in production.
    const pubkey = '02' + 'a'.repeat(64)
    const message = registerDeviceMessageV5('lnurl.usevoltz.app', pubkey, 'android', 'tok-1', fullText(), SECRET, 1700)
    expect(message).toBe(
      'voltz-push:v5\nregister-device\nlnurl.usevoltz.app\n' +
        '02aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n' +
        'android\ntok-1\npt-BR\nPagamento recebido\nVoce recebeu {amount} sats\n' +
        'T-month\u001fT-week\u001fT-lastDay\u001fT-stopped\u001fT-stillOff\n' +
        'B-month\u001fB-week\u001fB-lastDay\u001fB-stopped\u001fB-stillOff\n' +
        'T-ready\nB-ready\n' +
        'T-lnReceived\u001fT-lnSent\u001fT-lnSendFailed\u001fT-onchainSent\u001fT-onchainReceived\n' +
        'B-lnReceived\u001fB-lnSent\u001fB-lnSendFailed\u001fB-onchainSent\u001fB-onchainReceived\n' +
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n' +
        '1700',
    )
    expect(message.split('\n')).toHaveLength(17)
    expect(createHash('sha256').update(message, 'utf8').digest('hex')).toBe(
      'b9c472d857d00292570b1a2184d570817de2247c7ec6b2164ee983ed5c5fb6bf',
    )
  })

  // Every signed field, in the order the gateway rebuilds it (test/devices.test.ts there pins the same
  // string and digest). The epoch is the one value v6 adds that is not wording, and it names nothing the
  // token does not already name.
  it('the v6 statement matches the gateway byte for byte', () => {
    const pubkey = '02' + 'a'.repeat(64)
    const message = registerDeviceMessageV6('lnurl.usevoltz.app', pubkey, 'android', 'tok-1', fullText(), every(), SECRET, 1700)
    expect(message).toBe(
      'voltz-push:v6\nregister-device\nlnurl.usevoltz.app\n' +
        '02aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n' +
        'android\ntok-1\npt-BR\nPagamento recebido\nVoce recebeu {amount} sats\n' +
        'T-month\u001fT-week\u001fT-lastDay\u001fT-stopped\u001fT-stillOff\n' +
        'B-month\u001fB-week\u001fB-lastDay\u001fB-stopped\u001fB-stillOff\n' +
        'T-ready\nB-ready\n' +
        'T-lnReceived\u001fT-lnSent\u001fT-lnSendFailed\u001fT-onchainSent\u001fT-onchainReceived\n' +
        'B-lnReceived\u001fB-lnSent\u001fB-lnSendFailed\u001fB-onchainSent\u001fB-onchainReceived\n' +
        'T-sparkReceived\u001fT-sparkReceivedPlain\u001fT-tokenReceived\n' +
        'B-sparkReceived {amount}\u001fB-sparkReceivedPlain\u001fB-tokenReceived {amount} {token}\n' +
        '00112233445566778899aabbccddeeff\n' +
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n' +
        '1700',
    )
    expect(message.split('\n')).toHaveLength(20)
    expect(createHash('sha256').update(message, 'utf8').digest('hex')).toBe(
      '9fd62cd5570b84af041ac35890d9dc6dae6b73f071474b9767fa02a82cfa52c3',
    )
  })

  it('signs every field v5 and v6 add, so none can be swapped under the same signature', () => {
    const pubkey = '02' + 'a'.repeat(64)
    const base = registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText(), every(), SECRET, 1700)
    const swapped = [
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText(), every(), 'f'.repeat(64), 1700),
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText({ paymentTitles: 'x' }), every(), SECRET, 1700),
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText({ paymentBodies: 'x' }), every(), SECRET, 1700),
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText(), every({ sparkTitles: 'x' }), SECRET, 1700),
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText(), every({ sparkBodies: 'x' }), SECRET, 1700),
      registerDeviceMessageV6(DOMAIN, pubkey, 'android', 'tok-1', fullText(), every({ epoch: 'f'.repeat(32) }), SECRET, 1700),
    ]
    for (const other of swapped) {
      expect(other).not.toBe(base)
    }
    // The v5 lines up to the payment wording stay where v5 has them.
    const v5 = registerDeviceMessageV5(DOMAIN, pubkey, 'android', 'tok-1', fullText(), SECRET, 1700).split('\n')
    expect(base.split('\n').slice(1, 15)).toEqual(v5.slice(1, 15))
  })

  it('remembers nothing when the gateway accepts without a usable id, so the next connect retries', async () => {
    for (const answer of [{ registered: true, applied: true }, { webhookId: '../device', applied: true }, null]) {
      const { d, saved } = deps({ request: gateway(answer).request })
      await expect(registerPushDevice(d)).rejects.toThrow('without a webhook id')
      expect(saved).toEqual([])
    }
  })

  // A gateway that answers every registration with one refusal, counting the requests.
  function refusing(status: number, body: () => unknown) {
    const sent: string[] = []
    const request = (async (url: string, init: RequestInit) => {
      sent.push(`${url}|${String(init.body)}`)
      return { ok: false, status, json: async () => body() } as unknown as Response
    }) as unknown as typeof fetch
    return { sent, request }
  }

  it('raises nothing for a secret the gateway refused as forgotten, retires it once and keeps nothing', async () => {
    for (const over of [{}, { every: every() }]) {
      const g = refusing(410, () => ({ error: 'forgotten' }))
      const { d, saved, forgotten } = deps({ ...over, request: g.request })

      expect(await registerPushDevice(d)).toBe('none')

      expect(forgotten).toHaveLength(1)
      expect(g.sent).toHaveLength(1)
      expect(saved).toEqual([])
    }
  })

  it('never logs the secret, whatever the gateway answers', async () => {
    const lines = await consoleLines(async () => {
      await registerPushDevice(deps().d)
      await registerPushDevice(deps({ every: every() }).d)
      await registerPushDevice(deps({ request: refusing(410, () => ({ error: 'forgotten' })).request }).d)
      for (const request of [
        refusing(500, () => ({ error: 'internal' })).request,
        refusing(410, () => {
          throw new SyntaxError('not json')
        }).request,
        gateway({ registered: true }).request,
        (async () => {
          throw new Error('network down')
        }) as unknown as typeof fetch,
      ]) {
        await registerPushDevice(deps({ request }).d).catch(() => undefined)
      }
    })
    for (const line of lines) {
      expect(line).not.toContain(SECRET)
    }
  })

  it('retires nothing on any other refusal, which still fails so the next connect retries', async () => {
    for (const [status, body] of [
      [410, () => ({ error: 'gone' })],
      [410, () => null],
      [410, () => {
        throw new SyntaxError('not json')
      }],
      [409, () => ({ error: 'forgotten' })],
      [400, () => ({ error: 'forgotten' })],
      [500, () => ({ error: 'forgotten' })],
    ] as const) {
      const g = refusing(status, body)
      const { d, saved, forgotten } = deps({ request: g.request })
      await expect(registerPushDevice(d)).rejects.toThrow(`device registration failed with ${status}`)
      expect(forgotten).toEqual([])
      expect(saved).toEqual([])
    }
  })

  it('reports a dead gateway to the caller instead of resolving as registered', async () => {
    const { d, saved } = deps({
      request: (async () => {
        throw new Error('network down')
      }) as unknown as typeof fetch,
    })
    await expect(registerPushDevice(d)).rejects.toThrow('network down')
    expect(saved).toEqual([])
  })
})

describe('payment wording', () => {
  // Every notice states the amount but the on-chain send, whose amount the provider never defines.
  const render = (key: string, locale: string) =>
    key.startsWith('push.onchainSent') ? `${locale}:${key}` : `${locale}:${key} {amount}`

  it('renders the five notices in the order the gateway reads them', () => {
    const rendered = paymentTemplates('pt-BR', render)
    expect(rendered?.paymentTitles.split(US)).toEqual([
      'pt-BR:push.lnReceivedTitle {amount}',
      'pt-BR:push.lnSentTitle {amount}',
      'pt-BR:push.lnSendFailedTitle {amount}',
      'pt-BR:push.onchainSentTitle',
      'pt-BR:push.onchainReceivedTitle {amount}',
    ])
    expect(rendered?.paymentBodies.split(US)[2]).toBe('pt-BR:push.lnSendFailedBody {amount}')
    expect(rendered?.paymentBodies.split(US)[3]).toBe('pt-BR:push.onchainSentBody')
  })

  it('falls back to English for a body that lost the amount, or one past the ceiling', () => {
    const lossy = (key: string, locale: string) =>
      locale === 'en-US' ? render(key, locale) : key === 'push.lnSentBody' ? 'no amount here' : 'x'.repeat(121)
    const rendered = paymentTemplates('de', lossy)
    expect(rendered?.paymentBodies.split(US)[1]).toBe('en-US:push.lnSentBody {amount}')
    expect(rendered?.paymentTitles.split(US)[0]).toBe('en-US:push.lnReceivedTitle {amount}')
  })

  it('falls back to English for an on-chain send body that states an amount', () => {
    // The provider's `total_amount` is the exit's total, never said to be what the recipient got, so
    // a translation that names a figure there would state one nobody verified.
    const stating = (key: string, locale: string) => (locale === 'de' ? `${locale}:${key} {amount}` : render(key, locale))
    const bodies = paymentTemplates('de', stating)!.paymentBodies.split(US)
    expect(bodies[3]).toBe('en-US:push.onchainSentBody')
    expect(bodies[4]).toBe('de:push.onchainReceivedBody {amount}')
    // English stating one too leaves the device on v4 rather than send it.
    expect(paymentTemplates('de', (key, locale) => `${locale}:${key} {amount}`)).toBeNull()
  })

  it('falls back to English for an on-chain send title that asks for an amount, as the gateway refuses it', () => {
    const stating = (key: string, locale: string) =>
      locale === 'de' && key === 'push.onchainSentTitle' ? 'Gesendet {amount}' : render(key, locale)
    const titles = paymentTemplates('de', stating)!.paymentTitles.split(US)
    expect(titles[3]).toBe('en-US:push.onchainSentTitle')
    // Another notice's title may still name it.
    expect(titles[1]).toBe('de:push.lnSentTitle {amount}')
  })

  it('drops the payment wording when English is unusable too', () => {
    expect(paymentTemplates('de', () => 'no placeholder')).toBeNull()
  })

  // While a decoy PIN exists no notice states an amount, for any wallet (D3): each body that states one
  // takes its plain twin, and nothing in the plain set may carry the placeholder.
  describe('the plain set', () => {
    const plainRender = (key: string, locale: string) =>
      key.endsWith('Plain') || key.endsWith('Title') ? `${locale}:${key}` : render(key, locale)

    it('takes the plain twin of each body that states an amount, and keeps the on-chain send body', () => {
      const rendered = paymentTemplates('pt-BR', plainRender, true)!
      expect(rendered.paymentBodies.split(US)).toEqual([
        'pt-BR:push.lnReceivedBodyPlain',
        'pt-BR:push.lnSentBodyPlain',
        'pt-BR:push.lnSendFailedBodyPlain',
        'pt-BR:push.onchainSentBody',
        'pt-BR:push.onchainReceivedBodyPlain',
      ])
    })

    it('falls back to English for a plain body or a title that carries the amount', () => {
      const stating = (key: string, locale: string) =>
        locale === 'de' && (key === 'push.lnSentBodyPlain' || key === 'push.lnReceivedTitle')
          ? `${locale}:${key} {amount}`
          : key.endsWith('Plain') || key.endsWith('Title') || key === 'push.onchainSentBody'
            ? `${locale}:${key}`
            : render(key, locale)
      const rendered = paymentTemplates('de', stating, true)!
      expect(rendered.paymentBodies.split(US)[1]).toBe('en-US:push.lnSentBodyPlain')
      expect(rendered.paymentTitles.split(US)[0]).toBe('en-US:push.lnReceivedTitle')
      expect(rendered.paymentBodies).not.toContain('{amount}')
      expect(rendered.paymentTitles).not.toContain('{amount}')
    })

    it('is dropped when English carries the amount too', () => {
      expect(paymentTemplates('de', render, true)).toBeNull()
    })

    it('words the lightning address notice with no amount, falling back to English, and refuses one that states it', () => {
      const words = (key: string, locale: string) => `${locale}:${key}${locale === 'de' ? ' {amount}' : ''}`
      expect(receivedTemplates('de', words, false)).toEqual({
        titleTemplate: 'de:push.receivedTitle {amount}',
        bodyTemplate: 'de:push.receivedBody {amount}',
      })
      expect(receivedTemplates('de', words, true)).toEqual({
        titleTemplate: 'en-US:push.receivedTitle',
        bodyTemplate: 'en-US:push.receivedBodyPlain',
      })
      expect(() => receivedTemplates('de', (key, locale) => `${locale}:${key} {amount}`, true)).toThrow()
    })
  })

  it('keeps five elements and refuses any other count', () => {
    expect(joinPaymentTemplates(['a', '', 'c', 'd', 'e']).split(US)).toHaveLength(5)
    expect(() => joinPaymentTemplates(['a', 'b'])).toThrow('exactly 5')
  })
})

// A claim the notices must not make (that funds return to the wallet), in English and pt-BR, so a
// revert in either is caught by name.
const EN_RETURN_CLAIM = /return to your wallet|voltam para a sua carteira/

// The gateway fills {amount} in and sends these while the app is closed, in the language the
// device registered with.
it('every locale renders five usable payment notices, with the amount wherever one is defined', () => {
  const i18n = require('../src/i18n').default as typeof import('../src/i18n').default
  const fs = require('fs') as typeof import('fs')
  const english = paymentTemplates('en-US', (key, lng) => i18n.t(key, { lng }))!
  for (const file of fs.readdirSync('src/i18n/locales')) {
    const locale = file.replace(/\.json$/, '')
    const json = require(`../src/i18n/locales/${file}`)
    for (const event of ['lnReceived', 'lnSent', 'lnSendFailed', 'onchainSent', 'onchainReceived']) {
      // Read from the file, so a key missing from a locale fails here rather than borrowing English.
      expect(typeof json.push[`${event}Title`]).toBe('string')
      if (event === 'onchainSent') {
        expect(json.push[`${event}Title`]).not.toContain('{amount}')
        expect(json.push[`${event}Body`]).not.toContain('{amount}')
      } else {
        expect(json.push[`${event}Body`]).toContain('{amount}')
      }
    }
    // A failed send states no outcome for the sats: nothing measured that they are back.
    expect(json.push.lnSendFailedBody).not.toMatch(EN_RETURN_CLAIM)
    expect(json.push.lnSendFailedBody).toContain('Voltz')
    const rendered = paymentTemplates(locale, (key, lng) => i18n.t(key, { lng }))
    expect(rendered).not.toBeNull()
    const bodies = rendered!.paymentBodies.split(US)
    expect(bodies).toHaveLength(5)
    for (const part of [...rendered!.paymentTitles.split(US), ...bodies]) {
      expect(isValidTemplate(part)).toBe(true)
    }
    if (!locale.startsWith('en')) {
      // Translated, not the English fallback.
      expect(rendered!.paymentBodies).not.toBe(english.paymentBodies)
    }
  }
})

// The plain set of every locale, read from the files: translated, usable, and with no amount anywhere.
it('every locale renders the plain notices, translated and with no amount', () => {
  const i18n = require('../src/i18n').default as typeof import('../src/i18n').default
  const fs = require('fs') as typeof import('fs')
  const render = (key: string, lng: string) => i18n.t(key, { lng })
  const english = paymentTemplates('en-US', render, true)!
  const englishReceived = receivedTemplates('en-US', render, true)
  for (const file of fs.readdirSync('src/i18n/locales')) {
    const locale = file.replace(/\.json$/, '')
    const json = require(`../src/i18n/locales/${file}`)
    for (const key of ['receivedBody', 'lnReceivedBody', 'lnSentBody', 'lnSendFailedBody', 'onchainReceivedBody']) {
      expect([locale, typeof json.push[`${key}Plain`]]).toEqual([locale, 'string'])
      expect([locale, json.push[`${key}Plain`]]).not.toEqual([locale, expect.stringContaining('{amount}')])
    }
    const rendered = paymentTemplates(locale, render, true)
    expect(rendered).not.toBeNull()
    const parts = [...rendered!.paymentTitles.split(US), ...rendered!.paymentBodies.split(US)]
    const received = receivedTemplates(locale, render, true)
    for (const part of [...parts, received.titleTemplate, received.bodyTemplate]) {
      expect(isValidTemplate(part)).toBe(true)
      expect(part).not.toContain('{amount}')
    }
    if (!locale.startsWith('en')) {
      expect(rendered!.paymentBodies).not.toBe(english.paymentBodies)
      expect(received.bodyTemplate).not.toBe(englishReceived.bodyTemplate)
    }
  }
})
