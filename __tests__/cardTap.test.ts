import {
  acceptedHost,
  callbackFor,
  callbackUrl,
  CARD_ANSWER_WAIT_MS,
  cardAnswer,
  cardLink,
  cardStep,
  cleanReason,
  HANDED_OUT,
  letsIn,
  REFUSED_REST_MS,
  sendChargeToCard,
  type CodeNow,
  type Tap,
  type TapAnswer,
  type TapStep,
} from '../src/wallet/cardTap'
import { CardNotPayable, CardRefused, ReceiveHeldByExit } from '../src/wallet/errors'
import type { SparkCardRequest } from '../src/wallet/spark'

// The I and C numbers are the invariants and the rows of the card's design.

const INVOICE = 'lnbc210u1pcharge1'
const NOW = 1_796_750_000_000
const REST = NOW + REFUSED_REST_MS

const LINK = {
  input: 'lnurlw://card.example.com/ln?p=A&c=B',
  url: 'https://card.example.com/ln?p=A&c=B',
}

const REQUEST: SparkCardRequest = {
  url: LINK.url,
  callback: 'https://card.example.com/cb?id=7',
  k1: 'k-1',
  minMsat: 1_000n,
  maxMsat: 100_000_000n,
}

const code = (over: Partial<CodeNow> = {}): CodeNow => ({
  seq: 1,
  invoice: INVOICE,
  sats: 21_000,
  expired: false,
  covered: false,
  ...over,
})

const tap = (step: TapStep, over: Partial<Tap> = {}): Tap => ({
  id: 1,
  seq: 1,
  invoice: INVOICE,
  sats: 21_000,
  link: step === 'scanning' || step === 'notRead' ? null : LINK,
  step,
  ...over,
})

const step = (from: Tap, answer: TapAnswer, now: CodeNow | null = code(), current: Tap | null = from) =>
  cardStep(current, from, answer, now, REST)

const STEPS: TapStep[] = [
  'scanning',
  'reading',
  'refused',
  'outOfRange',
  'noAnswer',
  'cannotPay',
  'notRead',
  'sent',
  'accepted',
  'unknown',
  'declined',
]
const AFTER_THE_INVOICE_LEFT: TapStep[] = ['sent', 'accepted', 'unknown', 'declined']
const ENDED_BEFORE_IT: TapStep[] = ['refused', 'outOfRange', 'noAnswer', 'cannotPay', 'notRead']

// Every answer there is, each beside the one step that asks for it.
const ANSWERS: { asks: TapStep; answer: TapAnswer }[] = [
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'address', value: LINK.input } } },
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'noAddress' } } },
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'cancelled' } } },
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'timedOut' } } },
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'busy' } } },
  { asks: 'scanning', answer: { kind: 'read', read: { kind: 'failed' } } },
  { asks: 'reading', answer: { kind: 'parsed', request: REQUEST } },
  { asks: 'reading', answer: { kind: 'parseFailed', error: new CardRefused('no') } },
  { asks: 'reading', answer: { kind: 'parseFailed', error: new CardNotPayable() } },
  { asks: 'reading', answer: { kind: 'parseFailed', error: new Error('no answer in time') } },
  { asks: 'sent', answer: { kind: 'answered', answer: { kind: 'accepted' } } },
  { asks: 'sent', answer: { kind: 'answered', answer: { kind: 'declined', reason: 'no' } } },
  { asks: 'sent', answer: { kind: 'answered', answer: { kind: 'unknown' } } },
]

describe('which hosts may be asked', () => {
  test.each([
    ['https://card.example.com/ln?p=A&c=B', 'card.example.com'],
    ['https://card.example.com', 'card.example.com'],
    ['https://card.example.com?p=A', 'card.example.com'],
    ['https://card.example.com:8443/ln', 'card.example.com'],
    ['https://a-b.xn--bcher-kva.example/ln', 'a-b.xn--bcher-kva.example'],
    ['https://1.2.3.4.example.com/', '1.2.3.4.example.com'],
    ['https://notlocal.example/', 'notlocal.example'],
    ['https://internal.example.com/', 'internal.example.com'],
  ])('%s is asked', (url, host) => {
    expect(acceptedHost(url)).toBe(host)
  })

  test.each([
    'http://card.example.com/ln',
    'card.example.com/ln',
    ' https://card.example.com/ln',
    'https://card.example.com/ln\n',
    'https://',
    'https:///card.example.com',
    'https://card/ln',
    'https://card.example.com./ln',
    'https://card..example.com/ln',
    'https://Card.example.com/ln',
    'https://cárd.example.com/ln',
    'https://card.example.com:/ln',
    'https://card.example.com:80a/ln',
    // Another host for a parser that splits at the @ or takes the backslash for a slash.
    'https://card.example.com@evil.example/ln',
    'https://user:pass@card.example.com/ln',
    'https://card.example.com\\@evil.example/ln',
    'https://card.example.com/ln\\x',
    'https://card.example.com/ln?a=b@c',
    'https://card.example.com/a b',
    'https://card.example.com/ln?a=\u0000',
    'https://card.example.com/ln?a=\u0085',
    'https://card.example.com/ln?a=\u2028',
    'https://card.example.com/ln#x',
    'https://card.example.com/ln?p=A#x',
    'https://192.168.0.1/ln',
    'https://127.0.0.1:8080/ln',
    'https://10.1/ln',
    'https://0x7f.0.0.1/ln',
    'https://10.0.0.0x1/ln',
    'https://0xc0.0xa8.0.1/ln',
    'https://192.168.0.0x/ln',
    'https://[::1]/ln',
    'https://[fe80::1]:443/ln',
    'https://localhost/ln',
    'https://localhost./ln',
    'https://x.localhost/ln',
    'https://x.local/ln',
    'https://x.internal/ln',
    'https://x.home.arpa/ln',
    'https://home.arpa/ln',
    'https://x.onion/ln',
  ])('%j is not', url => {
    expect(acceptedHost(url)).toBeNull()
  })
})

describe('which texts are a card', () => {
  test.each([
    'lnurlw://card.example.com/ln?p=A&c=B',
    'lnurlw:card.example.com/ln?p=A&c=B',
    'LNURLW://card.example.com/ln?p=A&c=B',
    'lightning:lnurlw://card.example.com/ln?p=A&c=B',
    'lightning://lnurlw://card.example.com/ln?p=A&c=B',
    'LIGHTNING:lnurlw:card.example.com/ln?p=A&c=B',
    '  lnurlw://card.example.com/ln?p=A&c=B\n',
  ])('%j is one, in the form the SDK reads', text => {
    expect(cardLink(text)).toEqual(LINK)
  })

  test('a host in capitals is the same host, and the rest of its link stays as written', () => {
    expect(cardLink('LNURLW://CARD.Example.COM/Ln?p=A&C=B')).toEqual({
      input: 'lnurlw://card.example.com/Ln?p=A&C=B',
      url: 'https://card.example.com/Ln?p=A&C=B',
    })
    expect(cardLink('lnurlw://Card.example.com@EVIL.example/ln')).toBeNull()
    expect(cardLink('lnurlw://X.LOCAL/ln')).toBeNull()
    // A letter that folds to an ASCII one is not that letter.
    expect(cardLink('lnurlw://\u212aard.example.com/ln')).toBeNull()
  })

  test('the rest of the link keeps its case and its escapes', () => {
    expect(cardLink('LNURLW://card.example.com/Ln?p=aB%2F&C=0F')).toEqual({
      input: 'lnurlw://card.example.com/Ln?p=aB%2F&C=0F',
      url: 'https://card.example.com/Ln?p=aB%2F&C=0F',
    })
  })

  test.each([
    '',
    'lightning:ana@example.com',
    'ana@example.com',
    'lightning:lnbc210u1pcharge1',
    'lnurlp://card.example.com/ln',
    'keyauth://card.example.com/ln',
    'lightning:lnurl1dp68gurn8ghj7',
    'https://card.example.com/ln?p=A&c=B',
    'http://card.example.com/ln',
    'https://card.example.com/?lightning=lnurlw://card.example.com/ln',
    'xlnurlw://card.example.com/ln',
    'lnurlw://',
    'lnurlw:///card.example.com/ln',
    'lnurlw:/card.example.com/ln',
    'lnurlw://192.168.0.1/ln',
    'lnurlw://[::1]/ln',
    'lnurlw://localhost/ln',
    'lnurlw://x.local/ln',
    'lnurlw://x.onion/ln',
    'lnurlw://card.example.com@evil.example/ln',
    'lnurlw://card.example.com\\@evil.example/ln',
    'lnurlw://card.example.com/a b',
  ])('%j is not', text => {
    expect(cardLink(text)).toBeNull()
  })
})

describe('where the invoice may go', () => {
  test('to a callback on the host of the card', () => {
    expect(callbackFor(REQUEST, LINK.url)).toEqual({
      callback: 'https://card.example.com/cb?id=7',
      k1: 'k-1',
    })
  })

  test.each([
    'https://pay.example.com/cb',
    'https://example.com/cb',
    'https://card.example.com.evil.example/cb',
    'http://card.example.com/cb',
    'https://192.168.0.1/cb',
    'https://user@card.example.com/cb',
    'https://card.example.com/cb#x',
    '//card.example.com/cb',
    '/cb',
    '',
  ])('never to %j', callback => {
    expect(callbackFor({ ...REQUEST, callback }, LINK.url)).toBeNull()
  })

  test.each(['https://other.example.com/ln?p=A&c=B', 'http://card.example.com/ln', ''])(
    'nowhere when the answer was fetched from %j',
    url => {
      expect(callbackFor({ ...REQUEST, url }, LINK.url)).toBeNull()
    },
  )

  test('nowhere for a card whose own host is not one the app asks', () => {
    const local = 'https://192.168.0.1/ln'
    expect(callbackFor({ ...REQUEST, url: local, callback: local }, local)).toBeNull()
  })

  test.each([
    ['k', true],
    ['a'.repeat(128), true],
    ['', false],
    ['a'.repeat(129), false],
    ['a\nb', false],
    ['a\u202eb', false],
    ['\ud800', false],
  ])('a k1 of %j passes: %s', (k1, passes) => {
    expect(callbackFor({ ...REQUEST, k1 }, LINK.url) !== null).toBe(passes)
  })
})

describe('the request that carries the invoice', () => {
  test('it keeps the query the callback already has', () => {
    expect(callbackUrl({ callback: 'https://card.example.com/cb?id=7', k1: 'k-1', invoice: INVOICE })).toBe(
      `https://card.example.com/cb?id=7&k1=k-1&pr=${INVOICE}`,
    )
  })

  test('it starts a query where there is none', () => {
    expect(callbackUrl({ callback: 'https://card.example.com/cb', k1: 'k-1', invoice: INVOICE })).toBe(
      `https://card.example.com/cb?k1=k-1&pr=${INVOICE}`,
    )
  })

  test('a k1 cannot add a parameter of its own or replace the invoice', () => {
    const url = callbackUrl({ callback: 'https://card.example.com/cb', k1: 'a&pr=lnbcother#', invoice: INVOICE })
    expect(url).toBe(`https://card.example.com/cb?k1=a%26pr%3Dlnbcother%23&pr=${INVOICE}`)
  })
})

describe("what a card's server answered", () => {
  const OK = '{"status":"OK"}'
  const ERROR = '{"status":"ERROR","reason":"Daily limit"}'

  test('its OK is accepted, and only on a 200', () => {
    expect(cardAnswer(200, OK)).toEqual({ kind: 'accepted' })
    for (const status of [201, 204, 302, 400, 500]) {
      expect(cardAnswer(status, OK)).toEqual({ kind: 'unknown' })
    }
  })

  test.each([200, 201, 299, 400, 402, 404, 499])('its ERROR with %i is a decline', status => {
    expect(cardAnswer(status, ERROR)).toEqual({ kind: 'declined', reason: 'Daily limit' })
  })

  test.each([302, 408, 429, 500, 502, 503])('its ERROR with %i says nothing', status => {
    expect(cardAnswer(status, ERROR)).toEqual({ kind: 'unknown' })
  })

  test.each([
    '',
    'OK',
    '<html>OK</html>',
    'null',
    '[]',
    '["OK"]',
    '"OK"',
    '{}',
    '{"status":"ok"}',
    '{"status":true}',
    '{"status":"PENDING"}',
    '{"status":"OK"',
  ])('%j is unknown', body => {
    expect(cardAnswer(200, body)).toEqual({ kind: 'unknown' })
  })

  test('an answer past 16 KB is unknown, whatever it says', () => {
    const padded = (length: number) => OK + ' '.repeat(length - OK.length)
    expect(cardAnswer(200, padded(16 * 1024))).toEqual({ kind: 'accepted' })
    expect(cardAnswer(200, padded(16 * 1024 + 1))).toEqual({ kind: 'unknown' })
  })

  test('a decline with no reason fit to quote carries none', () => {
    expect(cardAnswer(200, '{"status":"ERROR"}')).toEqual({ kind: 'declined', reason: undefined })
    expect(cardAnswer(200, '{"status":"ERROR","reason":7}')).toEqual({ kind: 'declined', reason: undefined })
  })
})

describe("a server's reason", () => {
  test.each([
    ['Daily limit', 'Daily limit'],
    ['  a \t\n\r b\u2028c\u00a0d ', 'a b c d'],
    ['a\u0000b\u001bc\u007fd\u0085e', 'abcde'],
    ['a\u202e b\u2066c\u2069\u200f\u200e\u061cd', 'a bcd'],
    ['a \u202e b', 'a b'],
    ['Paid ✓', 'Paid ✓'],
    ['Da\u200bily\u2060 li\ufeffmit', 'Daily limit'],
    ['یک\u200cدو', 'یک\u200cدو'],
  ])('%j reads %j', (reason, line) => {
    expect(cleanReason(reason)).toBe(line)
  })

  test('it is cut at 80 characters, never inside one', () => {
    expect(cleanReason('a'.repeat(81))).toBe('a'.repeat(80))
    expect(cleanReason('😀'.repeat(81))).toBe('😀'.repeat(80))
    expect(cleanReason(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79))
  })

  test.each([undefined, null, 7, {}, '', '   ', '\u202e\u0000', '\u200b\ufeff'])('%j is no reason', reason => {
    expect(cleanReason(reason)).toBeUndefined()
  })
})

describe("sending the charge to the card's server", () => {
  const SEND = { callback: 'https://card.example.com/cb?id=7', k1: 'k-1', invoice: INVOICE }
  const fetchMock = jest.fn()
  const realFetch = globalThis.fetch

  beforeEach(() => {
    fetchMock.mockReset()
    globalThis.fetch = fetchMock as never
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  const answering = (status: number, body: string) => ({ status, text: async () => body })
  const signalSent = (): AbortSignal => (fetchMock.mock.calls[0][1] as { signal: AbortSignal }).signal

  test('it is one GET with the invoice and no cookies', async () => {
    fetchMock.mockResolvedValue(answering(200, '{"status":"OK"}'))

    expect(await sendChargeToCard(SEND)).toEqual({ kind: 'accepted' })

    expect(fetchMock.mock.calls).toEqual([
      [
        `https://card.example.com/cb?id=7&k1=k-1&pr=${INVOICE}`,
        { method: 'GET', credentials: 'omit', signal: expect.any(AbortSignal) },
      ],
    ])
    expect(signalSent().aborted).toBe(false)
  })

  test('a decline comes back with its reason', async () => {
    fetchMock.mockResolvedValue(answering(400, '{"status":"ERROR","reason":"Daily\\nlimit"}'))
    expect(await sendChargeToCard(SEND)).toEqual({ kind: 'declined', reason: 'Daily limit' })
  })

  test.each([
    ['a request that fails', () => Promise.reject(new Error('Network request failed'))],
    ['a request that throws at once', () => {
      throw new TypeError('bad url')
    }],
    ['a body that breaks off', async () => ({ status: 200, text: () => Promise.reject(new Error('cut')) })],
  ])('%s is unknown and never rejects', async (_name, answer) => {
    fetchMock.mockImplementation(answer as never)
    expect(await sendChargeToCard(SEND)).toEqual({ kind: 'unknown' })
  })

  test.each([
    ['no answer', () => new Promise(() => {})],
    ['an answer whose body never ends', async () => ({ status: 200, text: () => new Promise(() => {}) })],
  ])('%s is unknown at 30 s and not before, and the request is dropped', async (_name, answer) => {
    jest.useFakeTimers()
    fetchMock.mockImplementation(answer as never)
    const settled = jest.fn()
    sendChargeToCard(SEND).then(settled, settled)

    expect(CARD_ANSWER_WAIT_MS).toBe(30_000)
    await jest.advanceTimersByTimeAsync(29_999)
    expect(settled).not.toHaveBeenCalled()
    expect(signalSent().aborted).toBe(false)

    await jest.advanceTimersByTimeAsync(1)
    expect(settled.mock.calls).toEqual([[{ kind: 'unknown' }]])
    expect(signalSent().aborted).toBe(true)
  })

  test('nothing of the card or of the answer is logged', async () => {
    const spies = (['log', 'info', 'debug', 'warn', 'error'] as const).map(name =>
      jest.spyOn(console, name).mockImplementation(() => {}),
    )
    fetchMock.mockResolvedValueOnce(answering(200, '{"status":"ERROR","reason":"no"}'))
    await sendChargeToCard(SEND)
    fetchMock.mockRejectedValueOnce(new Error(`failed ${SEND.callback}`))
    await sendChargeToCard(SEND)

    expect(spies.map(spy => spy.mock.calls.length)).toEqual([0, 0, 0, 0, 0])
  })
})

describe('who may start a tap', () => {
  test('nobody without a code that can be paid by a card now', () => {
    expect(letsIn(null, null, NOW)).toBe(false)
    expect(letsIn(null, code({ expired: true }), NOW)).toBe(false)
    expect(letsIn(null, code({ covered: true }), NOW)).toBe(false)
    expect(letsIn(null, code(), NOW)).toBe(true)
  })

  test.each<TapStep>(['scanning', 'reading', ...AFTER_THE_INVOICE_LEFT])(
    'no other card while this code has a tap in %s, however long it takes',
    at => {
      expect(letsIn(tap(at), code(), NOW)).toBe(false)
      expect(letsIn(tap(at), code(), Number.MAX_SAFE_INTEGER)).toBe(false)
    },
  )

  test.each<TapStep>(['outOfRange', 'noAnswer', 'cannotPay', 'notRead'])(
    'the next card after this code had a tap end in %s',
    at => {
      expect(letsIn(tap(at), code(), NOW)).toBe(true)
    },
  )

  test('the next card after a refusal, from the end of its rest on', () => {
    const refused = tap('refused', { restUntil: REST })
    expect(letsIn(refused, code(), REST - 1)).toBe(false)
    expect(letsIn(refused, code(), REST)).toBe(true)
  })

  test.each(STEPS)('a card for this code whatever another code left in %s', at => {
    expect(letsIn(tap(at, { seq: 0, restUntil: REST }), code(), NOW)).toBe(true)
    expect(letsIn(tap(at, { invoice: 'lnbc210u1pother', restUntil: REST }), code(), NOW)).toBe(true)
  })

  test('an ending of this code opens nothing under the exit PIN or past the expiry', () => {
    expect(letsIn(tap('noAnswer'), code({ expired: true }), NOW)).toBe(false)
    expect(letsIn(tap('noAnswer'), code({ covered: true }), NOW)).toBe(false)
  })
})

describe('an answer nobody waits for', () => {
  test.each(ANSWERS)('of a tap that is not the current one is dropped ($asks, $answer)', ({ asks, answer }) => {
    const from = tap(asks)
    expect(step(from, answer, code(), null)).toBe('drop')
    expect(step(from, answer, code(), tap('reading', { id: 2 }))).toBe('drop')
    // A later record of the same tap, and one that says the same in another object.
    expect(step(from, answer, code(), { ...from, step: 'sent' })).toBe('drop')
    expect(step(from, answer, code(), { ...from })).toBe('drop')
    expect(step(from, answer)).not.toBe('drop')
  })

  test.each(ANSWERS)('of a code no longer on screen is dropped ($asks, $answer)', ({ asks, answer }) => {
    const from = tap(asks)
    expect(step(from, answer, null)).toBe('drop')
    // Each half on its own, with the other one equal.
    expect(step(from, answer, code({ seq: 2 }))).toBe('drop')
    expect(step(from, answer, code({ invoice: 'lnbc210u1pother' }))).toBe('drop')
  })

  test.each(ANSWERS)('of a step that did not ask it is dropped ($asks, $answer)', ({ asks, answer }) => {
    for (const at of STEPS.filter(other => other !== asks)) {
      expect({ at, out: step(tap(at), answer) }).toEqual({ at, out: 'drop' })
    }
  })
})

describe('before the invoice leaves the phone', () => {
  test.each(ANSWERS.filter(({ asks }) => asks !== 'sent'))(
    'an expired code or the exit PIN ends the tap and asks nothing ($asks, $answer)',
    ({ asks, answer }) => {
      expect(step(tap(asks), answer, code({ expired: true }))).toEqual({ tap: null })
      expect(step(tap(asks), answer, code({ covered: true }))).toEqual({ tap: null })
    },
  )

  test('an iPhone read with a card goes on to its server', () => {
    const from = tap('scanning')
    const out = step(from, { kind: 'read', read: { kind: 'address', value: 'lightning:LNURLW:card.example.com/ln?p=A&c=B' } })
    expect(out).toEqual({ tap: { ...from, link: LINK, step: 'reading' }, parse: LINK.input })
  })

  test.each<[string, TapAnswer & { kind: 'read' }, TapStep | null]>([
    ['another text', { kind: 'read', read: { kind: 'address', value: 'lightning:ana@example.com' } }, 'cannotPay'],
    ['a card with no text', { kind: 'read', read: { kind: 'noAddress' } }, 'cannotPay'],
    ['a cancel', { kind: 'read', read: { kind: 'cancelled' } }, null],
    ["the sheet's own timeout", { kind: 'read', read: { kind: 'timedOut' } }, null],
    ['a reader held by another read', { kind: 'read', read: { kind: 'busy' } }, 'notRead'],
    ['a read that threw', { kind: 'read', read: { kind: 'failed' } }, 'notRead'],
  ])('an iPhone read with %s asks no server', (_name, answer, ends) => {
    const from = tap('scanning')
    expect(step(from, answer)).toEqual({ tap: ends === null ? null : { ...from, step: ends } })
  })

  test('a card that can pay is handed the invoice its tap was made with', () => {
    const from = tap('reading')
    const out = step(from, { kind: 'parsed', request: REQUEST })

    expect(out).toEqual({
      tap: { ...from, step: 'sent' },
      send: { callback: REQUEST.callback, k1: REQUEST.k1, invoice: from.invoice },
    })
    // A new object, or the answer of the step before would still name the current tap.
    expect((out as { tap: Tap }).tap).not.toBe(from)
    expect(from.step).toBe('reading')
  })

  test.each<[string, Partial<SparkCardRequest>]>([
    ['a callback on another host', { callback: 'https://evil.example/cb' }],
    ['an answer fetched from another host', { url: 'https://evil.example/ln' }],
    ['no k1', { k1: '' }],
  ])('a card with %s is sent nothing', (_name, over) => {
    const from = tap('reading')
    expect(step(from, { kind: 'parsed', request: { ...REQUEST, ...over } })).toEqual({
      tap: { ...from, step: 'cannotPay' },
    })
  })

  // 21 000 sats are 21 000 000 msat.
  test.each([
    [21_000_000n, 21_000_000n],
    [0n, 21_000_000n],
    [21_000_000n, 100_000_000n],
  ])('a card that pays from %s to %s msat pays the charge', (minMsat, maxMsat) => {
    const out = step(tap('reading'), { kind: 'parsed', request: { ...REQUEST, minMsat, maxMsat } })
    expect(out).toHaveProperty('send')
  })

  test.each([
    ['a minimum over it, rounded up', 21_000_001n, 100_000_000n, 21_001],
    ['a maximum under it, rounded down', 1_000n, 20_999_999n, 20_999],
    ['a maximum of nothing', 1_000n, 0n, 0],
  ])('a card with %s is sent nothing and says its limit', (_name, minMsat, maxMsat, amount) => {
    const from = tap('reading')
    expect(step(from, { kind: 'parsed', request: { ...REQUEST, minMsat, maxMsat } })).toEqual({
      tap: { ...from, step: 'outOfRange', amount },
    })
  })

  test('a refusal rests the card and keeps its reason, cleaned', () => {
    const from = tap('reading')
    expect(step(from, { kind: 'parseFailed', error: new CardRefused('Card\nis \u202edisabled') })).toEqual({
      tap: { ...from, step: 'refused', restUntil: REST, reason: 'Card is disabled' },
    })
  })

  test('a card that is not a withdraw request cannot pay', () => {
    const from = tap('reading')
    expect(step(from, { kind: 'parseFailed', error: new CardNotPayable() })).toEqual({
      tap: { ...from, step: 'cannotPay' },
    })
  })

  test.each([
    ['the bound', new Error('no answer in time')],
    ['an exit that holds receives', new ReceiveHeldByExit('exit')],
    ['no reason at all', undefined],
  ])('a first request that failed by %s got no answer', (_name, error) => {
    const from = tap('reading')
    expect(step(from, { kind: 'parseFailed', error })).toEqual({ tap: { ...from, step: 'noAnswer' } })
  })
})

describe('after the invoice left the phone', () => {
  test.each([
    ['on screen', code()],
    ['expired', code({ expired: true })],
    ['under the exit PIN', code({ covered: true })],
  ])('the answer is written with the code %s', (_name, now) => {
    const from = tap('sent')
    expect(step(from, { kind: 'answered', answer: { kind: 'accepted' } }, now)).toEqual({
      tap: { ...from, step: 'accepted' },
    })
    expect(step(from, { kind: 'answered', answer: { kind: 'declined', reason: 'no' } }, now)).toEqual({
      tap: { ...from, step: 'declined', reason: 'no' },
    })
    expect(step(from, { kind: 'answered', answer: { kind: 'unknown' } }, now)).toEqual({
      tap: { ...from, step: 'unknown' },
    })
  })

  // Nothing hands a code back once a server may hold its invoice, and nothing sends it twice.
  test('no answer takes the tap back to a step that lets another card in, or asks anything more', () => {
    let written = 0
    for (const at of AFTER_THE_INVOICE_LEFT) {
      for (const { answer } of ANSWERS) {
        for (const now of [code(), code({ expired: true }), code({ covered: true })]) {
          const out = step(tap(at), answer, now)
          if (out === 'drop') {
            continue
          }
          written += 1
          expect(AFTER_THE_INVOICE_LEFT).toContain(out.tap?.step)
          expect(out).not.toHaveProperty('send')
          expect(out).not.toHaveProperty('parse')
        }
      }
    }
    // The three answers of `sent`, each with the code in three states.
    expect(written).toBe(9)
  })

  test('the two classes name every step that is not waiting for a first answer', () => {
    expect([...HANDED_OUT].sort()).toEqual([...AFTER_THE_INVOICE_LEFT].sort())
    expect([...AFTER_THE_INVOICE_LEFT, ...ENDED_BEFORE_IT, 'scanning', 'reading'].sort()).toEqual([...STEPS].sort())
  })
})
