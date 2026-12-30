// The walk's stand-in for the wallet SDK. Every export is the real binding's except `connect`, which
// answers with an instance that holds invented figures and reaches no network, and `SdkBuilder`, which is
// refused. A call the instance does not know is refused, and none it knows sends anything, so no money can
// move.
import * as real from '@breeztech/breez-sdk-spark-react-native'
import { walk } from './walk'
import {
  BALANCE_SATS, BITCOIN_ADDRESS, chargeOf, CONTACTS, DEPIX, DOMAIN, HASH, INVOICE, LN_NAME, PREIMAGE, PUBKEY, RATES,
  SPARK_ADDRESS, TOKENS, USDB, metadataOf,
} from './figures'
import { OTHER_HASH, RECEIPTS } from './receipts'

export * from '@breeztech/breez-sdk-spark-react-native'

const COINS = require('./coins.json')
const { PaymentDetails, PaymentMethod, PaymentStatus, PaymentType } = real

const nowSec = () => Math.floor(Date.now() / 1000)
const HOUR = 3600
const DAY = 24 * HOUR
const source = { bip21Uri: undefined, bip353Address: undefined }
const refuse = what => async () => {
  throw new Error(`walk stand-in: ${what}`)
}

const receipt = () => RECEIPTS[walk.screen?.receipt]
const htlcOf = (paymentHash, status) => ({ paymentHash, preimage: PREIMAGE, expiryTime: 0n, status: real.SparkHtlcStatus[status] })

// Where a receipt is checked, only its own payment carries its hash.
const lightning = (description, htlc = htlcOf(receipt() ? OTHER_HASH : HASH, 'PreimageShared')) =>
  new PaymentDetails.Lightning({
    description,
    invoice: INVOICE,
    destinationPubkey: `03${'21'.repeat(32)}`,
    htlcDetails: htlc,
    lnurlPayInfo: undefined,
    lnurlWithdrawInfo: undefined,
    lnurlReceiveMetadata: undefined,
    conversionInfo: undefined,
  })
const spark = () => new PaymentDetails.Spark({ invoiceDetails: undefined, htlcDetails: undefined, conversionInfo: undefined })
const token = held =>
  new PaymentDetails.Token({
    metadata: metadataOf(held),
    txHash: '21'.repeat(32),
    txType: real.TokenTransactionType.Transfer,
    invoiceDetails: undefined,
    conversionInfo: undefined,
  })

// Newest first, as the SDK lists them: [seconds ago, received, amount, fee, method, details, status].
const LEDGER = [
  [0.4 * HOUR, true, 2_100n, 0n, PaymentMethod.Lightning, () => lightning('Two coffees and a slice of cake')],
  [3 * HOUR, false, 21_000n, 21n, PaymentMethod.Lightning, () => lightning('Bread, tomatoes and olive oil')],
  [5 * HOUR, true, 21_000_000n, 0n, PaymentMethod.Token, () => token(USDB)],
  [26 * HOUR, false, 210n, 0n, PaymentMethod.Spark, spark],
  [28 * HOUR, true, 21_021n, 0n, PaymentMethod.Lightning, () => lightning(undefined)],
  [30 * HOUR, false, 2_100_000_000n, 0n, PaymentMethod.Token, () => token(DEPIX)],
  [3 * DAY, true, 210_000n, 0n, PaymentMethod.Deposit, () => new PaymentDetails.Deposit({ txId: '21'.repeat(32), vout: 0 })],
  [4 * DAY, false, 2_121n, 2n, PaymentMethod.Lightning, () => lightning('Bus ticket')],
  [6 * DAY, false, 121_000n, 421n, PaymentMethod.Withdraw, () => new PaymentDetails.Withdraw({ txId: '12'.repeat(32) })],
  [9 * DAY, true, 42_100n, 0n, PaymentMethod.Lightning, () => lightning('Rent, my half')],
  [12 * DAY, true, 2_100_000n, 0n, PaymentMethod.Lightning, () => lightning('Invoice 21')],
  [15 * DAY, true, 121_210_000n, 0n, PaymentMethod.Token, () => token(USDB)],
  [21 * DAY, false, 12_100n, 12n, PaymentMethod.Lightning, () => lightning('Birthday present')],
]

const RECEIPT_AGE = 21 * 60
const receiptId = i => `walk-receipt-${i + 1}`

// The wallet's own record of the receipt's payment.
function receiptRows() {
  const { list = [] } = receipt() ?? {}
  return (list === 'fails' ? [] : list).map(({ received, status, sats, htlc }, i) => ({
    id: receiptId(i),
    paymentType: received ? PaymentType.Receive : PaymentType.Send,
    status: PaymentStatus[status],
    amount: BigInt(sats),
    fees: received ? 0n : 21n,
    timestamp: BigInt(nowSec() - RECEIPT_AGE),
    method: PaymentMethod.Lightning,
    details: lightning('Dois cafés e um bolo', htlcOf(HASH, htlc)),
    conversionDetails: undefined,
  }))
}

// What the operators hold of a payment hash.
async function fetchHtlcPayments({ paymentHash }) {
  const { lookup = [] } = receipt() ?? {}
  if (lookup === 'waits') {
    return new Promise(() => undefined)
  }
  if (lookup === 'fails') {
    throw new Error('walk stand-in: fetchHtlcPayments')
  }
  return {
    payments: lookup.map(({ received, sats, htlc }, i) => ({
      id: receiptId(i),
      paymentType: received ? PaymentType.Receive : PaymentType.Send,
      amountSats: BigInt(sats),
      timestamp: BigInt(nowSec() - RECEIPT_AGE),
      htlcDetails: htlcOf(paymentHash, htlc),
    })),
  }
}

function ledger() {
  const rows = LEDGER.map(([ago, received, amount, fees, method, details], i) => ({
    id: `walk-payment-${i + 1}`,
    paymentType: received ? PaymentType.Receive : PaymentType.Send,
    status: PaymentStatus.Completed,
    amount,
    fees,
    timestamp: BigInt(nowSec() - Math.round(ago)),
    method,
    details: details(),
    conversionDetails: undefined,
  }))
  if (walk.screen?.charge === 'paid') {
    rows.unshift({
      id: 'walk-charge',
      paymentType: PaymentType.Receive,
      status: PaymentStatus.Completed,
      amount: BigInt(chargeOf(walk.screen).sats),
      fees: 0n,
      timestamp: BigInt(nowSec() - 5),
      method: PaymentMethod.Lightning,
      details: lightning('walk'),
      conversionDetails: undefined,
    })
  }
  return [...receiptRows(), ...rows]
}

function listed(req) {
  // The check of a receipt reads the whole record in one call, with nothing left out of it.
  if (receipt()?.list === 'fails' && Object.values(req ?? {}).every(value => value === undefined)) {
    throw new Error('walk stand-in: listPayments')
  }
  const wanted = req?.assetFilter
  const rows = ledger().filter(p => {
    if (req?.typeFilter && !req.typeFilter.includes(p.paymentType)) {
      return false
    }
    if (req?.statusFilter && !req.statusFilter.includes(p.status)) {
      return false
    }
    if (req?.fromTimestamp !== undefined && p.timestamp < req.fromTimestamp) {
      return false
    }
    if (req?.paymentDetailsFilter && p.details.tag !== 'Lightning') {
      return false
    }
    const held = p.details.tag === 'Token' ? p.details.inner.metadata.identifier : null
    if (wanted?.tag === 'Bitcoin') {
      return held === null
    }
    return wanted?.tag !== 'Token' || held === (wanted.inner.tokenIdentifier ?? held)
  })
  const from = req?.offset ?? 0
  return rows.slice(from, from + (req?.limit ?? rows.length))
}

const bitcoinDetails = { address: BITCOIN_ADDRESS, network: real.BitcoinNetwork.Bitcoin, source }
const invoiceDetails = ({ amount = 21_000_000n, madeAt = nowSec(), network = 'Bitcoin' } = receipt() ?? {}) => ({
  amountMsat: amount ?? undefined,
  description: 'Bread, tomatoes and olive oil',
  descriptionHash: undefined,
  expiry: 3600n,
  invoice: { bolt11: INVOICE, source },
  minFinalCltvExpiryDelta: 18n,
  network: real.BitcoinNetwork[network],
  payeePubkey: PUBKEY,
  paymentHash: HASH,
  paymentSecret: HASH,
  routingHints: [],
  timestamp: BigInt(madeAt),
})

async function parse(input) {
  const text = String(input).toLowerCase()
  if (text.startsWith('lnbc')) {
    return { tag: 'Bolt11Invoice', inner: [invoiceDetails()] }
  }
  if (text.startsWith('bitcoin:')) {
    return {
      tag: 'Bip21',
      inner: [{
        amountSat: 210_000n, assetId: undefined, uri: String(input), extras: [], label: undefined, message: undefined,
        paymentMethods: [{ tag: 'BitcoinAddress', inner: [bitcoinDetails] }],
      }],
    }
  }
  if (text === BITCOIN_ADDRESS) {
    return { tag: 'BitcoinAddress', inner: [bitcoinDetails] }
  }
  if (text.startsWith('spark1')) {
    return {
      tag: 'SparkAddress',
      inner: [{ address: SPARK_ADDRESS, identityPublicKey: PUBKEY, network: real.BitcoinNetwork.Bitcoin, source }],
    }
  }
  if (text.endsWith(`@${DOMAIN}`)) {
    return {
      tag: 'LightningAddress',
      inner: [{
        address: text,
        payRequest: {
          callback: `https://${DOMAIN}/pay`, minSendable: 1_000n, maxSendable: 210_000_000n, metadataStr: '[["text/plain","Pay"]]',
          commentAllowed: 120, domain: DOMAIN, url: `https://${DOMAIN}/pay`, address: text, allowsNostr: false, nostrPubkey: undefined,
        },
      }],
    }
  }
  if (text.includes('tag=login')) {
    return { tag: 'LnurlAuth', inner: [{ k1: HASH, action: /action=(\w+)/.exec(text)?.[1] ?? 'login', domain: /^keyauth:\/\/([^/?]+)/.exec(text)?.[1], url: String(input) }] }
  }
  throw new Error('walk stand-in: parse')
}

async function prepareSendPayment(request) {
  const input = String(request.paymentRequest?.inner?.input ?? '').toLowerCase()
  const common = { tokenIdentifier: undefined, conversionEstimate: undefined, feePolicy: real.FeePolicy.FeesExcluded }
  if (input.includes(BITCOIN_ADDRESS)) {
    const speed = (l1, own) => ({ userFeeSat: own, l1BroadcastFeeSat: l1 })
    return {
      ...common,
      amount: request.amount ?? 210_000n,
      paymentMethod: new real.SendPaymentMethod.BitcoinAddress({
        address: bitcoinDetails,
        feeQuote: {
          id: 'walk-quote', expiresAt: BigInt(nowSec() + 3600), isEstimate: false,
          speedFast: speed(2_100n, 210n), speedMedium: speed(1_210n, 210n), speedSlow: speed(421n, 210n),
        },
      }),
    }
  }
  if (input.startsWith('spark1')) {
    return {
      ...common,
      amount: request.amount ?? 21_000n,
      paymentMethod: new real.SendPaymentMethod.SparkAddress({ address: SPARK_ADDRESS, fee: 0n, tokenIdentifier: undefined }),
    }
  }
  return {
    ...common,
    amount: request.amount ?? 21_000n,
    paymentMethod: new real.SendPaymentMethod.Bolt11Invoice({
      invoiceDetails: invoiceDetails(), sparkTransferFeeSats: undefined, lightningFeeSats: 21n,
    }),
  }
}

async function receivePayment({ paymentMethod }) {
  switch (paymentMethod.tag) {
    case 'BitcoinAddress':
      return { paymentRequest: BITCOIN_ADDRESS, fee: 0n, crossChainInfo: undefined }
    case 'SparkAddress':
    case 'SparkInvoice':
      return { paymentRequest: SPARK_ADDRESS, fee: 0n, crossChainInfo: undefined }
    case 'Bolt11Invoice':
      if (walk.screen?.invoice === 'waits') {
        return new Promise(() => undefined)
      }
      if (walk.screen?.invoice === 'fails') {
        throw new Error('walk stand-in: no invoice')
      }
      return { paymentRequest: INVOICE, fee: 0n, crossChainInfo: undefined }
    default:
      throw new Error('walk stand-in: receivePayment')
  }
}

const address = {
  description: `Pay ${LN_NAME}@${DOMAIN}`,
  lightningAddress: `${LN_NAME}@${DOMAIN}`,
  lnurl: { url: `lnurlp://${DOMAIN}/lnurlp/${LN_NAME}`, bech32: 'lnurl1dp68gurn8ghj7etcv9khqmr99e3k7mf0d3h82unvwqhhganhv4hkumm9nngv4e' },
  username: LN_NAME,
}

function instance() {
  const listeners = new Map()
  let n = 0
  const synced = () => ({ lastSyncError: undefined, lastSyncedAt: BigInt(nowSec()) })
  const known = {
    getInfo: async () => ({
      identityPubkey: PUBKEY,
      balanceSats: BALANCE_SATS,
      recoverableFundsSats: 0n,
      tokenBalances: new Map(
        TOKENS.map(({ token: held, balance }) => [held.identifier, { balance, tokenMetadata: metadataOf(held) }]),
      ),
      ...synced(),
    }),
    addEventListener: async listener => {
      const id = `walk_${++n}`
      listeners.set(id, listener)
      setTimeout(() => {
        const heard = listeners.get(id)
        if (heard) {
          Promise.resolve(heard.onEvent({ tag: real.SdkEvent_Tags.Synced })).catch(() => undefined)
        }
      }, 100)
      return id
    },
    removeEventListener: async id => listeners.delete(id),
    syncWallet: async () => synced(),
    disconnect: async () => undefined,
    parse,
    prepareSendPayment,
    receivePayment,
    fetchHtlcPayments,
    listPayments: async req => ({ payments: listed(req) }),
    getPayment: async ({ paymentId }) => {
      const payment = ledger().find(p => p.id === paymentId)
      if (!payment) {
        throw new Error('walk stand-in: getPayment')
      }
      return { payment }
    },
    // A price still on its way while the digits are typed, which then does not come.
    listFiatRates: async () => {
      if (walk.screen?.rates === 'failLate') {
        await new Promise(resolve => setTimeout(resolve, 9000))
        throw new Error('walk stand-in: listFiatRates')
      }
      return { rates: Object.entries(RATES).map(([coin, value]) => ({ coin, value })) }
    },
    listFiatCurrencies: async () => ({
      currencies: COINS.map(c => ({
        id: c.id,
        info: {
          name: c.id, fractionSize: c.fractionSize, spacing: undefined, uniqSymbol: undefined, localizedName: [], localeOverrides: [],
          symbol: { grapheme: c.symbol, template: undefined, rtl: undefined, position: undefined },
        },
      })),
    }),
    recommendedFees: async () => ({ fastestFee: 3n, halfHourFee: 2n, hourFee: 2n, economyFee: 1n, minimumFee: 1n }),
    fetchConversionLimits: async () => ({ minFromAmount: 1_000n, minToAmount: 1_000n }),
    getUserSettings: async () => ({
      sparkPrivateModeEnabled: true, stableBalanceActiveLabel: undefined, sparkMasterIdentityPublicKey: undefined,
    }),
    updateUserSettings: async () => undefined,
    listUnclaimedDeposits: async () => ({ deposits: [] }),
    listContacts: async () => CONTACTS,
    listWebhooks: async () => [],
    listTokenAllowances: async () => ({ allowances: [] }),
    getLightningAddress: async () => address,
    refundPendingConversions: async () => ({ refunded: 0, skipped: 0, failed: 0 }),
    getTokensMetadata: async req => ({
      tokensMetadata: TOKENS.map(({ token: held }) => metadataOf(held)).filter(m => req.tokenIdentifiers.includes(m.identifier)),
    }),
    signMessage: async () => ({ pubkey: PUBKEY, signature: '00' }),
    // The site takes the sign-in, and no site is called.
    lnurlAuth: async () => new real.LnurlCallbackStatus.Ok(),
  }
  return new Proxy(known, {
    get: (o, k) => (k in o || typeof k === 'symbol' || k === 'then' ? o[k] : refuse(String(k))),
  })
}

export async function connect() {
  return instance()
}

// The account for authorized charges is opened through the builder, which is refused, so no second wallet connects.
// A screen that reads that account says the read did not come and keeps what it was opened with.
export class SdkBuilder {
  constructor() {
    throw new Error('walk stand-in: SdkBuilder')
  }
}
