import { forgetProof } from '../src/wallet/webhook'
import { PUSH_REF_STATEMENT, isPushRef, pushRef } from '../src/wallet/pushRef'

// The gateway derives the same reference from the same secret (its test/pushRef.test.ts pins the same
// vector), so a change on either side shows as a red vector here or there. Computed outside node with
// `printf 'voltz-push-ref:v1' | openssl dgst -sha256 -hmac <secret>`, first 16 characters.
const SECRET = '5e'.repeat(32)
const REF = 'ff816ee4c42dbdc3'

test('the reference of a secret matches the golden vector', () => {
  expect(PUSH_REF_STATEMENT).toBe('voltz-push-ref:v1')
  expect(pushRef(SECRET)).toBe(REF)
})

test('the reference is 16 lowercase hex characters and changes with the secret', () => {
  expect(pushRef(SECRET)).toMatch(/^[0-9a-f]{16}$/)
  expect(pushRef('7a'.repeat(32))).not.toBe(REF)
})

test('the reference is no prefix of the forget proof made with the same secret', () => {
  expect(forgetProof('lnurl.usevoltz.app', `02${'1'.repeat(64)}`, SECRET).slice(0, 16)).not.toBe(REF)
})

test('only 16 lowercase hex characters read as a reference', () => {
  expect(isPushRef(REF)).toBe(true)
  for (const other of [REF.toUpperCase(), `${REF}0`, REF.slice(1), '', ' '.repeat(16), 16, null, undefined]) {
    expect(isPushRef(other)).toBe(false)
  }
})
