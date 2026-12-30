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

const BOLT11 = /^ln(?:bc|tb)[a-z0-9]+$/i
const PREIMAGE = /^[0-9a-f]{64}$/i

// Null for what the page cannot read: any code that is not a BOLT11 invoice, and a proof that is not 32 bytes
// in hexadecimal. Whether the proof is the invoice's is the caller's to know (preimageProves in receipt.ts).
export function receiptLink(invoice: string, preimage: string, language: string): string | null {
  if (!BOLT11.test(invoice) || !PREIMAGE.test(preimage)) {
    return null
  }
  return `${siteRoot(language)}${PAGE}#${FORMAT}.${invoice.toUpperCase()}.${preimage.toUpperCase()}`
}
