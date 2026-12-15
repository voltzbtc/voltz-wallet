import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import QRCode from 'react-native-qrcode-svg'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { TokenAllowanceLimit, TokenAllowanceStatus } from '@breeztech/breez-sdk-spark-react-native'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { AllowanceActivityScreen } from '../src/screens/AllowanceActivityScreen'
import { AllowanceDetailScreen } from '../src/screens/AllowanceDetailScreen'
import { AllowanceChargeScreen } from '../src/screens/AllowanceChargeScreen'
import { ConfirmSheet, type ConfirmRequest } from '../src/components/ConfirmSheet'
import { Field } from '../src/components/Field'
import * as spark from '../src/wallet/spark'
import * as store from '../src/wallet/allowanceStore'
import * as pullInDoubt from '../src/wallet/pullInDoubt'
import * as chargeResume from '../src/wallet/chargeResume'
import { ALLOWANCE_TOKEN, type AllowanceView } from '../src/wallet/allowance'
import { viewToParam } from '../src/wallet/allowanceFormat'
import { setSession } from '../src/wallet/session'
import { loadSeedFor } from '../src/wallet/seed'
import { installKeychainStore } from './support/keychainStore'
import { pressText, texts, viewOf } from './support/allowanceScreens'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID2,
  MAIN_ADDRESS,
  SPENDER,
  account,
  allowanceCalls,
  connectMain,
  main,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// The decoy session (I15). The charges list, its card, the activity, an authorization's detail, the list
// of who authorized this wallet, the address payers authorize and a charge are the decoy wallet's: every
// read and every write of the screens names the decoy wallet, and nothing the real wallet kept on the
// device (its names, its last lists) shows.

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
let mockParams: unknown
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

const DECOY = 'w_decoy'
const REAL_NAME = 'Real gym'
const REAL_PAYER = 'Real landlord'
const DECOY_NAME = 'Decoy gym'
const DECOY_PAYER = 'Decoy landlord'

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

// An allowance a payer granted to the decoy wallet's main address.
function grantedToDecoy() {
  return { ...grantedByDecoy(), id: 'decoy-2', ownerAddress: SPENDER, spenderAddress: MAIN_ADDRESS }
}

// The allowance the payer granted to the decoy wallet, as T8 hands it to T9.
function grantedToDecoyView(): AllowanceView {
  return {
    id: 'decoy-2',
    ownerAddress: SPENDER,
    spenderAddress: MAIN_ADDRESS,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: 1_000_000n,
    maxTotal: 5_000_000n,
    spentAmount: 0n,
    expiryTime: EXPIRY,
    status: 'active',
  }
}

// Every wallet id the screens handed to a reader or writer of account 2 or of the record.
function walletsAsked(): string[] {
  const spied = [
    spark.sparkListGranted,
    spark.sparkAllowanceBalance,
    spark.sparkAllowanceActivity,
    spark.onAllowanceSync,
    spark.sparkRevokeAllowance,
    store.readAllowanceStore,
    store.noteGrantedList,
    store.noteSpentSeen,
    store.noteAllowanceSynced,
    store.noteReceivedList,
    store.setAllowanceName,
    spark.sparkListGrantedToMe,
    spark.sparkChargeAddress,
    spark.sparkPrepareCharge,
    spark.sparkCharge,
    pullInDoubt.readPullInDoubt,
    pullInDoubt.notePullInFlight,
    pullInDoubt.clearPullInDoubt,
    chargeResume.resumeCharges,
    chargeResume.takeSettledCharges,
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
  await store.setAllowanceName('primary', 'real-2', REAL_PAYER)
  await store.noteReceivedList('primary', { allowances: [viewOf({ id: 'real-2' })], complete: true }, Date.now())
  // The decoy's ids named in the real wallet too, so a screen that read the real record would draw them.
  await store.setAllowanceName('primary', 'decoy-1', REAL_NAME)
  await store.setAllowanceName('primary', 'decoy-2', REAL_PAYER)
  mockParams = undefined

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
  main.listTokenAllowances.mockResolvedValue({ allowances: [grantedToDecoy()] })
  for (const name of [
    'sparkListGranted',
    'sparkAllowanceBalance',
    'sparkAllowanceActivity',
    'onAllowanceSync',
    'sparkListGrantedToMe',
    'sparkChargeAddress',
    'sparkRevokeAllowance',
    'sparkPrepareCharge',
    'sparkCharge',
  ] as const) {
    jest.spyOn(spark, name)
  }
  for (const name of [
    'readAllowanceStore',
    'noteGrantedList',
    'noteSpentSeen',
    'noteAllowanceSynced',
    'noteReceivedList',
    'setAllowanceName',
  ] as const) {
    jest.spyOn(store, name)
  }
  for (const name of ['readPullInDoubt', 'notePullInFlight', 'clearPullInDoubt'] as const) {
    jest.spyOn(pullInDoubt, name)
  }
  jest.spyOn(chargeResume, 'resumeCharges')
  jest.spyOn(chargeResume, 'takeSettledCharges')
})

afterEach(async () => {
  if (tree) {
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
  }
  jest.restoreAllMocks()
  jest.useRealTimers()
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

test('the received tab and the address sheet read only the decoy wallet, and show nothing the real one kept', async () => {
  const screen = await render(<AllowancesScreen />)
  ReactTestRenderer.act(() => pressText(screen, 'Authorized you'))
  await settle()
  ReactTestRenderer.act(() => pressText(screen, 'Show my address'))
  await settle()

  expect(spark.sparkListGrantedToMe).toHaveBeenCalled()
  expect(spark.sparkChargeAddress).toHaveBeenCalled()
  expect(store.noteReceivedList).toHaveBeenCalled()
  expect(pullInDoubt.readPullInDoubt).toHaveBeenCalled()
  expect(new Set(walletsAsked())).toEqual(new Set([DECOY]))
  const shown = texts(screen)
  expect(shown.join(' ')).not.toContain(REAL_PAYER)
  expect(shown.some(text => text.startsWith('Up to 1.00 USDB'))).toBe(true)
  expect(screen.root.findAllByType(QRCode).map(code => code.props.value)).toEqual([MAIN_ADDRESS])
})

// Every wallet whose words were read since the screen opened: account 2 is built from them.
const seedsRead = (): string[] => jest.mocked(loadSeedFor).mock.calls.map(call => call[0] as string)

test('the detail names, renames and cancels only on the decoy wallet, and shows nothing the real one kept', async () => {
  // A fake clock for the reread after the revoke, with settle's setImmediate left real.
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
  await store.setAllowanceName(DECOY, 'decoy-1', DECOY_NAME)
  const shaped = account.onBuild
  account.onBuild = async (built, record) => {
    await shaped?.(built, record)
    built.revokeTokenAllowance.mockImplementation(async () => {
      built.listTokenAllowances.mockResolvedValue({
        allowances: [{ ...grantedByDecoy(), status: TokenAllowanceStatus.Revoked, revokedAt: 2n }],
      })
    })
  }
  mockParams = { view: viewToParam({ ...viewOf({ id: 'decoy-1' }), ownerAddress: ACCOUNT2_ADDRESS, spenderAddress: SPENDER }) }
  jest.mocked(loadSeedFor).mockClear()
  const screen = await render(<AllowanceDetailScreen />)
  expect(texts(screen)).toContain(DECOY_NAME)
  expect(texts(screen).join(' ')).not.toContain(REAL_NAME)

  ReactTestRenderer.act(() => pressText(screen, 'Rename'))
  ReactTestRenderer.act(() => screen.root.findByType(Field).props.onChangeText('Decoy pool'))
  ReactTestRenderer.act(() => pressText(screen, 'Save'))
  await settle()
  expect(store.setAllowanceName).toHaveBeenLastCalledWith(DECOY, 'decoy-1', 'Decoy pool')

  ReactTestRenderer.act(() => pressText(screen, 'Cancel authorization'))
  ReactTestRenderer.act(() => pressText(screen, 'Cancel authorization', true))
  await settle()
  // The first list read after the revoke waits a second.
  expect(texts(screen)).not.toContain('Cancelled')
  await ReactTestRenderer.act(async () => {
    jest.advanceTimersByTime(1_000)
  })
  await settle()

  expect(spark.sparkRevokeAllowance).toHaveBeenCalledWith(DECOY, 'decoy-1')
  expect(allowanceCalls('revokeTokenAllowance')).toEqual([[{ allowanceId: 'decoy-1' }]])
  expect(spark.sparkListGranted).toHaveBeenCalled()
  expect(texts(screen)).toContain('Cancelled')
  expect(new Set(walletsAsked())).toEqual(new Set([DECOY]))
  expect(account.builders.length).toBeGreaterThan(0)
  expect(new Set(seedsRead())).toEqual(new Set([DECOY]))
  expect(texts(screen).join(' ')).not.toContain(REAL_NAME)
})

test('a charge is prepared, recorded and sent only for the decoy wallet, under its own name for the payer', async () => {
  await store.setAllowanceName(DECOY, 'decoy-2', DECOY_PAYER)
  mockParams = { view: viewToParam(grantedToDecoyView()) }
  const screen = await render(<AllowanceChargeScreen />)
  expect(texts(screen).join(' ')).toContain(DECOY_PAYER)
  expect(texts(screen).join(' ')).not.toContain(REAL_PAYER)

  ReactTestRenderer.act(() => screen.root.findByType(Field).props.onChangeText('0.5'))
  ReactTestRenderer.act(() => pressText(screen, 'Charge'))
  await settle()
  const sheet = screen.root.findByType(ConfirmSheet)
  const asked = sheet.props.request as ConfirmRequest
  expect(asked).not.toBeNull()
  ReactTestRenderer.act(() => {
    sheet.props.onClose()
    asked.onConfirm(false)
  })
  await settle()

  expect(spark.sparkPrepareCharge).toHaveBeenCalledWith(DECOY, expect.objectContaining({ id: 'decoy-2' }), 500_000n)
  expect(spark.sparkCharge).toHaveBeenCalledWith(DECOY, expect.anything())
  expect(pullInDoubt.notePullInFlight).toHaveBeenCalled()
  expect(chargeResume.resumeCharges).toHaveBeenCalled()
  expect(main.pullPayment).toHaveBeenCalledTimes(1)
  expect(new Set(walletsAsked())).toEqual(new Set([DECOY]))
  expect(texts(screen).join(' ')).not.toContain(REAL_PAYER)
})
