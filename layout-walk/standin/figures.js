// Every figure and name the walk shows. All invented, with amounts around 21, one frozen rate table and
// names under example.com, which is reserved. The invoice is the example BOLT11 publishes, and the
// on-chain address the one BIP-173 publishes.
import { DEPIX, USDB } from '../../src/wallet/tokens'

export const DOMAIN = 'example.com'
export const LN_NAME = 'twentyone'
export const INVOICE =
  'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vg'
export const BITCOIN_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
export const SPARK_ADDRESS = `spark1p${'2l'.repeat(38)}walk`
export const PUBKEY = `02${'21'.repeat(32)}`
export const HASH = '0001020304050607080900010203040506070809000102030405060708090102'

export const RATES = {
  USD: 48628.89, EUR: 41512.36, GBP: 35718.21, BRL: 263841.52, ILS: 155612.45, SAR: 182358.34, JPY: 7421021.21, CHF: 38617.94,
}
export const BALANCE_SATS = 2_100_021n

const LONG_TOKEN = {
  identifier: `btkn1${'q2w'.repeat(18)}walk`,
  ticker: 'TWENTY1',
  name: 'Twenty One Community Token',
  decimals: 2,
}

export const metadataOf = token => ({
  identifier: token.identifier,
  issuerPublicKey: PUBKEY,
  name: token.name,
  ticker: token.ticker,
  decimals: token.decimals,
  maxSupply: 0n,
  isFreezable: false,
  extraMetadata: undefined,
})

export const TOKENS = [
  { token: USDB, balance: 210_210_000n },
  { token: DEPIX, balance: 21_000_000_000n },
  { token: LONG_TOKEN, balance: 2_100_021n },
]
export { DEPIX, USDB }

export const CONTACTS = [
  ['Alice Moreau', 'alice'],
  ['Bakery on the corner', 'bakery'],
  ['Bruno Castellani', 'bruno'],
  ['Chidi', 'chidi'],
  ['Daniela Fernandes de Albuquerque', 'daniela'],
  ['Emre Yildiz', 'emre'],
  ['Farah', 'farah'],
  ['Greta Lindqvist', 'greta'],
  ['Hiroshi Tanaka', 'hiroshi'],
  ['Ines', 'ines'],
  ['Jonas', 'jonas'],
  ['Kwame Mensah', 'kwame'],
].map(([name, user], i) => ({
  id: `walk-contact-${i + 1}`,
  name,
  paymentIdentifier: `${user}@${DOMAIN}`,
  createdAt: 1_780_000_000n + BigInt(i),
  updatedAt: 1_780_000_000n + BigInt(i),
}))

/** The charge the counter shows, 21 dollars at the frozen rate. */
export const CHARGE = { typed: '21.00', currency: 'USD', rate: RATES.USD, sats: Math.round((21 / RATES.USD) * 1e8) }

/** The same charge in the currency a screen asks for. */
export function chargeOf(screen) {
  const currency = screen.currency ?? CHARGE.currency
  const rate = RATES[currency]
  const typed = screen.typed ?? CHARGE.typed
  return { typed, currency, rate, sats: Math.round((Number(typed) / rate) * 1e8) }
}
