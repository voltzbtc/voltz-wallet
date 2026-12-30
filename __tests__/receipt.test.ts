import { create } from 'qrcode'
import { receiptCardView } from '../src/components/ReceiptCard'
import { paperReceiptLayout } from '../src/components/PaperReceipt'
import i18n from '../src/i18n'
import { DEPIX, USDB } from '../src/wallet/tokens'
import { chargedFigure, newCharge, type Charge, type ChargeRecord } from '../src/wallet/merchant'
import type { HistoryItem } from '../src/wallet/payment'
import {
  chargeReceiptFor,
  fitRowValue,
  hasReceipt,
  mempoolTxUrl,
  preimageProves,
  receiptCompareNote,
  receiptFootnote,
  receiptFor,
  receiptIdLabel,
  receiptRowLabel,
  receiptText,
  receiptTitle,
  sparkscanTxUrl,
  textWidth,
  type Receipt,
} from '../src/wallet/receipt'
import type { ReceiptPrefs } from '../src/wallet/settings'
import * as lab from './support/receiptProof'

const t = i18n.t.bind(i18n)
const prefs = { locale: 'en-US', use24Hour: false, language: 'en-US' }
const NB = '\u00a0'

// sha256 of PREIMAGE, computed apart with node:crypto.
const PREIMAGE = '21'.repeat(32)
const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
const INVOICE = 'lnbc210u1p5theirsignedinvoice'
const CHECK_LINK = `https://www.usevoltz.app/r#1.${INVOICE.toUpperCase()}.${PREIMAGE.toUpperCase()}`
const TXID = '21e8c0a5'.padEnd(64, 'b')
const TOKEN_TX = '0c21d9e8'.padEnd(64, 'a')
const TRANSFER = '019adc21-7e5b-7c21-9f21-21a5c4e8d021'
// 01/12/2026 21:21 UTC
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
  destination: 'yourname@usevoltz.app',
  lnAddress: 'yourname@usevoltz.app',
  invoice: INVOICE,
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
  vout: 1,
  destination: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
}

const usdbSend: HistoryItem = {
  ...base,
  method: 'spark',
  amountSat: 21_000_000,
  feesSat: 0,
  asset: { assetId: USDB.identifier, ticker: 'USDB', amount: '21', baseUnits: '21000000', decimals: 6 },
  transferRef: TOKEN_TX,
}

const sparkSend: HistoryItem = { ...base, method: 'spark', feesSat: 0, transferRef: TRANSFER }

const text = (r: Receipt | null) => (r ? receiptText(r, t) : '')
const rowKeys = (r: Receipt | null) => r?.rows.map(row => row.key)
const idKeys = (r: Receipt | null) => r?.ids.map(id => id.key)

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
  it('states a Lightning send with its lines, its proof and the invoice that ties them', () => {
    const r = receiptFor(lightningSend, t, prefs)
    expect(r?.direction).toBe('sent')
    expect(r?.amount).toBe(`21${NB}000 sats`)
    expect(r?.rows).toEqual([
      { key: 'fee', value: '21 sats' },
      { key: 'madeOn', value: expect.stringContaining('12/01/2026') },
      { key: 'network', value: 'Lightning' },
      { key: 'destination', value: 'yourname@usevoltz.app' },
    ])
    expect(r?.ids).toEqual([
      { key: 'preimage', value: PREIMAGE },
      { key: 'paymentHash', value: HASH },
    ])
    expect(r?.link).toBe(CHECK_LINK)
    // A scan and a tap open the same page.
    expect(r?.qr).toEqual({ kind: 'proof', payload: CHECK_LINK })
    expect(text(r)).toContain(`Check at: ${CHECK_LINK}`)
  })

  it('links the page of the language in front, with the invoice and the proof the site reads', () => {
    const send = { ...lightningSend, invoice: lab.INVOICE, paymentHash: lab.HASH, preimage: lab.PREIMAGE }
    const r = receiptFor(send, t, { ...prefs, language: 'pt-BR' })
    expect(r?.link).toBe(lab.LINK)
    expect(r?.qr).toEqual({ kind: 'proof', payload: lab.LINK })
    // Five dots a module on paper 384 wide.
    expect(create(r!.qr!.payload, { errorCorrectionLevel: 'L' }).modules.size).toBe(65)
  })

  it('states the proof of a send whose record has no invoice, with nothing to check it on', () => {
    for (const invoice of [undefined, 'lni1notbolt11']) {
      const r = receiptFor({ ...lightningSend, invoice }, t, prefs)
      expect(idKeys(r)).toEqual(['preimage', 'paymentHash'])
      expect(r?.link).toBeNull()
      expect(r?.qr).toBeNull()
    }
  })

  it('leaves the fee out when the send paid none', () => {
    expect(rowKeys(receiptFor({ ...lightningSend, feesSat: 0 }, t, prefs))).not.toContain('fee')
  })

  it('names no node key as the destination when the send had no lightning address', () => {
    const r = receiptFor({ ...lightningSend, lnAddress: undefined, destination: '02'.padEnd(66, 'a') }, t, prefs)
    expect(rowKeys(r)).not.toContain('destination')
    expect(text(r)).not.toContain('02aaaa')
  })

  it('states an on-chain send with the address it paid, its txid and output, and the page to check', () => {
    const r = receiptFor(onchainSend, t, prefs)
    expect(r?.rows.slice(-2)).toEqual([
      { key: 'destination', value: onchainSend.destination },
      { key: 'output', value: '1' },
    ])
    expect(r?.ids).toEqual([{ key: 'txid', value: TXID }])
    expect(r?.link).toBe(`https://mempool.space/tx/${TXID}`)
    expect(r?.qr).toEqual({ kind: 'mempool', payload: `https://mempool.space/tx/${TXID}` })
    expect(receiptTitle(r!, t)).toBe('Payment sent')
    expect(text(r).toLowerCase()).not.toContain('confirm')
  })

  it('links no page for a txid that is not one', () => {
    const r = receiptFor({ ...onchainSend, txId: 'not-a-txid' }, t, prefs)
    expect(r?.link).toBeNull()
    expect(r?.qr).toBeNull()
  })

  it('labels the date as when the payment was made, never confirmed (I8)', () => {
    const r = receiptFor(lightningSend, t, prefs)
    expect(text(r)).toContain('Made on: 12/01/2026')
    expect(i18n.t('receipt.madeOn', { lng: 'pt-BR' })).toBe('Feito em')
  })

  it('prints a Spark transfer’s id as the record’s id, never as proof, with nothing to scan', () => {
    const r = receiptFor(sparkSend, t, prefs)
    expect(r?.ids).toEqual([{ key: 'paymentId', value: TRANSFER }])
    expect(r?.qr).toBeNull()
    expect(r?.link).toBeNull()
    expect(text(r)).toContain(`Payment ID: ${TRANSFER}`)
    expect(text(r)).not.toContain('Proof')
  })
})

describe('a receive gives away nothing of the receiving wallet (I3)', () => {
  it('keeps a Lightning receive to its hash, without its own invoice, the preimage or a QR', () => {
    const r = receiptFor(lightningReceive, t, prefs)
    expect(rowKeys(r)).toEqual(['madeOn', 'network'])
    expect(r?.ids).toEqual([{ key: 'paymentHash', value: HASH }])
    expect(r?.qr).toBeNull()
    expect(r?.link).toBeNull()
    expect(text(r).toLowerCase()).not.toContain(lightningReceive.invoice!.toLowerCase())
    expect(text(r)).not.toContain(PREIMAGE)
  })

  it('names no Spark transfer and no Spark invoice on a Spark receive', () => {
    const r = receiptFor(
      { ...base, direction: 'received', method: 'spark', invoice: 'spark1myowninvoice', transferRef: TRANSFER },
      t,
      prefs,
    )
    expect(rowKeys(r)).toEqual(['madeOn', 'network'])
    expect(r?.ids).toEqual([])
    expect(text(r)).not.toContain('spark1myowninvoice')
    expect(text(r)).not.toContain(TRANSFER)
  })

  it('names no deposit txid, which an explorer resolves to the wallet’s own address', () => {
    const r = receiptFor({ ...base, direction: 'received', method: 'bitcoin', txId: TXID, vout: 0 }, t, prefs)
    expect(r?.ids).toEqual([])
    expect(r?.link).toBeNull()
    expect(text(r)).not.toContain(TXID.slice(0, 8))
  })

  it('names no token transaction on a token receive', () => {
    const r = receiptFor({ ...usdbSend, direction: 'received' }, t, prefs)
    expect(r?.ids).toEqual([])
    expect(r?.qr).toBeNull()
    expect(text(r)).not.toContain(TOKEN_TX.slice(0, 8))
  })

  it('takes no destination from a receive, whatever its record carries', () => {
    const r = receiptFor({ ...lightningReceive, lnAddress: 'mine@usevoltz.app', destination: 'mine@usevoltz.app' }, t, prefs)
    expect(rowKeys(r)).not.toContain('destination')
    expect(text(r)).not.toContain('mine@usevoltz.app')
  })
})

describe('tokens in their own unit (I4)', () => {
  it('states USDB in USDB, never as sats', () => {
    const r = receiptFor(usdbSend, t, prefs)
    expect(r?.amount).toBe('21 USDB')
    expect(text(r)).not.toContain('sats')
  })

  it('states DePix with its fee in DePix', () => {
    const r = receiptFor(
      { ...usdbSend, asset: { assetId: DEPIX.identifier, ticker: 'DePix', amount: '210.5', fee: '0.21', baseUnits: '21050000000', decimals: 8 } },
      t,
      prefs,
    )
    expect(r?.amount).toBe('210.5 DePix')
    expect(r?.rows[0]).toEqual({ key: 'fee', value: '0.21 DePix' })
  })

  it('gives no receipt for a token the app does not recognise, whatever its ticker says', () => {
    const fake = { ...usdbSend, asset: { assetId: 'btkn1lookalike', ticker: 'USDB', amount: '21', baseUnits: '21000000', decimals: 6 } }
    expect(receiptFor(fake, t, prefs)).toBeNull()
  })

  it('prints the token transaction and links it on Sparkscan', () => {
    const r = receiptFor(usdbSend, t, prefs)
    expect(r?.ids).toEqual([{ key: 'tokenTx', value: TOKEN_TX }])
    expect(r?.qr).toEqual({ kind: 'sparkscan', payload: `https://sparkscan.io/tx/${TOKEN_TX}?network=mainnet` })
    expect(text(r)).toContain(`Check at: https://sparkscan.io/tx/${TOKEN_TX}?network=mainnet`)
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
  it('has no figure in a local currency, no note, no comment and no zap message', () => {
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

  it('leaves a preimage that does not prove the payment out, with its invoice and QR', () => {
    const r = receiptFor({ ...lightningSend, preimage: '22'.repeat(32) }, t, prefs)
    expect(idKeys(r)).toEqual(['paymentHash'])
    expect(r?.link).toBeNull()
    expect(r?.qr).toBeNull()
    expect(text(r)).not.toContain('22'.repeat(32))
    expect(text(r).toLowerCase()).not.toContain(INVOICE)
  })
})

describe('a QR that cannot hold the proof', () => {
  it('leaves the QR off and keeps the link in the text', () => {
    // Past the 4,296 capitals a QR holds at level L.
    const long = `lnbc${'q'.repeat(4300)}`
    const r = receiptFor({ ...lightningSend, invoice: long }, t, prefs)
    expect(r?.qr).toBeNull()
    expect(idKeys(r)).toEqual(['preimage', 'paymentHash'])
    expect(text(r)).toContain(`Check at: https://www.usevoltz.app/r#1.${long.toUpperCase()}.${PREIMAGE.toUpperCase()}`)
  })
})

describe('the text', () => {
  it('reads title, amount, the lines, the identifiers and the page to check', () => {
    expect(text(receiptFor(lightningSend, t, prefs)).split('\n')).toEqual([
      'Payment sent',
      `21${NB}000 sats`,
      'Fee: 21 sats',
      expect.stringMatching(/^Made on: 12\/01\/2026 · \d{1,2}:21/),
      'Network: Lightning',
      'Destination: yourname@usevoltz.app',
      `Proof (preimage): ${PREIMAGE}`,
      `Payment hash: ${HASH}`,
      `Check at: ${CHECK_LINK}`,
    ])
  })

  it('speaks the language in front', async () => {
    await i18n.changeLanguage('pt-BR')
    try {
      const r = receiptFor(lightningSend, t, { locale: 'pt-BR', use24Hour: true, language: 'pt-BR' })
      expect(text(r).split('\n').slice(0, 3)).toEqual(['Pagamento enviado', `21${NB}000 sats`, 'Taxa: 21 sats'])
      expect(text(r)).toContain(`Prova (preimage): ${PREIMAGE}`)
      expect(text(r)).toContain('Conferir em: https://www.usevoltz.app/pt-br/r#1.')
    } finally {
      await i18n.changeLanguage('en-US')
    }
  })

  it('names public explorers only, in lowercase', () => {
    expect(mempoolTxUrl('AB'.repeat(32))).toBe(`https://mempool.space/tx/${'ab'.repeat(32)}`)
    expect(sparkscanTxUrl('CD'.repeat(32))).toBe(`https://sparkscan.io/tx/${'cd'.repeat(32)}?network=mainnet`)
  })
})

describe('the receipt of a charge', () => {
  const CHARGE_INVOICE = 'lnbc78520n1pthechargeinvoice'
  type Shop = Pick<ReceiptPrefs, 'shopName' | 'shopLine'>
  const NO_SHOP: Shop = { shopName: null, shopLine: null }
  const SHOP: Shop = { shopName: 'Mercearia 21', shopLine: null }
  const SHOP_LINE = 'Rua das Laranjeiras, 21'
  const ONE_BTC = (price: string) => `1${NB}BTC = ${price}`

  const brl: Charge = newCharge(CHARGE_INVOICE, 3_449, { typed: '21.5', currency: 'BRL', rate: 623_456.78 }, TS * 1000)
  const inSats: Charge = newCharge(CHARGE_INVOICE, 21_021, null, TS * 1000)
  const paidBy = (charge: Charge, over: Partial<ChargeRecord> = {}): ChargeRecord => ({
    direction: 'receive',
    completed: true,
    invoice: charge.invoice,
    amountSat: charge.sats,
    paymentHash: HASH,
    preimage: null,
    madeAt: TS,
    ...over,
  })
  const receiptOf = (charge: Charge, over: Partial<ChargeRecord> = {}, shop = NO_SHOP) =>
    chargeReceiptFor(charge, paidBy(charge, over), shop, t, prefs)
  const valueOf = (r: Receipt | null, key: string) => r?.rows.find(row => row.key === key)?.value
  // Every string the image draws, the labels included.
  const drawn = (r: Receipt): string =>
    [
      r.counter?.shop,
      r.counter?.shopLine,
      receiptTitle(r, t),
      r.amount,
      ...r.rows.flatMap(row => [receiptRowLabel(row.key, t), row.value]),
      ...r.ids.flatMap(id => [receiptIdLabel(id.key, t), id.value]),
      receiptCompareNote(r, t),
      receiptFootnote(r, t),
    ].join('\n')

  it('states a currency charge by its own figures: what was typed, its sats and the price it was made at', () => {
    const r = receiptOf(brl)
    expect(r?.amount).toBe('R$21.50')
    expect(r?.amount).toBe(chargedFigure(brl, t))
    expect(r?.rows).toEqual([
      { key: 'amountInSats', value: `3${NB}449${NB}sats` },
      { key: 'priceUsed', value: ONE_BTC('R$623,456.78') },
      { key: 'madeOn', value: expect.stringContaining('12/01/2026') },
      { key: 'network', value: 'Lightning' },
    ])
  })

  it.each([
    ['JPY', '2100', 14_210_000, `JPY${NB}2,100`, ONE_BTC(`JPY${NB}14,210,000`)],
    ['KWD', '1.234', 28_121.021, `KWD${NB}1.234`, ONE_BTC(`KWD${NB}28,121.021`)],
  ])('takes the decimals of %s', (currency, typed, rate, amount, price) => {
    const r = receiptOf(newCharge(CHARGE_INVOICE, 14_779, { typed, currency, rate }, TS * 1000))
    expect(r?.amount).toBe(amount)
    expect(valueOf(r, 'priceUsed')).toBe(price)
  })

  it('states a sats charge in sats, with no currency and no price', () => {
    const r = receiptOf(inSats)
    expect(r?.amount).toBe(`21${NB}021${NB}sats`)
    // The figure is the amount in sats, so no row says it again.
    expect(rowKeys(r)).toEqual(['madeOn', 'network'])
    expect(text(r)).not.toMatch(/\$|BTC/)
  })

  it('states what arrived only when it is not what was asked, and never in place of it', () => {
    expect(rowKeys(receiptOf(brl))).not.toContain('received')
    const r = receiptOf(brl, { amountSat: 3_450 })
    expect(valueOf(r, 'amountInSats')).toBe(`3${NB}449${NB}sats`)
    expect(valueOf(r, 'received')).toBe(`3${NB}450${NB}sats`)
    expect(r?.amount).toBe('R$21.50')
    const more = receiptOf(inSats, { amountSat: 21_022 })
    expect(more?.amount).toBe(`21${NB}021${NB}sats`)
    expect(rowKeys(more)).toEqual(['received', 'madeOn', 'network'])
    expect(valueOf(more, 'received')).toBe(`21${NB}022${NB}sats`)
  })

  it('has none unless the record is the completed receive of that charge’s own invoice', () => {
    expect(receiptOf(brl, { completed: false })).toBeNull()
    expect(receiptOf(brl, { direction: 'send' })).toBeNull()
    expect(receiptOf(brl, { invoice: null })).toBeNull()
    // The same amount on the next customer's code, paid while this one is on screen.
    const next = newCharge('lnbc78520n1pthenextcustomer', brl.sats, brl.fiat, TS * 1000 + 60_000)
    expect(chargeReceiptFor(brl, paidBy(next), NO_SHOP, t, prefs)).toBeNull()
    expect(chargeReceiptFor(next, paidBy(brl), NO_SHOP, t, prefs)).toBeNull()
  })

  it('names nothing that leads to the receiving wallet or describes it', () => {
    const marked = {
      ...paidBy(brl),
      id: 'MARK-transfer',
      preimage: 'MARK-preimage',
      description: 'MARK-description',
      lnAddress: 'MARK-address',
      walletName: 'MARK-wallet',
      balanceSat: 'MARK-balance',
    }
    const r = chargeReceiptFor(brl, marked, SHOP, t, prefs)!
    expect(r.ids).toEqual([{ key: 'paymentHash', value: HASH }])
    expect(r.link).toBeNull()
    expect(r.qr).toBeNull()
    for (const said of [text(r), drawn(r), JSON.stringify(r)]) {
      expect(said).toContain(HASH)
      expect(said.toUpperCase()).not.toContain('MARK')
      expect(said).not.toContain(CHARGE_INVOICE)
      // The description every charge's invoice carries.
      expect(said).not.toContain('Voltz')
    }
  })

  describe('that is proven', () => {
    const charge: Charge = newCharge(lab.INVOICE, 21_000, { typed: '21.00', currency: 'BRL', rate: 100_000 }, TS * 1000)
    const proven = { paymentHash: lab.HASH, preimage: lab.PREIMAGE }
    const inPortuguese = { ...prefs, language: 'pt-BR' }

    it('states the preimage over the hash, and one link to check it for the QR and the text', () => {
      const r = chargeReceiptFor(charge, paidBy(charge, proven), NO_SHOP, t, inPortuguese)!
      expect(r.ids).toEqual([
        { key: 'preimage', value: lab.PREIMAGE },
        { key: 'paymentHash', value: lab.HASH },
      ])
      expect(r.link).toBe(lab.LINK)
      expect(r.qr).toEqual({ kind: 'proof', payload: lab.LINK })
      expect(rowKeys(r)).toEqual(['amountInSats', 'priceUsed', 'madeOn', 'network'])
      expect(text(r).split('\n').slice(-5)).toEqual([
        `Proof (preimage): ${lab.PREIMAGE}`,
        `Payment hash: ${lab.HASH}`,
        'Check the preimage and the amount in sats in your wallet.',
        `Check at: ${lab.LINK}`,
        t('receipt.notTax'),
      ])
    })

    it('takes the charge’s own invoice, as the record writes it or not', () => {
      const r = chargeReceiptFor(charge, paidBy(charge, { ...proven, invoice: lab.INVOICE.toUpperCase() }), NO_SHOP, t, inPortuguese)
      expect(r?.link).toBe(lab.LINK)
    })

    it('adds nothing of the wallet to its invoice and its proof', () => {
      const marked = {
        ...paidBy(charge, proven),
        id: 'MARK-transfer',
        description: 'MARK-description',
        lnAddress: 'MARK-address',
        sparkAddress: 'MARK-spark',
        txId: 'MARK-deposit',
        walletName: 'MARK-wallet',
        balanceSat: 'MARK-balance',
        note: 'MARK-note',
      }
      const r = chargeReceiptFor(charge, marked, SHOP, t, prefs)!
      for (const said of [text(r), drawn(r), JSON.stringify(r)]) {
        expect(said).toContain(lab.PREIMAGE)
        expect(said.toUpperCase()).not.toContain('MARK')
        expect(said).not.toContain('Voltz')
      }
      // What is drawn as text leaves the invoice to the QR.
      expect(drawn(r).toUpperCase()).not.toContain('LNBC')
    })

    // The receipt of a charge with no proof, whole, as its view and as its paper.
    const plain = (hash: string | null) => ({
      shop: 'Mercearia 21',
      shopLine: null,
      title: 'Payment receipt',
      amount: 'R$21.00',
      rows: [
        { label: 'Amount in sats', value: `21${NB}000${NB}sats` },
        { label: 'Bitcoin price used', value: ONE_BTC('R$100,000.00') },
        { label: 'Made on', value: expect.stringMatching(/^12\/01\/2026 · \d{1,2}:21/) },
        { label: 'Network', value: 'Lightning' },
      ],
      ids: hash === null ? [] : [{ label: 'Payment hash', value: hash }],
      qr: null,
      compare: null,
      footnote: 'Not a tax document.',
    })

    it.each<[string, Partial<ChargeRecord>, string | null]>([
      ['no preimage', { preimage: null }, lab.HASH],
      ['the preimage of another payment', { preimage: PREIMAGE }, lab.HASH],
      ['a preimage cut short', { preimage: lab.PREIMAGE.slice(2) }, lab.HASH],
      ['a preimage that is not hexadecimal', { preimage: 'z'.repeat(64) }, lab.HASH],
      ['the hash of another payment', { paymentHash: HASH }, HASH],
      ['no hash', { paymentHash: null }, null],
    ])('claims no proof with %s', (_, over, hash) => {
      const r = chargeReceiptFor(charge, paidBy(charge, { ...proven, ...over }), SHOP, t, prefs)!
      const view = receiptCardView(r, t)
      expect(view).toEqual(plain(hash))
      // The shop's line goes on it all the same, and changes nothing else.
      const lined = receiptOf(charge, { ...proven, ...over }, { ...SHOP, shopLine: SHOP_LINE })!
      expect(receiptCardView(lined, t)).toEqual({ ...plain(hash), shopLine: SHOP_LINE })
      expect(paperReceiptLayout(view).qr).toBeNull()
      expect(paperReceiptLayout(view).lines.filter(({ part }) => part === 'note')).toEqual([])
      expect(r.link).toBeNull()
      expect(text(r)).not.toMatch(/preimage|https?:|lnbc/i)
    })

    it('claims no proof with an invoice nothing checks', () => {
      const odd = newCharge('lni1notbolt11', charge.sats, charge.fiat, charge.createdAt)
      const r = chargeReceiptFor(odd, paidBy(odd, proven), SHOP, t, prefs)!
      expect(receiptCardView(r, t)).toEqual(plain(lab.HASH))
      expect(text(r)).not.toMatch(/preimage|https?:|lni1/i)
    })
  })

  it('drops the line of a hash or a time the record lacks, and nothing else', () => {
    const r = receiptOf(brl, { paymentHash: null, madeAt: null })
    expect(r?.ids).toEqual([])
    expect(rowKeys(r)).toEqual(['amountInSats', 'priceUsed', 'network'])
    expect(r?.amount).toBe('R$21.50')
  })

  it('reads shop, title, amount, the lines, the hash and the footnote', () => {
    expect(text(receiptOf(brl, { amountSat: 3_450 }, SHOP)).split('\n')).toEqual([
      'Mercearia 21',
      t('receipt.counterTitle'),
      'R$21.50',
      `${t('receipt.amountInSats')}: 3${NB}449${NB}sats`,
      `Received: 3${NB}450${NB}sats`,
      `${t('receipt.priceUsed')}: ${ONE_BTC('R$623,456.78')}`,
      expect.stringMatching(/^Made on: 12\/01\/2026 · \d{1,2}:21/),
      'Network: Lightning',
      `Payment hash: ${HASH}`,
      t('receipt.notTax'),
    ])
  })

  it('opens on the title when no shop is set', () => {
    expect(text(receiptOf(brl)).split('\n')[0]).toBe(t('receipt.counterTitle'))
  })

  it.each([
    ['under its name', 'Mercearia 21', ['Mercearia 21', SHOP_LINE]],
    ['alone when no name is set', null, [SHOP_LINE]],
  ])('opens on the shop’s line %s', (_, shopName, over) => {
    const r = receiptOf(brl, {}, { shopName, shopLine: SHOP_LINE })
    expect(text(r)).toBe([...over, text(receiptOf(brl))].join('\n'))
    expect(receiptCardView(r!, t)).toMatchObject({ shop: shopName, shopLine: SHOP_LINE })
  })

  it('asks nothing of whoever gets the receipt of a send, which comes from the wallet that paid', () => {
    const r = receiptFor(lightningSend, t, prefs)!
    expect(r.link).not.toBeNull()
    expect(receiptCompareNote(r, t)).toBeNull()
    expect(receiptCardView(r, t).compare).toBeNull()
  })

  it('leaves a payment’s own receipt with its title and no footnote or shop', () => {
    const r = receiptFor(lightningReceive, t, prefs)!
    expect(r.counter).toBeUndefined()
    expect(receiptTitle(r, t)).toBe('Payment received')
    expect(receiptFootnote(r, t)).toBeNull()
    expect(text(r).split('\n')).toHaveLength(5)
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
