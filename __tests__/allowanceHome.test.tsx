import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import { HomeScreen } from '../src/screens/HomeScreen'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { noteAllowanceIntroSeen } from '../src/wallet/allowanceStore'
import {
  closeAllowanceAccount,
  connectActiveSpark,
  disconnectSpark,
  sparkConfirmSend,
  sparkListGrantedToMe,
  sparkOpenAllowanceAccount,
  sparkPrepareSend,
  sparkReceive,
  sparkRevokeAllowance,
  LANDING_WAIT_MS,
} from '../src/wallet/spark'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import { switchWalletAndConnect } from '../src/wallet/wallet'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { formatFiat, satsToFiat } from '../src/wallet/fiat'
import { USDB } from '../src/wallet/tokens'
import { loadDisplayCurrency } from '../src/wallet/settings'
import { installKeychainStore } from './support/keychainStore'
import { ID2, account } from './support/allowanceFixtures'

// Home's figure is account 1's (I21). Account 2 holding money, empty, never opened, failing to open,
// stale, hung or changed by an Add from another device paints the very frames Home paints with no
// account 2 at all, in the bitcoin and the dollar view. While money moves between the two accounts the
// figure follows account 1 alone. And a build of account 2 that never answers stops no ordinary action.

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
  saveSeedFor: jest.fn(async () => undefined),
  savePassphraseFor: jest.fn(async () => undefined),
  deleteSeedFor: jest.fn(async () => undefined),
  deletePassphraseFor: jest.fn(async () => undefined),
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => {
  const wholeList = jest.fn(async () => ({ wallets: [], active: null }))
  return {
    getActiveWalletId: jest.fn(async () => 'wallet-a'),
    ensureRegistered: jest.fn(async () => undefined),
    setActiveWallet: jest.fn(async () => undefined),
    loadRegistry: wholeList,
    loadAllWallets: jest.fn(() => wholeList()),
    removeWalletEntry: jest.fn(async () => undefined),
    newWalletId: jest.fn(() => 'wallet-new'),
  }
})
jest.mock('../src/wallet/deletionMark', () => ({
  clearDeletionMark: jest.fn(async () => undefined),
  clearImportCheck: jest.fn(async () => undefined),
  noteImportCheck: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/walletImage', () => ({ deleteWalletImage: jest.fn(async () => undefined) }))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/identitySigner', () => ({
  identitySigner: jest.fn(async () => ({ pubkey: '02aa', sign: async () => 'sig' })),
}))
jest.mock('../src/wallet/recover', () => ({
  recoverPurchases: jest.fn(async () => null),
  putBackCard: jest.fn(async () => undefined),
  forgetPurchaseAsk: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/deletion', () => ({ readDeletionOnFocus: jest.fn(async () => undefined) }))
jest.mock('../src/wallet/settings', () => ({
  ...jest.requireActual('../src/wallet/settings'),
  loadDisplayCurrency: jest.fn(async () => 'BRL'),
  forgetDollarMode: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/price', () => ({
  ...jest.requireActual('../src/wallet/price'),
  fetchBtcPriceSeries: jest.fn(async () => []),
}))
let mockStable = false
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => mockStable,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn(), isFocused: jest.fn(() => true) }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: {} }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

type Listener = { onEvent: (event: unknown) => Promise<void> }
// A plain require, so this is the very instance spark.ts imports.
const binding = require('@breeztech/breez-sdk-spark-react-native') as {
  connect: jest.Mock
  __sdkInstance: {
    getInfo: jest.Mock
    addEventListener: jest.Mock
    listFiatRates: jest.Mock
    syncWallet: jest.Mock
    sendPayment: jest.Mock
    receivePayment: jest.Mock
    listTokenAllowances: jest.Mock
  }
}
const sdk = binding.__sdkInstance

const BRL = 411_456.42
const USD = 75_000
const USDB_BASE = 22_675_500n // 22,6755 USDB
const USDB_21 = 21_000_000n
const OTHER_ID = 'btkn1unpricedtokenaddedbyitsidentifier'
const TOTAL = 'Available Balance'
const BITCOIN = 'Bitcoin Balance'

function info(sats: number, usdb?: bigint, other?: bigint) {
  const tokenBalances = new Map()
  if (usdb !== undefined) {
    tokenBalances.set(USDB.identifier, {
      balance: usdb,
      tokenMetadata: { ticker: USDB.ticker, name: USDB.name, decimals: USDB.decimals },
    })
  }
  if (other !== undefined) {
    tokenBalances.set(OTHER_ID, {
      balance: other,
      tokenMetadata: { ticker: 'OTH', name: 'Other token', decimals: 8 },
    })
  }
  return { identityPubkey: '02aa', balanceSats: BigInt(sats), tokenBalances }
}

// Account 2's own info, always its own identity.
function account2Info(balance: bigint, lastSyncError?: unknown) {
  return {
    identityPubkey: ID2,
    balanceSats: 0n,
    tokenBalances: new Map([
      [
        ALLOWANCE_TOKEN.identifier,
        { balance, tokenMetadata: { ticker: USDB.ticker, name: USDB.name, decimals: USDB.decimals } },
      ],
    ]),
    lastSyncError,
    lastSyncedAt: undefined,
  }
}

let mainListeners: Listener[] = []

async function settle(ms = 0): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })
  for (let i = 0; i < 10; i++) {
    await ReactTestRenderer.act(async () => {
      await jest.advanceTimersByTimeAsync(0)
    })
  }
}

async function mainHears(tag: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    for (const each of mainListeners) {
      await each.onEvent({ tag })
    }
  })
  await settle(700)
}

// Every event account 2's latest instance was handed, as another device's Add would bring.
async function account2Hears(tag: string): Promise<void> {
  const instance = account.builders.at(-1)?.instance
  if (!instance) {
    return
  }
  await ReactTestRenderer.act(async () => {
    for (const [listener] of instance.addEventListener.mock.calls as [Listener][]) {
      await listener.onEvent({ tag })
    }
  })
  await settle(700)
}

function screenText(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAllByType(Text)
    .flatMap(node => {
      const children = node.props.children
      return (Array.isArray(children) ? children : [children]).filter(
        (child): child is string | number => typeof child === 'string' || typeof child === 'number',
      )
    })
    .join(' ')
    .replace(/\s+/g, ' ')
}

const norm = (s: string) => s.replace(/\s+/g, ' ')

// What the promise answered, or 'pending' when it has not answered yet.
async function settledNow<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([promise, new Promise<'pending'>(resolve => setImmediate(() => resolve('pending')))])
}

type Account2 = 'none' | 'holding' | 'empty' | 'buildRejects' | 'stale' | 'hung' | 'addFromAnotherDevice'

let landHung: (() => void) | null = null

// A hung build lands and account 2 closes, so the next case opens on a clean queue.
async function resetAccount2(): Promise<void> {
  landHung?.()
  landHung = null
  const closing = closeAllowanceAccount()
  await jest.advanceTimersByTimeAsync(LANDING_WAIT_MS)
  await closing
  account.reset()
  account.identityPubkey = ID2
}

// Shapes account 2 for a case, before anything opens it.
function shape(state: Account2): void {
  account.onBuild = built => {
    built.getInfo.mockResolvedValue(account2Info(state === 'holding' ? USDB_21 : 0n))
    if (state === 'stale') {
      built.getInfo.mockResolvedValue(account2Info(USDB_21, { tag: 0, inner: { message: 'sync failed' } }))
    }
    if (state === 'buildRejects') {
      throw new Error('storage locked')
    }
    if (state === 'hung') {
      return new Promise<void>(resolve => (landHung = resolve))
    }
    return undefined
  }
}

// Whatever account 2 does in a case, after Home painted its first figure.
async function account2Acts(state: Account2): Promise<void> {
  if (state === 'none') {
    return
  }
  const opening = sparkOpenAllowanceAccount('wallet-a', 'read').catch(() => undefined)
  if (state === 'hung') {
    await settle()
    return
  }
  await ReactTestRenderer.act(async () => {
    await opening
  })
  await account2Hears(SdkEvent_Tags.Synced)
  if (state === 'addFromAnotherDevice') {
    account.builders.at(-1)!.instance!.getInfo.mockResolvedValue(account2Info(USDB_21))
    await account2Hears(SdkEvent_Tags.PaymentSucceeded)
    await account2Hears(SdkEvent_Tags.Synced)
  }
}

// Every frame Home paints through one case: the first paint, the first sync, account 2's turn, a live
// read and the next sync.
async function frames(state: Account2, holdings: ReturnType<typeof info>): Promise<string[]> {
  sdk.getInfo.mockResolvedValue(holdings)
  shape(state)
  const painted: string[] = []
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<HomeScreen />)
  })
  await settle()
  painted.push(screenText(tree))
  await mainHears(SdkEvent_Tags.Synced)
  painted.push(screenText(tree))
  await account2Acts(state)
  painted.push(screenText(tree))
  await settle(20_000)
  painted.push(screenText(tree))
  await mainHears(SdkEvent_Tags.Synced)
  painted.push(screenText(tree))
  await ReactTestRenderer.act(async () => {
    tree.unmount()
  })
  return painted
}

beforeEach(async () => {
  installKeychainStore()
  jest.useFakeTimers()
  jest.clearAllMocks()
  await disconnectSpark()
  account.reset()
  account.identityPubkey = ID2
  mainListeners = []
  mockStable = false
  __setAllowancesLiveForTests(true)
  jest.mocked(loadDisplayCurrency).mockResolvedValue('BRL')
  jest.mocked(getActiveWalletId).mockResolvedValue('wallet-a')
  sdk.syncWallet.mockResolvedValue({})
  binding.connect.mockImplementation(async () => sdk)
  sdk.addEventListener.mockImplementation(async (listener: Listener) => {
    mainListeners.push(listener)
    return `listener_${mainListeners.length}`
  })
  sdk.listFiatRates.mockResolvedValue({
    rates: [
      { coin: 'BRL', value: BRL },
      { coin: 'USD', value: USD },
    ],
  })
})

afterEach(async () => {
  await resetAccount2()
  await disconnectSpark()
  __setAllowancesLiveForTests(null)
  jest.useRealTimers()
})

const STATES: Account2[] = ['holding', 'empty', 'buildRejects', 'stale', 'hung', 'addFromAnotherDevice']

describe('the figure is account 1’s whatever account 2 does', () => {
  test('the control names account 1’s bitcoin and USDB as the available balance', async () => {
    const painted = await frames('none', info(3_062, USDB_BASE))
    const total = satsToFiat(3_062, BRL) + 22.6755 * (BRL / USD)
    expect(painted.at(-1)).toContain(TOTAL)
    expect(painted.at(-1)).toContain(norm(formatFiat(total, 'BRL')))
    expect(painted.at(-1)).not.toContain(norm(formatFiat(total + 21 * (BRL / USD), 'BRL')))
  })

  test.each(STATES)('account 2 %s paints the control’s frames, bitcoin and USDB', async state => {
    const control = await frames('none', info(3_062, USDB_BASE))
    await disconnectSpark()
    mainListeners = []
    await resetAccount2()

    expect(await frames(state, info(3_062, USDB_BASE))).toEqual(control)
  })

  test.each(['none', 'holding'] as Account2[])(
    'an unpriced token names the bitcoin balance, account 2 %s',
    async state => {
      const painted = await frames(state, info(3_062, USDB_BASE, 5_000n))
      expect(painted.at(-1)).toContain(BITCOIN)
      expect(painted.at(-1)).not.toContain(TOTAL)
    },
  )

  test.each(STATES)('account 2 %s paints the control’s frames in the dollar view', async state => {
    mockStable = true
    const control = await frames('none', info(0, USDB_BASE))
    await disconnectSpark()
    mainListeners = []
    await resetAccount2()

    expect(await frames(state, info(0, USDB_BASE))).toEqual(control)
  })
})

describe('while money moves between the two accounts', () => {
  test.each([
    ['an Add', USDB_BASE - 10_000_000n, 10_000_000n],
    ['a Bring-back', USDB_BASE + 10_000_000n, 0n],
  ])('%s moves the figure by account 1’s change alone', async (_move, after, account2After) => {
    sdk.getInfo.mockResolvedValue(info(3_062, USDB_BASE))
    shape('empty')
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<HomeScreen />)
    })
    await settle()
    await mainHears(SdkEvent_Tags.Synced)
    await account2Acts('empty')

    // The move lands on both sides, account 1 first.
    sdk.getInfo.mockResolvedValue(info(3_062, after))
    account.builders.at(-1)!.instance!.getInfo.mockResolvedValue(account2Info(account2After))
    await mainHears(SdkEvent_Tags.PaymentSucceeded)
    await account2Hears(SdkEvent_Tags.Synced)
    await mainHears(SdkEvent_Tags.Synced)

    const usdb = Number(after) / 10 ** USDB.decimals
    const total = satsToFiat(3_062, BRL) + usdb * (BRL / USD)
    expect(screenText(tree)).toContain(norm(formatFiat(total, 'BRL')))
    await ReactTestRenderer.act(async () => {
      tree.unmount()
    })
  })
})

describe('account 2 hung stops no ordinary action', () => {
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
    sdk.getInfo.mockResolvedValue(info(3_062, USDB_BASE))
    await connectActiveSpark()
    for (const each of mainListeners) {
      await each.onEvent({ tag: SdkEvent_Tags.Synced })
    }
    shape('hung')
    sparkOpenAllowanceAccount('wallet-a', 'read').catch(() => undefined)
    await jest.advanceTimersByTimeAsync(0)
    expect(account.builders).toHaveLength(1)
  })

  test('a send goes out', async () => {
    const { handle } = await sparkPrepareSend('lnbc1')
    await sparkConfirmSend(handle)
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)
  })

  test('a receive answers', async () => {
    await expect(sparkReceive('lightning', 1_000, 'coffee')).resolves.toBeDefined()
  })

  test('the charging side lists on the main connection', async () => {
    await expect(sparkListGrantedToMe('wallet-a')).resolves.toBeDefined()
  })

  // The revoke itself waits on account 2's queue and answers unanswered at its cap; the send beside it
  // does not wait at all.
  test('a send goes out while a revoke waits on account 2, and the revoke answers unanswered at its cap', async () => {
    const revoking = sparkRevokeAllowance('wallet-a', 'a1').then(answer => answer.outcome)
    const sent = (async () => {
      const { handle } = await sparkPrepareSend('lnbc1')
      await sparkConfirmSend(handle)
      return 'sent'
    })()
    await jest.advanceTimersByTimeAsync(LANDING_WAIT_MS + 1_000)

    expect(await settledNow(sent)).toBe('sent')
    expect(sdk.sendPayment).toHaveBeenCalledTimes(1)

    const closing = closeAllowanceAccount()
    await jest.advanceTimersByTimeAsync(LANDING_WAIT_MS)
    await closing
    expect(await settledNow(revoking)).toBe('unanswered')
  })

  test('a boot connects again, and a wallet switch connects the other wallet', async () => {
    await expect(connectActiveSpark()).resolves.toBeUndefined()
    await expect(switchWalletAndConnect('wallet-b')).resolves.toBeUndefined()
  })
})

// Case 6. The charges list opened over Home with account 2's read in flight, left, and the wallet
// switched: Home paints the frames it paints with no charges list at all, and the read that lands late,
// after the switch, changes none of them.
describe('the charges list left with a read in flight (I13 case 6)', () => {
  async function homeThroughSwitch(withCharges: boolean): Promise<string[]> {
    sdk.getInfo.mockResolvedValue(info(3_062, USDB_BASE))
    jest.mocked(getActiveWalletId).mockResolvedValue('wallet-a')
    shape('hung')
    await noteAllowanceIntroSeen('wallet-a')
    const painted: string[] = []
    let home!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      home = ReactTestRenderer.create(<HomeScreen />)
    })
    await settle()
    painted.push(screenText(home))
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(screenText(home))
    if (withCharges) {
      let charges!: ReactTestRenderer.ReactTestRenderer
      await ReactTestRenderer.act(async () => {
        charges = ReactTestRenderer.create(<AllowancesScreen />)
      })
      await settle()
      // The list's reads wait on a build of account 2 that has not answered.
      expect(account.builders).toHaveLength(1)
      painted.push(screenText(home))
      await ReactTestRenderer.act(async () => {
        charges.unmount()
      })
      await settle()
    } else {
      painted.push(screenText(home))
    }
    painted.push(screenText(home))
    jest.mocked(getActiveWalletId).mockResolvedValue('wallet-b')
    await ReactTestRenderer.act(async () => {
      await switchWalletAndConnect('wallet-b')
    })
    await settle()
    painted.push(screenText(home))
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(screenText(home))
    // Account 2's build lands late, and every cap passes.
    landHung?.()
    landHung = null
    await settle(31_000)
    painted.push(screenText(home))
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(screenText(home))
    await ReactTestRenderer.act(async () => {
      home.unmount()
    })
    return painted
  }

  test('Home paints the control in every frame, and the late answer changes nothing', async () => {
    const control = await homeThroughSwitch(false)
    await disconnectSpark()
    mainListeners = []
    await resetAccount2()

    const painted = await homeThroughSwitch(true)
    expect(painted).toEqual(control)
    expect(painted.at(-1)).toContain(TOTAL)
  })
})
