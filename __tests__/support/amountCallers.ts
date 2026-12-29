import type React from 'react'
import type { AmountSheet } from '../../src/components/AmountSheet'
import { parseAmountSat, parseConvertAmount } from '../../src/wallet/amount'

type SheetProps = React.ComponentProps<typeof AmountSheet>

const FIAT = { fiatRate: 500_000, fiatCurrency: 'BRL' } as const
const base = {
  visible: true,
  initial: '',
  onConfirm: () => undefined,
  onClose: () => undefined,
}

// The amount sheet as each screen draws it once every read has answered. Send is at its fullest: a
// lightning address that takes a note, with its limits, the balance and the way to spend all of it.
export const AMOUNT_CALLERS = {
  Send: {
    ...base,
    ...FIAT,
    unit: 'sats',
    allowDecimal: false,
    satsBtcToggle: true,
    min: 1,
    max: 1_000_000,
    available: 100_000,
    onUseAll: () => undefined,
    commentMax: 120,
    title: 'Pay Alice Moreau',
    parse: parseAmountSat,
  },
  Receive: {
    ...base,
    ...FIAT,
    unit: 'sats',
    allowDecimal: false,
    satsBtcToggle: true,
    parse: parseAmountSat,
  },
  Convert: {
    ...base,
    unit: 'USDB',
    allowDecimal: true,
    tokenBounds: { decimals: 6, available: 21_000_000n },
    parse: parseConvertAmount,
  },
  Redeem: {
    ...base,
    ...FIAT,
    unit: 'sats',
    allowDecimal: false,
    satsBtcToggle: true,
    min: 1_000,
    max: 100_000,
    parse: parseAmountSat,
  },
} satisfies Record<string, SheetProps>

export type AmountCaller = keyof typeof AMOUNT_CALLERS
