import { onRampsFor } from '../src/wallet/onRamps'

jest.mock('../src/config', () => ({ getSatsfactionPartnerId: jest.fn(() => null) }))

// Buy lists Satsfaction once its partner id is set, first on a phone in Brazil and second elsewhere.
describe('the providers Buy lists', () => {
  test.each([
    ['a phone in Brazil', 'BR', ['satsfaction', 'moonpay']],
    ['a region read in lowercase', 'br', ['satsfaction', 'moonpay']],
    ['a phone elsewhere', 'PT', ['moonpay', 'satsfaction']],
    ['a phone with no region', '', ['moonpay', 'satsfaction']],
  ])('with the id set, %s', (_name, country, order) => {
    expect(onRampsFor(country, true)).toEqual(order)
  })

  test.each(['BR', 'US', ''])('without the id, MoonPay alone in %p', country => {
    expect(onRampsFor(country, false)).toEqual(['moonpay'])
  })

  test('reads the id when not told', () => {
    expect(onRampsFor('BR')).toEqual(['moonpay'])
  })
})
