// What the wallet and the Spark operators answer about the payment of a receipt, one entry per verdict, and the
// texts the camera is handed. The app reads all of it through its own spark.ts and reaches the verdict itself.
//
//   list      the wallet's own payments of the invoice's hash, or 'fails'
//   lookup    the operators' payments of it, 'fails' or 'waits'
//   proof     'other' for one that is not the invoice's
//   amount, madeAt, network   what the invoice says, where it is not the usual one
import { HASH, INVOICE, PREIMAGE } from './figures'

const PAID = { received: true, status: 'Completed', sats: 21_000, htlc: 'PreimageShared' }
const RETURNED = { received: true, status: 'Failed', sats: 21_000, htlc: 'Returned' }

export const RECEIPTS = {
  received: { list: [PAID] },
  'received-no-amount': { list: [PAID], amount: null },
  'other-amount': { list: [{ ...PAID, sats: 2_100 }] },
  'on-its-way': { list: [{ ...PAID, status: 'Pending' }], lookup: [PAID] },
  'not-completed': { lookup: [RETURNED] },
  'not-completed-incomplete': { list: [RETURNED], lookup: 'fails' },
  sent: { list: [{ ...PAID, received: false }] },
  'tried-to-send': { list: [{ ...RETURNED, received: false }] },
  mismatch: { proof: 'other' },
  'mismatch-received': { proof: 'other', list: [PAID] },
  'test-network': { network: 'Testnet3' },
  'not-here': {},
  'cannot-tell-offline': { lookup: 'fails' },
  'cannot-tell-failed-read': { list: 'fails' },
  // Before the operators hold the data of every transfer, so their empty answer proves nothing.
  'cannot-tell-not-updated': { madeAt: Date.UTC(2026, 0, 21) / 1000 },
  reading: { lookup: 'waits' },
}

const OTHER = '21'.repeat(32)
export const OTHER_HASH = OTHER

export const receiptParams = name => ({ invoice: INVOICE, preimage: RECEIPTS[name].proof === 'other' ? OTHER : PREIMAGE })

const PAGE = 'https://www.usevoltz.app/pt-br/r'
const link = (format, ...parts) => `${PAGE}#${[format, ...parts].join('.')}`.replace(/#.*/, end => end.toUpperCase())

export const PASTES = {
  receipt: link(1, INVOICE, PREIMAGE),
  damaged: link(1, INVOICE, PREIMAGE.slice(0, 21)),
  newer: link(2, INVOICE, PREIMAGE),
  several: `${link(1, INVOICE, PREIMAGE)}\n${link(1, INVOICE, OTHER)}`,
  'other-kind': `https://mempool.space/tx/${HASH}`,
  'not-a-receipt': 'https://example.com/21',
}
