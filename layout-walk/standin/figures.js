// Every figure and name the walk shows. All invented, with amounts around 21, one frozen rate table and
// names under example.com, which is reserved. The invoice is the one the tests carry with its proof, and the
// on-chain address the one BIP-173 publishes.
import { DEPIX, USDB } from '../../src/wallet/tokens'

export const DOMAIN = 'example.com'
// The address and the domain open with digits that stand apart from their first letter, which is what a
// right-to-left line takes apart when nothing holds them.
export const LN_NAME = '21'
// A domain of the wallet's own, with a year to renew that was bought once, and a charge for the name that Voltz
// has not confirmed.
export const OWN_DOMAIN = '21.example.com'
export const BOUGHT = { reference: 'walk-21-2100', kind: 'tier', subject: OWN_DOMAIN, rail: 'sats' }
export const OWED = { reference: 'walk-21-2121', kind: 'name', domain: DOMAIN, subject: LN_NAME, sats: 21_000, state: 'unchecked' }
export const INVOICE =
  'lnbc210u1p4ngg7ypp5l83s4jgaq2gjgnycqvn3szhv3xsc0vu9qds8ygumczltc0f4y53qsp5ztaz2vtwj3wchlnxv8td4n4xevm4ls4pqvwx674ctrwsae728u6qxqzjcnp4qfm69aaecvzz33phhcfsw7gvkx0u8gzler3aupah4jqqrnaxmmpegrzjq0259yy4cxgra45a9p4cv69t9cryjkhcpa552vsjf7uev69pz8hhe46jluqqq9gqqyqqqqqqqqqqqqqqjqcqzysdqg2ehkcar69qrsgqplvxdxh8jfllfkpqz8knv6wnkd56l4tyz6jfg0q74x7x492pfcjqq7walhyhzehzse2xjk63luqu4hnzmhgpv60rnc2zk28y49u3wmqq8s27dp'
export const HASH = 'f9e30ac91d0291244c980327180aec89a187b385036072239bc0bebc3d352522'
export const PREIMAGE = '4760eaff3a52136f1927f183d6a7fd2b04ad441bc79b8f185ccf5e12beea1c9c'
export const BITCOIN_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
export const SPARK_ADDRESS = `spark1p${'2l'.repeat(38)}walk`
export const PUBKEY = `02${'21'.repeat(32)}`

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
