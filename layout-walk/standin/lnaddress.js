// The payment link row shows only for a name on the shared domain, and a name there can be someone's. The
// walk's invented name is on a reserved domain, so its link is written here in the same shape.
import { payLinkFor as realPayLinkFor } from '../../src/wallet/lnaddress'
import { DOMAIN } from './figures'

export * from '../../src/wallet/lnaddress'

export function payLinkFor(address) {
  const [user, domain] = address.split('@')
  return domain === DOMAIN ? `https://www.${DOMAIN}/@${user}` : realPayLinkFor(address)
}
