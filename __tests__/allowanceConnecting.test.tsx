import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { SdkEvent_Tags, TokenAllowanceLimit, TokenAllowanceStatus } from '@breeztech/breez-sdk-spark-react-native'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { AllowanceActivityScreen } from '../src/screens/AllowanceActivityScreen'
import * as store from '../src/wallet/allowanceStore'
import { ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import { SYNC_WAIT_MS, connectActiveSpark } from '../src/wallet/spark'
import { setSession } from '../src/wallet/session'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { installKeychainStore } from './support/keychainStore'
import { pressText, texts } from './support/allowanceScreens'
import {
  ACCOUNT2_ADDRESS,
  EXPIRY,
  ID2,
  MAIN_ADDRESS,
  SPENDER,
  account,
  builtInstances,
  main,
  startAllowances,
  stopAllowances,
  type AccountInstance,
} from './support/allowanceFixtures'

// R-I4. The charges list (T2) and the activity (T7) opened while the active wallet is still connecting
// leave their skeletons once it connects and syncs, and a return to T2 reads the figure again. The real
// spark module runs over the binding's mock, so each refusal comes from the gates themselves.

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
  const refocusers = new Set<() => void>()
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    // A focus runs again on __refocus, after the cleanup of the one before, as a blur and a return do.
    useFocusEffect: (callback: () => void | (() => void)) => {
      const [turn, setTurn] = react.useState(0)
      react.useEffect(() => {
        const bump = () => setTurn((n: number) => n + 1)
        refocusers.add(bump)
        return () => {
          refocusers.delete(bump)
        }
      }, [])
      react.useEffect(() => callback(), [callback, turn])
    },
    __refocus: () => refocusers.forEach(bump => bump()),
  }
})

const navigation = jest.requireMock('@react-navigation/native') as { __refocus: () => void }

type Listener = { onEvent: (event: { tag: SdkEvent_Tags }) => Promise<void> }

const W = 'w_one'
const LIST_FAILED = "Couldn't read your authorizations right now."
const notUpdated = (r: ReactTestRenderer.ReactTestRenderer): boolean =>
  texts(r).some(text => text.startsWith('Not updated.'))
const hasRow = (r: ReactTestRenderer.ReactTestRenderer): boolean =>
  texts(r).some(text => text.startsWith('Up to 5.00 USDB in total'))

function granted() {
  return {
    id: 'granted-1',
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

// An allowance a payer granted this wallet, which the received tab lists from the main account.
function toMe() {
  return { ...granted(), id: 'to-me-1', ownerAddress: SPENDER, spenderAddress: MAIN_ADDRESS }
}

// The clock moves past the wait for the first sync, as a device offline for longer does.
function pastSyncWait(): void {
  const at = Date.now() + SYNC_WAIT_MS + 1_000
  jest.spyOn(Date, 'now').mockReturnValue(at)
}

function infoOf(usdb: bigint) {
  return {
    identityPubkey: ID2,
    balanceSats: 0n,
    recoverableFundsSats: 0n,
    tokenBalances: new Map([[ALLOWANCE_TOKEN.identifier, { balance: usdb }]]),
    lastSyncError: undefined,
    lastSyncedAt: undefined,
  }
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) {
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

// W becomes the connected wallet; its first sync is told apart, as on a device it comes seconds later.
async function connectW(): Promise<Listener> {
  jest.mocked(getActiveWalletId).mockResolvedValue(W)
  await ReactTestRenderer.act(async () => {
    await connectActiveSpark()
  })
  const [listener] = main.addEventListener.mock.calls.at(-1) as [Listener]
  return listener
}

async function hears(listener: Listener): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await listener.onEvent({ tag: SdkEvent_Tags.Synced })
  })
  await settle()
}

const account2 = (): AccountInstance => builtInstances().at(-1)!

async function account2Synced(): Promise<void> {
  const [listener] = account2().addEventListener.mock.calls.at(-1) as [Listener]
  await hears(listener)
}

let usdb = 5_000_000n

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  setSession({ kind: 'full' } as never)
  await store.noteAllowanceIntroSeen(W)
  usdb = 5_000_000n
  account.onBuild = built => {
    built.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
    built.getInfo.mockImplementation(async () => infoOf(usdb))
    built.listTokenAllowances.mockResolvedValue({ allowances: [granted()] })
    built.listPayments.mockResolvedValue({ payments: [] })
  }
  // The screens are opened for W while the wallet connected is still the one before.
  jest.mocked(getActiveWalletId).mockResolvedValue(W)
})

afterEach(async () => {
  if (tree) {
    await ReactTestRenderer.act(async () => tree!.unmount())
    tree = null
  }
  jest.restoreAllMocks()
  await stopAllowances()
})

test('T2 opened while the wallet connects keeps its skeletons, then shows the list and the figure once it syncs', async () => {
  const r = await render(<AllowancesScreen />)
  expect(hasRow(r)).toBe(false)
  expect(texts(r)).not.toContain(LIST_FAILED)

  // Connected, with its first sync still to come: the gates refuse, and nothing says the list failed.
  const listener = await connectW()
  await settle()
  expect(texts(r)).not.toContain(LIST_FAILED)
  expect(hasRow(r)).toBe(false)

  await hears(listener)
  expect(hasRow(r)).toBe(true)
  await account2Synced()
  expect(texts(r)).toContain('5.00 USDB')
  expect(texts(r)).not.toContain(LIST_FAILED)
})

// F3 r2 item 110: past the wait the list shows as not read, and a sync that comes later still reads it.
test('T2 past the sync wait shows the list as not read, then reads it on the sync that comes later', async () => {
  const listener = await connectW()
  const r = await render(<AllowancesScreen />)
  expect(texts(r)).not.toContain(LIST_FAILED)

  pastSyncWait()
  await ReactTestRenderer.act(async () => {
    navigation.__refocus()
  })
  await settle()
  expect(texts(r)).toContain(LIST_FAILED)
  expect(hasRow(r)).toBe(false)

  await hears(listener)
  expect(hasRow(r)).toBe(true)
  expect(texts(r)).not.toContain(LIST_FAILED)
})

// F5 r1 item 127: a received list read before the first sync may miss what the sync brings.
test('the received tab read before the first sync shows as not current, then reads again on the sync', async () => {
  const listener = await connectW()
  main.listTokenAllowances.mockResolvedValue({ allowances: [toMe()] })
  const r = await render(<AllowancesScreen />)
  ReactTestRenderer.act(() => pressText(r, 'Authorized you'))
  await settle()
  expect(notUpdated(r)).toBe(true)

  await hears(listener)
  expect(notUpdated(r)).toBe(false)
})

test('T7 opened while the wallet connects keeps its skeleton, then shows the activity once it syncs', async () => {
  const r = await render(<AllowanceActivityScreen />)
  const listener = await connectW()
  await settle()
  expect(texts(r)).not.toContain('Recent activity may be missing.')
  expect(texts(r)).not.toContain("Couldn't read the activity right now.")
  await hears(listener)
  await account2Synced()
  expect(texts(r)).toContain('No activity yet.')
})

// F3 r2 item 110: the activity read past the wait shows as not read, and the sync that comes later reads it.
test('T7 past the sync wait shows the activity as not read, then reads it on the sync that comes later', async () => {
  const listener = await connectW()
  pastSyncWait()
  const r = await render(<AllowanceActivityScreen />)
  expect(texts(r)).toContain("Couldn't read the activity right now.")

  await hears(listener)
  await account2Synced()
  expect(texts(r)).toContain('No activity yet.')
})

test('a return to T2 reads the figure again, not only the list', async () => {
  await hears(await connectW())
  const r = await render(<AllowancesScreen />)
  await account2Synced()
  expect(texts(r)).toContain('5.00 USDB')

  usdb = 7_000_000n
  await ReactTestRenderer.act(async () => {
    navigation.__refocus()
  })
  await settle()
  expect(texts(r)).toContain('7.00 USDB')
})
