import { bech32 } from '@scure/base'
import { CommonActions, StackRouter } from '@react-navigation/routers'
import fs from 'fs'
import path from 'path'
import {
  SIGNED_IN_SETTLE_MS,
  authActionOf,
  hasPunycodeLabel,
  isLnurlAuthText,
  loginRouteId,
} from '../src/wallet/lnurlAuth'

const K1 = 'e2af6254a8df433264fa23f67eb8188635d15ce883e8fc020989d5f82ae6f11e'

function lnurlOf(url: string, upper = false): string {
  const encoded = bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(url)), false)
  return upper ? encoded.toUpperCase() : encoded
}

describe('authActionOf', () => {
  test.each(['register', 'login', 'link', 'auth'] as const)('keeps the action %s', action => {
    expect(authActionOf(action)).toBe(action)
  })

  // LUD-04 reads a request with no action as a sign-in.
  test('reads no action as a sign-in', () => {
    expect(authActionOf(undefined)).toBe('login')
  })

  // The SDK refuses these at parse; the screen never draws a verb nobody defined.
  test.each(['', 'LOGIN', 'pay', 'login '])('reads the unknown action %p as a sign-in', action => {
    expect(authActionOf(action)).toBe('login')
  })
})

describe('hasPunycodeLabel', () => {
  test.each(['xn--stcker-news-g2a.com', 'login.xn--80ak6aa92e.com', 'XN--80AK6AA92E.COM', 'a.b.xn--p1ai'])(
    'warns for %s',
    domain => {
      expect(hasPunycodeLabel(domain)).toBe(true)
    },
  )

  // Only a label that begins with the prefix is an encoded name; the letters elsewhere are not.
  test.each(['stacker.news', 'axn--b.com', 'xn-.com', 'my-xn--site.com', ''])('does not warn for %p', domain => {
    expect(hasPunycodeLabel(domain)).toBe(false)
  })
})

describe('isLnurlAuthText', () => {
  const login = `https://stacker.news/api/lnauth?tag=login&k1=${K1}`

  test.each([
    ['a bech32 LNURL', lnurlOf(login)],
    ['an upper-case LNURL, as QR codes carry it', lnurlOf(login, true)],
    ['an LNURL behind lightning:', `lightning:${lnurlOf(login)}`],
    ['an LNURL behind LIGHTNING:', `LIGHTNING:${lnurlOf(login, true)}`],
    ['a keyauth:// link', `keyauth://stacker.news/api/lnauth?tag=login&k1=${K1}`],
    ['a keyauth: link without slashes', `keyauth:stacker.news/api/lnauth?tag=login&k1=${K1}`],
    ['a link with the action first', `keyauth://site.com/a?action=register&tag=login&k1=${K1}`],
    ['text with spaces around it', `  ${lnurlOf(login)}\n`],
  ])('takes %s', (_name, text) => {
    expect(isLnurlAuthText(text)).toBe(true)
  })

  test.each([
    ['an LNURL-pay', lnurlOf('https://site.com/lnurlp/alice')],
    ['an LNURL-withdraw', lnurlOf(`https://site.com/w?tag=withdrawRequest&k1=${K1}`)],
    ['a tag inside another value', lnurlOf(`https://site.com/a?next=tag=login&k1=${K1}`)],
    ['a tag in the fragment', lnurlOf(`https://site.com/a?k1=${K1}#tag=login`)],
    ['a tag in the path', lnurlOf('https://site.com/tag=login')],
    ['another tag that starts the same', lnurlOf(`https://site.com/a?tag=loginx&k1=${K1}`)],
    ['the tag in other case', lnurlOf(`https://site.com/a?TAG=LOGIN&k1=${K1}`)],
    ['a keyauth link with no tag', 'keyauth://site.com/a?k1=00'],
    ['a plain https sign-in URL, which the SDK does not read as an LNURL', login],
    ['an LNURL with a broken checksum', `${lnurlOf(login).slice(0, -1)}q`],
    ['text that only starts like an LNURL', 'lnurl1'],
    ['another bech32 prefix', bech32.encode('lnbc', bech32.toWords(new TextEncoder().encode(login)), false)],
    ['an invoice', 'lnbc10n1pexample'],
    ['a lightning address', 'alice@stacker.news'],
    ['empty text', ''],
  ])('refuses %s', (_name, text) => {
    expect(isLnurlAuthText(text)).toBe(false)
  })

  // Bytes that are not UTF-8 are not a URL the SDK would read.
  test('refuses an LNURL whose bytes are not UTF-8', () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('https://a.com/?tag=login&k1=00'), 0xff])
    expect(isLnurlAuthText(bech32.encode('lnurl', bech32.toWords(bytes), false))).toBe(false)
  })
})

// The real router with the id RootNavigator gives the route: a second code opens a screen of its own
// over the first, which keeps its own answer, and the same code again goes back to its screen.
describe('one sign-in screen per code', () => {
  const routeNames = ['Main', 'Login']
  const options = { routeNames, routeParamList: {}, routeGetIdList: { Login: loginRouteId } }
  const open = (destination: string) => ({
    stale: false as const,
    type: 'stack' as const,
    key: 'root',
    index: 1,
    routeNames,
    preloadedRoutes: [],
    routes: [
      { key: 'Main-key', name: 'Main', params: undefined },
      { key: 'Login-a', name: 'Login', params: { destination } },
    ],
  })
  function navigate(destination: string) {
    const next = StackRouter({}).getStateForAction(
      open('keyauth://a.com/x?tag=login&k1=00'),
      CommonActions.navigate('Login', { destination }),
      options,
    )
    if (!next || next.stale) {
      throw new Error('router refused')
    }
    return next.routes.map(route => [route.name, (route.params as { destination?: string } | undefined)?.destination])
  }

  test("another site's code opens a new screen and leaves the first as it was", () => {
    expect(navigate('keyauth://b.com/x?tag=login&k1=11')).toEqual([
      ['Main', undefined],
      ['Login', 'keyauth://a.com/x?tag=login&k1=00'],
      ['Login', 'keyauth://b.com/x?tag=login&k1=11'],
    ])
  })

  test('the same code goes back to its own screen', () => {
    expect(navigate('keyauth://a.com/x?tag=login&k1=00')).toEqual([
      ['Main', undefined],
      ['Login', 'keyauth://a.com/x?tag=login&k1=00'],
    ])
  })
})

// The navigator gives the route this id; without it a second code would reach the first one's screen.
test('the Login route takes its id from the code', () => {
  const navigator = fs.readFileSync(path.join(__dirname, '..', 'src/navigation/RootNavigator.tsx'), 'utf8')
  const login = navigator.slice(navigator.indexOf('name="Login"'))
  expect(login.slice(0, login.indexOf('/>'))).toContain('getId={loginRouteId}')
})

// Phoenix's 1.6 s, long enough for a site to update its page before the wallet says signed in.
test('signed in waits 1.6 s from the tap', () => {
  expect(SIGNED_IN_SETTLE_MS).toBe(1600)
})
