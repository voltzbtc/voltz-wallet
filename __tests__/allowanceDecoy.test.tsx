import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { TokenAllowanceLimit, TokenAllowanceStatus } from '@breeztech/breez-sdk-spark-react-native'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { AllowanceActivityScreen } from '../src/screens/AllowanceActivityScreen'
import * as spark from '../src/wallet/spark'
import * as store from '../src/wallet/allowanceStore'
import { ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import { setSession } from '../src/wallet/session'
import { installKeychainStore } from './support/keychainStore'
import { texts, viewOf } from './support/allowanceScreens'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID2,
  SPENDER,
  account,
  connectMain,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// The decoy session (I15). The charges list, its card and the activity are the decoy wallet's: every
// read and every write of the screens names the decoy wallet, and nothing the real wallet kept on the
// device (its names, its last list) shows.

jest.mock('../src/config', () => ({
  ...jest.requireActual('../src/config'),
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

const DECOY = 'w_decoy'
const REAL_NAME = 'Real gym'

function grantedByDecoy() {
  return {
    id: 'decoy-1',
    ownerAddress: ACCOUNT2_ADDRESS,
    spenderAddress: SPENDER,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: new TokenAllowanceLimit.Amount({ amount: 1_000_000n }),
    maxTotal: new TokenAllowanceLimit.Amount({ amount: 5_000_000n }),
    spentAmount: 0n,
    allowedRecipients: [],
    expiryTime: EXPIRY,
    createdAt: 1n,
    revokedAt: undefined,
    status: TokenAllowanceStatus.Active,
  }
}

// Every wallet id the screens handed to a reader or writer of account 2 or of the record.
function walletsAsked(): string[] {
  const spied = [
    spark.sparkListGranted,
    spark.sparkAllowanceBalance,
    spark.sparkAllowanceActivity,
    spark.onAllowanceSync,
    store.readAllowanceStore,
    store.noteGrantedList,
    store.noteSpentSeen,
    store.noteAllowanceSynced,
  ] as unknown as jest.Mock[]
  return spied.flatMap(fn => fn.mock.calls.map(call => call[0] as string))
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setImmediate(resolve))
    })
  }
}

async function render(element: React.JSX.Element): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(element)
  })
  await settle()
  return tree!
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  // What the real wallet kept on the device: its intro, a name and its last list.
  await store.noteAllowanceIntroSeen('primary')
  await store.setAllowanceName('primary', 'real-1', REAL_NAME)
  await store.noteGrantedList('primary', { allowances: [viewOf({ id: 'real-1' })], complete: true }, Date.now())

  setSession({ kind: 'decoy', wallet: DECOY })
  await connectMain(DECOY)
  await store.noteAllowanceIntroSeen(DECOY)
  account.onBuild = built => {
    built.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
    built.getInfo.mockResolvedValue({
      identityPubkey: ID2,
      balanceSats: 0n,
      recoverableFundsSats: 0n,
      tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance: 5_000_000n }]]),
      lastSyncError: undefined,
      lastSyncedAt: undefined,
    })
    built.listTokenAllowances.mockResolvedValue({ allowances: [grantedByDecoy()] })
    built.listPayments.mockResolvedValue({ payments: [] })
  }
  for (const name of ['sparkListGranted', 'sparkAllowanceBalance', 'sparkAllowanceActivity', 'onAllowanceSync'] as const) {
    jest.spyOn(spark, name)
  }
  for (const name of ['readAllowanceStore', 'noteGrantedList', 'noteSpentSeen', 'noteAllowanceSynced'] as const) {
    jest.spyOn(store, name)
  }
})

afterEach(async () => {
  if (tree) {
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
  }
  jest.restoreAllMocks()
  await stopAllowances()
})

test('the charges list reads and writes only the decoy wallet, and shows nothing the real one kept', async () => {
  const shown = texts(await render(<AllowancesScreen />))

  expect(spark.sparkListGranted).toHaveBeenCalled()
  expect(spark.sparkAllowanceBalance).toHaveBeenCalled()
  expect(new Set(walletsAsked())).toEqual(new Set([DECOY]))
  expect(shown.join(' ')).not.toContain(REAL_NAME)
  expect(shown.some(text => text.startsWith('Up to 5.00 USDB'))).toBe(true)
})

test('the activity reads only the decoy wallet', async () => {
  await render(<AllowanceActivityScreen />)

  expect(spark.sparkAllowanceActivity).toHaveBeenCalled()
  expect(new Set(walletsAsked())).toEqual(new Set([DECOY]))
})
