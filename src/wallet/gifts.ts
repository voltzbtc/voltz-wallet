import { Platform } from 'react-native'

// Bitrefill's own storefront, opened in the browser. The page sells the gift card or the top-up and
// shows the order's Lightning invoice, which reaches the wallet through the lightning: link the app
// already takes to Send's review, so nothing is paid without that review. The URL carries no query and
// no fragment: a referral, an affiliate code or a utm_ tag would earn Voltz a commission on a purchase
// it does not sell, and what the app earns has a fixed price (docs/principles.md, rule 3).
export const GIFTS_URL = 'https://www.bitrefill.com/'

// Where a refund is asked for. Bitrefill cannot pay a Lightning order back (docs.bitrefill.com/docs/refunds).
export const GIFTS_SUPPORT = 'support@bitrefill.com'

// Android only. The App Store lets an app sell a digital gift card only through in-app purchase
// (guideline 3.1.1), and the iOS build already leaves Buy out for the same family of rules.
export function giftsOffered(): boolean {
  return Platform.OS === 'android'
}
