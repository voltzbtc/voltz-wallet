import { CLAIM_VBYTES, DUST_SAT, receiveMinimumSat } from '../src/wallet/depositMinimum'

// The ceiling spark.ts gives the automatic claim at a rate: (rate + 1) x 99 plus 0.1% of the amount.
const ceiling = (rate: number, amount: number) => (rate + 1) * CLAIM_VBYTES + Math.floor(amount * 0.001)

const RATES = [0, 1, 4, 50, 500]

describe('receiveMinimumSat', () => {
  test.each(RATES)('at %i sat/vB the advised amount clears dust under the claim ceiling', rate => {
    const x = receiveMinimumSat(rate)!
    expect(x - ceiling(rate, x)).toBeGreaterThanOrEqual(DUST_SAT)
    expect(x % 100).toBe(0)
  })

  // The rate may rise before the payment matures, so the figure still clears dust at twice the rate.
  test.each(RATES.filter(rate => rate > 0))('at %i sat/vB it still clears dust if the rate doubles', rate => {
    const x = receiveMinimumSat(rate)!
    expect(x - ceiling(2 * rate, x)).toBeGreaterThanOrEqual(DUST_SAT)
  })

  // The board's figure at 4 sat/vB, checked against the formula: (330 + 2 x 5 x 99) / 0.999 = 1 321.3.
  test.each([
    [0, 600],
    [1, 800],
    [4, 1400],
    [50, 10_500],
    [500, 99_700],
  ])('at %i sat/vB it advises %i sats', (rate, expected) => {
    expect(receiveMinimumSat(rate)).toBe(expected)
  })

  test.each([NaN, -1, Infinity])('names no figure for a rate of %p', rate => {
    expect(receiveMinimumSat(rate)).toBeNull()
  })
})
