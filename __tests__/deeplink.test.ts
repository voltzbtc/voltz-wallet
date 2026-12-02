import {
  holdDeeplinks,
  parseLightningDeeplink,
  releaseDeeplinksAfterUnlock,
  routeLightningUrl,
  setDeeplinkHandler,
  settleDeeplinkHold,
} from '../src/wallet/deeplink'

describe('parseLightningDeeplink', () => {
  it('returns the raw URI for a lightning: deep link', () => {
    expect(parseLightningDeeplink('lightning:lnbc1pexampleinvoice')).toBe('lightning:lnbc1pexampleinvoice')
  })

  it('matches the scheme case-insensitively', () => {
    expect(parseLightningDeeplink('LIGHTNING:LNBC1PABC')).toBe('LIGHTNING:LNBC1PABC')
  })

  it('trims surrounding whitespace', () => {
    expect(parseLightningDeeplink('  lightning:lnurl1abc \n')).toBe('lightning:lnurl1abc')
  })

  it('does not strip the scheme (the Send parser accepts the prefix, like Scan/NFC)', () => {
    expect(parseLightningDeeplink('lightning:lnbc1')).toContain('lightning:')
  })

  it("takes a site's keyauth: sign-in link, with or without slashes", () => {
    expect(parseLightningDeeplink('keyauth://example.com/auth?tag=login&k1=ab')).toBe(
      'keyauth://example.com/auth?tag=login&k1=ab',
    )
    expect(parseLightningDeeplink('KEYAUTH:example.com/auth?tag=login')).toBe('KEYAUTH:example.com/auth?tag=login')
  })

  it('rejects other schemes and non-URIs', () => {
    expect(parseLightningDeeplink('keyauthx:example.com')).toBeNull()
    expect(parseLightningDeeplink('lnurlw://example.com/w')).toBeNull()
    expect(parseLightningDeeplink('bitcoin:bc1qxyz')).toBeNull()
    expect(parseLightningDeeplink('https://example.com')).toBeNull()
    expect(parseLightningDeeplink('lightningfoo:bar')).toBeNull()
    expect(parseLightningDeeplink('lnbc1nopfx')).toBeNull()
    expect(parseLightningDeeplink('')).toBeNull()
  })
})

describe('deeplink router (stash + replay)', () => {
  // Registering a no-op handler flushes any stashed URL that would otherwise leak into the next test.
  afterEach(() => {
    setDeeplinkHandler(() => undefined)
    setDeeplinkHandler(null)
  })

  it('routes to a registered handler', () => {
    const seen: string[] = []
    setDeeplinkHandler(d => seen.push(d))
    routeLightningUrl('lightning:lnbc1')
    routeLightningUrl('bitcoin:ignored')
    expect(seen).toEqual(['lightning:lnbc1'])
  })

  it('stashes a URL that arrives with no handler, and replays it on registration', () => {
    const seen: string[] = []
    routeLightningUrl('lightning:lnbc-while-locked') // no handler yet (app locked)
    expect(seen).toEqual([])
    setDeeplinkHandler(d => seen.push(d)) // navigator becomes ready
    expect(seen).toEqual(['lightning:lnbc-while-locked'])
  })

  it('only replays the latest stashed URL once', () => {
    const seen: string[] = []
    routeLightningUrl('lightning:first')
    routeLightningUrl('lightning:second')
    setDeeplinkHandler(d => seen.push(d))
    setDeeplinkHandler(d => seen.push(d)) // a second registration must not re-fire
    expect(seen).toEqual(['lightning:second'])
  })
})

describe('the hold over a return', () => {
  afterEach(() => {
    settleDeeplinkHold(false)
    setDeeplinkHandler(() => undefined)
    setDeeplinkHandler(null)
  })

  it('keeps a link from the leave to the decision, and lets it through when the return does not lock', () => {
    const seen: string[] = []
    setDeeplinkHandler(d => seen.push(d))
    holdDeeplinks()
    routeLightningUrl('lightning:lnbc1held')
    expect(seen).toEqual([])
    settleDeeplinkHold(false)
    expect(seen).toEqual(['lightning:lnbc1held'])
  })

  // What reached the navigator before the decision was a PIN drawn before the leave.
  it('is not cut short by an unlock while the decision is still to come', () => {
    const seen: string[] = []
    holdDeeplinks()
    routeLightningUrl('lightning:lnbc1early')
    setDeeplinkHandler(d => seen.push(d))
    releaseDeeplinksAfterUnlock()
    expect(seen).toEqual([])
  })

  it('keeps a link through a lock the decision drew, until the unlock, and hands it over once', () => {
    const seen: string[] = []
    setDeeplinkHandler(d => seen.push(d))
    holdDeeplinks()
    routeLightningUrl('lightning:lnbc1locked')
    settleDeeplinkHold(true)
    setDeeplinkHandler(d => seen.push(d))
    expect(seen).toEqual([])
    releaseDeeplinksAfterUnlock()
    releaseDeeplinksAfterUnlock()
    expect(seen).toEqual(['lightning:lnbc1locked'])
  })
})
