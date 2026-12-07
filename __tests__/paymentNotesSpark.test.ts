import RNFS from 'react-native-fs'
import { connect, PaymentType } from '@breeztech/breez-sdk-spark-react-native'
import { setNote } from '../src/wallet/paymentNotes'
import { connectSpark, disconnectSpark, sparkGetPayment, sparkListHistory, sparkNotesWalletId } from '../src/wallet/spark'
import { getActiveWalletId } from '../src/wallet/walletRegistry'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
// The session's active wallet: the decoy session answers its one wallet here, whatever the SDK is on.
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'w_a'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const sdk = (
  jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __sdkInstance: Record<'listPayments' | 'getPayment', jest.Mock>
  }
).__sdkInstance

const PAY = 'pay-1'
const payment = {
  id: PAY,
  paymentType: PaymentType.Send,
  status: 0,
  amount: 21n,
  fees: 0n,
  timestamp: 1n,
  details: undefined,
}

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  jest.mocked(getActiveWalletId).mockResolvedValue('w_a')
  jest.mocked(connect).mockResolvedValue(sdk as never)
  await disconnectSpark().catch(() => undefined)
  await connectSpark('abandon abandon abandon', 'w_a')
  sdk.listPayments.mockResolvedValue({ payments: [payment, { ...payment, id: 'pay-2' }] })
  sdk.getPayment.mockResolvedValue({ payment })
  // The same payment id in two wallets, each with its own note (I1).
  await setNote('w_a', PAY, 'Pizza with Alice')
  await setNote('w_b', PAY, 'From the other wallet')
})

afterEach(() => {
  jest.restoreAllMocks()
})

test("the list and one payment's read carry the connected wallet's note", async () => {
  const [noted, plain] = await sparkListHistory()

  expect(noted.note).toBe('Pizza with Alice')
  expect(plain.note).toBeUndefined()
  expect((await sparkGetPayment(PAY)).note).toBe('Pizza with Alice')
  expect(await sparkNotesWalletId()).toBe('w_a')
})

// The decoy session, with the SDK still on the wallet before it, reaches no note of that wallet (I11).
test('a connection that is not the session active wallet reads no note', async () => {
  jest.mocked(getActiveWalletId).mockResolvedValue('w_decoy')

  const rows = await sparkListHistory()

  expect(rows.map(row => row.note)).toEqual([undefined, undefined])
  expect((await sparkGetPayment(PAY)).note).toBeUndefined()
  expect(await sparkNotesWalletId()).toBeNull()
})

test('no connection names no wallet for notes', async () => {
  await disconnectSpark()

  expect(await sparkNotesWalletId()).toBeNull()
})

test('an active wallet that cannot be read leaves the rows without notes and the list standing', async () => {
  jest.mocked(getActiveWalletId).mockRejectedValue(new Error('registry unreadable'))

  const rows = await sparkListHistory()

  expect(rows.map(row => row.id)).toEqual([PAY, 'pay-2'])
  expect(rows.map(row => row.note)).toEqual([undefined, undefined])
})

test('a note file the platform refuses leaves the rows without notes and the list standing', async () => {
  const real = RNFS.readFile.bind(RNFS)
  jest.spyOn(RNFS, 'readFile').mockImplementation((async (at: string, encoding?: string) => {
    if (at.includes('payment-notes')) {
      throw new Error('EACCES')
    }
    return real(at, encoding)
  }) as never)

  const rows = await sparkListHistory()

  expect(rows.map(row => row.id)).toEqual([PAY, 'pay-2'])
  expect(rows[0].note).toBeUndefined()
})
