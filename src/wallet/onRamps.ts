import { SATSFACTION_PARTNER_ID } from './satsfactionWidget'

// The providers Buy lists on Android, each the one who sells and answers for the purchase. Satsfaction
// takes Pix in Brazil, MoonPay takes cards in many countries. A phone in Brazil sees Pix first, and both
// stay listed anywhere, since the product is international. Satsfaction is listed once Satsfaction has
// given the Voltz its partner id, since its page opens nothing before that.
export type OnRamp = 'satsfaction' | 'moonpay'

export function onRampsFor(country: string, satsfactionReady: boolean = SATSFACTION_PARTNER_ID !== null): OnRamp[] {
  if (!satsfactionReady) {
    return ['moonpay']
  }
  return country.toUpperCase() === 'BR' ? ['satsfaction', 'moonpay'] : ['moonpay', 'satsfaction']
}
