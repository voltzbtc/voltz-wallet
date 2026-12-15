import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { SdkEvent_Tags } from '@breeztech/breez-sdk-spark-react-native'
import { HomeScreen } from '../src/screens/HomeScreen'
import {
  closeAllowanceAccount,
  disconnectSpark,
  sparkAddToAllowance,
  sparkConfirmConvertLeg,
  sparkMoveFromAllowance,
  sparkOpenAllowanceAccount,
  sparkPrepareConvert,
  sparkPrepareSendBatch,
  sparkSendBatch,
  LANDING_WAIT_MS,
} from '../src/wallet/spark'
import { __setAllowancesLiveForTests, ALLOWANCE_TOKEN } from '../src/wallet/allowance'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { formatFiat, satsToFiat } from '../src/wallet/fiat'
import { USDB } from '../src/wallet/tokens'
import { loadDisplayCurrency } from '../src/wallet/settings'
import { installKeychainStore } from './support/keychainStore'
import {
  ACCOUNT2_ADDRESS,
  ID1,
  ID2,
  MAIN_ADDRESS,
  SPENDER,
  account,
  addressOf,
  main,
  mainPreparesTransfers,
  startAllowances,
  stopAllowances,
} from './support/allowanceFixtures'

// I13 cases 5 and 7 through the real spark functions over the SDK mock. Case 7 here is its conversion and
// its token batch, which go out and answer with account 2's build never answering as they do with no
// account 2; the rest of case 7 (send, receive, charge, revoke, boot and switch) is in
// allowanceHome.test.tsx. In case 5 an Add or a Move runs through sparkAddToAllowance and
// sparkMoveFromAllowance, and Home paints in every frame what the control with no account 2 paints for
// account 1 in the same state, the figure falling by the debit and rising by the credit under the same
// label; the Home that opens after the app closed with an Add in flight is the control too.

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
    getActiveWalletId: jest.fn(async () => 'primary'),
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
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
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

const BRL = 411_456.42
const USD = 75_000
const USDB_BASE = 22_675_500n // 22,6755 USDB
const USDB_21 = 21_000_000n
const TOTAL = 'Available Balance'

// What a pending promise answered within a second of real time, or 'pending'.
async function answered<T>(promise: Promise<T>): Promise<T | 'pending'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'pending'>(resolve => {
    timer = setTimeout(() => resolve('pending'), 1_000)
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

let landHung: (() => void) | null = null

// Account 2's build asked and never answered, as the hung state of I13 case 4.
async function account2Hangs(): Promise<void> {
  account.onBuild = () => new Promise<void>(resolve => (landHung = resolve))
  sparkOpenAllowanceAccount('primary', 'read').catch(() => undefined)
  await new Promise(resolve => setImmediate(resolve))
  expect(account.builders).toHaveLength(1)
}

describe('account 2 hung stops neither a conversion nor a batch (I13 case 7)', () => {
  beforeEach(async () => {
    installKeychainStore()
    await startAllowances()
    await account2Hangs()
  })

  afterEach(async () => {
    landHung?.()
    landHung = null
    await stopAllowances()
    account.reset()
    account.identityPubkey = ID2
  })

  test('a conversion goes out and answers', async () => {
    main.prepareSendPayment.mockResolvedValue({
      paymentMethod: { tag: 'SparkAddress', inner: {} },
      amount: 1_000_000n,
      tokenIdentifier: USDB.identifier,
      conversionEstimate: { amountIn: 1_400n, amountOut: 1_000_000n, fee: 3n },
    })
    main.sendPayment.mockResolvedValue({ payment: { id: 'conv_1', status: 0, amount: 1_000_000n } })
    main.getTokensMetadata.mockResolvedValue({
      tokensMetadata: [{ identifier: USDB.identifier, ticker: USDB.ticker, decimals: USDB.decimals }],
    })
    const { handle } = await sparkPrepareConvert(undefined, USDB.identifier, 1_000_000n)

    expect(await answered(sparkConfirmConvertLeg(handle))).toEqual({ status: 'complete', receivedBaseUnits: 1_000_000 })
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
    expect(account.builders).toHaveLength(1)
  })

  test('a batch goes out and answers', async () => {
    const orders = [
      { address: SPENDER, amount: 1_500_000n },
      { address: addressOf(`03${'44'.repeat(32)}`), amount: 2_000_000n },
    ]
    main.getInfo.mockResolvedValue({
      identityPubkey: ID1,
      balanceSats: 0n,
      tokenBalances: new Map([[USDB.identifier, { balance: 10_000_000n, tokenMetadata: { identifier: USDB.identifier, decimals: 6 } }]]),
      lastSyncError: undefined,
    })
    main.listPayments.mockResolvedValue({ payments: [] })
    main.prepareSendBatch.mockResolvedValueOnce({
      recipients: orders.map(o => ({
        destination: { tag: 'SparkAddress', inner: { address: o.address } },
        amount: o.amount,
        tokenIdentifier: USDB.identifier,
      })),
      totals: [{ tokenIdentifier: USDB.identifier, amount: 3_500_000n }],
    })
    main.sendBatch.mockResolvedValue({
      payments: orders.map((o, i) => ({
        id: `tx1:${i}`,
        paymentType: 0,
        status: 0,
        amount: o.amount,
        fees: 0n,
        timestamp: BigInt(Math.floor(Date.now() / 1000)),
        method: 2,
        details: { tag: 'Token', inner: { metadata: { identifier: USDB.identifier }, txHash: 'tx1', conversionInfo: undefined } },
      })),
    })
    const { handle } = await sparkPrepareSendBatch(USDB.identifier, orders)

    expect(await answered(sparkSendBatch(handle))).toEqual({ status: 'complete', count: 2 })
    expect(main.sendBatch).toHaveBeenCalledTimes(1)
    expect(account.builders).toHaveLength(1)
  })
})

describe('Home while money moves between the two accounts (I13 case 5)', () => {
  let mainListeners: Listener[] = []
  let home: ReactTestRenderer.ReactTestRenderer | null = null

  function info(usdb: bigint) {
    return {
      identityPubkey: ID1,
      balanceSats: 3_062n,
      tokenBalances: new Map([
        [USDB.identifier, { balance: usdb, tokenMetadata: { ticker: USDB.ticker, name: USDB.name, decimals: USDB.decimals } }],
      ]),
    }
  }

  // The figure the control gives account 1 holding `usdb` beside its sats.
  const figure = (usdb: bigint) =>
    formatFiat(satsToFiat(3_062, BRL) + (Number(usdb) / 10 ** USDB.decimals) * (BRL / USD), 'BRL').replace(/\s+/g, ' ')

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

  async function mainHears(tag: string, payment?: unknown): Promise<void> {
    await ReactTestRenderer.act(async () => {
      for (const each of mainListeners) {
        await each.onEvent(payment === undefined ? { tag } : { tag, inner: { payment } })
      }
    })
    await settle(700)
  }

  function paint(): string {
    return home!.root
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

  async function openHome(usdb: bigint): Promise<string> {
    main.getInfo.mockResolvedValue(info(usdb))
    await ReactTestRenderer.act(async () => {
      home = ReactTestRenderer.create(React.createElement(HomeScreen))
    })
    await settle()
    await mainHears(SdkEvent_Tags.Synced)
    return paint()
  }

  async function closeHome(): Promise<void> {
    await ReactTestRenderer.act(async () => {
      home?.unmount()
    })
    home = null
  }

  // Home closed, the connection dropped and account 2 closed and forgotten, as before the next run.
  async function closeAll(): Promise<void> {
    await closeHome()
    landHung?.()
    landHung = null
    const closing = closeAllowanceAccount()
    await jest.advanceTimersByTimeAsync(LANDING_WAIT_MS)
    await closing
    const dropping = disconnectSpark()
    await jest.advanceTimersByTimeAsync(LANDING_WAIT_MS)
    await dropping
    mainListeners = []
    account.reset()
    account.identityPubkey = ID2
    account2Usdb = 0n
    account2Reads()
  }

  // What account 2 holds, as its own getInfo answers it while the money moves.
  let account2Usdb = 0n

  // Account 2 answers its own address and its own holding, and signs its sends with `send`.
  function account2Reads(send?: () => Promise<unknown>): void {
    account.onBuild = instance => {
      instance.receivePayment.mockResolvedValue({ paymentRequest: ACCOUNT2_ADDRESS, fee: 0n })
      instance.getInfo.mockImplementation(async () => ({
        identityPubkey: ID2,
        balanceSats: 0n,
        recoverableFundsSats: 0n,
        tokenBalances: new Map([
          [
            ALLOWANCE_TOKEN.identifier,
            { balance: account2Usdb, tokenMetadata: { ticker: USDB.ticker, name: USDB.name, decimals: USDB.decimals } },
          ],
        ]),
        lastSyncError: undefined,
        lastSyncedAt: undefined,
      }))
      if (send) {
        instance.sendPayment.mockImplementation(send)
      }
    }
  }

  const tokenPayment = (id: string, amount: bigint, paymentType: number) => ({
    id,
    paymentType,
    status: 0,
    amount,
    fees: 0n,
    timestamp: BigInt(Math.floor(Date.now() / 1000)),
    method: 2,
    details: { tag: 'Token', inner: { metadata: { identifier: ALLOWANCE_TOKEN.identifier }, txHash: `tx_${id}`, conversionInfo: undefined } },
  })

  beforeEach(async () => {
    installKeychainStore()
    jest.useFakeTimers()
    jest.clearAllMocks()
    await disconnectSpark()
    account.reset()
    account.identityPubkey = ID2
    account2Usdb = 0n
    account2Reads()
    mainListeners = []
    __setAllowancesLiveForTests(true)
    jest.mocked(loadDisplayCurrency).mockResolvedValue('BRL')
    jest.mocked(getActiveWalletId).mockResolvedValue('primary')
    main.syncWallet.mockResolvedValue({})
    main.listPayments.mockResolvedValue({ payments: [] })
    main.addEventListener.mockImplementation(async (listener: Listener) => {
      mainListeners.push(listener)
      return `listener_${mainListeners.length}`
    })
    main.listFiatRates.mockResolvedValue({
      rates: [
        { coin: 'BRL', value: BRL },
        { coin: 'USD', value: USD },
      ],
    })
    main.receivePayment.mockImplementation(async ({ paymentMethod }: { paymentMethod: { constructor: { name: string } } }) => ({
      paymentRequest: paymentMethod.constructor.name.includes('SparkAddress') ? MAIN_ADDRESS : 'lnbc0',
      fee: 0n,
    }))
    mainPreparesTransfers()
  })

  afterEach(async () => {
    await closeAll()
    __setAllowancesLiveForTests(null)
    jest.useRealTimers()
  })

  // Every frame Home paints through an Add of 21.00 whose send is held and then answers, account 1
  // showing the debit only on its next read. The control runs the same account 1 with no Add at all.
  async function addFrames(withAdd: boolean): Promise<string[]> {
    const painted = [await openHome(USDB_BASE)]
    let answer!: (sent: unknown) => void
    main.sendPayment.mockImplementation(() => new Promise(resolve => (answer = resolve)))
    let adding: Promise<unknown> = Promise.resolve('complete')
    if (withAdd) {
      adding = sparkAddToAllowance('primary', USDB_21).catch((err: unknown) => err)
      await settle()
      expect(main.sendPayment).toHaveBeenCalledTimes(1)
    }
    painted.push(paint())
    // A sync of account 1 while the send is in flight, so Home reads again with account 2 open.
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(paint())
    if (withAdd) {
      account2Usdb = USDB_21
      answer({ payment: tokenPayment('add_1', USDB_21, 0) })
    }
    await settle()
    expect(await adding).toBe('complete')
    painted.push(paint())
    main.getInfo.mockResolvedValue(info(USDB_BASE - USDB_21))
    await mainHears(SdkEvent_Tags.PaymentSucceeded, tokenPayment('add_1', USDB_21, 0))
    painted.push(paint())
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(paint())
    await closeHome()
    return painted
  }

  // The same for a Move of 21.00 back, account 2 already at 0 once its send answers and account 1
  // showing the credit only on its next read.
  async function moveFrames(withMove: boolean): Promise<string[]> {
    let answer!: (sent: unknown) => void
    account2Usdb = USDB_21
    account2Reads(() => new Promise(resolve => (answer = resolve)))
    const painted = [await openHome(USDB_BASE - USDB_21)]
    let moving: Promise<unknown> = Promise.resolve('complete')
    if (withMove) {
      moving = sparkMoveFromAllowance('primary', USDB_21).catch((err: unknown) => err)
      await settle()
      expect(account.builders.at(-1)!.instance!.sendPayment).toHaveBeenCalledTimes(1)
    }
    painted.push(paint())
    // A sync of account 1 while account 2 still holds the 21.00, so Home reads again with it open.
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(paint())
    if (withMove) {
      account2Usdb = 0n
      answer({ payment: tokenPayment('move_1', USDB_21, 0) })
    }
    await settle()
    expect(await moving).toBe('complete')
    painted.push(paint())
    main.getInfo.mockResolvedValue(info(USDB_BASE))
    await mainHears(SdkEvent_Tags.PaymentSucceeded, tokenPayment('move_in_1', USDB_21, 1))
    painted.push(paint())
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(paint())
    await closeHome()
    return painted
  }

  test('an Add paints the control in every frame, the figure falling by the debit under the same label', async () => {
    const control = await addFrames(false)
    await closeAll()

    const painted = await addFrames(true)
    expect(painted).toEqual(control)
    expect(painted.every(frame => frame.includes(TOTAL))).toBe(true)
    expect(painted[3]).toContain(figure(USDB_BASE))
    expect(painted.at(-1)).toContain(figure(USDB_BASE - USDB_21))
  })

  test('a Move paints the control in every frame, the figure rising by the credit under the same label', async () => {
    const control = await moveFrames(false)
    await closeAll()

    const painted = await moveFrames(true)
    expect(painted).toEqual(control)
    expect(painted.every(frame => frame.includes(TOTAL))).toBe(true)
    expect(painted[3]).toContain(figure(USDB_BASE - USDB_21))
    expect(painted.at(-1)).toContain(figure(USDB_BASE))
  })

  // The process cannot die under Jest, so the app closing is Home unmounted, the connection dropped and
  // account 2 closed with the send still unanswered, and the reopening a new Home on a new connection.
  test('the Home that opens after the app closed with an Add in flight paints the control', async () => {
    const control = [await openHome(USDB_BASE - USDB_21)]
    await mainHears(SdkEvent_Tags.Synced)
    control.push(paint())
    await closeAll()

    await openHome(USDB_BASE)
    main.sendPayment.mockImplementation(() => new Promise(() => undefined))
    sparkAddToAllowance('primary', USDB_21).catch(() => undefined)
    await settle()
    expect(main.sendPayment).toHaveBeenCalledTimes(1)
    await closeAll()

    // The send left before the app closed, so account 1 reads the debit, and account 2 is not opened.
    const painted = [await openHome(USDB_BASE - USDB_21)]
    await mainHears(SdkEvent_Tags.Synced)
    painted.push(paint())
    expect(painted).toEqual(control)
    expect(painted.at(-1)).toContain(TOTAL)
    expect(painted.at(-1)).toContain(figure(USDB_BASE - USDB_21))
    expect(account.builders).toHaveLength(0)
  })
})
