// No request leaves the device. The price chart gets an invented series in Kraken's shape, the gateway says
// the wallet holds no domain, without which Share stays disabled on the address screen, or the one a screen asks
// for, and anything else is answered 503, which the screens read as a service that did not answer.
import { BOUGHT, DOMAIN, LN_NAME, OWN_DOMAIN, OWED } from './figures'
import { walk } from './walk'

const DAY = 24 * 3600

function candles(interval) {
  const step = interval * 60
  const now = Math.floor(Date.now() / 1000)
  return Array.from({ length: 720 }, (_, i) => {
    const close = 48000 + 2100 * Math.sin(i / 21) + 420 * Math.sin(i / 3.7) + i * 1.21
    const text = close.toFixed(1)
    return [now - (719 - i) * step, text, text, text, text, text, '21', 21]
  })
}

const json = (body, status) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// React Native puts its fetch, Headers and Response in place together, the first time one is read, and leaves all
// of them out when a fetch is already there. Read once before it is replaced, or no Response exists to answer with
// and every answer below reads as no connection.
if (typeof globalThis.fetch !== 'function' || typeof globalThis.Response !== 'function') {
  throw new Error('walk stand-in: no fetch to stand in for')
}

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input)
  if (url.startsWith('https://api.kraken.com/')) {
    const interval = Number(/interval=(\d+)/.exec(url)?.[1] ?? 60)
    return json({ error: [], result: { XXBTZUSD: candles(interval), last: 0 } }, 200)
  }
  const serverNow = Math.floor(Date.now() / 1000)
  const own = walk.screen?.domain === 'ending'
  if (url === `https://${DOMAIN}/api/domain/state`) {
    const held = { host: OWN_DOMAIN, role: 'owner', kind: 'customer', expiresAt: serverNow + 21 * DAY, frozenAt: null, transferSeq: 0 }
    // Asked about one domain it answers for that one, and asked by key alone it lists what the key holds.
    const { host } = JSON.parse(init?.body ?? '{}')
    if (host !== undefined) {
      return own && host === OWN_DOMAIN ? json({ ...held, serverNow }, 200) : json({}, 404)
    }
    return json({ domains: own ? [held] : [], serverNow }, 200)
  }
  // What a deletion would take and what would stay. The walk presses nothing there, so none is asked for.
  if (own && url === `https://${DOMAIN}/api/wallet/delete`) {
    return json({
      status: 'none', names: [{ name: LN_NAME, domain: DOMAIN }],
      recentPurchases: [{ ...BOUGHT, at: serverNow - 344 * DAY }], ownDomains: [{ host: OWN_DOMAIN, guests: 1 }], blockers: [], stays: [],
      owed: [{ ...OWED, at: serverNow - 21 * DAY }],
    }, 200)
  }
  return json({}, 503)
}
