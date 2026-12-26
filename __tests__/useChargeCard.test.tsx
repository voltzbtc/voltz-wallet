import React, { useEffect, useReducer, useRef } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AppState, Platform } from 'react-native'
import NfcManager, { Ndef, NfcError, NfcEvents } from 'react-native-nfc-manager'
import { connect } from '@breeztech/breez-sdk-spark-react-native'
import { useChargeCard, type ChargeCard, type CodeNow } from '../src/hooks/useChargeCard'
import { connectSpark } from '../src/wallet/spark'

// The screen here stands for the charge screen. It holds the code in refs, draws once a second, and asks
// `tryLeave` before a press takes the code away, which is all the hook knows of the real one.

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'parse' | 'lnurlWithdraw' | 'receivePayment', jest.Mock>
  }
).__sdkInstance

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const NOW = 1_796_750_000_000
const PROMPT = 'Aproxime o cartão da parte de cima do iPhone'
const SATS = 21_000
const TEN_MINUTES = 600_000

const CARD = 'lnurlw://card.example.com/ln?p=A&c=1'
const SECOND_CARD = 'lnurlw://card.example.com/ln?p=A&c=2'

type Deferred<T> = { resolve: (value: T) => void; reject: (cause: unknown) => void }

function deferred<T>(): Deferred<T> & { promise: Promise<T> } {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

type Counter = {
  card: ChargeCard
  /** A new code on screen, as Charge and New code make it. */
  show: (invoice: string, livesMs?: number) => void
  /** The code leaves the screen, as Paid and a confirmed Cancel code take it away. */
  clear: () => void
  cover: (covered: boolean) => void
}

function CounterScreen({ on }: { on: { current: Counter | null } }): null {
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const seq = useRef(0)
  const code = useRef<{ invoice: string; expiresAt: number } | null>(null)
  const covered = useRef(false)
  // A new function at every render, so what the hook sets up once is not held to this one's identity.
  const codeNow = (): CodeNow | null =>
    code.current === null
      ? null
      : {
          seq: seq.current,
          invoice: code.current.invoice,
          sats: SATS,
          expired: Date.now() >= code.current.expiresAt,
          covered: covered.current,
        }
  const drawn =
    code.current === null
      ? null
      : { invoice: code.current.invoice, expired: Date.now() >= code.current.expiresAt }
  const card = useChargeCard(codeNow, drawn, PROMPT)
  on.current = {
    card,
    show: (invoice, livesMs = TEN_MINUTES) => {
      seq.current += 1
      code.current = { invoice, expiresAt: Date.now() + livesMs }
      draw()
    },
    clear: () => {
      seq.current += 1
      code.current = null
      draw()
    },
    cover: next => {
      covered.current = next
      draw()
    },
  }
  useEffect(() => {
    const timer = setInterval(draw, 1000)
    return () => clearInterval(timer)
  }, [])
  return null
}

let screens: ReactTestRenderer.ReactTestRenderer[] = []
let at: { current: Counter | null } = { current: null }
let parses: (Deferred<unknown> & { input: string })[] = []
let calls: (Deferred<unknown> & { url: string })[] = []
let appEvents: { type: string; heard: (state?: string) => void }[] = []
const realFetch = globalThis.fetch

const screen = (): Counter => at.current!
const line = (): unknown => screen().card.line
const step = (): string | null => {
  const drawn = screen().card.line
  return drawn?.kind === 'tap' ? drawn.tap.step : null
}

async function act(work: () => unknown): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await work()
    for (let i = 0; i < 30; i++) {
      await Promise.resolve()
    }
  })
}
const pass = (ms: number): Promise<void> => act(() => jest.advanceTimersByTime(ms))

/** Mounts a screen of its own, which `at` then points to. */
async function mount(Around: React.ElementType = React.Fragment): Promise<ReactTestRenderer.ReactTestRenderer> {
  let made!: ReactTestRenderer.ReactTestRenderer
  const on: { current: Counter | null } = { current: null }
  at = on
  await act(() => {
    made = ReactTestRenderer.create(
      <Around>
        <CounterScreen on={on} />
      </Around>,
    )
  })
  screens.push(made)
  return made
}

async function mountWithCode(invoice = 'lnbc1one', livesMs?: number): Promise<void> {
  await mount()
  await act(() => screen().show(invoice, livesMs))
}

const uriRecord = (text: string) => ({ tnf: 0x01, type: [0x55], payload: [...text].map(c => c.charCodeAt(0)) })
const tagOf = (text: string | null) => ({ ndefMessage: text === null ? [] : [uriRecord(text)] })

// The library keeps one listener per event, so the last one set is the one a tag reaches.
async function tagArrives(text: string | null): Promise<void> {
  const last = jest.mocked(NfcManager.setEventListener).mock.calls.at(-1)
  expect(last?.[0]).toBe(NfcEvents.DiscoverTag)
  await act(() => (last?.[1] as unknown as ((tag: unknown) => void) | null)?.(tagOf(text)))
}

async function appSays(type: 'change' | 'focus', state?: string): Promise<void> {
  await act(() => appEvents.filter(e => e.type === type).forEach(e => e.heard(state)))
}
const comesBack = (): Promise<void> => appSays('change', 'active')

/** What the library answers about NFC from now on. */
const nfcIs = (state: 'on' | 'off' | 'unsupported'): void => {
  jest.mocked(NfcManager.isSupported).mockResolvedValue(state !== 'unsupported')
  jest.mocked(NfcManager.isEnabled).mockResolvedValue(state === 'on')
}
function heldNfcCheck(): (on: boolean) => Promise<void> {
  const check = deferred<boolean>()
  jest.mocked(NfcManager.isEnabled).mockImplementationOnce(() => check.promise)
  return on => act(() => check.resolve(on))
}
function heldRegistration(): Deferred<void> {
  const held = deferred<void>()
  jest.mocked(NfcManager.registerTagEvent).mockImplementationOnce(() => held.promise)
  return held
}

const registered = (): number => jest.mocked(NfcManager.registerTagEvent).mock.calls.length
const unregistered = (): number => jest.mocked(NfcManager.unregisterTagEvent).mock.calls.length

// What the card's server answers first, with a `k1` that says which read it belongs to.
const request = (k1: string, over: Record<string, unknown> = {}) => ({
  tag: 'LnurlWithdraw',
  inner: [
    {
      url: 'https://card.example.com/ln?p=A&c=1',
      callback: 'https://card.example.com/cb',
      k1,
      defaultDescription: 'Card',
      minWithdrawable: 1_000n,
      maxWithdrawable: 100_000_000n,
      ...over,
    },
  ],
})
const firstAnswers = (index: number, k1: string, over?: Record<string, unknown>): Promise<void> =>
  act(() => parses[index].resolve(request(k1, over)))
const firstRefuses = (index: number, words: string): Promise<void> =>
  act(() =>
    parses[index].reject(
      Object.assign(new Error('SdkError.InvalidInput'), {
        tag: 'InvalidInput',
        inner: Object.freeze([`Lnurl error: endpoint error: ${words}`]),
      }),
    ),
  )
const serverSays = (index: number, body: string, status = 200): Promise<void> =>
  act(() => calls[index].resolve({ status, text: async () => body }))
const OK = '{"status":"OK"}'

const parameter = (url: string, name: string): string =>
  decodeURIComponent(new RegExp(`[?&]${name}=([^&]*)`).exec(url)?.[1] ?? '')
/** Each request made to a card's server, by the read it came from and the invoice it carries. */
const sent = (): { k1: string; pr: string }[] =>
  calls.map(call => ({ k1: parameter(call.url, 'k1'), pr: parameter(call.url, 'pr') }))

beforeEach(async () => {
  jest.clearAllMocks()
  screens = []
  parses = []
  calls = []
  appEvents = []
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await connectSpark(MNEMONIC)
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  sdk.parse.mockImplementation((input: string) => {
    const read = deferred<unknown>()
    parses.push({ ...read, input })
    return read.promise
  })
  globalThis.fetch = jest.fn((url: string) => {
    const call = deferred<unknown>()
    calls.push({ ...call, url })
    return call.promise
  }) as never
  jest.mocked(Ndef.isType).mockImplementation((_record, _tnf, rtd) => rtd === Ndef.RTD_URI)
  jest
    .mocked(Ndef.uri.decodePayload)
    .mockImplementation(((data: Uint8Array) => String.fromCharCode(...data)) as never)
  nfcIs('on')
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, heard: () => void) => {
    const entry = { type, heard }
    appEvents.push(entry)
    return { remove: () => appEvents.splice(appEvents.indexOf(entry), 1) }
  }) as never)
})

afterEach(async () => {
  await act(() => screens.forEach(made => made.unmount()))
  jest.useRealTimers()
  jest.restoreAllMocks()
  globalThis.fetch = realFetch
})

const onAndroid = (): void => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android')
  })
}

describe('listening on Android', () => {
  onAndroid()

  test('the reader is on from the mount, and is offered only once it listens and a code is up', async () => {
    const registration = heldRegistration()
    await mountWithCode()
    expect(registered()).toBe(1)
    expect(line()).toBeNull()

    await act(() => registration.resolve())
    expect(line()).toEqual({ kind: 'listening' })
    expect(screen().card.canTap).toBe(false)

    await act(() => screen().clear())
    expect(line()).toBeNull()
  })

  test('an expired code offers no card', async () => {
    await mountWithCode('lnbc1one', 5_000)
    expect(line()).toEqual({ kind: 'listening' })
    await pass(6_000)
    expect(line()).toBeNull()
  })

  test('drawing the screen again registers nothing again', async () => {
    await mountWithCode()
    await pass(3_000)
    expect(registered()).toBe(1)
    expect(unregistered()).toBe(0)
  })

  test('with NFC off the code says so, and a return with it on listens', async () => {
    nfcIs('off')
    await mountWithCode()
    expect(line()).toEqual({ kind: 'nfcOff' })
    expect(registered()).toBe(0)

    nfcIs('on')
    const registration = heldRegistration()
    await comesBack()
    expect(registered()).toBe(1)
    expect(line()).toBeNull()
    await act(() => registration.resolve())
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('NFC switched on from the quick settings over the app is heard', async () => {
    nfcIs('off')
    await mountWithCode()
    nfcIs('on')
    await appSays('focus')
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a trip away and back leaves the one session as it was', async () => {
    await mountWithCode()
    await appSays('change', 'background')
    await comesBack()
    expect(registered()).toBe(1)
    expect(unregistered()).toBe(0)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('NFC switched off ends the session, and switched on again starts another', async () => {
    await mountWithCode()
    nfcIs('off')
    await comesBack()
    expect(unregistered()).toBe(1)
    expect(line()).toEqual({ kind: 'nfcOff' })

    nfcIs('on')
    await comesBack()
    expect(registered()).toBe(2)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a check that finds no NFC changes nothing for a session that listens', async () => {
    await mountWithCode()
    nfcIs('unsupported')
    await comesBack()
    expect(unregistered()).toBe(0)
    expect(line()).toEqual({ kind: 'listening' })
    await tagArrives(CARD)
    expect(parses).toHaveLength(1)
  })

  test('a check that finds no NFC with nothing listening draws no line', async () => {
    nfcIs('off')
    await mountWithCode()
    nfcIs('unsupported')
    await comesBack()
    expect(line()).toBeNull()
  })

  test('a registration that failed is asked for again at the next return', async () => {
    jest.mocked(NfcManager.registerTagEvent).mockRejectedValueOnce(new Error('no activity'))
    await mountWithCode()
    expect(line()).toBeNull()

    await comesBack()
    expect(registered()).toBe(2)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a session that ended does not take the one after it along', async () => {
    const first = heldRegistration()
    await mountWithCode()
    nfcIs('off')
    await comesBack()
    nfcIs('on')
    await comesBack()

    // The first registration answers after its session was stopped, so its `ready` says false.
    await act(() => first.resolve())
    expect(registered()).toBe(2)
    expect(line()).toEqual({ kind: 'listening' })

    await act(() => screens[0].unmount())
    expect(unregistered()).toBe(2)
  })

  test('leaving the screen ends the session', async () => {
    const made = await mount()
    await act(() => made.unmount())
    expect(unregistered()).toBe(1)
    expect(appEvents).toEqual([])
  })

  test('a check that answers after the screen left registers nothing', async () => {
    const answer = heldNfcCheck()
    const made = await mount()
    await act(() => made.unmount())
    await answer(true)
    expect(registered()).toBe(0)
  })

  test('of two checks in flight only the later one counts', async () => {
    const older = heldNfcCheck()
    await mountWithCode()
    const newer = heldNfcCheck()
    await comesBack()

    await newer(true)
    await older(false)
    expect(registered()).toBe(1)
    expect(unregistered()).toBe(0)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a screen mounted again owns the only registration', async () => {
    const first = heldNfcCheck()
    const made = await mount()
    await act(() => made.unmount())
    await mountWithCode()
    await first(true)

    expect(registered()).toBe(1)
    expect(unregistered()).toBe(0)
    await tagArrives(CARD)
    expect(step()).toBe('reading')
  })

  test('effects that run, clean up and run again leave one session, and its cards are read', async () => {
    await mount(React.StrictMode)
    await act(() => screen().show('lnbc1one'))
    expect(registered() - unregistered()).toBe(1)
    await tagArrives(CARD)
    expect(step()).toBe('reading')
  })
})

describe('a card on Android', () => {
  onAndroid()

  test("the card's server is sent the invoice of the code it was tapped on, and its OK is only accepted", async () => {
    await mountWithCode('lnbc210u1pcharge1')
    await tagArrives(CARD)
    expect(parses.map(read => read.input)).toEqual([CARD])
    expect(step()).toBe('reading')
    expect(calls).toHaveLength(0)

    await firstAnswers(0, 'k-1')
    expect(step()).toBe('sent')
    expect(sent()).toEqual([{ k1: 'k-1', pr: 'lnbc210u1pcharge1' }])

    await serverSays(0, OK)
    expect(step()).toBe('accepted')
    await pass(3_000)
    expect(step()).toBe('accepted')
    expect(sdk.lnurlWithdraw).not.toHaveBeenCalled()
  })

  test('the code counts as handed out before the request that hands it leaves', async () => {
    await mountWithCode()
    const seen: string[] = []
    jest.mocked(globalThis.fetch).mockImplementation((() => {
      seen.push(screen().card.tryLeave())
      return new Promise(() => undefined)
    }) as never)

    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    expect(seen).toEqual(['ask'])
    expect(step()).toBe('sent')
  })

  test.each([
    ['with no code up', () => screen().clear()],
    ['under the exit PIN', () => screen().cover(true)],
    ['on an expired code', () => jest.advanceTimersByTime(TEN_MINUTES)],
  ])('a card tapped %s asks nobody', async (_, leave) => {
    await mountWithCode()
    await act(leave)
    await tagArrives(CARD)
    expect(parses).toHaveLength(0)
    expect(step()).toBeNull()
  })

  test.each([['lightning:ana@example.com'], ['https://card.example.com/ln'], ['lnurlw://192.168.0.1/ln'], [null]])(
    'a tag that carries %s asks nobody and says it cannot pay',
    async text => {
      await mountWithCode()
      await tagArrives(text)
      expect(step()).toBe('cannotPay')
      expect(parses).toHaveLength(0)
      expect(calls).toHaveLength(0)

      await tagArrives(CARD)
      expect(parses).toHaveLength(1)
    },
  )

  // The query of a card changes at every read, so the one held still does not repeat its text.
  test.each<[string, string | null, string | null, Record<string, unknown> | null]>([
    ['a card its limit keeps out', CARD, SECOND_CARD, { maxWithdrawable: 1_000n }],
    ['a card with no text', null, null, null],
    ['a tag that is no card', 'https://example.com/a?n=1', 'https://example.com/a?n=2', null],
  ])('%s and held still rests, and a new code reads it at once', async (_name, first, again, over) => {
    await mountWithCode()
    await tagArrives(first)
    if (over !== null) {
      await firstAnswers(0, 'k-1', over)
    }
    const id = () => {
      const drawn = line() as { tap?: { id: number } } | null
      return drawn?.tap?.id
    }
    const [ended, asked] = [id(), parses.length]
    await pass(2_400)
    await tagArrives(again)
    expect(id()).toBe(ended)
    expect(parses).toHaveLength(asked)

    await pass(100)
    await tagArrives(again)
    expect(id()).not.toBe(ended)
    const last = id()
    if (over !== null) {
      await firstAnswers(1, 'k-2', over)
    }
    await act(() => screen().show('lnbc1two'))
    expect(id()).toBeUndefined()
    await tagArrives(again)
    expect(id()).toBe(last! + 1)
    expect(calls).toHaveLength(0)
  })

  test('an answer that names another host is sent nothing', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1', { url: 'https://other.example.com/ln?p=A&c=1' })
    expect(step()).toBe('cannotPay')
    expect(calls).toHaveLength(0)
  })

  test('a card its server refuses rests, then may be read again, and one request goes out', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstRefuses(0, 'daily limit')
    expect(line()).toMatchObject({ kind: 'tap', tap: { step: 'refused', reason: 'daily limit' } })

    await pass(2_400)
    await tagArrives(CARD)
    expect(parses).toHaveLength(1)

    await pass(100)
    await tagArrives(SECOND_CARD)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: 'lnbc1one' }])
  })

  test.each<[string, string, () => Promise<void>]>([
    ['OK', 'accepted', () => serverSays(0, OK)],
    ['ERROR', 'declined', () => serverSays(0, '{"status":"ERROR","reason":"Payment failed or is still pending."}')],
    ['ERROR with HTTP 400', 'declined', () => serverSays(0, '{"status":"ERROR"}', 400)],
    ['HTTP 500', 'unknown', () => serverSays(0, 'oops', 500)],
    ['nothing in time', 'unknown', () => pass(30_000)],
    ['a dropped connection', 'unknown', () => act(() => calls[0].reject(new TypeError('Network request failed')))],
  ])('after %s the code takes no other card and asks before it goes', async (_, ending, answers) => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    await answers()
    expect(step()).toBe(ending)

    await pass(2_500)
    await tagArrives(SECOND_CARD)
    expect(parses).toHaveLength(1)
    expect(calls).toHaveLength(1)
    expect(screen().card.tryLeave()).toBe('ask')
    expect(step()).toBe(ending)
  })

  test('a code that expires while its invoice is out still draws what the server says, and still asks', async () => {
    await mountWithCode('lnbc1one', 5_000)
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    await pass(6_000)
    expect(step()).toBe('sent')

    await serverSays(0, OK)
    expect(step()).toBe('accepted')
    expect(screen().card.tryLeave()).toBe('ask')
  })

  test('an ending with nothing sent is not drawn once the code expired', async () => {
    await mountWithCode('lnbc1one', 5_000)
    await tagArrives(null)
    expect(step()).toBe('cannotPay')
    await pass(6_000)
    expect(line()).toBeNull()
  })

  test('leaving is free with no code, with no tap, and after an ending with nothing sent', async () => {
    await mount()
    expect(screen().card.tryLeave()).toBe('free')
    await act(() => screen().show('lnbc1one'))
    expect(screen().card.tryLeave()).toBe('free')

    await tagArrives(null)
    await act(() => {
      expect(screen().card.tryLeave()).toBe('free')
    })
    expect(line()).toEqual({ kind: 'listening' })
  })
})

describe('an answer that comes after the code or the tap moved on, on Android', () => {
  onAndroid()

  const cancel = (): Promise<void> =>
    act(() => {
      expect(screen().card.tryLeave()).toBe('free')
      screen().clear()
    })

  test('after Cancel over the first answer and a new code, that answer sends nothing', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await cancel()
    await act(() => screen().show('lnbc1two'))

    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a second card on the new code is the only one sent, with the new invoice', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await cancel()
    await act(() => screen().show('lnbc1two'))
    await tagArrives(SECOND_CARD)
    expect(parses.map(read => read.input)).toEqual([CARD, SECOND_CARD])

    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: 'lnbc1two' }])
  })

  test('after New code on an expired code, the first answer of the old one sends nothing', async () => {
    await mountWithCode('lnbc1one', 5_000)
    await tagArrives(CARD)
    await pass(6_000)
    await act(() => {
      expect(screen().card.tryLeave()).toBe('free')
      screen().show('lnbc1two')
    })

    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('a code that expires under the first answer ends the tap with nothing sent', async () => {
    await mountWithCode('lnbc1one', 5_000)
    await tagArrives(CARD)
    await pass(6_000)
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(line()).toBeNull()
  })

  // Paid calls no tryLeave, so the tap is still the current one and only the code's identity stops it.
  test('after Paid and a new sale, the first answer of the paid code sends nothing', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await act(() => screen().clear())
    await act(() => screen().show('lnbc1two'))
    expect(line()).toEqual({ kind: 'listening' })

    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(line()).toEqual({ kind: 'listening' })
  })

  test('after Exit and Back the first answer sends nothing, and the next card goes', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await act(() => {
      expect(screen().card.tryLeave()).toBe('free')
      screen().cover(true)
    })
    await act(() => screen().cover(false))
    expect(line()).toEqual({ kind: 'listening' })

    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    expect(line()).toEqual({ kind: 'listening' })

    await tagArrives(SECOND_CARD)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: 'lnbc1one' }])
  })

  test('an answer after its 10 s sends nothing, and the card read after it does', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await pass(9_999)
    expect(step()).toBe('reading')
    await pass(1)
    expect(step()).toBe('noAnswer')

    await tagArrives(SECOND_CARD)
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([{ k1: 'k-2', pr: 'lnbc1one' }])
  })

  test('an answer after the screen left sends nothing', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await act(() => screens[0].unmount())
    await firstAnswers(0, 'k-1')
    expect(calls).toHaveLength(0)
  })

  test("after a confirmed Cancel code the old server's OK says nothing on the new code, which takes its own card", async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    expect(screen().card.tryLeave()).toBe('ask')
    await act(() => screen().clear())
    await act(() => screen().show('lnbc1two'))
    expect(line()).toEqual({ kind: 'listening' })
    expect(screen().card.tryLeave()).toBe('free')

    await tagArrives(SECOND_CARD)
    await serverSays(0, OK)
    expect(step()).toBe('reading')
    await tagArrives(CARD)
    expect(parses).toHaveLength(2)

    await firstAnswers(1, 'k-2')
    expect(sent()).toEqual([
      { k1: 'k-1', pr: 'lnbc1one' },
      { k1: 'k-2', pr: 'lnbc1two' },
    ])
  })

  test('after a confirmed Exit and Back the code is still handed out', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    expect(screen().card.tryLeave()).toBe('ask')
    await act(() => screen().cover(true))
    await act(() => screen().cover(false))

    expect(step()).toBe('sent')
    await tagArrives(SECOND_CARD)
    expect(parses).toHaveLength(1)
    expect(screen().card.tryLeave()).toBe('ask')
    await serverSays(0, OK)
    expect(step()).toBe('accepted')
  })

  test('the OK that lands under the exit PIN is there after Back', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await firstAnswers(0, 'k-1')
    await act(() => screen().cover(true))
    await serverSays(0, OK)
    await act(() => screen().cover(false))
    expect(step()).toBe('accepted')
  })

  test('a second tag over the first answer is not read', async () => {
    await mountWithCode()
    await tagArrives(CARD)
    await tagArrives(SECOND_CARD)
    expect(parses).toHaveLength(1)
    await firstAnswers(0, 'k-1')
    await tagArrives(SECOND_CARD)
    expect(parses).toHaveLength(1)
    expect(calls).toHaveLength(1)
  })
})

describe('a card on iPhone', () => {
  let reads: Deferred<string>[] = []

  beforeEach(() => {
    reads = []
    jest.mocked(NfcManager.requestTechnology).mockImplementation((() => {
      const read = deferred<string>()
      reads.push(read)
      return read.promise
    }) as never)
  })

  const press = (): Promise<void> => act(() => screen().card.tapCard())
  async function readLands(index: number, text: string | null): Promise<void> {
    jest.mocked(NfcManager.getTag).mockResolvedValueOnce(tagOf(text) as never)
    await act(() => reads[index].resolve('Ndef'))
  }
  // The library's sheet closes when its request is cancelled.
  const sheetClosed = (): number => jest.mocked(NfcManager.cancelTechnologyRequest).mock.calls.length

  test('never listens, at the mount or at a return', async () => {
    await mountWithCode()
    await comesBack()
    expect(registered()).toBe(0)
    expect(NfcManager.setEventListener).not.toHaveBeenCalled()
    // iOS's AppState refuses the type, which a debug build raises as an error.
    expect(appEvents.map(e => e.type)).not.toContain('focus')
    expect(line()).toBeNull()
  })

  test.each(['unsupported', 'off'] as const)('with a reader that is %s no press is offered', async state => {
    nfcIs(state)
    await mountWithCode()
    expect(screen().card).toMatchObject({ tapReads: false, canTap: false, line: null })
  })

  test('the press is offered only on a code that a card can pay', async () => {
    await mount()
    expect(screen().card.canTap).toBe(false)
    await press()
    expect(reads).toHaveLength(0)

    await act(() => screen().show('lnbc1one', 5_000))
    expect(screen().card.canTap).toBe(true)
    await pass(6_000)
    expect(screen().card.canTap).toBe(false)
    await press()
    expect(reads).toHaveLength(0)
  })

  test('one press reads one card and sends its server the invoice', async () => {
    await mountWithCode()
    await press()
    expect(NfcManager.requestTechnology).toHaveBeenCalledWith('Ndef', { alertMessage: PROMPT })
    expect(step()).toBe('scanning')
    expect(screen().card.canTap).toBe(false)
    await press()
    expect(reads).toHaveLength(1)

    // The screen draws every second under the sheet, and none of it may close the sheet.
    await pass(3_000)
    expect(sheetClosed()).toBe(0)

    await readLands(0, CARD)
    expect(step()).toBe('reading')
    expect(parses.map(read => read.input)).toEqual([CARD])
    await firstAnswers(0, 'k-1')
    expect(sent()).toEqual([{ k1: 'k-1', pr: 'lnbc1one' }])
    await serverSays(0, OK)
    expect(step()).toBe('accepted')
    expect(screen().card.canTap).toBe(false)
    await press()
    expect(reads).toHaveLength(1)
  })

  test.each<[string, () => unknown, string | null]>([
    ['a Cancel on the sheet', () => reads[0].reject(new NfcError.UserCancel()), null],
    ["the sheet's own time running out", () => reads[0].reject(new NfcError.Timeout()), null],
    ['a read that failed', () => reads[0].reject(new Error('session invalidated')), 'notRead'],
    ['a card with nothing to read', () => reads[0].resolve(null as never), 'cannotPay'],
  ])('%s leaves the press there for another card', async (_, ends, ending) => {
    await mountWithCode()
    await press()
    await act(ends)
    expect(step()).toBe(ending)
    expect(parses).toHaveLength(0)
    expect(screen().card.canTap).toBe(true)
    await press()
    expect(reads).toHaveLength(2)
  })

  test('a card its server refused can be pressed for again at once', async () => {
    await mountWithCode()
    await press()
    await readLands(0, CARD)
    await firstRefuses(0, 'daily limit')
    expect(step()).toBe('refused')
    expect(screen().card.canTap).toBe(true)
    await press()
    expect(reads).toHaveLength(2)
  })

  test('a leaving press closes the sheet, and the card that lands after it is not read', async () => {
    await mountWithCode()
    await press()
    await act(() => {
      expect(screen().card.tryLeave()).toBe('free')
    })
    expect(sheetClosed()).toBe(1)
    expect(line()).toBeNull()
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
  })

  test('leaving the screen closes the sheet', async () => {
    await mountWithCode()
    await press()
    await act(() => screens[0].unmount())
    expect(sheetClosed()).toBe(1)
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
  })

  test('Paid while the sheet is up closes it, and its card pays nothing on the next code', async () => {
    await mountWithCode()
    await press()
    await act(() => screen().clear())
    expect(sheetClosed()).toBe(1)

    await act(() => screen().show('lnbc1two'))
    expect(screen().card.canTap).toBe(true)
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
    expect(line()).toBeNull()

    await press()
    expect(reads).toHaveLength(2)
  })

  // The read's answer reaches the hook before React draws the new code, so nothing closed the sheet yet and
  // the code's identity is all that stops the card.
  test('a card read in the same instant as Paid pays nothing on the next code', async () => {
    await mountWithCode()
    await press()
    jest.mocked(NfcManager.getTag).mockResolvedValueOnce(tagOf(CARD) as never)
    await act(() => {
      reads[0].resolve('Ndef')
      screen().clear()
      screen().show('lnbc1two')
    })
    expect(parses).toHaveLength(0)
    expect(line()).toBeNull()
    expect(screen().card.canTap).toBe(true)
  })

  test('a read that lands after the code expired asks nobody', async () => {
    await mountWithCode('lnbc1one', 3_000)
    await press()
    await pass(4_000)
    await readLands(0, CARD)
    expect(parses).toHaveLength(0)
    expect(line()).toBeNull()
  })
})
