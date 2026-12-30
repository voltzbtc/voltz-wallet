import { I18nManager } from 'react-native'
import i18n from '../src/i18n'
import { LANGUAGES, isRTL } from '../src/i18n/languages'
import { newCharge } from '../src/wallet/merchant'
import type { HistoryItem } from '../src/wallet/payment'
import { chargeReceiptFor, mempoolTxUrl, receiptFor, receiptText, sparkscanTxUrl } from '../src/wallet/receipt'
import {
  needsLookup,
  readReceiptText,
  verdictOf,
  type AskedPayment,
  type OwnPayment,
  type ReceiptFacts,
  type ReceiptInvoice,
  type ReceiptVerdict,
} from '../src/wallet/receiptCheck'
import { receiptLink } from '../src/wallet/receiptLink'
import { HASH, INVOICE, LINK, PREIMAGE } from './support/receiptProof'
import { SITE_FOLDER } from './support/sitePages'

const codes = LANGUAGES.map(language => language.code)
const OTHER_PREIMAGE = '21'.repeat(32)
const READ = { kind: 'receipt', invoice: INVOICE, preimage: PREIMAGE }
const PAYLOAD = `1.${INVOICE.toUpperCase()}.${PREIMAGE.toUpperCase()}`
const PAGE = 'https://www.usevoltz.app/pt-br/r'
const TXID = '21e8c0a5'.padEnd(64, 'b')

describe('what a scanned code or a pasted text holds', () => {
  // The writer and the reader are tied here, language by language.
  test.each(codes)('the link written for %s reads back', code => {
    const link = receiptLink(INVOICE, PREIMAGE, code)!
    expect(readReceiptText(link)).toEqual(READ)
    expect(readReceiptText(link.toUpperCase())).toEqual(READ)
    expect(readReceiptText(link.toLowerCase())).toEqual(READ)
    expect(readReceiptText(link.replace('#', '/#'))).toEqual(READ)
  })

  test('the pages are the ones the site publishes', () => {
    for (const folder of Object.values(SITE_FOLDER)) {
      expect(readReceiptText(`https://www.usevoltz.app${folder}/r#${PAYLOAD}`)).toEqual(READ)
    }
  })

  test.each([
    ['http', `http://www.usevoltz.app/pt-br/r#${PAYLOAD}`],
    ['no scheme', `www.usevoltz.app/pt-br/r#${PAYLOAD}`],
    ['the host with no www', `https://usevoltz.app/pt-br/r#${PAYLOAD}`],
    ['a host that ends like the site', `https://evil-www.usevoltz.app/pt-br/r#${PAYLOAD}`],
    ['a host that opens like the site', `https://www.usevoltz.app.evil.com/pt-br/r#${PAYLOAD}`],
    ['a host one letter off', `https://www.usevo1tz.app/pt-br/r#${PAYLOAD}`],
    ['a user before the host', `https://www.usevoltz.app@evil.com/pt-br/r#${PAYLOAD}`],
    ['a user before the site', `https://me@www.usevoltz.app/pt-br/r#${PAYLOAD}`],
    ['a port', `https://www.usevoltz.app:443/pt-br/r#${PAYLOAD}`],
    ['a query', `${PAGE}?a=1#${PAYLOAD}`],
    ['a language the app does not ship', `https://www.usevoltz.app/nl/r#${PAYLOAD}`],
    ['another page of the site', `https://www.usevoltz.app/pt-br/terms#${PAYLOAD}`],
    ['a page under the receipt page', `${PAGE}/x#${PAYLOAD}`],
    ['two last slashes', `${PAGE}//#${PAYLOAD}`],
    ['the link inside a payment URI', `bitcoin:bc1qexample?label=${LINK}`],
    ['the link in brackets', `(${LINK})`],
    ['a Lightning invoice', INVOICE],
    ['a lightning address', 'yourname@usevoltz.app'],
    ['nothing', ''],
    ['spaces', '  \n '],
  ])('%s is not a receipt', (_, text) => {
    expect(readReceiptText(text)).toEqual({ kind: 'none' })
  })

  test.each([
    ['a proof of 63 characters', `${PAGE}#${PAYLOAD.slice(0, -1)}`],
    ['a proof of 65 characters', `${PAGE}#${PAYLOAD}0`],
    ['a proof that is not hexadecimal', `${PAGE}#${PAYLOAD.slice(0, -1)}Z`],
    ['no proof', `${PAGE}#1.${INVOICE.toUpperCase()}`],
    ['no invoice', `${PAGE}#1..${PREIMAGE}`],
    ['a code that is not a BOLT11 invoice', `${PAGE}#1.LNURL1DP68GURN8GHJ7.${PREIMAGE}`],
    ['an invoice with a letter bech32 does not have', `${PAGE}#1.${INVOICE}o.${PREIMAGE}`],
    ['a dot at the end', `${PAGE}#${PAYLOAD}.`],
    ['a second #', `${PAGE}#${PAYLOAD}#x`],
    ['the format alone', `${PAGE}#1`],
    ['no format', `${PAGE}#${PAYLOAD.slice(2)}`],
    ['another fragment', `${PAGE}#top`],
    ['nothing after the page', PAGE],
  ])('the receipt page with %s is damaged', (_, text) => {
    expect(readReceiptText(text)).toEqual({ kind: 'damaged' })
  })

  test.each(['2', '10', '21'])('format %s is a newer one, whatever follows', format => {
    expect(readReceiptText(`${PAGE}#${format}.${INVOICE}.${PREIMAGE}`)).toEqual({ kind: 'newer' })
    expect(readReceiptText(`${PAGE}#${format}.x`)).toEqual({ kind: 'newer' })
  })

  test('a link inside a message reads, over spaces and lines', () => {
    expect(readReceiptText(`paid!\n${LINK}\nthanks`)).toEqual(READ)
    expect(readReceiptText(`  ${LINK}\u00a0`)).toEqual(READ)
  })

  const other = receiptLink(INVOICE, OTHER_PREIMAGE, 'pt-BR')!
  test.each([
    ['two receipts', `${LINK}\n${other}`],
    ['the same two the other way around', `${other} ${LINK}`],
    ['a receipt and a damaged one', `${LINK} ${LINK.slice(0, -1)}`],
    ['a receipt and one of a newer format', `${LINK} ${PAGE}#2.x`],
    ['a Lightning receipt and an on-chain one', `${LINK} ${mempoolTxUrl(TXID)}`],
  ])('%s in one text answer neither', (_, text) => {
    expect(readReceiptText(text)).toEqual({ kind: 'several' })
  })

  test('one receipt that comes twice is one', () => {
    const inEnglish = receiptLink(INVOICE, PREIMAGE, 'en-US')!
    expect(readReceiptText(`${LINK} ${LINK}`)).toEqual(READ)
    expect(readReceiptText(`${LINK} ${LINK.toLowerCase()} ${inEnglish}`)).toEqual(READ)
  })

  test.each([
    ['an on-chain receipt', mempoolTxUrl(TXID)],
    ['a token receipt', sparkscanTxUrl(TXID)],
    ['a token receipt with no network', sparkscanTxUrl(TXID).split('?')[0]],
    ['two of them', `${mempoolTxUrl(TXID)} ${sparkscanTxUrl(TXID)}`],
  ])('%s is a receipt of another kind', (_, text) => {
    expect(readReceiptText(text)).toEqual({ kind: 'otherKind' })
  })

  test.each([
    ['another explorer', `https://blockstream.info/tx/${TXID}`],
    ['a host that opens like the explorer', `https://mempool.space.evil.com/tx/${TXID}`],
    ['a short id', mempoolTxUrl(TXID.slice(1))],
    ['an address page', 'https://mempool.space/address/bc1qexample'],
  ])('%s is not', (_, text) => {
    expect(readReceiptText(text)).toEqual({ kind: 'none' })
  })

  // The whole text a receipt is shared with, as each language writes it.
  describe.each(codes)('the text of a receipt in %s', code => {
    beforeEach(async () => {
      jest.replaceProperty(I18nManager, 'isRTL', isRTL(code))
      await i18n.changeLanguage(code)
    })
    afterEach(async () => {
      jest.restoreAllMocks()
      await i18n.changeLanguage('en-US')
    })
    const t = i18n.t.bind(i18n)
    const prefs = { locale: code, use24Hour: true, language: code }
    const madeAt = Date.UTC(2026, 11, 1, 21, 21) / 1000

    test('of a charge reads back to its own link', () => {
      const charge = newCharge(INVOICE, 21_000, { typed: '21.00', currency: 'BRL', rate: 100_000 }, madeAt * 1000)
      const paid = {
        direction: 'receive',
        completed: true,
        invoice: INVOICE,
        amountSat: 21_000,
        paymentHash: HASH,
        preimage: PREIMAGE,
        madeAt,
      } as const
      const shop = { shopName: 'Café 21', shopLine: 'Rua 21, 210 · (11) 2121-2121' }
      const receipt = chargeReceiptFor(charge, paid, shop, t, prefs)!
      const text = receiptText(receipt, t)
      expect(text).toContain(receiptLink(INVOICE, PREIMAGE, code))
      expect(readReceiptText(text)).toEqual(READ)
    })

    test('of a Lightning send reads back to its own link', () => {
      const send: HistoryItem = {
        id: 'p1',
        direction: 'sent',
        status: 'complete',
        amountSat: 21_000,
        feesSat: 21,
        timestamp: madeAt,
        method: 'lightning',
        asset: null,
        destination: 'yourname@usevoltz.app',
        lnAddress: 'yourname@usevoltz.app',
        invoice: INVOICE,
        paymentHash: HASH,
        preimage: PREIMAGE,
      }
      const text = receiptText(receiptFor(send, t, prefs)!, t)
      expect(text).toContain(receiptLink(INVOICE, PREIMAGE, code))
      expect(readReceiptText(text)).toEqual(READ)
    })
  })
})

const AT_CUTOFF = Date.UTC(2026, 1, 1) / 1000
const PAPER_SATS = 21_000
const invoiceOf = (over: Partial<ReceiptInvoice> = {}): ReceiptInvoice => ({
  invoice: INVOICE,
  paymentHash: HASH,
  mainnet: true,
  amountMsat: BigInt(PAPER_SATS) * 1000n,
  madeAt: AT_CUTOFF,
  ...over,
})
const own = (over: Partial<OwnPayment> = {}): OwnPayment => ({
  id: 'own',
  direction: 'received',
  status: 'complete',
  amountSat: PAPER_SATS,
  madeAt: AT_CUTOFF + 60,
  invoice: INVOICE,
  htlc: 'shared',
  ...over,
})
const asked = (over: Partial<AskedPayment> = {}): AskedPayment => ({
  id: 'asked',
  direction: 'received',
  amountSat: PAPER_SATS,
  madeAt: AT_CUTOFF + 60,
  htlc: 'shared',
  ...over,
})
const factsOf = (over: Partial<ReceiptFacts> = {}): ReceiptFacts => ({
  connected: true,
  preimage: PREIMAGE,
  invoice: invoiceOf(),
  list: [],
  lookup: [],
  found: [],
  ...over,
})

describe('the verdict, case by case', () => {
  test('an invoice that does not read', () => {
    expect(verdictOf(factsOf({ invoice: 'unreadable', list: [own()] }))).toEqual({ state: 'unreadable' })
  })

  test('an invoice whose read never came back says nothing of the receipt', () => {
    expect(verdictOf(factsOf({ invoice: 'unanswered' }))).toEqual({ state: 'cannotTell', reason: 'failedRead' })
    expect(verdictOf(factsOf({ invoice: 'unanswered', connected: false }))).toEqual({ state: 'cannotTell', reason: 'offline' })
  })

  test('a completed receive is received, with the amount and the date of the record', () => {
    const payment = own({ id: 'mine', madeAt: 21 })
    expect(verdictOf(factsOf({ list: [payment] }))).toEqual({ state: 'received', payment, invoiceHasAmount: true })
  })

  test('a completed receive needs no lookup and no connection', () => {
    expect(verdictOf(factsOf({ list: [own()], lookup: null, connected: false })).state).toBe('received')
  })

  test('an invoice with no amount says so', () => {
    const payment = own()
    expect(verdictOf(factsOf({ invoice: invoiceOf({ amountMsat: null }), list: [payment] }))).toEqual({
      state: 'received',
      payment,
      invoiceHasAmount: false,
    })
  })

  test.each([
    ['one sat more', 21_001_000n, 'received'],
    ['one sat less', 20_999_000n, 'received'],
    ['part of a sat', 21_000_500n, 'received'],
    ['a thousandth past one sat more', 21_001_001n, 'otherAmount'],
    ['a thousandth past one sat less', 20_998_999n, 'otherAmount'],
    ['ten times as much', 210_000_000n, 'otherAmount'],
    ['zero', 0n, 'otherAmount'],
  ])('an invoice for %s', (_, amountMsat, state) => {
    expect(verdictOf(factsOf({ invoice: invoiceOf({ amountMsat }), list: [own()] })).state).toBe(state)
  })

  test('an invoice changed to another amount shows what the wallet received', () => {
    const payment = own({ invoice: 'lnbc210u1thetrueone' })
    const verdict = verdictOf(factsOf({ invoice: invoiceOf({ amountMsat: 1_000_000_000n }), list: [payment] }))
    expect(verdict).toEqual({ state: 'otherAmount', payment })
  })

  test('a proof of another payment is a mismatch, and shows a completed receive of the hash alone', () => {
    const payment = own({ amountSat: 10 })
    const wrong = { preimage: OTHER_PREIMAGE }
    expect(verdictOf(factsOf({ ...wrong, list: [payment] }))).toEqual({ state: 'mismatch', received: payment })
    for (const list of [null, [], [own({ status: 'pending' })], [own({ status: 'failed' })], [own({ direction: 'sent' })]]) {
      expect(verdictOf(factsOf({ ...wrong, list }))).toEqual({ state: 'mismatch', received: null })
    }
  })

  test('two completed receives show the one of the paper, else the oldest, and never the sum', () => {
    const older = own({ id: 'older', madeAt: 100, amountSat: 10, invoice: 'lnbc100n1another' })
    const newer = own({ id: 'newer', madeAt: 200, invoice: INVOICE.toUpperCase() })
    const undated = own({ id: 'undated', madeAt: null, invoice: 'lnbc1third' })
    expect(verdictOf(factsOf({ list: [older, newer] }))).toMatchObject({ state: 'received', payment: { id: 'newer' } })
    const neither = [undated, { ...newer, invoice: 'lnbc210u1theother' }, older]
    expect(verdictOf(factsOf({ list: neither }))).toMatchObject({ state: 'otherAmount', payment: { id: 'older', amountSat: 10 } })
    const twins = [newer, { ...newer, id: 'twin', madeAt: 150 }]
    expect(verdictOf(factsOf({ list: twins }))).toMatchObject({ payment: { id: 'twin' } })
  })

  test('a completed send is this wallet\'s, with the record\'s amount', () => {
    const payment = own({ direction: 'sent', amountSat: 21_021 })
    expect(verdictOf(factsOf({ list: [payment], lookup: null }))).toEqual({ state: 'sent', payment })
  })

  test('a pending receive whose preimage is out is on its way, with the record\'s amount', () => {
    const list = [own({ status: 'pending', amountSat: 20_000 })]
    expect(verdictOf(factsOf({ list, lookup: [asked()] }))).toEqual({ state: 'onItsWay', amountSat: 20_000, otherAmount: true })
  })

  test('a receive only the operators hold is on its way, with their amount', () => {
    expect(verdictOf(factsOf({ lookup: [asked()] }))).toEqual({ state: 'onItsWay', amountSat: 21_000, otherAmount: false })
    const small = [asked({ amountSat: 1 })]
    expect(verdictOf(factsOf({ lookup: small }))).toEqual({ state: 'onItsWay', amountSat: 1, otherAmount: true })
    const noAmount = invoiceOf({ amountMsat: null })
    expect(verdictOf(factsOf({ invoice: noAmount, lookup: small }))).toEqual({ state: 'onItsWay', amountSat: 1, otherAmount: false })
  })

  test('a completed record of what the lookup named closes the check, with the list read or not', () => {
    const found = [own({ amountSat: 21_000, id: 'asked' })]
    for (const list of [null, [], [own({ status: 'pending', id: 'asked' })]]) {
      expect(verdictOf(factsOf({ list, lookup: [asked()], found }))).toMatchObject({ state: 'received', payment: { id: 'asked' } })
    }
    const sent = [own({ direction: 'sent' })]
    expect(verdictOf(factsOf({ lookup: [asked({ direction: 'sent' })], found: sent })).state).toBe('sent')
  })

  test('a record of what the lookup named that is not completed leaves it on its way', () => {
    for (const status of ['pending', 'failed'] as const) {
      expect(verdictOf(factsOf({ lookup: [asked()], found: [own({ status, amountSat: 7 })] }))).toEqual({
        state: 'onItsWay',
        amountSat: 21_000,
        otherAmount: false,
      })
    }
  })

  test('a failed receive is not completed, and names the history while the lookup is unanswered', () => {
    const list = [own({ status: 'failed', amountSat: 20_999, htlc: 'returned' })]
    expect(verdictOf(factsOf({ list }))).toEqual({ state: 'notCompleted', amountSat: 20_999, historyIncomplete: false })
    expect(verdictOf(factsOf({ list, lookup: null }))).toEqual({ state: 'notCompleted', amountSat: 20_999, historyIncomplete: true })
    expect(verdictOf(factsOf({ lookup: [asked({ htlc: 'returned', amountSat: 5 })] }))).toEqual({
      state: 'notCompleted',
      amountSat: 5,
      historyIncomplete: false,
    })
  })

  test('a failed receive does not close the check on a better one', () => {
    const failed = own({ id: 'first', status: 'failed', htlc: 'returned', madeAt: 1 })
    expect(verdictOf(factsOf({ list: [failed, own({ id: 'second' })] }))).toMatchObject({ state: 'received', payment: { id: 'second' } })
    expect(verdictOf(factsOf({ list: [failed], lookup: [asked({ htlc: 'returned' }), asked()] })).state).toBe('onItsWay')
    expect(needsLookup(factsOf({ list: [failed] }))).toBe(true)
  })

  test('a send that did not complete is one this wallet tried, once the operators name no receive', () => {
    for (const status of ['pending', 'failed'] as const) {
      const list = [own({ direction: 'sent', status, amountSat: 21_021, htlc: 'held' })]
      const lookup = [asked({ direction: 'sent', htlc: 'held' })]
      expect(verdictOf(factsOf({ list }))).toEqual({ state: 'triedToSend', amountSat: 21_021 })
      expect(verdictOf(factsOf({ list, lookup })).state).toBe('triedToSend')
      expect(verdictOf(factsOf({ list, lookup: null }))).toEqual({ state: 'cannotTell', reason: 'offline' })
      expect(verdictOf(factsOf({ list, lookup: [asked()] })).state).toBe('onItsWay')
      expect(needsLookup(factsOf({ list }))).toBe(true)
    }
  })

  test('not in this wallet takes the list, the lookup and an invoice the operators can answer for', () => {
    expect(verdictOf(factsOf())).toEqual({ state: 'notHere' })
    expect(verdictOf(factsOf({ list: null }))).toEqual({ state: 'cannotTell', reason: 'failedRead' })
    expect(verdictOf(factsOf({ lookup: null }))).toEqual({ state: 'cannotTell', reason: 'offline' })
    expect(verdictOf(factsOf({ list: null, lookup: null }))).toEqual({ state: 'cannotTell', reason: 'offline' })
    const old = invoiceOf({ madeAt: AT_CUTOFF - 1 })
    expect(verdictOf(factsOf({ invoice: old }))).toEqual({ state: 'cannotTell', reason: 'notUpdated' })
    // A send the operators hold and the list lacks: the history is behind.
    expect(verdictOf(factsOf({ lookup: [asked({ direction: 'sent' })] }))).toEqual({ state: 'cannotTell', reason: 'notUpdated' })
  })

  // Anyone can lock one sat to a hash they choose and to any wallet, and print the hash in an invoice of their
  // own for a million.
  test('a held receive of 1 sat planted under the hash is evidence of nothing', () => {
    const invoice = invoiceOf({ amountMsat: 1_000_000_000n })
    const inList = [own({ status: 'pending', amountSat: 1, htlc: 'held', invoice: 'lnbc10n1theplant' })]
    const inLookup = [asked({ amountSat: 1, htlc: 'held' })]
    const cannotTell = { state: 'cannotTell', reason: 'notUpdated' }
    expect(verdictOf(factsOf({ invoice, list: inList }))).toEqual(cannotTell)
    expect(verdictOf(factsOf({ invoice, lookup: inLookup }))).toEqual(cannotTell)
    expect(verdictOf(factsOf({ invoice, list: inList, lookup: inLookup }))).toEqual(cannotTell)
    expect(verdictOf(factsOf({ invoice, list: inList, lookup: inLookup, found: inList }))).toEqual(cannotTell)
    // Once the hold ends, the amount shown is the plant's own.
    const over = [own({ status: 'failed', amountSat: 1, htlc: 'returned', invoice: 'lnbc10n1theplant' })]
    expect(verdictOf(factsOf({ invoice, list: over }))).toEqual({ state: 'notCompleted', amountSat: 1, historyIncomplete: false })
  })

  test('the operators are asked only when neither the paper nor a completed payment answers', () => {
    expect(needsLookup(factsOf())).toBe(true)
    expect(needsLookup(factsOf({ list: null }))).toBe(true)
    expect(needsLookup(factsOf({ list: [own({ status: 'pending' })] }))).toBe(true)
    expect(needsLookup(factsOf({ list: [own()] }))).toBe(false)
    expect(needsLookup(factsOf({ list: [own({ direction: 'sent' })] }))).toBe(false)
    expect(needsLookup(factsOf({ preimage: OTHER_PREIMAGE }))).toBe(false)
    expect(needsLookup(factsOf({ invoice: invoiceOf({ mainnet: false }) }))).toBe(false)
    expect(needsLookup(factsOf({ invoice: 'unreadable' }))).toBe(false)
    expect(needsLookup(factsOf({ invoice: 'unanswered' }))).toBe(false)
  })

  test('a state that speaks of a payment does not type without its amount', () => {
    const payment = own()
    const noAmount: Omit<OwnPayment, 'amountSat'> = payment
    const typed: ReceiptVerdict[] = [
      // @ts-expect-error no payment
      { state: 'received', invoiceHasAmount: true },
      // @ts-expect-error a payment with no amount
      { state: 'received', payment: noAmount, invoiceHasAmount: true },
      // @ts-expect-error no payment
      { state: 'otherAmount' },
      // @ts-expect-error no payment
      { state: 'sent' },
      // @ts-expect-error no amount
      { state: 'onItsWay', otherAmount: false },
      // @ts-expect-error no amount
      { state: 'notCompleted', historyIncomplete: false },
      // @ts-expect-error no amount
      { state: 'triedToSend' },
      // @ts-expect-error nothing said of a completed receive
      { state: 'mismatch' },
    ]
    expect(typed).toHaveLength(8)
  })
})

// Every combination of what the reads can answer, each named by a label, so the table below states the rule a second
// time and is not the code read back.
describe('the verdict over the whole product of its inputs', () => {
  type RLabel = 'completed' | 'shared' | 'held' | 'failed'
  type SLabel = 'completed' | 'pending' | 'failed'
  type QLabel = 'inShared' | 'inHeld' | 'inReturned' | 'outShared' | 'outHeld' | 'outReturned'
  type FLabel = 'none' | 'inCompleted' | 'outCompleted' | 'inPending' | 'inFailed'
  type Case = {
    connected: boolean
    invoice: 'unreadable' | 'unanswered' | 'testnet' | 'mainnet'
    proves: boolean
    amount: 'same' | 'other' | 'none'
    old: boolean
    R: RLabel[] | null
    S: SLabel[]
    Q: QLabel[] | null
    F: FLabel
  }

  // Each source has an amount of its own, so the one shown names where it came from. The three the paper's own
  // amount stands for are within a sat of it.
  const PAPER_OTHER = 210_000
  const R_SATS = { completed: 21_000, shared: 20_999, held: 1, failed: 20_000 }
  const S_SATS = { completed: 4_200, pending: 4_300, failed: 4_400 }
  const Q_SATS = { inShared: 21_001, inHeld: 1, inReturned: 19_000, outShared: 5_100, outHeld: 5_200, outReturned: 5_300 }
  const F_SATS = { inCompleted: 21_000, outCompleted: 6_100, inPending: 6_200, inFailed: 6_300 }

  const R_RECORD: Record<RLabel, Partial<OwnPayment>> = {
    completed: { status: 'complete', htlc: 'shared' },
    shared: { status: 'pending', htlc: 'shared' },
    held: { status: 'pending', htlc: 'held' },
    failed: { status: 'failed', htlc: 'returned' },
  }
  const S_RECORD: Record<SLabel, Partial<OwnPayment>> = {
    completed: { status: 'complete', htlc: 'shared' },
    pending: { status: 'pending', htlc: 'held' },
    failed: { status: 'failed', htlc: 'returned' },
  }
  const Q_HTLC = { Shared: 'shared', Held: 'held', Returned: 'returned' } as const

  const listOf = ({ R, S }: Case): OwnPayment[] | null =>
    R && [
      ...R.map(r => own({ id: `R ${r}`, amountSat: R_SATS[r], ...R_RECORD[r] })),
      ...S.map(s => own({ id: `S ${s}`, direction: 'sent', amountSat: S_SATS[s], ...S_RECORD[s] })),
    ]
  const lookupOf = ({ Q }: Case): AskedPayment[] | null =>
    Q &&
    Q.map(q =>
      asked({
        id: `Q ${q}`,
        direction: q.startsWith('in') ? 'received' : 'sent',
        amountSat: Q_SATS[q],
        htlc: Q_HTLC[q.replace(/^in|^out/, '') as keyof typeof Q_HTLC],
      }),
    )
  const foundOf = ({ F }: Case): OwnPayment[] => {
    if (F === 'none') {
      return []
    }
    const status = F.endsWith('Completed') ? 'complete' : F === 'inPending' ? 'pending' : 'failed'
    return [own({ id: `F ${F}`, direction: F.startsWith('in') ? 'received' : 'sent', status, amountSat: F_SATS[F] })]
  }
  const factsFor = (c: Case): ReceiptFacts => ({
    connected: c.connected,
    preimage: c.proves ? PREIMAGE : OTHER_PREIMAGE,
    invoice:
      c.invoice === 'unreadable' || c.invoice === 'unanswered'
        ? c.invoice
        : invoiceOf({
            mainnet: c.invoice === 'mainnet',
            amountMsat: c.amount === 'none' ? null : BigInt(c.amount === 'same' ? PAPER_SATS : PAPER_OTHER) * 1000n,
            madeAt: c.old ? AT_CUTOFF - 1 : AT_CUTOFF,
          }),
    list: listOf(c),
    lookup: lookupOf(c),
    found: foundOf(c),
  })

  const hasR = (c: Case, r: RLabel) => c.R?.includes(r) === true || (r === 'completed' && c.F === 'inCompleted')
  const hasS = (c: Case, s: SLabel) => (c.R !== null && c.S.includes(s)) || (s === 'completed' && c.F === 'outCompleted')
  const hasQ = (c: Case, q: QLabel) => c.Q?.includes(q) === true
  const other = (c: Case) => c.amount === 'other'

  // The table of the verdict, first that holds wins.
  const TABLE: [string, (c: Case) => boolean][] = [
    ['unreadable', c => c.invoice === 'unreadable'],
    ['cannotTell', c => c.invoice === 'unanswered'],
    ['testnet', c => c.invoice === 'testnet'],
    ['mismatch', c => !c.proves],
    ['received', c => hasR(c, 'completed') && !other(c)],
    ['otherAmount', c => hasR(c, 'completed')],
    ['sent', c => hasS(c, 'completed')],
    ['onItsWay', c => hasR(c, 'shared') || hasQ(c, 'inShared')],
    ['notCompleted', c => hasR(c, 'failed') || hasQ(c, 'inReturned')],
    ['triedToSend', c => (hasS(c, 'pending') || hasS(c, 'failed')) && c.Q !== null && !c.Q.some(q => q.startsWith('in'))],
    ['notHere', c => c.R?.length === 0 && c.S.length === 0 && c.Q?.length === 0 && !c.old],
    ['cannotTell', () => true],
  ]

  const R: (RLabel[] | null)[] = [null, [], ['completed'], ['shared'], ['held'], ['failed'], ['failed', 'completed'], ['failed', 'shared'], ['held', 'failed'], ['held', 'completed']]
  const S: SLabel[][] = [[], ['completed'], ['pending'], ['failed'], ['failed', 'completed']]
  const Q: (QLabel[] | null)[] = [null, [], ['inShared'], ['inHeld'], ['inReturned'], ['outShared'], ['outHeld'], ['outReturned'], ['inReturned', 'inShared'], ['outReturned', 'inHeld']]
  const F: FLabel[] = ['none', 'inCompleted', 'outCompleted', 'inPending', 'inFailed']
  const BOTH = [true, false]

  const cases: Case[] = []
  for (const connected of BOTH)
    for (const invoice of ['unreadable', 'unanswered', 'testnet', 'mainnet'] as const)
      for (const proves of BOTH)
        for (const amount of ['same', 'other', 'none'] as const)
          for (const old of BOTH)
            for (const r of R)
              for (const s of S) for (const q of Q) for (const f of F) cases.push({ connected, invoice, proves, amount, old, R: r, S: s, Q: q, F: f })
  const judged = cases.map(c => {
    const facts = factsFor(c)
    return { c, facts, verdict: verdictOf(facts) }
  })
  const broken = (holds: (row: (typeof judged)[number]) => boolean) => judged.filter(row => !holds(row)).map(row => row.c)

  test('is whole, and reaches every state', () => {
    expect(cases).toHaveLength(2 * 4 * 2 * 3 * 2 * R.length * S.length * Q.length * F.length)
    expect(new Set(judged.map(row => row.verdict.state)).size).toBe(11)
  })

  test('is the first line of the table that holds', () => {
    expect(broken(({ c, verdict }) => verdict.state === TABLE.find(([, holds]) => holds(c))![0])).toEqual([])
  })

  test('says received, or another amount, only with a completed receive of the record (I1)', () => {
    expect(
      broken(({ facts, verdict }) => {
        if (verdict.state !== 'received' && verdict.state !== 'otherAmount') {
          return true
        }
        const { payment } = verdict
        return (
          payment.direction === 'received' &&
          payment.status === 'complete' &&
          [...(facts.list ?? []), ...facts.found].includes(payment)
        )
      }),
    ).toEqual([])
  })

  test('says not here only with both answers empty and a recent invoice (I3)', () => {
    expect(
      broken(
        ({ facts, verdict }) =>
          verdict.state !== 'notHere' || (facts.list?.length === 0 && facts.lookup?.length === 0 && (facts.invoice as ReceiptInvoice).madeAt >= AT_CUTOFF),
      ),
    ).toEqual([])
  })

  test('is a mismatch for a wrong proof whatever the wallet holds (I4)', () => {
    expect(broken(({ c, verdict }) => c.invoice !== 'mainnet' || c.proves === (verdict.state !== 'mismatch'))).toEqual([])
  })

  test('is the same with a held receive beside anything else, and never leans on one (I7)', () => {
    const without = <T,>(items: T[] | null, held: T): T[] | null => items && items.filter(item => item !== held)
    expect(
      broken(({ c, verdict }) => {
        if (!c.R?.includes('held') && !c.Q?.includes('inHeld')) {
          return true
        }
        const bare = verdictOf(factsFor({ ...c, R: without(c.R, 'held'), Q: without(c.Q, 'inHeld') }))
        // Taken away, the two answers can be empty, which the held one kept them from being.
        return ['notHere', 'triedToSend'].includes(bare.state) || JSON.stringify(bare) === JSON.stringify(verdict)
      }),
    ).toEqual([])
    expect(broken(({ c, verdict }) => !(c.R?.includes('held') || c.Q?.includes('inHeld')) || verdict.state !== 'notHere')).toEqual([])
  })

  test('shows the amount of the record or of the lookup, never of the paper (I8)', () => {
    const FROM: Record<string, number[]> = {
      received: [R_SATS.completed, F_SATS.inCompleted],
      otherAmount: [R_SATS.completed, F_SATS.inCompleted],
      sent: [S_SATS.completed, F_SATS.outCompleted],
      onItsWay: [R_SATS.shared, Q_SATS.inShared],
      notCompleted: [R_SATS.failed, Q_SATS.inReturned],
      triedToSend: [S_SATS.pending, S_SATS.failed],
    }
    expect(
      broken(({ verdict }) => {
        const amounts = FROM[verdict.state]
        const amount = 'payment' in verdict ? verdict.payment.amountSat : 'amountSat' in verdict ? verdict.amountSat : null
        return amounts ? amounts.includes(amount!) : amount === null
      }),
    ).toEqual([])
    expect(
      broken(({ c, verdict }) => verdict.state !== 'onItsWay' || verdict.otherAmount === other(c)),
    ).toEqual([])
    expect(
      broken(({ c, verdict }) => verdict.state !== 'notCompleted' || verdict.historyIncomplete === (c.Q === null)),
    ).toEqual([])
  })

  test('gives the network before the list as the reason it cannot tell', () => {
    expect(
      broken(({ c, verdict }) => {
        if (verdict.state !== 'cannotTell') {
          return true
        }
        const silent = c.invoice === 'unanswered' ? !c.connected : !c.connected || c.Q === null
        const reason = silent ? 'offline' : c.invoice === 'unanswered' || c.R === null ? 'failedRead' : 'notUpdated'
        return verdict.reason === reason
      }),
    ).toEqual([])
  })

  test('asks the operators only where the paper and the list leave the answer open', () => {
    expect(
      broken(({ c, facts }) => {
        const closed = c.invoice !== 'mainnet' || !c.proves || (c.R !== null && (c.R.includes('completed') || c.S.includes('completed')))
        return needsLookup(facts) === !closed
      }),
    ).toEqual([])
  })
})
