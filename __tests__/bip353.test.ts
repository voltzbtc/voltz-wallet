import {
  BIP353_DNS_FIRST,
  DOH_URL,
  NAME_DNS_LIMIT_MS,
  bip353Parts,
  proveName,
} from '../src/wallet/bip353'

type Mock = typeof import('../specs/__mocks__/NativeVoltzDnssec')
const { dnssecDevice } = jest.requireMock<Mock>('../specs/NativeVoltzDnssec')

// A proof in two rounds, as the crate answers one: the first query alone, then two more once its answer
// is in, then the proof. Queries and answers are hex, as the bridge carries them.
const Q0 = '00010203'
const Q1 = 'a1a1'
const Q2 = 'b2b2'
const PROOF = 'deadbeef'
const RECORD = 'bitcoin:?spark=spark1alice'
const answerTo = (query: string) => `ff${query}`

const toBase64Url = (hex: string) => Buffer.from(hex, 'hex').toString('base64url')
const fromUrl = (url: string) =>
  Buffer.from(new URL(url).searchParams.get('dns') ?? '', 'base64url').toString('hex')

function linkProof(record: unknown = { record: RECORD, validFrom: 10, expires: 20, maxCacheTtl: 300 }) {
  dnssecDevice.linked(
    (_user, _domain, answers) => {
      const given = answers === '' ? [] : answers.split(',')
      if (given.length === 0) {
        return JSON.stringify({ queries: [Q0], proof: null })
      }
      if (given.length === 1) {
        return JSON.stringify({ queries: [Q0, Q1, Q2], proof: null })
      }
      return JSON.stringify({ queries: [Q0, Q1, Q2], proof: PROOF })
    },
    () => JSON.stringify(record),
  )
}

const realFetch = global.fetch
let fetched: string[]

function resolverAnswers(answer: (query: string) => Response | Promise<Response> = query =>
  new Response(Buffer.from(answerTo(query), 'hex'), { status: 200 })) {
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    fetched.push(url)
    expect((init?.headers as Record<string, string>).accept).toBe('application/dns-message')
    return answer(fromUrl(url))
  }) as unknown as typeof fetch
}

beforeEach(() => {
  fetched = []
  resolverAnswers()
})

afterEach(() => {
  global.fetch = realFetch
})

test('ships on', () => {
  expect(BIP353_DNS_FIRST).toBe(true)
})

describe('the name rule', () => {
  test.each([
    ['alice@example.com', { user: 'alice', domain: 'example.com' }],
    ['₿alice@example.com', { user: 'alice', domain: 'example.com' }],
    ['send.some@satsto.me', { user: 'send.some', domain: 'satsto.me' }],
    ['A_b-9@Sub.Example.com', { user: 'A_b-9', domain: 'Sub.Example.com' }],
    [`${'a'.repeat(63)}@${'b'.repeat(63)}.com`, { user: 'a'.repeat(63), domain: `${'b'.repeat(63)}.com` }],
  ])('takes %s', (text, parts) => {
    expect(bip353Parts(text)).toEqual(parts)
  })

  test.each([
    'attacker.com\u0000.usevoltz.app@usevoltz.app',
    'alice@attacker.com\u0000.usevoltz.app',
    'alice\u0000@example.com',
    'alice@example.com\u0000',
    'al ice@example.com',
    'alicé@example.com',
    'alice@exämple.com',
    'alice@example.com.',
    'alice@.example.com',
    'alice@example..com',
    '.alice@example.com',
    '@example.com',
    'alice@',
    'alice@a@example.com',
    '₿₿alice@example.com',
    'alice*@example.com',
    'alice@*.example.com',
    'alice/x@example.com',
    'alice',
    `${'a'.repeat(64)}@example.com`,
    `${'a.'.repeat(32)}a@example.com`,
    `alice@${'b'.repeat(64)}.com`,
  ])('refuses %j', text => {
    expect(bip353Parts(text)).toBeNull()
  })

  // iOS ends a JS string at its first NUL before the module sees it, so the text after it would be
  // proved as another name. Nothing outside the rule may reach the bridge.
  test.each([
    'alice@attacker.com\u0000.usevoltz.app',
    'attacker\u0000@usevoltz.app',
    'alice@exämple.com',
    'al ice@example.com',
    `${'a'.repeat(64)}@example.com`,
  ])('never hands %j to the bridge', async text => {
    linkProof()
    expect(await proveName(text)).toBeNull()
    expect(dnssecDevice.calls).toEqual([])
    expect(fetched).toEqual([])
  })
})

describe('a proof', () => {
  test('drives the crate round by round over wire GETs and answers its verdict', async () => {
    linkProof()

    expect(await proveName('₿alice@example.com')).toEqual({
      uri: RECORD,
      validFrom: 10,
      expires: 20,
      maxCacheTtl: 300,
    })
    expect(fetched).toEqual([Q0, Q1, Q2].map(query => `${DOH_URL}?dns=${toBase64Url(query)}`))
    // Each step replays every answer so far, in the order of the queries; the bitcoin sign stays out.
    expect(dnssecDevice.calls).toEqual([
      { method: 'step', user: 'alice', domain: 'example.com', payload: '' },
      { method: 'step', user: 'alice', domain: 'example.com', payload: answerTo(Q0) },
      {
        method: 'step',
        user: 'alice',
        domain: 'example.com',
        payload: [Q0, Q1, Q2].map(answerTo).join(','),
      },
      { method: 'verify', user: 'alice', domain: 'example.com', payload: PROOF },
    ])
  })

  test('encodes a query whose length is no multiple of three without padding', async () => {
    const query = '0102030405'
    dnssecDevice.linked(
      (_u, _d, answers) =>
        JSON.stringify(answers === '' ? { queries: [query], proof: null } : { queries: [query], proof: PROOF }),
      () => JSON.stringify({ record: RECORD, validFrom: 0, expires: 1, maxCacheTtl: 1 }),
    )
    await proveName('alice@example.com')
    expect(fetched).toEqual([`${DOH_URL}?dns=AQIDBAU`])
  })

  // What the resolver says of validation is never a verdict: only the crate's is (BIP-353).
  test('is nothing when the crate refuses it, whatever the resolver answered', async () => {
    linkProof({ error: 'invalid' })
    expect(await proveName('alice@example.com')).toBeNull()
  })

  test('is nothing when the crate cannot step, as on a resolver failure inside an HTTP 200', async () => {
    dnssecDevice.linked(
      (_u, _d, answers) =>
        answers === '' ? JSON.stringify({ queries: [Q0], proof: null }) : '{"error":"serverFailure"}',
      () => {
        throw new Error('never verified')
      },
    )
    expect(await proveName('alice@example.com')).toBeNull()
    expect(dnssecDevice.calls.map(call => call.method)).toEqual(['step', 'step'])
  })

  test.each([
    ['a status other than 200', () => new Response('', { status: 503 })],
    ['an empty body', () => new Response(new Uint8Array(0), { status: 200 })],
    ['a body past a DNS message', () => new Response(new Uint8Array(65_536), { status: 200 })],
    ['a failed request', () => Promise.reject(new TypeError('Network request failed'))],
  ])('is nothing on %s, and verifies nothing', async (_why, answer) => {
    linkProof()
    resolverAnswers(answer)
    expect(await proveName('alice@example.com')).toBeNull()
    expect(dnssecDevice.calls.some(call => call.method === 'verify')).toBe(false)
  })

  test.each([
    ['no record', { validFrom: 1, expires: 2, maxCacheTtl: 3 }],
    ['a record that is no bitcoin: URI', { record: 'lightning:lnbc1', validFrom: 1, expires: 2, maxCacheTtl: 3 }],
    ['no cache limit', { record: RECORD, validFrom: 1, expires: 2 }],
    ['a window that is no count', { record: RECORD, validFrom: -1, expires: 2, maxCacheTtl: 3 }],
  ])('is nothing on a verdict with %s', async (_why, verdict) => {
    linkProof(verdict)
    expect(await proveName('alice@example.com')).toBeNull()
  })

  test('is nothing on a step that is no step', async () => {
    dnssecDevice.linked(
      () => '{"queries":["not hex"],"proof":null}',
      () => JSON.stringify({ record: RECORD, validFrom: 0, expires: 1, maxCacheTtl: 1 }),
    )
    expect(await proveName('alice@example.com')).toBeNull()
    expect(fetched).toEqual([])
  })

  test('stops past 20 queries', async () => {
    const many = Array.from({ length: 21 }, (_, i) => i.toString(16).padStart(4, '0'))
    dnssecDevice.linked(
      (_u, _d, answers) => JSON.stringify({ queries: answers === '' ? [many[0]] : many, proof: null }),
      () => JSON.stringify({ record: RECORD, validFrom: 0, expires: 1, maxCacheTtl: 1 }),
    )
    expect(await proveName('alice@example.com')).toBeNull()
    expect(fetched).toHaveLength(1)
  })

  test('stops when a step asks nothing new and has no proof', async () => {
    dnssecDevice.linked(
      () => JSON.stringify({ queries: [Q0], proof: null }),
      () => JSON.stringify({ record: RECORD, validFrom: 0, expires: 1, maxCacheTtl: 1 }),
    )
    expect(await proveName('alice@example.com')).toBeNull()
    expect(fetched).toEqual([`${DOH_URL}?dns=${toBase64Url(Q0)}`])
  })

  test('is nothing in a build without the crate, and asks no resolver', async () => {
    expect(await proveName('alice@example.com')).toBeNull()
    expect(fetched).toEqual([])
  })

  test('is nothing past its limit, and cuts the queries still out', async () => {
    jest.useFakeTimers()
    try {
      linkProof()
      let signal: AbortSignal | undefined
      global.fetch = jest.fn((_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined
        return new Promise<Response>(() => undefined)
      }) as unknown as typeof fetch

      const proved = proveName('alice@example.com')
      const answered = jest.fn()
      proved.then(answered)
      await jest.advanceTimersByTimeAsync(NAME_DNS_LIMIT_MS - 1)
      expect(answered).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(1)
      expect(await proved).toBeNull()
      expect(signal?.aborted).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  // The limit ends the read for whatever is still out: a step that answers late verifies nothing, and
  // an answer that lands late steps nothing.
  test('a step answered past the limit calls the bridge no more', async () => {
    jest.useFakeTimers()
    try {
      dnssecDevice.linked(
        () => JSON.stringify({ queries: [Q0], proof: PROOF }),
        () => JSON.stringify({ record: RECORD, validFrom: 0, expires: 1, maxCacheTtl: 1 }),
      )
      dnssecDevice.holds()
      const proved = proveName('alice@example.com')
      await jest.advanceTimersByTimeAsync(NAME_DNS_LIMIT_MS)
      expect(await proved).toBeNull()

      dnssecDevice.release()
      await jest.advanceTimersByTimeAsync(0)
      expect(dnssecDevice.calls.map(call => call.method)).toEqual(['step'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('an answer that lands past the limit calls the bridge no more', async () => {
    jest.useFakeTimers()
    try {
      linkProof()
      let land!: () => void
      global.fetch = jest.fn(
        (url: string) =>
          new Promise<Response>(resolve => {
            land = () => resolve(new Response(Buffer.from(answerTo(fromUrl(url)), 'hex'), { status: 200 }))
          }),
      ) as unknown as typeof fetch
      const proved = proveName('alice@example.com')
      await jest.advanceTimersByTimeAsync(NAME_DNS_LIMIT_MS)
      expect(await proved).toBeNull()

      land()
      await jest.advanceTimersByTimeAsync(0)
      expect(dnssecDevice.calls.map(call => call.method)).toEqual(['step'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('is nothing past its limit when the crate itself does not answer', async () => {
    jest.useFakeTimers()
    try {
      linkProof()
      dnssecDevice.holds()
      const proved = proveName('alice@example.com')
      await jest.advanceTimersByTimeAsync(NAME_DNS_LIMIT_MS)
      expect(await proved).toBeNull()
      dnssecDevice.release()
    } finally {
      jest.useRealTimers()
    }
  })
})

describe('a binary older than the module', () => {
  test('has no bridge, so no name is proved and no resolver asked', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../specs/NativeVoltzDnssec', () => ({ __esModule: true, default: null }))
      const { proveName: prove } = await import('../src/wallet/bip353')
      expect(await prove('alice@example.com')).toBeNull()
      expect(fetched).toEqual([])
    })
  })
})
