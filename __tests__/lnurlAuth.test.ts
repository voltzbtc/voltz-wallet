import { bech32 } from '@scure/base'
import { authActionOf, hasPunycodeLabel, isLnurlAuthText } from '../src/wallet/lnurlAuth'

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
