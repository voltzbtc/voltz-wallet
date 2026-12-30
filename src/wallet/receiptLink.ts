import { LANGUAGES } from '../i18n/languages'
import { siteRoot } from '../i18n/legalLinks'

// The link of a receipt's QR and text, to the site's page that checks a Lightning payment's proof against
// its invoice:
//
//   https://www.usevoltz.app[/<language>]/r#1.<INVOICE>.<PROOF>
//
// The page reads both from the link and asks nobody, so a printed receipt checks for as long as the page is
// up. `1` is the format, which a paper keeps for good, so another form takes another number.
//
// - The invoice and the proof stand after the `#` alone, which a browser sends to no server. In the path or
//   the query they would reach the site's host.
// - Both go in capitals, as BOLT 11 and hexadecimal allow. A QR packs capitals, digits and the dot closer than
//   small letters, and an invoice with its proof takes 65 modules a side in place of 77.
// - The host and the path stay in small letters, since a path tells one case from the other and some cameras
//   do not open `HTTPS://`.
const FORMAT = '1'
const PAGE = '/r'

// A BOLT 11 invoice: its network, an amount or none, the separator and bech32 data, which has no 1, b, i or o.
export const BOLT11 = /^ln(?:bc|bcrt|tb|tbs)(?:\d+[munp]?)?1[02-9ac-hj-np-z]+$/i
const PREIMAGE = /^[0-9a-f]{64}$/i

// Null for what the page cannot read: any code that is not a BOLT11 invoice, and a proof that is not 32 bytes
// in hexadecimal. Whether the proof is the invoice's is the caller's to know (preimageProves in receipt.ts).
export function receiptLink(invoice: string, preimage: string, language: string): string | null {
  if (!BOLT11.test(invoice) || !PREIMAGE.test(preimage)) {
    return null
  }
  return `${siteRoot(language)}${PAGE}#${FORMAT}.${invoice.toUpperCase()}.${preimage.toUpperCase()}`
}

export type ReceiptLinkRead =
  | { kind: 'receipt'; invoice: string; preimage: string }
  | { kind: 'newer' }
  | { kind: 'damaged' }

const PAGES = new Set(LANGUAGES.map(({ code }) => `${siteRoot(code)}${PAGE}`))

// A receipt's link read back, its invoice and its proof in small letters. Null for a link to any other page.
// What stands before the `#` is matched whole against the pages receiptLink writes, in either case and with or
// without a last slash, so another scheme, a host that looks like the site's, a user, a port or a query is
// another page.
export function readReceiptLink(link: string): ReceiptLinkRead | null {
  const [page, ...after] = link.toLowerCase().split('#')
  if (!PAGES.has(page.replace(/\/$/, ''))) {
    return null
  }
  const [format, invoice, preimage, ...more] = after.join('#').split('.')
  if (!/^\d+$/.test(format) || invoice === undefined) {
    return { kind: 'damaged' }
  }
  if (format !== FORMAT) {
    return { kind: 'newer' }
  }
  if (more.length > 0 || preimage === undefined || !BOLT11.test(invoice) || !PREIMAGE.test(preimage)) {
    return { kind: 'damaged' }
  }
  return { kind: 'receipt', invoice, preimage }
}
