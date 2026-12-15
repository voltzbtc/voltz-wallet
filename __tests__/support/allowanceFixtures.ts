import RNFS from 'react-native-fs'
import { bech32m } from '@scure/base'
import * as bindingModule from '@breeztech/breez-sdk-spark-react-native'
import { ReceivePaymentMethod, SdkEvent_Tags, connect } from '@breeztech/breez-sdk-spark-react-native'
import { connectActiveSpark, disconnectSpark } from '../../src/wallet/spark'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN, type AllowanceDraft } from '../../src/wallet/allowance'
import { setSession } from '../../src/wallet/session'
import { getActiveWalletId } from '../../src/wallet/walletRegistry'

// The payer side of authorized charges over the SDK mock: the live connection of 'primary', synced, and
// account 2 built on demand, answering the identity of account 2 of the test words. A test file mocks
// config, seed, walletRegistry and fingerprint itself, as allowanceAccount.test.ts does, since jest.mock
// does not reach out of a support module.

// Identities Breez SDK 0.29.0 answered for the public BIP39 test words (allowanceIdentity.test.ts).
export const ID1 = '0281363910b0dc0015a4a25e758da30f0e28388ea5252c0e3713936f2d4ef7d3d5'
export const ID2 = '02c3e8e07a0030b14fde3d88ea15345683c4dedf510ff850a5695c208520fd806d'

const hex = (key: string): number[] => key.match(/../g)!.map(b => parseInt(b, 16))

// A plain mainnet Spark address of a compressed key, as allowance.test.ts builds them; `extra` fields
// after the key make it an invoice.
export function addressOf(key: string, extra: number[] = []): string {
  return bech32m.encode('spark', bech32m.toWords(Uint8Array.from([0x0a, 0x21, ...hex(key), ...extra])), false)
}

export const MAIN_ADDRESS = addressOf(ID1)
export const ACCOUNT2_ADDRESS = addressOf(ID2)
export const SPENDER = addressOf(`02${'33'.repeat(32)}`)
export const EXPIRY = 2_000_000_000n

export type AccountInstance = {
  getInfo: jest.Mock
  getUserSettings: jest.Mock
  updateUserSettings: jest.Mock
  receivePayment: jest.Mock
  createTokenAllowance: jest.Mock
  listTokenAllowances: jest.Mock
  revokeTokenAllowance: jest.Mock
  listPayments: jest.Mock
  prepareSendPayment: jest.Mock
  sendPayment: jest.Mock
  addEventListener: jest.Mock
  removeEventListener: jest.Mock
  disconnect: jest.Mock
}

type BuilderRecord = { accountNumber?: number; instance?: AccountInstance }

// Read from the module the code under test imports, as allowanceAccount.test.ts explains.
const binding = bindingModule as unknown as {
  __sdkInstance: Record<string, jest.Mock>
  __transferPrepared: (request: unknown) => unknown
  __allowance: {
    identityPubkey: string
    builders: BuilderRecord[]
    onBuild: ((instance: AccountInstance, record: BuilderRecord) => void | Promise<void>) | null
    reset: () => void
  }
}
export const main = binding.__sdkInstance
export const account = binding.__allowance

// The live connection prepares a token transfer as the SDK does between two Spark addresses, where its
// default prepares a Lightning payment.
export const transferPrepared = (request: unknown): unknown => binding.__transferPrepared(request)

export function mainPreparesTransfers(): void {
  main.prepareSendPayment.mockImplementation(async (request: unknown) => transferPrepared(request))
}

export const builtInstances = (): AccountInstance[] => account.builders.map(record => record.instance!).filter(Boolean)

// Every allowance call any account 2 instance received, by method.
export function allowanceCalls(method: 'createTokenAllowance' | 'listTokenAllowances' | 'revokeTokenAllowance'): unknown[][] {
  return builtInstances().flatMap(instance => instance[method].mock.calls)
}

export function draftOf(overrides: Partial<AllowanceDraft> = {}): AllowanceDraft {
  const maxTotal = overrides.maxTotal ?? 50_000_000n
  return {
    spenderAddress: SPENDER,
    name: 'Gym',
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxTotal,
    maxPerPayment: maxTotal,
    expiryTime: EXPIRY,
    spend: { kind: 'token', tokenIdentifier: ALLOWANCE_TOKEN.identifier, baseUnits: Number(maxTotal) },
    ...overrides,
  }
}

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

export async function connectMain(walletId: string): Promise<void> {
  jest.mocked(getActiveWalletId).mockResolvedValue(walletId)
  await connectActiveSpark()
  const [listener] = main.addEventListener.mock.calls.at(-1) as [Listener]
  await listener.onEvent({ tag: SdkEvent_Tags.Synced })
}

// Each instance answers its own account's address; the live connection answers account 1's.
export async function startAllowances(): Promise<void> {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.clearAllMocks()
  account.reset()
  account.identityPubkey = ID2
  account.onBuild = instance => {
    instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
  }
  jest.mocked(connect).mockResolvedValue(main as never)
  main.receivePayment.mockImplementation(async ({ paymentMethod }: { paymentMethod: unknown }) => ({
    paymentRequest: paymentMethod instanceof ReceivePaymentMethod.SparkAddress ? MAIN_ADDRESS : 'lnbc0',
    fee: 0n,
  }))
  __setAllowancesLiveForTests(true)
  await connectMain('primary')
}

export async function stopAllowances(): Promise<void> {
  setSession({ kind: 'full' })
  await disconnectSpark()
  __setAllowancesLiveForTests(null)
}

export async function refusal(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return err
  }
  throw new Error('resolved where a refusal was expected')
}
