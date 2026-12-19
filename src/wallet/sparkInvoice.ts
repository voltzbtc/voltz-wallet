import { bech32m } from '@scure/base'

/**
 * Whether a Spark invoice names the amount it asks for, read from the string alone.
 *
 * The SDK hands a payment's invoice as its raw string and its memo, never the amount, and a conversion's
 * delivery pays an invoice the SDK makes with neither. The payload is a protobuf SparkAddress
 * (spark.proto): field 2 holds the invoice's fields, and there field 3 is a token payment, whose field 2
 * is the amount's bytes, and field 4 a sats payment, whose field 1 is the amount.
 */
const INVOICE_FIELDS = 2
const TOKENS_PAYMENT = 3
const SATS_PAYMENT = 4
const TOKENS_AMOUNT = 2
const SATS_AMOUNT = 1

const VARINT = 0
const BYTES = 2

type Fields = Map<number, bigint | Uint8Array>

// One level of a protobuf message. Only the two wire types an invoice uses are read, and any other
// throws, since its length is not known.
function fieldsOf(bytes: Uint8Array): Fields {
  const fields: Fields = new Map()
  let at = 0
  const varint = (): bigint => {
    let value = 0n
    for (let place = 1n; ; place *= 128n) {
      const byte = bytes[at++]
      if (byte === undefined) {
        throw new Error('truncated invoice')
      }
      value += BigInt(byte % 128) * place
      if (byte < 128) {
        return value
      }
    }
  }
  while (at < bytes.length) {
    const key = Number(varint())
    const field = Math.floor(key / 8)
    if (key % 8 === VARINT) {
      fields.set(field, varint())
    } else if (key % 8 === BYTES) {
      const end = Number(varint()) + at
      if (end > bytes.length) {
        throw new Error('truncated invoice')
      }
      fields.set(field, bytes.subarray(at, end))
      at = end
    } else {
      throw new Error('unknown wire type in invoice')
    }
  }
  return fields
}

/** False as well for what cannot be read, so a caller only acts on an amount that is there. */
export function sparkInvoiceNamesAmount(invoice: string): boolean {
  try {
    const { words } = bech32m.decode(invoice.toLowerCase() as `${string}1${string}`, false)
    const payment = (fields: Fields, field: number): Fields | undefined => {
      const inner = fields.get(field)
      return inner instanceof Uint8Array ? fieldsOf(inner) : undefined
    }
    const asked = payment(fieldsOf(bech32m.fromWords(words)), INVOICE_FIELDS)
    if (!asked) {
      return false
    }
    const sats = payment(asked, SATS_PAYMENT)?.get(SATS_AMOUNT)
    const tokens = payment(asked, TOKENS_PAYMENT)?.get(TOKENS_AMOUNT)
    return (typeof sats === 'bigint' && sats > 0n) || (tokens instanceof Uint8Array && tokens.some(byte => byte > 0))
  } catch {
    return false
  }
}
