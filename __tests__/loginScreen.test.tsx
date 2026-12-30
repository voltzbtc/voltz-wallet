import fs from 'fs'
import path from 'path'
import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { DeviceEventEmitter, I18nManager, Text } from 'react-native'
import '../src/i18n'
import { SignInFacts } from '../src/components/SignInTarget'
import { LoginScreen } from '../src/screens/LoginScreen'
import { Notice } from '../src/components/Notice'
import { SuccessMark } from '../src/components/SuccessMark'
import {
  SparkSignerMoved,
  sparkForgetLnurlAuth,
  sparkLnurlAuth,
  sparkParseLnurlAuth,
  type SparkLnurlAuth,
} from '../src/wallet/spark'
import { loadRegistry } from '../src/wallet/walletRegistry'

// The sign-in screen (LUD-04): it names the site whole, signs only on the tap, once, with the wallet it
// named, and says signed in only on the site's Ok.

// The Android BackHandler, as in onboardingBack.test, so a hardware back press reaches the screen.
jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android'),
)

const mockConnectListeners: (() => void)[] = []
jest.mock('../src/wallet/spark', () => {
  class MockSignerMoved extends Error {}
  return {
    SparkSignerMoved: MockSignerMoved,
    sparkParseLnurlAuth: jest.fn(),
    sparkLnurlAuth: jest.fn(),
    sparkForgetLnurlAuth: jest.fn(),
    onSparkConnected: jest.fn((cb: () => void) => {
      mockConnectListeners.push(cb)
      cb()
      return () => {
        mockConnectListeners.splice(mockConnectListeners.indexOf(cb), 1)
      }
    }),
  }
})
// The floor before "signed in" is a getter, so a case can set it and the rest run without waiting.
let mockSettle = 0
jest.mock('../src/wallet/lnurlAuth', () => {
  const actual = jest.requireActual('../src/wallet/lnurlAuth')
  return {
    ...actual,
    get SIGNED_IN_SETTLE_MS() {
      return mockSettle
    },
  }
})
jest.mock('../src/wallet/walletRegistry', () => ({
  loadRegistry: jest.fn(async () => ({ wallets: [{ id: 'primary', fingerprint: 'aaaa1111' }], active: 'primary' })),
}))
jest.mock('../src/wallet/walletMeta', () => ({
  loadWalletMeta: jest.fn(async (fingerprint: string) => (fingerprint === 'bbbb2222' ? { name: 'Savings' } : {})),
}))

const mockPopToTop = jest.fn()
const mockSetOptions = jest.fn()
let mockPreventing = false
let mockFocused = true
let mockParams: { destination?: string } | undefined
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    popToTop: mockPopToTop,
    setOptions: mockSetOptions,
    goBack: jest.fn(),
    isFocused: () => mockFocused,
  }),
  useRoute: () => ({ params: mockParams }),
  usePreventRemove: (prevent: boolean) => {
    mockPreventing = prevent
  },
}))

const CODE = 'keyauth://stacker.news/api/lnauth?tag=login&k1=00'

function read(over: Partial<SparkLnurlAuth> = {}): SparkLnurlAuth {
  return { handle: 'auth1', domain: 'stacker.news', action: 'login', walletId: 'primary', ...over }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<LoginScreen />)
  })
  await settle()
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).flatMap(node => {
    const children = node.props.children
    return (Array.isArray(children) ? children : [children]).filter(
      (child): child is string => typeof child === 'string',
    )
  })
}

function button(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  const found = tree.root
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(txt => txt.props.children === label))
  if (!found) {
    throw new Error(`button not found: ${label}`)
  }
  return found
}

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(tree, label)
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await settle()
}

const reading = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(n => n.props.testID === 'sign-in-reading').length > 0

beforeEach(() => {
  jest.clearAllMocks()
  mockConnectListeners.length = 0
  mockPreventing = false
  mockFocused = true
  mockSettle = 0
  mockParams = { destination: CODE }
  jest.mocked(sparkParseLnurlAuth).mockResolvedValue(read())
  jest.mocked(sparkLnurlAuth).mockResolvedValue('ok')
})

describe('nothing is signed before the tap (I1)', () => {
  test('reads the code and names the site, and the SDK signs nothing', async () => {
    const tree = await render()
    expect(sparkParseLnurlAuth).toHaveBeenCalledTimes(1)
    expect(sparkParseLnurlAuth).toHaveBeenCalledWith(CODE)
    expect(texts(tree)).toEqual(expect.arrayContaining(['stacker.news', 'wants you to sign in']))
    expect(texts(tree)).toEqual(
      expect.arrayContaining(['No email and no password', "The site can't see your balance or payments"]),
    )
    expect(sparkLnurlAuth).not.toHaveBeenCalled()
  })

  test('the tap signs the read once and says signed in on Ok', async () => {
    const tree = await render()
    await press(tree, 'Sign in')
    expect(sparkLnurlAuth).toHaveBeenCalledTimes(1)
    expect(sparkLnurlAuth).toHaveBeenCalledWith('auth1')
    expect(tree.root.findAllByType(SuccessMark)).toHaveLength(1)
    expect(texts(tree)).toEqual(
      expect.arrayContaining(["You're signed in", "stacker.news confirmed it's you. Go back to the site to continue."]),
    )
    await press(tree, 'Done')
    expect(mockPopToTop).toHaveBeenCalledTimes(1)
  })

  test('shows a skeleton while the read is out, and no button to tap', async () => {
    jest.mocked(sparkParseLnurlAuth).mockReturnValue(new Promise(() => undefined))
    const tree = await render()
    expect(reading(tree)).toBe(true)
    expect(() => button(tree, 'Sign in')).toThrow()
  })
})

describe('the domain is the SDK one, whole (I2)', () => {
  test('draws an 80 character domain in one piece, never cut', async () => {
    const domain = `${'a'.repeat(30)}.${'b'.repeat(30)}.example-site.com`.slice(0, 80)
    jest.mocked(sparkParseLnurlAuth).mockResolvedValue(read({ domain }))
    const tree = await render()
    const node = tree.root.findAll(n => n.props.testID === 'sign-in-domain' && n.type === Text)[0]
    expect(node.props.children).toBe(domain)
    expect(node.props.numberOfLines).toBeUndefined()
  })

  test('warns for an encoded international name', async () => {
    jest.mocked(sparkParseLnurlAuth).mockResolvedValue(read({ domain: 'xn--stcker-news-g2a.com' }))
    const tree = await render()
    expect(tree.root.findAllByType(Notice)).toHaveLength(1)
    expect(texts(tree).join(' ')).toContain('international characters')
  })

  test('does not warn for a plain name', async () => {
    const tree = await render()
    expect(tree.root.findAllByType(Notice)).toHaveLength(0)
  })
})

describe('the verb and the button follow the action', () => {
  test.each([
    ['register', 'wants you to create an account', 'Create account', 'Your account is created'],
    ['link', 'wants to link your wallet', 'Link wallet', 'Your wallet is linked'],
    ['auth', 'wants your authorization', 'Authorize', 'Authorized'],
  ] as const)('%s', async (action, verb, label, done) => {
    jest.mocked(sparkParseLnurlAuth).mockResolvedValue(read({ action }))
    const tree = await render()
    expect(texts(tree)).toContain(verb)
    await press(tree, label)
    expect(texts(tree)).toContain(done)
  })
})

describe('the wallet that signs (I3, D2)', () => {
  test('is not named when there is one wallet', async () => {
    const tree = await render()
    expect(texts(tree)).not.toContain('With')
  })

  test('is named when there are more, as the wallet the read came from', async () => {
    jest.mocked(loadRegistry).mockResolvedValueOnce({
      wallets: [
        { id: 'primary', fingerprint: 'aaaa1111' },
        { id: 'second', fingerprint: 'bbbb2222' },
      ],
      active: 'primary',
    })
    jest.mocked(sparkParseLnurlAuth).mockResolvedValue(read({ walletId: 'second' }))
    const tree = await render()
    expect(texts(tree)).toEqual(expect.arrayContaining(['With', 'Savings']))
  })

  test('is said in one piece beside its label in a language that reads right to left', async () => {
    const direction = jest.replaceProperty(I18nManager, 'isRTL', true)
    const wallet = { name: '21 Club', color: '#f7931a', imagePath: null, imageCrop: null, monogram: '2' }
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<SignInFacts domain="stacker.news" wallet={wallet} />)
    })
    direction.restore()
    const labels = tree.root.findAll(n => typeof n.props.accessibilityLabel === 'string').map(n => n.props.accessibilityLabel)
    expect(labels).toContain('With, \u206821 Club\u2069')
    ReactTestRenderer.act(() => tree.unmount())
  })

  test('a list that cannot be read names none and still signs in', async () => {
    jest.mocked(loadRegistry).mockRejectedValueOnce(new Error('EACCES'))
    const tree = await render()
    expect(texts(tree)).not.toContain('With')
    await press(tree, 'Sign in')
    expect(sparkLnurlAuth).toHaveBeenCalledTimes(1)
  })

  test('a signer that moved before the tap signs nothing and the site is read again', async () => {
    jest.mocked(sparkLnurlAuth).mockRejectedValueOnce(new SparkSignerMoved())
    let answer!: (value: SparkLnurlAuth) => void
    const tree = await render()
    jest.mocked(sparkParseLnurlAuth).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    await press(tree, 'Sign in')
    expect(reading(tree)).toBe(true)
    expect(sparkParseLnurlAuth).toHaveBeenCalledTimes(2)
    await ReactTestRenderer.act(async () => answer(read({ handle: 'auth2', walletId: 'second' })))
    await settle()
    await press(tree, 'Sign in')
    expect(sparkLnurlAuth).toHaveBeenNthCalledWith(2, 'auth2')
  })

  test('a connection that lands after the read reads the site again, before any tap', async () => {
    const tree = await render()
    jest.mocked(sparkParseLnurlAuth).mockResolvedValueOnce(read({ handle: 'auth2', walletId: 'second' }))
    await ReactTestRenderer.act(async () => mockConnectListeners.forEach(cb => cb()))
    await settle()
    expect(sparkForgetLnurlAuth).toHaveBeenCalledWith('auth1')
    expect(sparkParseLnurlAuth).toHaveBeenCalledTimes(2)
    await press(tree, 'Sign in')
    expect(sparkLnurlAuth).toHaveBeenCalledWith('auth2')
  })

  test('a signer that moved during the read reads again on the connection that replaced it', async () => {
    jest.mocked(sparkParseLnurlAuth).mockRejectedValueOnce(new SparkSignerMoved())
    const tree = await render()
    expect(sparkParseLnurlAuth).toHaveBeenCalledTimes(2)
    expect(texts(tree)).toContain('stacker.news')
    expect(texts(tree)).not.toContain("Couldn't read this sign-in code.")
  })

  test('with no connection yet, it reads once one lands', async () => {
    jest.mocked(sparkParseLnurlAuth).mockRejectedValueOnce(new Error('spark not connected'))
    const tree = await render()
    expect(reading(tree)).toBe(true)
    await ReactTestRenderer.act(async () => mockConnectListeners.forEach(cb => cb()))
    await settle()
    expect(sparkParseLnurlAuth).toHaveBeenCalledTimes(2)
    expect(texts(tree)).toContain('stacker.news')
  })
})

describe('signed in only on Ok (I4)', () => {
  test('a refusal says so, and never signed in', async () => {
    jest.mocked(sparkLnurlAuth).mockResolvedValue('refused')
    const tree = await render()
    await press(tree, 'Sign in')
    expect(texts(tree)).toContain('stacker.news refused the sign-in. Ask the site for a new code and try again.')
    expect(tree.root.findAllByType(SuccessMark)).toHaveLength(0)
    expect(texts(tree)).not.toContain('Check this is the site open in your browser.')
  })

  test('a call that did not settle says it may or may not have signed in', async () => {
    jest.mocked(sparkLnurlAuth).mockResolvedValue('unconfirmed')
    const tree = await render()
    await press(tree, 'Sign in')
    expect(texts(tree)).toContain(
      "Couldn't confirm with stacker.news. Check the site to see if you're signed in, or ask it for a new code.",
    )
    expect(tree.root.findAllByType(SuccessMark)).toHaveLength(0)
  })

  test('an answer after the screen closed changes nothing', async () => {
    let answer!: (value: 'ok') => void
    jest.mocked(sparkLnurlAuth).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    await press(tree, 'Sign in')
    await ReactTestRenderer.act(async () => tree.unmount())
    await ReactTestRenderer.act(async () => answer('ok'))
    expect(mockPopToTop).not.toHaveBeenCalled()
  })

  // A site updates its page a moment after it answers, so the wallet says signed in only after a
  // short floor, and a refusal is said at once.
  test('says signed in only after the floor, and a refusal at once', async () => {
    mockSettle = 250
    const tree = await render()
    await press(tree, 'Sign in')
    expect(texts(tree)).not.toContain("You're signed in")
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 300))
    })
    await settle()
    expect(texts(tree)).toContain("You're signed in")

    jest.mocked(sparkLnurlAuth).mockResolvedValueOnce('refused')
    mockParams = { destination: 'keyauth://other.site/a?tag=login&k1=11' }
    jest.mocked(sparkParseLnurlAuth).mockResolvedValueOnce(read({ handle: 'auth2', domain: 'other.site' }))
    await ReactTestRenderer.act(async () => tree.update(<LoginScreen />))
    await settle()
    await press(tree, 'Sign in')
    expect(texts(tree)).toContain('other.site refused the sign-in. Ask the site for a new code and try again.')
  })

  test('a call that did not settle is said at once, floor or not', async () => {
    mockSettle = 60_000
    jest.mocked(sparkLnurlAuth).mockResolvedValue('unconfirmed')
    const tree = await render()
    await press(tree, 'Sign in')
    expect(texts(tree).join(' ')).toContain("Couldn't confirm with stacker.news.")
  })

  test.each(['ok', 'refused', 'unconfirmed'] as const)(
    'once the call is out (%s), Done is the one way out, Android back included',
    async outcome => {
      jest.mocked(sparkLnurlAuth).mockResolvedValue(outcome)
      const tree = await render()
      expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true, headerBackVisible: true })
      await press(tree, 'Sign in')
      expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false, headerBackVisible: false })
      expect(mockPreventing).toBe(false)
      await ReactTestRenderer.act(async () => {
        DeviceEventEmitter.emit('hardwareBackPress', {})
      })
      expect(mockPopToTop).toHaveBeenCalledTimes(1)
      await press(tree, 'Done')
      expect(mockPopToTop).toHaveBeenCalledTimes(2)
    },
  )

  // Another screen pushed over an answered sign-in, such as the next site's, owns the press.
  test('an answered screen under another one leaves Android back to the navigator', async () => {
    const tree = await render()
    await press(tree, 'Sign in')
    mockFocused = false
    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('hardwareBackPress', {})
    })
    expect(mockPopToTop).not.toHaveBeenCalled()
  })

  test('while the call is out, Android back takes no one anywhere', async () => {
    jest.mocked(sparkLnurlAuth).mockReturnValueOnce(new Promise(() => undefined))
    const tree = await render()
    await press(tree, 'Sign in')
    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('hardwareBackPress', {})
    })
    expect(mockPopToTop).not.toHaveBeenCalled()
    expect(mockPreventing).toBe(true)
  })

  test('before the tap, Android back is left to the navigator', async () => {
    await render()
    await ReactTestRenderer.act(async () => {
      DeviceEventEmitter.emit('hardwareBackPress', {})
    })
    expect(mockPopToTop).not.toHaveBeenCalled()
  })

  // The request is over once the site answered no: the badge, the site and the answer, nothing that
  // still asks.
  test('a refusal drops the request and the check under the domain', async () => {
    jest.mocked(sparkLnurlAuth).mockResolvedValue('refused')
    const tree = await render()
    await press(tree, 'Sign in')
    expect(texts(tree)).toContain('stacker.news')
    expect(texts(tree)).not.toContain('wants you to sign in')
    expect(texts(tree)).not.toContain('Check this is the site open in your browser.')
  })

  test('the screen cannot be left while the call is out', async () => {
    let answer!: (value: 'ok') => void
    jest.mocked(sparkLnurlAuth).mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    await press(tree, 'Sign in')
    expect(mockPreventing).toBe(true)
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false, headerBackVisible: false })
    await ReactTestRenderer.act(async () => answer('ok'))
    await settle()
    expect(mockPreventing).toBe(false)
    tree.unmount()
  })
})

test('two taps in one frame sign once (I5)', async () => {
  const tree = await render()
  const target = button(tree, 'Sign in')
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
    target.props.onPress()
  })
  await settle()
  expect(sparkLnurlAuth).toHaveBeenCalledTimes(1)
})

describe('nothing of Voltz takes part (I6)', () => {
  test('the whole flow makes no request of its own', async () => {
    const fetchSpy = jest.fn()
    const realFetch = global.fetch
    global.fetch = fetchSpy as never
    try {
      const tree = await render()
      await press(tree, 'Sign in')
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      global.fetch = realFetch
    }
  })

  test.each(['src/screens/LoginScreen.tsx', 'src/components/SignInTarget.tsx', 'src/wallet/lnurlAuth.ts'])(
    '%s imports no gateway client and calls no fetch',
    file => {
      const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
      expect(source).not.toMatch(/\bfetch\(/)
      expect(source).not.toMatch(/from '\.\.?\/(?:wallet\/)?(?:gateway|nameState|storePurchase|push|deletion|webhook)/)
      expect(source).not.toMatch(/getBreezLnurlDomain|config'/)
    },
  )
})

describe('a code that does not read', () => {
  test('says so, with a way out', async () => {
    jest.mocked(sparkParseLnurlAuth).mockRejectedValueOnce(new Error('not an lnurl-auth request'))
    const tree = await render()
    expect(texts(tree)).toContain("Couldn't read this sign-in code.")
    expect(sparkLnurlAuth).not.toHaveBeenCalled()
    await press(tree, 'Done')
    expect(mockPopToTop).toHaveBeenCalledTimes(1)
  })

  test('opened with no code, reads nothing', async () => {
    mockParams = undefined
    const tree = await render()
    expect(sparkParseLnurlAuth).not.toHaveBeenCalled()
    expect(texts(tree)).toContain("Couldn't read this sign-in code.")
  })
})

// Should new params reach an open sign-in, the flow starts over for the new site: nothing of the first
// site's tap, handle or answer carries onto it.
test('new params start the flow over for the new site', async () => {
  const tree = await render()
  await press(tree, 'Sign in')
  expect(texts(tree)).toContain("You're signed in")
  mockParams = { destination: 'keyauth://other.site/a?tag=login&k1=11' }
  jest.mocked(sparkParseLnurlAuth).mockResolvedValueOnce(read({ handle: 'auth2', domain: 'other.site' }))
  await ReactTestRenderer.act(async () => tree.update(<LoginScreen />))
  await settle()
  expect(texts(tree)).toEqual(expect.arrayContaining(['other.site', 'wants you to sign in']))
  expect(texts(tree)).not.toContain("You're signed in")
  await press(tree, 'Sign in')
  expect(sparkLnurlAuth).toHaveBeenLastCalledWith('auth2')
  expect(texts(tree)).toContain("other.site confirmed it's you. Go back to the site to continue.")
})

test('a read the screen leaves untapped is forgotten', async () => {
  const tree = await render()
  await ReactTestRenderer.act(async () => tree.unmount())
  expect(sparkForgetLnurlAuth).toHaveBeenCalledWith('auth1')
})
