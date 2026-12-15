import { accountIdentities, isAllowanceIdentity } from '../src/wallet/allowanceIdentity'

// The public BIP39 test phrase. These keys are what Breez SDK 0.29.0 answered in getInfo().identityPubkey
// on 14/12/2026 for accounts 1 and 2 of it, measured on the SDK, not computed by the code under test.
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ID1 = '0281363910b0dc0015a4a25e758da30f0e28388ea5252c0e3713936f2d4ef7d3d5'
const ID2 = '02c3e8e07a0030b14fde3d88ea15345683c4dedf510ff850a5695c208520fd806d'
// m/8797555'/0'/0', which neither account opens.
const CONTROL = '02698b27ac308b275671b3ca25436346469d04a5bba578ae39feba1d65897a6abc'
const TREZOR_ID1 = '029d5d66e451d1ca276dbbb8cebf2b3abe3853b343559e77e5af36af7985d4e04a'
const TREZOR_ID2 = '03b94a3cc98445e13d9624d99bfce3b7d94b6424b7f32a402099a2c980c90f52f5'

test('derives the identities the SDK answers for accounts 1 and 2', async () => {
  await expect(accountIdentities(WORDS, undefined)).resolves.toEqual({ id1: ID1, id2: ID2 })
})

test('the passphrase selects other identities, the ones the SDK answers with it', async () => {
  await expect(accountIdentities(WORDS, 'TREZOR')).resolves.toEqual({ id1: TREZOR_ID1, id2: TREZOR_ID2 })
})

test('the negative control matches neither account', async () => {
  const ids = await accountIdentities(WORDS, undefined)
  expect(ids.id1).not.toBe(CONTROL)
  expect(ids.id2).not.toBe(CONTROL)
  expect(isAllowanceIdentity(CONTROL, ids)).toBe(false)
})

test('only account 2 of these words proves the instance', async () => {
  const ids = await accountIdentities(WORDS, undefined)
  expect(isAllowanceIdentity(ID2, ids)).toBe(true)
  expect(isAllowanceIdentity(ID2.toUpperCase(), ids)).toBe(true)
  // A builder that ignored the account number opens account 1.
  expect(isAllowanceIdentity(ID1, ids)).toBe(false)
  // Account 2 of other words, as after a switch.
  expect(isAllowanceIdentity(TREZOR_ID2, ids)).toBe(false)
  expect(isAllowanceIdentity('', ids)).toBe(false)
})

test('an id2 equal to id1 proves nothing, whatever the instance answers', () => {
  expect(isAllowanceIdentity(ID2, { id1: ID2, id2: ID2 })).toBe(false)
})
