import { ALLOWANCE_TOKEN, type AllowanceDraft, type AllowanceView } from './allowance'
import { withUnit } from './amount'
import { formatTokenBalance } from './assets'
import { decimalMark, localizeAmount } from './fiat'
import { formatBaseUnitsExact } from './sparkConvert'

// USDB amounts of the charges screens, in base units (trap 33), formatted as the app formats USDB
// elsewhere. Number() is exact here: a USDB amount past 2^53 base units is past nine billion dollars.

/** The amount alone, for a line that names the unit once, as "Used 2.10 of 21.00 USDB". */
export function usdbAmount(units: bigint): string {
  return localizeAmount(formatTokenBalance(Number(units), ALLOWANCE_TOKEN.decimals, ALLOWANCE_TOKEN.fiatId))
}

/** The amount with its ticker. */
export function usdbFigure(units: bigint): string {
  return withUnit(usdbAmount(units), ALLOWANCE_TOKEN.ticker)
}

/**
 * The exact amount as the app writes it into an amount field, with the language's decimal mark and no
 * group mark, which `parseAllowanceAmount` refuses, so the field reads back the same base units.
 */
export function usdbFieldText(units: bigint): string {
  return formatBaseUnitsExact(units, ALLOWANCE_TOKEN.decimals).replace('.', decimalMark())
}

/** An AllowanceView as a navigation param: params are serialized, and a bigint is not. */
export type AllowanceViewParam = {
  [K in keyof AllowanceView]: AllowanceView[K] extends bigint
    ? string
    : AllowanceView[K] extends bigint | null
      ? string | null
      : AllowanceView[K] extends bigint | undefined
        ? string | undefined
        : AllowanceView[K]
}

export function viewToParam(view: AllowanceView): AllowanceViewParam {
  return {
    ...view,
    maxPerPayment: view.maxPerPayment === null ? null : view.maxPerPayment.toString(),
    maxTotal: view.maxTotal === null ? null : view.maxTotal.toString(),
    spentAmount: view.spentAmount.toString(),
    expiryTime: view.expiryTime.toString(),
    createdAt: view.createdAt?.toString(),
  }
}

export function viewFromParam(p: AllowanceViewParam): AllowanceView {
  return {
    ...p,
    maxPerPayment: p.maxPerPayment === null ? null : BigInt(p.maxPerPayment),
    maxTotal: p.maxTotal === null ? null : BigInt(p.maxTotal),
    spentAmount: BigInt(p.spentAmount),
    expiryTime: BigInt(p.expiryTime),
    createdAt: p.createdAt === undefined ? undefined : BigInt(p.createdAt),
  }
}

/** A draft as a navigation param, its amounts and expiry as decimal strings. */
export type AllowanceDraftParam = Omit<AllowanceDraft, 'maxTotal' | 'maxPerPayment' | 'expiryTime'> & {
  maxTotal: string
  maxPerPayment: string
  expiryTime: string
}

export function draftToParam(draft: AllowanceDraft): AllowanceDraftParam {
  return {
    ...draft,
    maxTotal: draft.maxTotal.toString(),
    maxPerPayment: draft.maxPerPayment.toString(),
    expiryTime: draft.expiryTime.toString(),
  }
}

export function draftFromParam(p: AllowanceDraftParam): AllowanceDraft {
  return { ...p, maxTotal: BigInt(p.maxTotal), maxPerPayment: BigInt(p.maxPerPayment), expiryTime: BigInt(p.expiryTime) }
}
