// No request leaves the device. The price chart gets an invented series in Kraken's shape, the gateway says
// the wallet holds no domain, without which Share stays disabled on the address screen, and anything else is
// answered 503, which the screens read as a service that did not answer.
import { DOMAIN } from './figures'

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

globalThis.fetch = async input => {
  const url = String(input?.url ?? input)
  if (url.startsWith('https://api.kraken.com/')) {
    const interval = Number(/interval=(\d+)/.exec(url)?.[1] ?? 60)
    return json({ error: [], result: { XXBTZUSD: candles(interval), last: 0 } }, 200)
  }
  if (url === `https://${DOMAIN}/api/domain/state`) {
    return json({ domains: [], serverNow: Math.floor(Date.now() / 1000) }, 200)
  }
  return json({}, 503)
}
