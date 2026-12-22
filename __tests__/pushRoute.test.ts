import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import {
  dropPendingPush,
  followNoticeTap,
  followPushTap,
  pushDestination,
  routeForegroundMessage,
  routePushNotification,
  setForegroundNoticeHandler,
  showForegroundNotice,
  setPushHandler,
  type ForegroundNotice,
  type PushTap,
  type TapSteps,
} from '../src/wallet/pushRoute'
import { pushRef } from '../src/wallet/pushRef'
import { saveWalletMeta } from '../src/wallet/walletMeta'
import { setSession } from '../src/wallet/session'

const NUL = String.fromCharCode(0)

// Payloads a hostile sender could put on the wire. Nothing here may reach a screen, and nothing
// here may throw, because a throw inside the notification handler is a crash on open.
const REJECTED: [string, unknown][] = [
  ['a screen name as the type', { type: 'Send' }],
  ['a screen name under another key', { screen: 'Send' }],
  ['a route under another key', { route: 'LnAddress', navigate: 'Send' }],
  ['a traversal dressed as a type', { type: '../Send' }],
  ['a path as the type', { type: 'Main/Send' }],
  ['the destination screen itself', { type: 'LnAddress' }],
  ['the allowed type capitalised', { type: 'Domain' }],
  ['the allowed type upper cased', { type: 'DOMAIN' }],
  ['the allowed type padded', { type: ' domain ' }],
  ['the allowed type with a trailing newline', { type: 'domain\n' }],
  ['the allowed type with a trailing null byte', { type: `domain${NUL}` }],
  ['a prototype key', { type: '__proto__' }],
  ['the constructor', { type: 'constructor' }],
  ['toString', { type: 'toString' }],
  ['hasOwnProperty', { type: 'hasOwnProperty' }],
  ['valueOf', { type: 'valueOf' }],
  ['an object where a string belongs', { type: {} }],
  ['an object that stringifies to the allowed type', { type: { toString: () => 'domain' } }],
  ['an array where a string belongs', { type: ['domain'] }],
  ['a numeric type', { type: 4 }],
  ['a boolean type', { type: true }],
  ['a null type', { type: null }],
  ['no type at all', { host: 'pay.bakery.com.br', stage: '4' }],
  ['an empty payload', {}],
  ['no payload', undefined],
  ['a null payload', null],
  ['a bare string payload', 'domain'],
  ['a numeric payload', 4],
  ['an array payload', ['domain']],
  ['a __proto__ key carrying the allowed type', JSON.parse('{"__proto__":{"type":"domain"}}')],
]

describe('pushDestination (the allowlist)', () => {
  it('maps the two shipped types to their destinations', () => {
    expect(pushDestination({ type: 'domain' })).toBe('LnAddress')
    expect(pushDestination({ type: 'payment' })).toBe('Main')
  })

  it('ignores the rest of the payload, which is informational', () => {
    expect(
      pushDestination({
        type: 'domain',
        host: 'pay.bakery.com.br',
        stage: '4',
        screen: 'Send',
        params: { destination: 'lnbc1', assetId: 'btc' },
      }),
    ).toBe('LnAddress')
  })

  it.each(REJECTED)('refuses %s', (_label, payload) => {
    expect(pushDestination(payload)).toBeNull()
  })

  it.each(REJECTED)('does not throw on %s', (_label, payload) => {
    expect(() => pushDestination(payload)).not.toThrow()
  })

  it('refuses an enormous type without throwing', () => {
    expect(pushDestination({ type: 'a'.repeat(1_000_000) })).toBeNull()
    expect(pushDestination({ type: 'domain'.repeat(200_000) })).toBeNull()
  })

  it('refuses a type planted on Object.prototype', () => {
    const polluted = Object.prototype as unknown as Record<string, string>
    polluted.evil = 'LnAddress'
    try {
      expect(pushDestination({ type: 'evil' })).toBeNull()
    } finally {
      delete polluted.evil
    }
  })
})

describe('push router (stash + replay)', () => {
  // Registering a no-op handler flushes any stashed destination that would otherwise leak into the
  // next test.
  afterEach(() => {
    setPushHandler(() => undefined)
    setPushHandler(null)
  })

  it('routes a recognised payload and drops the rest', () => {
    const seen: string[] = []
    setPushHandler(d => seen.push(String(d.destination)))
    routePushNotification({ type: 'domain' })
    routePushNotification({ type: 'Send' })
    routePushNotification(null)
    expect(seen).toEqual(['LnAddress'])
  })

  it('stashes a tap that arrives with no handler, and replays it on registration', () => {
    const seen: string[] = []
    routePushNotification({ type: 'domain', host: 'pay.bakery.com.br' }) // app still locked
    expect(seen).toEqual([])
    setPushHandler(d => seen.push(String(d.destination))) // navigator becomes ready
    expect(seen).toEqual(['LnAddress'])
  })

  it('replays the stashed destination once, not to every later handler', () => {
    const seen: string[] = []
    routePushNotification({ type: 'domain' })
    setPushHandler(d => seen.push(String(d.destination)))
    setPushHandler(d => seen.push(String(d.destination))) // a second registration must not re-fire
    expect(seen).toEqual(['LnAddress'])
  })

  it('delivers once even when the handler registers the next handler', () => {
    const seen: string[] = []
    routePushNotification({ type: 'domain' })
    setPushHandler(d => {
      seen.push(`first:${d.destination}`)
      setPushHandler(next => seen.push(`second:${next.destination}`))
    })
    expect(seen).toEqual(['first:LnAddress'])
  })

  it('stashes nothing for a payload the table refuses', () => {
    const seen: string[] = []
    routePushNotification({ type: 'Send' })
    setPushHandler(d => seen.push(String(d.destination)))
    expect(seen).toEqual([])
  })

  it('stashes again after the navigator unmounts', () => {
    const seen: string[] = []
    setPushHandler(d => seen.push(`first:${d.destination}`))
    setPushHandler(null)
    routePushNotification({ type: 'domain' })
    expect(seen).toEqual([])
    setPushHandler(d => seen.push(`second:${d.destination}`))
    expect(seen).toEqual(['second:LnAddress'])
  })
})

describe('a message that arrives while the app is in front', () => {
  afterEach(() => setForegroundNoticeHandler(null))

  test("the app's own notice reaches the listener as it is, and is dropped without one", () => {
    const notice = { title: 'A payment failed', body: 'See History.', destination: null }
    expect(() => showForegroundNotice(notice)).not.toThrow()

    const seen: unknown[] = []
    setForegroundNoticeHandler(n => seen.push(n))
    showForegroundNotice(notice)

    expect(seen).toEqual([notice])
  })

  it('carries the words the gateway sent, and where the tap should go', () => {
    // The system draws nothing while the app is in front, so this is the only thing between the
    // message and being lost.
    const seen: unknown[] = []
    setForegroundNoticeHandler(n => seen.push(n))

    routeForegroundMessage({
      notification: { title: 'example.com is live', body: 'Your address can receive now.' },
      data: { type: 'domain', host: 'example.com', stage: 'ready' },
    })

    expect(seen).toEqual([
      { title: 'example.com is live', body: 'Your address can receive now.', destination: 'LnAddress' },
    ])
  })

  it('shows nothing for a message with no words of its own', () => {
    // A data-only message exists to carry a payload. A banner with an empty title is worse than
    // silence: it interrupts and says nothing.
    const seen: unknown[] = []
    setForegroundNoticeHandler(n => seen.push(n))

    routeForegroundMessage({ data: { type: 'domain' } })
    routeForegroundMessage({ notification: { body: 'body with no title' }, data: { type: 'domain' } })
    routeForegroundMessage({ notification: { title: '' }, data: { type: 'domain' } })

    expect(seen).toEqual([])
  })

  it('leaves a payment to the wallet, which announces it better and already does', () => {
    // The gateway sends the payment notice as a title and a body and no data at all. Meanwhile the
    // app is already showing IncomingBanner and then ReceivedOverlay, driven by the SDK event, with
    // the amount and the fiat line. A banner on top of that is the same news twice, once worse.
    const seen: unknown[] = []
    setForegroundNoticeHandler(n => seen.push(n))

    routeForegroundMessage({ notification: { title: 'Payment received', body: 'You received 1 000 sats' } })
    routeForegroundMessage({ notification: { title: 'Payment received' }, data: {} })
    routeForegroundMessage({ notification: { title: 'Payment received' }, data: { host: 'x' } })

    expect(seen).toEqual([])
  })

  it('shows the words even when the tap has nowhere to go', () => {
    // A type this build does not know is not a reason to withhold the news. The destination is null
    // and the banner still says what happened; only the tap goes nowhere.
    const seen: { destination: unknown }[] = []
    setForegroundNoticeHandler(n => seen.push(n))

    routeForegroundMessage({ notification: { title: 'Something' }, data: { type: 'from-a-newer-server' } })

    expect(seen).toHaveLength(1)
    expect(seen[0]!.destination).toBeNull()
  })

  it('survives anything off the wire, since a throw here is a crash on arrival', () => {
    setForegroundNoticeHandler(() => undefined)
    for (const hostile of [null, undefined, 'text', 7, [], { notification: 'text' }, { notification: null }]) {
      expect(() => routeForegroundMessage(hostile)).not.toThrow()
    }
  })

  it('drops an arrival nobody is there to read, rather than stashing it', () => {
    // Unlike a tap, which is somebody asking to go somewhere and has to survive a wait that can be
    // long. The window with no listener here is the lock screen, seconds, and whoever opens the app
    // in them sees the state on the address screen itself.
    routeForegroundMessage({ notification: { title: 'while nobody listened' }, data: { type: 'domain' } })

    const seen: unknown[] = []
    setForegroundNoticeHandler(n => seen.push(n))

    expect(seen).toEqual([])
  })
})

// A phone that notifies every wallet sends a `ref` on every message, which names the wallet by a value
// derived from the secret this phone drew for it (pushRef.ts). The app shows or follows a message only
// once the session's own list names the wallet (READS 8 and 9 of the design, I2).
describe('a message that names its wallet by reference', () => {
  const DAILY = { id: 'w-daily', secret: '1a'.repeat(32) }
  const SAVINGS = { id: 'w-savings', secret: '2b'.repeat(32) }
  const HIDDEN = { id: 'w-hidden', secret: '3c'.repeat(32) }
  const keychain = new Map<string, string>()
  const service = (id: string) => `com.voltz.wallet.pushwebhook.${id}`
  const flush = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }
  const message = (type: string, ref: unknown, title = 'Payment received') => ({
    notification: { title, body: 'You received 2 600 sats' },
    data: { type, ref },
  })
  let seen: ForegroundNotice[]
  let read: jest.Mock

  beforeEach(async () => {
    ;(RNFS as unknown as { __reset: () => void }).__reset()
    keychain.clear()
    for (const wallet of [DAILY, SAVINGS, HIDDEN]) {
      keychain.set(service(wallet.id), JSON.stringify({ secret: wallet.secret }))
    }
    read = jest.fn(async (options?: { service?: string }) => {
      const password = keychain.get(options?.service ?? '')
      return password === undefined ? false : { username: 'webhook', password }
    })
    jest.mocked(Keychain.getGenericPassword).mockImplementation(read as never)
    await RNFS.writeFile(
      `${RNFS.DocumentDirectoryPath}/wallets.json`,
      JSON.stringify({
        active: DAILY.id,
        wallets: [
          { id: DAILY.id, fingerprint: 'fp-daily' },
          { id: SAVINGS.id, fingerprint: 'fp-savings' },
          { id: HIDDEN.id, fingerprint: 'fp-hidden' },
        ],
      }),
      'utf8',
    )
    await saveWalletMeta('fp-savings', { name: 'Savings' })
    seen = []
    setForegroundNoticeHandler(n => seen.push(n))
  })

  afterEach(() => {
    jest.useRealTimers()
    setSession({ kind: 'full' })
    setForegroundNoticeHandler(null)
    setPushHandler(() => undefined)
    setPushHandler(null)
  })

  describe('in front', () => {
    test.each(['payment', 'domain', 'operator_alert'])(
      "another session wallet's %s shows, naming that wallet",
      async type => {
        routeForegroundMessage(message(type, pushRef(SAVINGS.secret)))
        await flush()
        expect(seen).toHaveLength(1)
        expect(seen[0]!.wallet).toEqual({ id: SAVINGS.id, name: 'Savings', fingerprint: 'fp-savings' })
        expect(seen[0]!.title).toBe('Payment received')
      },
    )

    test('a wallet with no name of its own is shown with none and with its fingerprint, which the card names it by', async () => {
      routeForegroundMessage(message('payment', pushRef(HIDDEN.secret)))
      await flush()
      expect(seen.map(n => n.wallet)).toEqual([{ id: HIDDEN.id, name: null, fingerprint: 'fp-hidden' }])
    })

    test("the open wallet's payment drops, since its SDK announces it, and its domain and operator notices show as before", async () => {
      routeForegroundMessage(message('payment', pushRef(DAILY.secret)))
      routeForegroundMessage(message('domain', pushRef(DAILY.secret), 'example.com is live'))
      routeForegroundMessage(message('operator_alert', pushRef(DAILY.secret), 'Check your wallet'))
      await flush()
      expect(seen.map(n => [n.title, n.wallet])).toEqual([
        ['example.com is live', undefined],
        ['Check your wallet', undefined],
      ])
    })

    test.each(['payment', 'domain', 'operator_alert'])(
      'a %s whose reference the session does not know drops (I2)',
      async type => {
        routeForegroundMessage(message(type, pushRef('4d'.repeat(32))))
        setSession({ kind: 'decoy', wallet: DAILY.id })
        routeForegroundMessage(message(type, pushRef(SAVINGS.secret)))
        await flush()
        expect(seen).toEqual([])
      },
    )

    test('a reference that is not one drops, and never reads as a message with none', async () => {
      for (const ref of ['', 'zz', 7, null, {}, pushRef(SAVINGS.secret).toUpperCase()]) {
        routeForegroundMessage(message('domain', ref))
      }
      await flush()
      expect(seen).toEqual([])
    })

    test('a payment with no reference is the open wallet\'s, and drops', async () => {
      routeForegroundMessage({ notification: { title: 'Payment received' }, data: { type: 'payment' } })
      await flush()
      expect(seen).toEqual([])
    })

    test('a read that fails drops the message', async () => {
      read.mockRejectedValue(new Error('keychain'))
      routeForegroundMessage(message('payment', pushRef(SAVINGS.secret)))
      await flush()
      expect(seen).toEqual([])
    })

    test('a read past 2 s drops the message, also when it answers later', async () => {
      jest.useFakeTimers()
      let answer!: () => void
      read.mockImplementation(
        options =>
          new Promise(resolve => {
            answer = () => resolve({ username: 'webhook', password: keychain.get(options?.service ?? '') })
          }),
      )
      routeForegroundMessage(message('payment', pushRef(DAILY.secret)))
      routeForegroundMessage(message('domain', pushRef(DAILY.secret)))
      await jest.advanceTimersByTimeAsync(2001)
      answer()
      read.mockImplementation(async options => ({ username: 'webhook', password: keychain.get(options?.service ?? '') }))
      await jest.advanceTimersByTimeAsync(10)
      expect(seen).toEqual([])
    })

    test('a session that changes while the read runs drops the message', async () => {
      let answer!: () => void
      const held = read.getMockImplementation()!
      read.mockImplementationOnce(options => new Promise(resolve => (answer = () => resolve(held(options)))))
      routeForegroundMessage(message('domain', pushRef(DAILY.secret)))
      await flush()
      setSession({ kind: 'decoy', wallet: DAILY.id })
      answer()
      await flush()
      expect(seen).toEqual([])
    })

    test('the listener is the one there when the read ends, and each message resolves on its own', async () => {
      setForegroundNoticeHandler(null)
      let answer!: () => void
      const held = read.getMockImplementation()!
      read.mockImplementationOnce(options => new Promise(resolve => (answer = () => resolve(held(options)))))
      routeForegroundMessage(message('domain', pushRef(DAILY.secret), 'first'))
      routeForegroundMessage(message('domain', pushRef(DAILY.secret), 'second'))
      setForegroundNoticeHandler(n => seen.push(n))
      await flush()
      expect(seen.map(n => n.title)).toEqual(['second'])
      answer()
      await flush()
      expect(seen.map(n => n.title)).toEqual(['second', 'first'])
    })
  })

  describe('on a tap', () => {
    const steps = (over: Partial<TapSteps> = {}) => {
      const log: string[] = []
      const value: TapSteps = {
        moved: () => false,
        busy: () => false,
        switchTo: async id => {
          log.push(`switch ${id}`)
        },
        open: destination => {
          log.push(`open ${destination}`)
        },
        ...over,
      }
      return { log, value }
    }
    const tapOf = (type: string, ref: unknown): PushTap => {
      let held: PushTap | null = null
      setPushHandler(tap => (held = tap))
      routePushNotification({ type, ref })
      setPushHandler(null)
      return held!
    }

    test.each([
      ['payment', 'Main'],
      ['domain', 'LnAddress'],
      ['operator_alert', 'Main'],
    ])("another session wallet's %s switches to it, then opens %s", async (type, destination) => {
      const { log, value } = steps()
      await followPushTap(tapOf(type, pushRef(SAVINGS.secret)), value)
      expect(log).toEqual([`switch ${SAVINGS.id}`, `open ${destination}`])
    })

    test("the open wallet's tap opens where its type leads, with no switch", async () => {
      const { log, value } = steps()
      await followPushTap(tapOf('domain', pushRef(DAILY.secret)), value)
      await followPushTap(tapOf('operator_alert', pushRef(DAILY.secret)), value)
      expect(log).toEqual(['open LnAddress'])
    })

    test.each(['payment', 'domain', 'operator_alert'])(
      'a %s whose reference is outside the session, unknown or unreadable routes nowhere (I2)',
      async type => {
        const { log, value } = steps()
        await followPushTap(tapOf(type, pushRef('4d'.repeat(32))), value)
        read.mockRejectedValueOnce(new Error('keychain'))
        await followPushTap(tapOf(type, pushRef(SAVINGS.secret)), value)
        setSession({ kind: 'decoy', wallet: DAILY.id })
        await followPushTap(tapOf(type, pushRef(SAVINGS.secret)), value)
        expect(log).toEqual([])
      },
    )

    test('a reference that is not one is never held', () => {
      const taps: PushTap[] = []
      routePushNotification({ type: 'domain', ref: 'not-a-ref' })
      routePushNotification({ type: 'domain', ref: 7 })
      setPushHandler(tap => taps.push(tap))
      expect(taps).toEqual([])
    })

    test('a send in flight holds the switch until it ends', async () => {
      jest.useFakeTimers()
      let sending = true
      const { log, value } = steps({ busy: () => sending })
      const done = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await jest.advanceTimersByTimeAsync(1000)
      expect(log).toEqual([])
      sending = false
      await jest.advanceTimersByTimeAsync(300)
      await done
      expect(log).toEqual([`switch ${SAVINGS.id}`, 'open Main'])
    })

    test('a person who left the first screen gets no switch, also while a send ran', async () => {
      jest.useFakeTimers()
      let away = false
      let sending = true
      const { log, value } = steps({ moved: () => away, busy: () => sending })
      const done = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await jest.advanceTimersByTimeAsync(500)
      away = true
      sending = false
      await jest.advanceTimersByTimeAsync(500)
      await done
      expect(log).toEqual([])
    })

    // The read is held by hand, as a JS thread stalled after a cold unlock holds it.
    const holdFirstRead = () => {
      let answer!: () => void
      const held = read.getMockImplementation()!
      read.mockImplementationOnce(options => new Promise(resolve => (answer = () => resolve(held(options)))))
      return () => answer()
    }

    test('a read that ends long after the tap still switches while the person stays put', async () => {
      jest.useFakeTimers()
      const answer = holdFirstRead()
      const { log, value } = steps()
      const done = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await jest.advanceTimersByTimeAsync(30_000)
      answer()
      await done
      expect(log).toEqual([`switch ${SAVINGS.id}`, 'open Main'])
    })

    test.each([
      ['another wallet', SAVINGS.secret],
      ['the open wallet', DAILY.secret],
    ])('a read that ends after the person left the screen opens nothing for %s', async (_, secret) => {
      let away = false
      const answer = holdFirstRead()
      const { log, value } = steps({ moved: () => away })
      const done = followPushTap(tapOf('domain', pushRef(secret)), value)
      await flush()
      away = true
      answer()
      await done
      expect(log).toEqual([])
    })

    test('a later tap takes over from one whose read is still running', async () => {
      const answer = holdFirstRead()
      const { log, value } = steps()
      const first = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await flush()
      await followPushTap(tapOf('domain', pushRef(DAILY.secret)), value)
      answer()
      await first
      expect(log).toEqual(['open LnAddress'])
    })

    test('the screen the person must stay on is the one in front at the tap, not after the read', async () => {
      let route = 'home'
      let first: string | null = null
      const answer = holdFirstRead()
      const { log, value } = steps({
        moved: () => {
          first = first ?? route
          return route !== first
        },
      })
      const done = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await flush()
      route = 'send'
      answer()
      await done
      expect(log).toEqual([])
    })

    test("a session that changes while the tap's read runs gets nothing", async () => {
      const answer = holdFirstRead()
      const { log, value } = steps()
      const done = followPushTap(tapOf('payment', pushRef(SAVINGS.secret)), value)
      await flush()
      setSession({ kind: 'decoy', wallet: DAILY.id })
      answer()
      await done
      expect(log).toEqual([])
    })

    test('a switch that fails opens nothing', async () => {
      const { log, value } = steps({
        switchTo: async () => {
          throw new Error('seed absent')
        },
      })
      await followPushTap(tapOf('domain', pushRef(SAVINGS.secret)), value)
      expect(log).toEqual([])
    })

    test('the held reference goes with an unlock into the other session and with the exit from charge mode', () => {
      const taps: PushTap[] = []
      routePushNotification({ type: 'payment', ref: pushRef(SAVINGS.secret) })
      setSession({ kind: 'decoy', wallet: DAILY.id })
      routePushNotification({ type: 'operator_alert', ref: pushRef(SAVINGS.secret) })
      dropPendingPush()
      setPushHandler(tap => taps.push(tap))
      expect(taps).toEqual([])
    })

    test('a tap on the in-app card switches to its wallet first, and one with no wallet opens as before', async () => {
      const { log, value } = steps({ moved: () => true })
      const card = { title: 't', body: 'b', destination: 'LnAddress' as const }
      await followNoticeTap({ ...card, wallet: { id: SAVINGS.id, name: 'Savings', fingerprint: 'fp-savings' } }, value)
      await followNoticeTap(card, value)
      await followNoticeTap({ ...card, destination: null }, value)
      expect(log).toEqual([`switch ${SAVINGS.id}`, 'open LnAddress', 'open LnAddress'])
    })
  })
})
