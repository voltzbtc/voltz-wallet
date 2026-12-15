import { bech32m } from '@scure/base'
import {
  DEFAULT_VALIDITY,
  VOLTZ_SPARK_ADDRESSES,
  formState,
  readAllowanceForm,
  type AllowanceForm,
  type OwnAddressRead,
} from '../src/wallet/allowance'

// The payer's new authorization as pure steps: the form's Revisar (T3), the review and authorize run with
// its top-up (T4), how an unknown create is found again, and the move between the two accounts (T6).

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map(b => parseInt(b, 16)))

// A plain Spark address for a key, or an invoice when fields follow the key.
function addressOf(key: string, prefix = 'spark', extra: number[] = []): string {
  return bech32m.encode(prefix, bech32m.toWords(Uint8Array.from([0x0a, 0x21, ...hex(key), ...extra])), false)
}

const OWN_KEY = `02${'11'.repeat(32)}`
const ACCOUNT2_KEY = `03${'22'.repeat(32)}`
const OTHER_KEY = `02${'33'.repeat(32)}`
const OWN = [addressOf(OWN_KEY), addressOf(ACCOUNT2_KEY)]
const OTHER = addressOf(OTHER_KEY)
const NOW_MS = Date.UTC(2026, 11, 14, 12, 0, 0)

const form = (over: Partial<AllowanceForm> = {}): AllowanceForm => ({
  who: OTHER,
  name: 'Aluguel',
  total: '100',
  perCharge: null,
  chip: DEFAULT_VALIDITY,
  ...over,
})

const ownRead: OwnAddressRead = { kind: 'read', addresses: OWN }

describe('the form: what lets Revisar go (T3)', () => {
  test('every field read and the own addresses answered make the draft', () => {
    const state = formState(form(), ownRead, NOW_MS)
    expect(state).toEqual({ errors: {}, checking: false, notice: null, draft: expect.any(Object) })
    expect(state.draft).toEqual((readAllowanceForm(form(), OWN, NOW_MS) as { draft: unknown }).draft)
  })

  test('while the own addresses are out, Revisar waits with no error under the address (M2)', () => {
    expect(formState(form(), 'inFlight', NOW_MS)).toEqual({ errors: {}, checking: true, notice: null, draft: null })
  })

  test.each([
    ['failed', { kind: 'failed', cause: new Error('network') }],
    ['unanswered', { kind: 'unanswered' }],
    ['discarded', { kind: 'discarded' }],
  ] as [string, OwnAddressRead][])('a read %s speaks of the connection, never of a wrong address (M1, trap 26)', (_name, read) => {
    const state = formState(form(), read, NOW_MS)
    expect(state.errors).toEqual({ who: { key: 'allowance.err.offline' } })
    expect(state.draft).toBeNull()
    expect(state.checking).toBe(false)
  })

  test("the wallet's own address, either account's, is refused once the read answered", () => {
    for (const mine of OWN) {
      const state = formState(form({ who: mine }), ownRead, NOW_MS)
      expect(state.errors).toEqual({ who: { key: 'allowance.form.err.own' } })
      expect(state.draft).toBeNull()
    }
  })

  test("in the decoy session only the session wallet's addresses are its own", () => {
    const decoy: OwnAddressRead = { kind: 'read', addresses: [addressOf(OTHER_KEY)] }
    expect(formState(form({ who: OWN[0] }), decoy, NOW_MS).draft).not.toBeNull()
    expect(formState(form({ who: OTHER }), decoy, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.own' })
  })

  test('an address refused by its shape says so at once, whatever the read', () => {
    const invoice = addressOf(OTHER_KEY, 'spark', [0x12, 0x00])
    for (const read of ['inFlight', { kind: 'unanswered' }, ownRead] as OwnAddressRead[]) {
      expect(formState(form({ who: 'bc1qnotspark' }), read, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.notSpark' })
      expect(formState(form({ who: invoice }), read, NOW_MS).errors.who).toEqual({ key: 'allowance.form.err.invoice' })
      expect(formState(form({ who: VOLTZ_SPARK_ADDRESSES[0] }), read, NOW_MS).errors.who).toEqual({
        key: 'allowance.form.err.voltz',
      })
    }
    expect(formState(form({ who: 'bc1qnotspark' }), 'inFlight', NOW_MS).checking).toBe(false)
  })

  test('an amount error keeps Revisar off even with the address answered', () => {
    const state = formState(form({ total: '0' }), ownRead, NOW_MS)
    expect(state.errors).toEqual({ total: { key: 'allowance.form.err.zero' } })
    expect(state.draft).toBeNull()
    expect(formState(form({ perCharge: '101' }), ownRead, NOW_MS).errors).toEqual({
      perCharge: { key: 'allowance.form.err.perAboveTotal' },
    })
  })

  test('an amount error shows while the address is still out, and Revisar stays off', () => {
    const state = formState(form({ total: '1.1234567' }), 'inFlight', NOW_MS)
    expect(state.errors).toEqual({ total: { key: 'allowance.form.err.decimals', count: 6 } })
    expect(state.checking).toBe(true)
    expect(state.draft).toBeNull()
  })

  test('an exit begun with the form open holds Revisar with its line', () => {
    expect(formState(form(), ownRead, NOW_MS, true)).toEqual({
      errors: {},
      checking: false,
      notice: 'allowance.err.exitHeld',
      draft: null,
    })
  })
})
