import { bech32m } from '@scure/base'

// Satsfaction's purchase page, opened from Buy on Android with a link the wallet signs itself
// (docs/satsfaction-widget.md). The page and its rules are Satsfaction's; the wallet's part is the one
// statement it signs, the link it opens and the address it puts there. The wallet never calls
// Satsfaction's API, never reads an order and never sees a document or a payment, so nothing here sends
// or stores anything.
//
// The statement proves that whoever opened the page controls the address in it: Satsfaction checks the
// signature against the identity key the Spark address carries. The SDK signs SHA-256 of the UTF-8
// bytes once, compact `r || s` in hex, with the identity key, measured on SDK 0.29.0 with a test wallet
// on the Node build and on this app's React Native binding in an Android build (02/12/2026).

export const WIDGET_ORIGIN = 'https://compra.satsfaction.app/'

// The prefix is Satsfaction's, the same for every wallet, so it carries no partner's name.
export const WIDGET_PREFIX = 'satsfaction-widget:'

// Satsfaction's support, which the line before leaving names, since the purchase is Satsfaction's.
export const SATSFACTION_SUPPORT = 'suporte@satsfaction.app'

// The only way back the page offers a wallet partner is the partner's configured return, never one
// from the link. The app registers it as an App Link on www (never the apex, which is the LNURL
// server's): fixed, with no parameter, so the page learns nothing by it and the app reads nothing in it.
export const WIDGET_RETURN_URL = 'https://www.usevoltz.app/open'

export type WidgetAsset = 'btc' | 'usdb' | 'depix'
// The page speaks these two; any other app language leaves the choice to the phone's.
export type WidgetLang = 'pt-BR' | 'en'

export type WidgetStatement = {
  partnerId: string
  // Absent, the page offers what Satsfaction sells right now, which the app cannot know without asking.
  asset?: WidgetAsset
  to: string
  ts: number
}

export const PARTNER_ID = /^[A-Za-z0-9_-]{1,64}$/
// bech32's data charset after the mainnet Spark prefix; the address the SDK hands out is lowercase.
const SPARK_ADDRESS = /^spark1[02-9ac-hj-np-z]{8,200}$/
const UNIX_SECONDS = /^[1-9][0-9]{0,11}$/
const TEMPLATE =
  /^satsfaction-widget:v1:[A-Za-z0-9_-]{1,64}:(?:btc|usdb|depix|\*):spark:spark1[02-9ac-hj-np-z]{8,200}:[1-9][0-9]{0,11}$/

// The whole statement, in the template's one shape: version, partner, asset or `*`, network, address
// in lowercase, seconds. Every part is checked against its own alphabet first, so a value carrying a
// `:` or a `&` cannot move another field.
export function widgetStatement({ partnerId, asset, to, ts }: WidgetStatement): string {
  const address = to.toLowerCase()
  if (!PARTNER_ID.test(partnerId)) {
    throw new Error('widget partner id out of shape')
  }
  if (asset !== undefined && asset !== 'btc' && asset !== 'usdb' && asset !== 'depix') {
    throw new Error('widget asset out of shape')
  }
  if (!SPARK_ADDRESS.test(address)) {
    throw new Error('widget address out of shape')
  }
  if (!Number.isSafeInteger(ts) || !UNIX_SECONDS.test(String(ts))) {
    throw new Error('widget time out of shape')
  }
  return `${WIDGET_PREFIX}v1:${partnerId}:${asset ?? '*'}:spark:${address}:${ts}`
}

// The one statement under Satsfaction's prefix the wallet signs. Anything else that starts with the
// prefix is refused before the SDK is asked, so no page or caller can get the wallet's key over a
// variant the exchange might read differently (an amount, a second address, another network).
export function isWidgetStatement(message: string): boolean {
  return TEMPLATE.test(message)
}

export function startsAsWidgetStatement(message: string): boolean {
  return message.startsWith(WIDGET_PREFIX)
}

// The page's language, from the app's: Portuguese of any country reads the Brazilian page, English
// the English one, and any other language passes nothing, so the page follows the phone.
export function widgetLang(appLanguage: string): WidgetLang | undefined {
  const code = appLanguage.toLowerCase()
  if (code === 'pt' || code.startsWith('pt-')) {
    return 'pt-BR'
  }
  if (code === 'en' || code.startsWith('en-')) {
    return 'en'
  }
  return undefined
}

// The key a plain mainnet Spark address carries, in hex: field 1 of its payload, the 33-byte
// compressed key, as batch.ts reads it. Satsfaction checks the signature against this key, so the
// wallet checks the key the SDK signed with against it too. Anything else, an invoice included,
// carries no key here.
export function sparkAddressKey(address: string): string {
  const decoded = bech32m.decode(address.toLowerCase() as `${string}1${string}`, false)
  const bytes = bech32m.fromWords(decoded.words)
  if (
    decoded.prefix !== 'spark' ||
    bytes.length !== 35 ||
    bytes[0] !== 0x0a ||
    bytes[1] !== 33 ||
    (bytes[2] !== 0x02 && bytes[2] !== 0x03)
  ) {
    throw new Error('not a plain Spark address')
  }
  return Array.from(bytes.slice(2), b => b.toString(16).padStart(2, '0')).join('')
}

// The link, everything in the fragment so no server on the way reads the address: the keys in the
// order Satsfaction reads them, each once, `lang` unsigned (it changes neither destination nor value)
// and the signature last. widgetStatement checks every signed value against its alphabet, so none
// needs escaping.
export function widgetLink(statement: WidgetStatement, signature: string, lang?: WidgetLang): string {
  widgetStatement(statement)
  if (!/^[0-9a-f]{128}$/.test(signature)) {
    throw new Error('widget signature out of shape')
  }
  if (lang !== undefined && lang !== 'pt-BR' && lang !== 'en') {
    throw new Error('widget language out of shape')
  }
  const parts = [
    'v=1',
    `p=${statement.partnerId}`,
    ...(statement.asset ? [`a=${statement.asset}`] : []),
    'n=spark',
    `to=${statement.to.toLowerCase()}`,
    `ts=${statement.ts}`,
    ...(lang ? [`lang=${lang}`] : []),
    `sig=${signature}`,
  ]
  return `${WIDGET_ORIGIN}#${parts.join('&')}`
}
