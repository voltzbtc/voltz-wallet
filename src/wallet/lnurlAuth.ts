import { bech32 } from '@scure/base'
import { paymentInput } from './paymentInput'

// LNURL-auth (LUD-04): what the sign-in screen says about a site's request, and the local test that
// takes a sign-in code to that screen. The key, the signature and the call to the site stay in the SDK,
// reached through spark.ts.

export type LnurlAuthAction = 'register' | 'login' | 'link' | 'auth'

const ACTIONS: readonly LnurlAuthAction[] = ['register', 'login', 'link', 'auth']

// The SDK refuses any other action at parse (validate_request in lnurl/auth.rs), and LUD-04 reads a
// request without one as a sign-in.
export function authActionOf(action: string | undefined): LnurlAuthAction {
  return ACTIONS.find(known => known === action) ?? 'login'
}

// A label in another script travels as `xn--` and can draw like a familiar name, so the screen warns
// before the person compares it with the address bar.
export function hasPunycodeLabel(domain: string): boolean {
  return domain.split('.').some(label => label.toLowerCase().startsWith('xn--'))
}

// The least time between the tap and "signed in". A site updates its page a moment after it answers,
// and Phoenix waits 1.6 s for the same reason, so the browser shows the person signed in by then.
export const SIGNED_IN_SETTLE_MS = 1600

// LUD-17's scheme, with or without the slashes, as the SDK's parser takes both.
const KEYAUTH_SCHEME = /^keyauth:/i

// LUD-04 marks a sign-in by this pair in the URL's query, and the SDK reads such a URL as one without
// asking the site anything (resolve_lnurl in input/parser/mod.rs).
function asksLogin(url: string): boolean {
  const start = url.indexOf('?')
  if (start < 0) {
    return false
  }
  const query = url.slice(start + 1).split('#')[0]
  return query.split('&').includes('tag=login')
}

// The URL a bech32 LNURL carries, or null for text that is not one. Hermes has no TextDecoder to rely
// on, so the bytes go through decodeURIComponent, which also refuses bytes that are not UTF-8.
function lnurlUrl(text: string): string | null {
  if (!/^lnurl1/i.test(text)) {
    return null
  }
  try {
    const { prefix, words } = bech32.decode(text.toLowerCase(), false)
    if (prefix !== 'lnurl') {
      return null
    }
    const bytes = bech32.fromWords(words)
    return decodeURIComponent(Array.from(bytes, b => `%${b.toString(16).padStart(2, '0')}`).join(''))
  } catch {
    return null
  }
}

// Whether text a person scanned, pasted or opened is a site's sign-in code, read on the device. It
// lets a link and the Send field take a sign-in to its own screen before Send's checks, which are
// about funds. The sign-in screen still asks the SDK, which has the last word.
export function isLnurlAuthText(text: string): boolean {
  const input = paymentInput(text)
  if (KEYAUTH_SCHEME.test(input)) {
    return asksLogin(input)
  }
  const url = lnurlUrl(input)
  return url !== null && asksLogin(url)
}

// One route per code, so a second sign-in link opens its own screen instead of handing new params to
// one that already signed, or is signing, another site.
// The shape React Navigation's getId is called with.
export function loginRouteId({ params }: { params?: { destination?: string } }): string | undefined {
  return params?.destination
}
