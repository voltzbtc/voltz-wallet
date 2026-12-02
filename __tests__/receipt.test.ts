import i18n from '../src/i18n'
import { DEPIX, USDB } from '../src/wallet/tokens'
import type { HistoryItem } from '../src/wallet/payment'
import {
  fitRowValue,
  hasReceipt,
  preimageProves,
  receiptFor,
  receiptText,
  receiptTitle,
  SHORT_ID_LENGTH,
  textWidth,
  type Receipt,
} from '../src/wallet/receipt'

const t = i18n.t.bind(i18n)
const prefs = { locale: 'en-US', use24Hour: false }
const NB = ' '

// sha256 of PREIMAGE, computed apart with node:crypto.
const PREIMAGE = '21'.repeat(32)
const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
const TXID = '21e8c0a5'.padEnd(64, 'b')
const TRANSFER = '0c21d9e8-4f1a-4c4e-9b2a-6d21d21d21d2'
// 01/12/2026 21:21 UTC
const TS = Date.UTC(2026, 11, 1, 21, 21) / 1000

const base: HistoryItem = {
  id: 'p1',
  direction: 'sent',
  status: 'complete',
  amountSat: 21_000,
  feesSat: 21,
  timestamp: TS,
  method: 'lightning',
  asset: null,
}

const lightningSend: HistoryItem = {
  ...base,
  destination: 'seunome@usevoltz.app',
  lnAddress: 'seunome@usevoltz.app',
  invoice: 'lnbc210u1pexampleinvoice',
  paymentHash: HASH,
  preimage: PREIMAGE,
  description: 'rent for march',
  comment: 'thanks Alice',
}

const lightningReceive: HistoryItem = {
  ...base,
  direction: 'received',
  amountSat: 21_021,
  feesSat: 0,
  invoice: 'lnbc210u1pmyowninvoice',
  paymentHash: HASH,
  preimage: PREIMAGE,
  zap: { comment: 'gm' },
}

const onchainSend: HistoryItem = {
  ...base,
  method: 'bitcoin',
  feesSat: 210,
  txId: TXID,
  destination: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
}

const usdbSend: HistoryItem = {
  ...base,
  method: 'spark',
  amountSat: 21_000_000,
  feesSat: 0,
  asset: { assetId: USDB.identifier, ticker: 'USDB', amount: '21' },
  transferRef: TRANSFER,
}

const text = (r: Receipt | null) => (r ? receiptText(r, t) : '')
const rowKeys = (r: Receipt | null) => r?.rows.map(row => row.key)

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

describe('receiptFor eligibility (I1)', () => {
  it.each(['pending', 'failed'] as const)('refuses a %s payment', status => {
    expect(receiptFor({ ...lightningSend, status }, t, prefs)).toBeNull()
    expect(hasReceipt({ ...lightningSend, status })).toBe(false)
  })

  it('gives a completed payment one', () => {
    expect(hasReceipt(lightningSend)).toBe(true)
    expect(hasReceipt(lightningReceive)).toBe(true)
  })

  it('refuses a conversion between the wallet’s own assets and a leg a pool sent back', () => {
    expect(receiptFor({ ...usdbSend, direction: 'converted' }, t, prefs)).toBeNull()
    expect(receiptFor({ ...lightningReceive, poolRefund: true }, t, prefs)).toBeNull()
  })

  it('refuses a payment that crossed to or from another chain', () => {
    expect(receiptFor({ ...usdbSend, crossChainSend: { chain: 'ethereum', asset: 'USDT', estimatedOut: '21' } }, t, prefs)).toBeNull()
    expect(receiptFor({ ...lightningReceive, crossChain: { chain: 'tron', asset: 'USDT' } }, t, prefs)).toBeNull()
  })

  it('refuses a record with no rail', () => {
    expect(receiptFor({ ...lightningSend, method: undefined }, t, prefs)).toBeNull()
  })
})

describe('what a receipt states', () => {
  it('states a Lightning send with its fee, date, network, address and short id', () => {
    const r = receiptFor(lightningSend, t, prefs)
    expect(r?.direction).toBe('sent')
    expect(r?.amount).toBe(`21${NB}000 sats`)
    expect(r?.rows).toEqual([
      { key: 'fee', value: '21 sats' },
      { key: 'madeOn', value: expect.stringContaining('12/01/2026') },
      { key: 'network', value: 'Lightning' },
      { key: 'destination', value: 'seunome@usevoltz.app' },
      { key: 'paymentId', value: HASH.slice(0, SHORT_ID_LENGTH) },
    ])
    expect(r?.proof).toEqual([
      { key: 'paymentHash', value: HASH },
      { key: 'preimage', value: PREIMAGE },
    ])
  })

  it('leaves the fee out when the send paid none', () => {
    expect(rowKeys(receiptFor({ ...lightningSend, feesSat: 0 }, t, prefs))).not.toContain('fee')
  })

  it('names no node key as the destination when the send had no lightning address', () => {
    const r = receiptFor({ ...lightningSend, lnAddress: undefined, destination: '02'.padEnd(66, 'a') }, t, prefs)
    expect(rowKeys(r)).not.toContain('destination')
    expect(text(r)).not.toContain('02aaaa')
  })

  it('states an on-chain send with the address it paid and its txid, never as confirmed', () => {
    const r = receiptFor(onchainSend, t, prefs)
    expect(r?.rows.find(row => row.key === 'destination')?.value).toBe(onchainSend.destination)
    expect(r?.rows.find(row => row.key === 'transactionId')?.value).toBe(TXID.slice(0, SHORT_ID_LENGTH))
    expect(r?.proof).toEqual([{ key: 'txid', value: TXID }])
    expect(receiptTitle(r!, t)).toBe('Payment sent')
    expect(text(r).toLowerCase()).not.toContain('confirm')
  })

  it('labels the date as when the payment was made, never confirmed (I8)', () => {
    const r = receiptFor(lightningSend, t, prefs)
    expect(text(r)).toContain('Made on: 12/01/2026')
    expect(i18n.t('receipt.madeOn', { lng: 'pt-BR' })).toBe('Feito em')
  })
})

describe('a receive gives away nothing of the receiving wallet (I3)', () => {
  it('keeps a Lightning receive to its hash, without its own invoice or the preimage', () => {
    const r = receiptFor(lightningReceive, t, prefs)
    expect(rowKeys(r)).toEqual(['madeOn', 'network', 'paymentId'])
    expect(r?.proof).toEqual([{ key: 'paymentHash', value: HASH }])
    expect(text(r)).not.toContain(lightningReceive.invoice)
    expect(text(r)).not.toContain(PREIMAGE)
  })

  it('names no Spark transfer and no Spark invoice on a Spark receive', () => {
    const r = receiptFor(
      { ...base, direction: 'received', method: 'spark', invoice: 'spark1myowninvoice', transferRef: TRANSFER },
      t,
      prefs,
    )
    expect(rowKeys(r)).toEqual(['madeOn', 'network'])
    expect(r?.proof).toEqual([])
    expect(text(r)).not.toContain('spark1myowninvoice')
    expect(text(r)).not.toContain(TRANSFER)
  })

  it('names no deposit txid, which an explorer resolves to the wallet’s own address', () => {
    const r = receiptFor({ ...base, direction: 'received', method: 'bitcoin', txId: TXID }, t, prefs)
    expect(r?.proof).toEqual([])
    expect(text(r)).not.toContain(TXID.slice(0, SHORT_ID_LENGTH))
  })
})

describe('tokens in their own unit (I4)', () => {
  it('states USDB in USDB, never as sats', () => {
    const r = receiptFor(usdbSend, t, prefs)
    expect(r?.amount).toBe('21 USDB')
    expect(text(r)).not.toContain('sats')
  })

  it('states DePix with its fee in DePix', () => {
    const r = receiptFor(
      { ...usdbSend, asset: { assetId: DEPIX.identifier, ticker: 'DePix', amount: '210.5', fee: '0.21' } },
      t,
      prefs,
    )
    expect(r?.amount).toBe('210.5 DePix')
    expect(r?.rows[0]).toEqual({ key: 'fee', value: '0.21 DePix' })
  })

  it('gives no receipt for a token the app does not recognise, whatever its ticker says', () => {
    const fake = { ...usdbSend, asset: { assetId: 'btkn1lookalike', ticker: 'USDB', amount: '21' } }
    expect(receiptFor(fake, t, prefs)).toBeNull()
  })

  it('shortens the Spark transfer id in the image and carries it whole in the text', () => {
    const r = receiptFor(usdbSend, t, prefs)
    expect(r?.rows.at(-1)).toEqual({ key: 'paymentId', value: TRANSFER.slice(0, SHORT_ID_LENGTH) })
    expect(text(r)).toContain(TRANSFER)
  })
})

describe('destination only from the record (I5)', () => {
  it('has no destination on a send to a Spark address without an invoice', () => {
    expect(rowKeys(receiptFor(usdbSend, t, prefs))).not.toContain('destination')
  })

  it('keeps a paid Spark invoice out of the image and the text', () => {
    const r = receiptFor({ ...usdbSend, destination: 'spark1theirinvoice' }, t, prefs)
    expect(rowKeys(r)).not.toContain('destination')
    expect(text(r)).not.toContain('spark1theirinvoice')
  })
})

describe('no local currency and nothing personal (I2)', () => {
  it('has no figure in a local currency, no note, no comment and no zap message', async () => {
    const r = receiptFor({ ...lightningSend, successAction: { kind: 'message', text: 'order 21' } }, t, prefs)
    const all = `${text(r)}\n${JSON.stringify(r)}`
    for (const absent of ['$', 'R$', '€', 'USD ', 'rent for march', 'thanks Alice', 'order 21']) {
      expect(all).not.toContain(absent)
    }
    expect(text(receiptFor(lightningReceive, t, prefs))).not.toContain('gm')
  })
})

describe('preimage as proof (I6)', () => {
  it('accepts the preimage that hashes to the payment hash, in either case', () => {
    expect(preimageProves(HASH, PREIMAGE)).toBe(true)
    expect(preimageProves(HASH.toUpperCase(), PREIMAGE)).toBe(true)
  })

  it('refuses one that does not, and malformed input', () => {
    expect(preimageProves(HASH, '22'.repeat(32))).toBe(false)
    expect(preimageProves(HASH, PREIMAGE.slice(2))).toBe(false)
    expect(preimageProves('zz'.repeat(32), PREIMAGE)).toBe(false)
  })

  it('leaves a preimage that does not prove the payment out of the receipt', () => {
    const r = receiptFor({ ...lightningSend, preimage: '22'.repeat(32) }, t, prefs)
    expect(r?.proof).toEqual([{ key: 'paymentHash', value: HASH }])
    expect(text(r)).not.toContain('22'.repeat(32))
  })
})

describe('the text', () => {
  it('reads title, amount, the lines and the full proof, without the short id', () => {
    expect(text(receiptFor(lightningSend, t, prefs)).split('\n')).toEqual([
      'Payment sent',
      `21${NB}000 sats`,
      'Fee: 21 sats',
      expect.stringMatching(/^Made on: 12\/01\/2026 · \d{1,2}:21/),
      'Network: Lightning',
      'Destination: seunome@usevoltz.app',
      `Payment hash: ${HASH}`,
      `Proof of payment: ${PREIMAGE}`,
    ])
  })

  it('speaks the language in front', async () => {
    await i18n.changeLanguage('pt-BR')
    try {
      const r = receiptFor(lightningSend, t, { locale: 'pt-BR', use24Hour: true })
      expect(text(r).split('\n').slice(0, 3)).toEqual(['Pagamento enviado', `21${NB}000 sats`, 'Taxa: 21 sats'])
    } finally {
      await i18n.changeLanguage('en-US')
    }
  })
})

describe('fitRowValue', () => {
  it('keeps a value that fits at the largest size', () => {
    expect(fitRowValue('Lightning', 200, 16, 12)).toEqual({ text: 'Lightning', size: 16 })
  })

  it('shrinks before it cuts', () => {
    const fit = fitRowValue('seunome@usevoltz.app', textWidth('seunome@usevoltz.app', 14), 16, 12)
    expect(fit).toEqual({ text: 'seunome@usevoltz.app', size: 14 })
  })

  it('cuts in the middle at the smallest size, keeping both ends', () => {
    const address = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
    const fit = fitRowValue(address, 120, 16, 12)
    expect(fit.size).toBe(12)
    expect(fit.text).toMatch(/^bc1q.*….*f3t4$/)
    expect(textWidth(fit.text, 12)).toBeLessThanOrEqual(120)
  })

  it('counts wide scripts as a full em', () => {
    expect(textWidth('收据', 10)).toBe(20)
    expect(textWidth('ab', 10)).toBe(12)
  })
})
