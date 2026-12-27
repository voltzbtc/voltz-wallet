// What a QR carries for `text`. A Lightning invoice and an LNURL go in capitals, as BOLT 11 and LUD-01 ask
// of a QR: a capital takes 5.5 bits there and a small letter 8, so the code comes out with fewer, larger
// squares and is read from further away. Bech32 reads the same in either case. Everything else is drawn as
// it is written, a Bitcoin link above all, since its base58 addresses tell one case from the other.
// Only the drawing takes this. What is copied, shared as text or kept stays as it came.
const LIGHTNING_BECH32 = /^ln(?:bc|tb|url)[a-z0-9]*1[a-z0-9]+$/

export function qrText(text: string): string {
  return LIGHTNING_BECH32.test(text) ? text.toUpperCase() : text
}
