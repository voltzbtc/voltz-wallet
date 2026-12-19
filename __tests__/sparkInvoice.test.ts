import { bech32m } from '@scure/base'
import { sparkInvoiceNamesAmount } from '../src/wallet/sparkInvoice'

// The two invoices the SDK's own tests parse, for 1000 sats and for 1000 base units of a token
// (crates/spark/src/address/mod.rs and token/operations/invoice.rs, 0.32.0).
export const SATS_INVOICE =
  'sparkrt1pgss8cf4gru7ece2ryn8ym3vm3yz8leeend2589m7svq2mgv0xncfyx8zf8ssqgjzqqe5pmwfwyh9u4u6wgrepzk7j6j5prdv4kk7v3pqdur4y4c5nlcyr7lksm4mhrhdzakas9yt8gz4levtnfe49sgkqknywstpzxd8hk8qcgvp7x22q3qxz8gqudyp7rmuglc2axjqnlzz7d047gndmxff6ud02fvdgasdsq2en2aah6g52rq4qq7peler4s4d85s7prhm6sqzqj7gvc9nlzucy4yfh206fyqpk9zez'
export const TOKEN_INVOICE =
  'sparkrt1pgss8cf4gru7ece2ryn8ym3vm3yz8leeend2589m7svq2mgv0xncfyx8zfeqsqgjzqqe5pmtue38y3avl89vac53nkzj5prdv4kk7v3pqdur4y4c5nlcyr7lksm4mhrhdzakas9yt8gz4levtnfe49sgkqknywstprharhk8qcgvpz8vtudzvz3q5xy2yxnpacs2yl00fnajxylsljq9y0uesr6qylyxq2lxnum8r63pyqsraqdyp57uf363avdlv59eqjfdszpwc2y3zfpww2cevcx92zw40qxf5fedvrlmnrmsg7pa3egggtw03kd0rz73lvgl5u3c02krhhcwc3haec4q2e582x'

const KEY = [0x0a, 33, 0x02, ...Array(32).fill(7)]
const VERSION_AND_ID = [0x08, 1, 0x12, 16, ...Array(16).fill(9)]
const invoiceOf = (fields: number[]) =>
  bech32m.encode('spark', bech32m.toWords(Uint8Array.from([...KEY, 0x12, fields.length, ...fields])), false)

// What the SDK makes for a conversion's delivery: no memo, no amount, and the token's id for a token.
const DELIVERY_SATS = invoiceOf([...VERSION_AND_ID, 0x22, 0])
const DELIVERY_TOKEN = invoiceOf([...VERSION_AND_ID, 0x1a, 34, 0x0a, 32, ...Array(32).fill(5)])

test.each([
  ['sats', SATS_INVOICE],
  ['a token', TOKEN_INVOICE],
  ['an upper case QR', SATS_INVOICE.toUpperCase()],
])('an invoice for an amount of %s names it', (_, invoice) => {
  expect(sparkInvoiceNamesAmount(invoice)).toBe(true)
})

test.each([
  ['a delivery in sats', DELIVERY_SATS],
  ['a delivery in a token', DELIVERY_TOKEN],
  ['an amount of zero', invoiceOf([...VERSION_AND_ID, 0x22, 2, 0x08, 0])],
  ['a token amount of zero bytes', invoiceOf([...VERSION_AND_ID, 0x1a, 3, 0x12, 1, 0])],
  ['a plain address', bech32m.encode('spark', bech32m.toWords(Uint8Array.from(KEY)), false)],
  ['no payment type', invoiceOf(VERSION_AND_ID)],
  ['a length past its end', invoiceOf([...VERSION_AND_ID, 0x22, 9, 0x08])],
  ['a wire type an invoice has not', invoiceOf([...VERSION_AND_ID, 0x25, 1, 2, 3, 4])],
  ['text that is no invoice', 'spark1invoice'],
  ['nothing', ''],
])('%s names no amount', (_, invoice) => {
  expect(sparkInvoiceNamesAmount(invoice)).toBe(false)
})
