import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, I18nManager, ScrollView, StyleSheet } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { AllowanceReviewScreen } from '../src/screens/AllowanceReviewScreen'
import { GradientButton } from '../src/components/GradientButton'
import { ErrorBox } from '../src/components/ErrorBox'
import { FooterAnswer } from '../src/components/Screen'
import { ChunkedAddress } from '../src/components/ChunkedAddress'
import { Notice } from '../src/components/Notice'
import { Skeleton } from '../src/components/Skeleton'
import { Toggle } from '../src/components/Toggle'
import { UnderLock } from '../src/components/UnderLock'
import {
  requireConnected,
  sparkAddToAllowance,
  sparkAllowanceBalance,
  sparkCreateAllowance,
  sparkGetWalletInfo,
  sparkListGranted,
  sparkStreetCheckAllowance,
  sparkSyncState,
} from '../src/wallet/spark'
import { StreetCaption, streetOptionsFor } from '../src/hooks/useStreetReview'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { readAllowanceStore } from '../src/wallet/allowanceStore'
import { draftToParam, usdbFigure, viewFromParam } from '../src/wallet/allowanceFormat'
import { ALLOWANCE_TOKEN, expiryFor, type AllowanceDraft, type AllowanceView } from '../src/wallet/allowance'
import { AllowanceNotReady, AllowanceTransferUnknown, SpendHeldByExit, WalletNotConnected } from '../src/wallet/errors'
import { expectFootersPadded, footerTexts, OTHER_ADDRESS, USDB, pressText, settle, texts, viewOf } from './support/allowanceScreens'

// T4, the review and its one Autorizar. The line on how the total can go always shows (I3, M3); offline
// calls nothing (M4); one biometric ask covers the create and the add (M9); a refused or unknown create
// starts no add (M8); an unknown create is looked for in the list twice, never sent again (M5, M6, D-b).

const mockSynced: (() => void)[] = []
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  requireConnected: jest.fn(),
  onSparkConnected: jest.fn(() => () => {}),
  onSparkSynced: jest.fn((cb: () => void) => {
    mockSynced.push(cb)
    return () => mockSynced.splice(mockSynced.indexOf(cb), 1)
  }),
  sparkAllowanceBalance: jest.fn(),
  sparkCreateAllowance: jest.fn(),
  sparkGetWalletInfo: jest.fn(),
  sparkListGranted: jest.fn(),
  sparkStreetCheckAllowance: jest.fn(async () => ({ ask: false })),
  sparkAddToAllowance: jest.fn(),
  sparkSyncState: jest.fn(() => 'synced'),
}))
jest.mock('../src/hooks/useStreetReview', () => ({
  ...jest.requireActual('../src/hooks/useStreetReview'),
  streetOptionsFor: jest.fn(async () => []),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
const mockNavigate = jest.fn()
const mockPopTo = jest.fn()
const mockRoute: { params: { draft: unknown } } = { params: { draft: null } }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  const refocusers = new Set<() => void>()
  return {
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockPopTo, goBack: jest.fn() }),
    useRoute: () => mockRoute,
    // A focus runs again on __refocus, after the cleanup of the one before, as a return to the screen does.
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

const balance = jest.mocked(sparkAllowanceBalance)
const create = jest.mocked(sparkCreateAllowance)
const list = jest.mocked(sparkListGranted)
const add = jest.mocked(sparkAddToAllowance)
const street = jest.mocked(streetOptionsFor)
const info = jest.mocked(sparkGetWalletInfo)
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0)

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options).replace(/[  ]/g, ' ')
const figure = (units: bigint) => usdbFigure(units).replace(/[  ]/g, ' ')

function draftOf(over: Partial<AllowanceDraft> = {}): AllowanceDraft {
  return {
    spenderAddress: OTHER_ADDRESS,
    name: 'Aluguel',
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxTotal: USDB(100),
    maxPerPayment: USDB(10),
    expiryTime: expiryFor('days30', NOW),
    spend: { kind: 'token', tokenIdentifier: ALLOWANCE_TOKEN.identifier, baseUnits: 100_000_000 },
    ...over,
  }
}

const MADE: AllowanceView = viewOf({
  id: 'new-1',
  spenderAddress: OTHER_ADDRESS,
  tokenIdentifier: ALLOWANCE_TOKEN.identifier,
  maxTotal: USDB(100),
  maxPerPayment: USDB(10),
  spentAmount: 0n,
  expiryTime: expiryFor('days30', NOW),
})
const OLDER = viewOf({ id: 'old-1' })

// The main account, where a top-up comes from.
const mainHolding = (usdb: bigint, sync: 'synced' | 'waiting' | 'stale' = 'synced') => ({
  balanceSat: 0,
  recoverableSat: 0,
  sync,
  tokens: [
    { identifier: ALLOWANCE_TOKEN.identifier, ticker: 'USDB', name: 'USDB', decimals: 6, balanceBaseUnits: Number(usdb) },
  ],
})

const F0_STATUS = 'SparkSdkError: Service error: service connection error: Connection error: status: InvalidArgument, message: '

const synced = (usdb: bigint) => ({
  kind: 'read' as const,
  usdb,
  sats: 0n,
  sync: { state: 'synced' as const, lastSyncedAt: NOW },
})

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(NOW)
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockRoute.params = { draft: draftToParam(draftOf()) }
  mockNavigate.mockReset()
  mockPopTo.mockReset()
  balance.mockReset().mockResolvedValue(synced(USDB(10)))
  info.mockReset().mockResolvedValue(mainHolding(USDB(1000)))
  create.mockReset().mockResolvedValue(MADE)
  list.mockReset().mockResolvedValue({ allowances: [OLDER], complete: true })
  add.mockReset().mockResolvedValue('complete')
  street.mockReset().mockResolvedValue([])
  jest.mocked(sparkSyncState).mockReturnValue('synced')
  jest.mocked(requireConnected).mockReset()
  jest.mocked(sparkStreetCheckAllowance).mockResolvedValue({ ask: false })
})

afterEach(() => {
  jest.useRealTimers()
})

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <UnderLock locked={false}>
        <AllowanceReviewScreen />
      </UnderLock>,
    )
  })
  await settle()
  return tree
}

const authorizeButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(node => node.type === GradientButton && node.props.label === t('allowance.review.authorize'))[0]

const convertButtons = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAll(node => node.type === GradientButton && node.props.label === t('allowance.review.convert'))

const doneBody = () => t('allowance.review.doneBody', { name: 'Aluguel', total: figure(USDB(100)) })
const doneNoBalance = () => t('allowance.review.doneNoBalance', { name: 'Aluguel', total: figure(USDB(100)) })

async function authorize(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  // The press runs until the create answers, so it is started, not awaited, and the clock moves it.
  ReactTestRenderer.act(() => {
    authorizeButton(tree).props.onPress()
  })
  await settle()
}

describe('T4 shows what is authorized', () => {
  test('the rows and the line that the total can go at any time (I3, M3)', async () => {
    const tree = await render()
    const shown = texts(tree)
    expect(shown).toContain('Aluguel')
    expect(shown).toContain(figure(USDB(100)))
    expect(shown).toContain(figure(USDB(10)))
    expect(shown).toContain(
      t('allowance.review.noInterval', { name: 'Aluguel', total: figure(USDB(100)), per: figure(USDB(10)) }),
    )
    expectFootersPadded(tree)
  })

  test('the line on how the total can go is a warning, and a named payee shows its address on its own row (Figma B4)', async () => {
    const tree = await render()
    const [notice] = tree.root.findAllByType(Notice)
    const line = t('allowance.review.noInterval', { name: 'Aluguel', total: figure(USDB(100)), per: figure(USDB(10)) })
    expect(notice.props.tone).toBe('warning')
    const said = (node: ReactTestRenderer.ReactTestInstance) =>
      typeof node.props.children === 'string' && node.props.children.replace(/[\u00a0\u202f]/g, ' ') === line
    expect(notice.findAll(said).length).toBeGreaterThan(0)
    expect(tree.root.findByType(ChunkedAddress).props).toMatchObject({ value: OTHER_ADDRESS, chunked: false })
  })

  test('an unnamed payee is named by its address once', async () => {
    mockRoute.params = { draft: draftToParam(draftOf({ name: '' })) }
    const tree = await render()
    expect(tree.root.findAllByType(ChunkedAddress)).toHaveLength(0)
  })

  test('a per-charge limit equal to the total says the whole of it can go in one charge', async () => {
    mockRoute.params = { draft: draftToParam(draftOf({ maxPerPayment: USDB(100), name: '' })) }
    const tree = await render()
    expect(texts(tree).join('\n')).toContain('even in a single charge')
  })
})

describe('T4 resolves its wallet (I15)', () => {
  test('a registry that cannot be read reads no wallet and holds Autorizar, never the primary', async () => {
    jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
    const tree = await render()
    expect(balance).not.toHaveBeenCalled()
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0)
    expect(texts(tree)).toContain(t('allowance.err.notReady'))
    expect(authorizeButton(tree).props.disabled).toBe(true)
    await authorize(tree)
    expect(list).not.toHaveBeenCalled()
    expect(street).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })
})

describe("T4's top-up toggle", () => {
  test('while the balance is read, skeletons stand in and Autorizar waits', async () => {
    balance.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    expect(authorizeButton(tree).props.disabled).toBe(true)
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
  })

  test('a synced balance under the total offers the gap, on by default', async () => {
    const tree = await render()
    expect(texts(tree)).toContain(t('allowance.review.topUp', { amount: figure(USDB(90)) }))
    expect(texts(tree)).toContain(t('allowance.review.topUpNote', { balance: figure(USDB(10)) }))
    expect(tree.root.findByType(Toggle).props.value).toBe(true)
    expect(authorizeButton(tree).props.disabled).toBe(false)
  })

  test('the switch is named by the line beside it, amount included', async () => {
    const tree = await render()
    const label = tree.root.findByType(Toggle).props.accessibilityLabel as string
    expect(label.replace(/[\u00a0\u202f]/g, ' ')).toBe(t('allowance.review.topUp', { amount: figure(USDB(90)) }))
  })

  test('a stale balance hides the toggle and shows the last figure as not updated', async () => {
    balance.mockResolvedValue({ ...synced(USDB(10)), sync: { state: 'stale', lastSyncedAt: NOW - 60_000 } })
    const tree = await render()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    expect(texts(tree)).toContain(t('allowance.review.topUpNote', { balance: figure(USDB(10)) }))
    expect(texts(tree)).toContain(t('allowance.balance.stale'))
  })

  test('a balance that covers the total offers nothing', async () => {
    balance.mockResolvedValue(synced(USDB(200)))
    const tree = await render()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
  })

  test("a main account short of the gap hides the toggle and its note, and the create goes alone (Figma B4c)", async () => {
    info.mockResolvedValue(mainHolding(USDB(90) - 1n))
    const tree = await render()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    expect(texts(tree)).not.toContain(t('allowance.review.topUp', { amount: figure(USDB(90)) }))
    expect(texts(tree)).not.toContain(t('allowance.review.topUpNote', { balance: figure(USDB(10)) }))
    expect(authorizeButton(tree).props.disabled).toBe(false)
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
  })

  test('a main account read before its first sync hides the toggle until that sync lands (I22 guard first)', async () => {
    info.mockResolvedValueOnce(mainHolding(USDB(1000), 'waiting'))
    const tree = await render()
    expect(requireConnected).toHaveBeenCalledWith('wallet-a')
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    expect(authorizeButton(tree).props.disabled).toBe(false)
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(info).toHaveBeenCalledTimes(2)
    expect(tree.root.findByType(Toggle).props.value).toBe(true)
    expect(texts(tree)).toContain(t('allowance.review.topUp', { amount: figure(USDB(90)) }))
  })

  test('a synced main account is not read again on a sync', async () => {
    const tree = await render()
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(info).toHaveBeenCalledTimes(1)
    expect(tree.root.findByType(Toggle)).toBeDefined()
  })

  test('a main account read that never answers holds Autorizar only until the wait passes', async () => {
    info.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    expect(authorizeButton(tree).props.disabled).toBe(true)
    await settle(30_000)
    expect(authorizeButton(tree).props.disabled).toBe(false)
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
  })

  test('a wallet that is not the connected one reads no main account and offers no top-up (I22)', async () => {
    jest.mocked(requireConnected).mockImplementation(wallet => {
      throw new WalletNotConnected(wallet)
    })
    const tree = await render()
    expect(info).not.toHaveBeenCalled()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
  })

  test('a switch while the main account is read offers nothing from the other wallet (I22)', async () => {
    let answerInfo: (value: ReturnType<typeof mainHolding>) => void = () => {}
    info.mockImplementationOnce(() => new Promise(resolve => (answerInfo = resolve as never)))
    const tree = await render()
    jest.mocked(requireConnected).mockImplementation(wallet => {
      throw new WalletNotConnected(wallet)
    })
    await ReactTestRenderer.act(async () => answerInfo(mainHolding(USDB(1000))))
    await settle()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
  })

  test('a main account that holds the gap exactly offers it', async () => {
    info.mockResolvedValue(mainHolding(USDB(90)))
    const tree = await render()
    expect(tree.root.findByType(Toggle).props.value).toBe(true)
  })

  test("a main account that did not read offers no top-up", async () => {
    info.mockRejectedValue(new Error('not connected'))
    const tree = await render()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    expect(authorizeButton(tree).props.disabled).toBe(false)
  })
})

describe('T4 with no dollars in the main account (Figma B4d)', () => {
  test('a synced main account at zero says so, offers Convert, and keeps Autorizar (I1)', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    expect(texts(tree)).toContain(t('allowance.review.noDollars'))
    expect(convertButtons(tree)).toHaveLength(1)
    expect(convertButtons(tree)[0].props.variant).toBe('secondary')
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    expect(authorizeButton(tree).props.disabled).toBe(false)
    expectFootersPadded(tree)
  })

  test.each([
    ['waiting for its first sync', () => info.mockResolvedValue(mainHolding(0n, 'waiting'))],
    ['stale', () => info.mockResolvedValue(mainHolding(0n, 'stale'))],
    ['failed', () => info.mockRejectedValue(new Error('not connected'))],
    ['holding less than the gap', () => info.mockResolvedValue(mainHolding(USDB(1)))],
  ])('a main account %s claims no dollars and offers no Convert (I1)', async (_label, arrange) => {
    arrange()
    const tree = await render()
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test('a main account read still out claims nothing', async () => {
    info.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test.each([
    ['covers the total', synced(USDB(200))],
    ['is stale', { ...synced(USDB(10)), sync: { state: 'stale' as const, lastSyncedAt: NOW - 60_000 } }],
    ['failed', { kind: 'failed' as const, cause: new Error('network') }],
  ])('a balance for charges that %s says nothing of an empty main account (I1)', async (_label, answer) => {
    balance.mockResolvedValue(answer)
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test('Convert opens Convert and nothing else (I2)', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    ReactTestRenderer.act(() => convertButtons(tree)[0].props.onPress())
    await settle()
    expect(mockNavigate.mock.calls).toEqual([['Convert']])
    expect(mockPopTo).not.toHaveBeenCalled()
    expect(street).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  test('Autorizar creates the authorization alone, and the done line does not say the payee can charge now (I3, I4)', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith('wallet-a', draftOf())
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.review.done'))
    expect(texts(tree)).toContain(doneNoBalance())
    expect(texts(tree)).not.toContain(doneBody())
  })

  test('Convert is not offered while the create runs', async () => {
    info.mockResolvedValue(mainHolding(0n))
    create.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    await authorize(tree)
    expect(convertButtons(tree)).toHaveLength(0)
  })

  test('back from Convert, the main account is read again and the figure from before is not claimed meanwhile', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    ReactTestRenderer.act(() => convertButtons(tree)[0].props.onPress())
    info.mockReturnValue(new Promise(() => {}))
    ReactTestRenderer.act(() => navigation.__refocus())
    await settle()
    // The figure from before Convert is no longer claimed while the new one is out.
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(authorizeButton(tree).props.disabled).toBe(true)
    expect(info).toHaveBeenCalledTimes(2)
    // A re-read that never answers stops holding Autorizar once the wait passes, and still claims nothing.
    await settle(30_000)
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(convertButtons(tree)).toHaveLength(0)
    expect(authorizeButton(tree).props.disabled).toBe(false)
  })

  test('back from Convert with dollars, the toggle offers the gap and the done line says the payee can charge now', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    ReactTestRenderer.act(() => convertButtons(tree)[0].props.onPress())
    info.mockResolvedValue(mainHolding(USDB(1000)))
    ReactTestRenderer.act(() => navigation.__refocus())
    await settle()
    expect(info).toHaveBeenCalledTimes(2)
    expect(texts(tree)).not.toContain(t('allowance.review.noDollars'))
    expect(tree.root.findByType(Toggle).props.value).toBe(true)
    await authorize(tree)
    expect(add.mock.calls).toEqual([['wallet-a', USDB(90)]])
    expect(texts(tree)).toContain(doneBody())
  })

  test('a return that did not come from Convert reads nothing again', async () => {
    info.mockResolvedValue(mainHolding(0n))
    const tree = await render()
    ReactTestRenderer.act(() => navigation.__refocus())
    await settle()
    expect(info).toHaveBeenCalledTimes(1)
    expect(texts(tree)).toContain(t('allowance.review.noDollars'))
  })
})

describe('the done line (I4)', () => {
  test('a synced balance that covers the total says the payee can charge now', async () => {
    balance.mockResolvedValue(synced(USDB(100)))
    const tree = await render()
    await authorize(tree)
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(doneBody())
    expect(texts(tree)).not.toContain(doneNoBalance())
  })

  test.each([
    ['is stale, even above the total', { ...synced(USDB(200)), sync: { state: 'stale' as const, lastSyncedAt: NOW - 60_000 } }],
    ['waits for its first sync', { ...synced(USDB(200)), sync: { state: 'waiting' as const, lastSyncedAt: null } }],
    ['failed', { kind: 'failed' as const, cause: new Error('network') }],
    ['never answered', { kind: 'unanswered' as const }],
    ['is short of the total', synced(USDB(10))],
  ])('a balance for charges that %s, with no add, says charges wait for the balance', async (_label, answer) => {
    balance.mockResolvedValue(answer)
    info.mockResolvedValue(mainHolding(USDB(5)))
    const tree = await render()
    await authorize(tree)
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(doneNoBalance())
    expect(texts(tree)).not.toContain(doneBody())
  })

  test('the toggle off says charges wait for the balance', async () => {
    const tree = await render()
    ReactTestRenderer.act(() => tree.root.findByType(Toggle).props.onValueChange(false))
    await authorize(tree)
    expect(texts(tree)).toContain(doneNoBalance())
    expect(texts(tree)).not.toContain(doneBody())
  })

  test('a failed or unknown add keeps its own line, and the payee is not said to charge now', async () => {
    add.mockRejectedValueOnce(new SpendHeldByExit('exit'))
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('allowance.review.doneTopUpFailed'))
    expect(texts(tree)).toContain(doneNoBalance())
    expect(texts(tree)).not.toContain(doneBody())
  })

  test('an unknown create found in the list, done with no add, says charges wait for the balance', async () => {
    create.mockReturnValue(new Promise(() => {}))
    list.mockResolvedValueOnce({ allowances: [OLDER], complete: true })
    list.mockResolvedValue({ allowances: [OLDER, MADE], complete: true })
    const tree = await render()
    await authorize(tree)
    await settle(30_000)
    expect(texts(tree)).toContain(t('allowance.review.done'))
    expect(texts(tree)).toContain(doneNoBalance())
  })

  test('the line takes the balance as it stood at the tap, and a main read that lands after the tap adds nothing', async () => {
    // The main account before its sync hides the toggle, so the tap sends the create alone.
    info.mockResolvedValueOnce(mainHolding(USDB(1000), 'waiting'))
    let answerCreate: (view: AllowanceView) => void = () => {}
    create.mockReturnValueOnce(new Promise(resolve => (answerCreate = resolve)))
    const tree = await render()
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
    await authorize(tree)
    // The sync lands while the create is out, and the main account now covers the gap.
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(info).toHaveBeenCalledTimes(2)
    await ReactTestRenderer.act(async () => answerCreate(MADE))
    await settle()
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(doneNoBalance())
    expect(texts(tree)).not.toContain(doneBody())
  })

  test('a tap while the balance for charges is read does nothing, so no line is drawn from a read still out', async () => {
    let answerBalance: (value: ReturnType<typeof synced>) => void = () => {}
    balance.mockReturnValueOnce(new Promise(resolve => (answerBalance = resolve)))
    const tree = await render()
    await authorize(tree)
    expect(list).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    await ReactTestRenderer.act(async () => answerBalance(synced(USDB(100))))
    await settle()
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(texts(tree)).toContain(doneBody())
  })
})

describe('Autorizar', () => {
  test('a connection that has not synced says the balance is still updating and calls nothing (M4)', async () => {
    jest.mocked(sparkSyncState).mockReturnValue('stale')
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('errors.balanceSettling'))
    expect(texts(tree)).not.toContain(t('allowance.err.offline'))
    expect(street).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  test('the sync that was missing takes the line away, and Authorize then goes out', async () => {
    const tell = async (): Promise<void> => {
      ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
      await settle()
    }
    jest.mocked(sparkSyncState).mockReturnValue('stale')
    const tree = await render()
    await authorize(tree)
    await tell()
    expect(texts(tree)).toContain(t('errors.balanceSettling'))

    jest.mocked(sparkSyncState).mockReturnValue('synced')
    await tell()
    expect(texts(tree)).not.toContain(t('errors.balanceSettling'))
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
  })

  test('a sync leaves any other refusal on screen', async () => {
    create.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' })
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('allowance.review.refused'))
    ReactTestRenderer.act(() => mockSynced.forEach(cb => cb()))
    await settle()
    expect(texts(tree)).toContain(t('allowance.review.refused'))
  })

  test('creates, then adds the gap with no second biometric ask, then saves the name (M9)', async () => {
    const approval = { approval: { key: 'k' } } as never
    street.mockResolvedValue([approval])
    const tree = await render()
    await authorize(tree)
    expect(street).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith('wallet-a', draftOf(), approval)
    expect(add).toHaveBeenCalledTimes(1)
    expect(add.mock.calls[0]).toEqual(['wallet-a', USDB(90)])
    expect(create.mock.invocationCallOrder[0]).toBeLessThan(add.mock.invocationCallOrder[0])
    expect(texts(tree)).toContain(t('allowance.review.done'))
    expect(texts(tree)).toContain(t('allowance.review.doneBody', { name: 'Aluguel', total: figure(USDB(100)) }))
    expectFootersPadded(tree)
    const stored = await readAllowanceStore('wallet-a')
    expect(stored.kind === 'present' && stored.record.names.get('new-1')).toBe('Aluguel')
    ReactTestRenderer.act(() => pressText(tree, t('allowance.review.seeIt')))
    expect(mockPopTo).toHaveBeenCalledWith('Allowances')
    expect(viewFromParam(mockNavigate.mock.calls[0][1].view).id).toBe('new-1')
    expect(mockNavigate.mock.calls[0][0]).toBe('AllowanceDetail')
    // T5 dates the create's figures from its send, so a first read there that fails says when they were read.
    expect(mockNavigate.mock.calls[0][1].readAt).toBe(NOW)
  })

  test('the toggle off creates only', async () => {
    const tree = await render()
    ReactTestRenderer.act(() => tree.root.findByType(Toggle).props.onValueChange(false))
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(t('allowance.review.done'))
  })

  test('a biometric that does not confirm says nothing was authorized and sends nothing', async () => {
    street.mockResolvedValue(null)
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('street.notAuthorizedBiometric'))
    expect(create).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  test('the list is read before the street ask, so a slow read does not spend the approval', async () => {
    let answer: (value: { allowances: AllowanceView[]; complete: boolean }) => void = () => {}
    list.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const tree = await render()
    await authorize(tree)
    expect(list).toHaveBeenCalledTimes(1)
    expect(street).not.toHaveBeenCalled()
    await ReactTestRenderer.act(async () => answer({ allowances: [OLDER], complete: true }))
    await settle()
    expect(street).toHaveBeenCalledTimes(1)
    expect(list.mock.invocationCallOrder[0]).toBeLessThan(street.mock.invocationCallOrder[0])
    expect(create).toHaveBeenCalledTimes(1)
  })

  // The held name is drawn and only drawn, since its marks are invisible and would be kept with it.
  test('in a right-to-left layout the payee is drawn held and saved as typed', async () => {
    const layout = jest.replaceProperty(I18nManager, 'isRTL', true)
    try {
      const tree = await render()
      expect(texts(tree)).toContain('\u2068Aluguel\u2069')
      await authorize(tree)
      expect(create).toHaveBeenCalledWith('wallet-a', draftOf())
      const stored = await readAllowanceStore('wallet-a')
      expect(stored.kind === 'present' && stored.record.names.get('new-1')).toBe('Aluguel')
    } finally {
      layout.restore()
    }
  })

  test('after a biometric that does not confirm, Autorizar can go again', async () => {
    street.mockResolvedValueOnce(null)
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('street.notAuthorizedBiometric'))
    expect(authorizeButton(tree).props.disabled).toBe(false)
    expect(authorizeButton(tree).props.loading).toBe(false)
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(1)
  })

  test('at the largest text size a refusal scrolls inside its cap and Autorizar stays rendered under it (I1)', async () => {
    const start = Dimensions.get('window')
    const window = { ...start, width: 402, height: 874, fontScale: 3.1 }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    try {
      create.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' })
      const tree = await render()
      await authorize(tree)
      const answer = tree.root.findByType(FooterAnswer)
      const refusal = (node: ReactTestRenderer.ReactTestInstance) =>
        node.type === ErrorBox && node.props.message === t('allowance.review.refused')
      expect(answer.findAll(refusal)).toHaveLength(1)
      expect(tree.root.findAll(refusal)).toHaveLength(1)
      expect(StyleSheet.flatten(answer.findByType(ScrollView).props.style).maxHeight).toBeCloseTo(874 / 3)
      const button = authorizeButton(tree)
      expect(button.props.disabled).toBe(false)
      expect(answer.findAll(node => node === button)).toHaveLength(0)
    } finally {
      ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
    }
  })

  // The fullest footer of this screen, an answer and the caption over two buttons.
  test.each<[string, () => void, string]>([
    [
      'a refused create',
      () => create.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' }),
      'allowance.review.refused',
    ],
    ['a biometric that does not confirm', () => street.mockResolvedValueOnce(null), 'street.notAuthorizedBiometric'],
  ])(
    'at the largest text size with no dollars, %s and the caption scroll in one cap, and both buttons stay out of it',
    async (_label, refuse, key) => {
      const start = Dimensions.get('window')
      const window = { ...start, width: 402, height: 874, fontScale: 3.1 }
      ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
      try {
        info.mockResolvedValue(mainHolding(0n))
        balance.mockResolvedValue(synced(0n))
        jest.mocked(sparkStreetCheckAllowance).mockResolvedValue({ ask: true } as never)
        refuse()
        const tree = await render()
        await authorize(tree)

        const answer = tree.root.findByType(FooterAnswer)
        const [held, inside] = [tree.root, answer].map(root => ({
          refusals: root.findAll(node => node.type === ErrorBox && node.props.message === t(key)),
          captions: root.findAllByType(StreetCaption),
        }))
        expect([held.refusals.length, held.captions.length]).toEqual([1, 1])
        expect([inside.refusals.length, inside.captions.length]).toEqual([1, 1])
        expect(StyleSheet.flatten(answer.findByType(ScrollView).props.style).maxHeight).toBeCloseTo(874 / 3)

        expect(convertButtons(tree)).toHaveLength(1)
        expect(authorizeButton(tree).props.disabled).toBe(false)
        expect(answer.findAllByType(GradientButton)).toHaveLength(0)
      } finally {
        ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start }))
      }
    },
  )

  test('with nothing answered and no caption the footer holds its buttons alone', async () => {
    const tree = await render()
    expect(tree.root.findAllByType(FooterAnswer)).toHaveLength(0)
  })

  test('with nothing answered yet, why the biometric is asked stands alone over the button', async () => {
    jest.mocked(sparkStreetCheckAllowance).mockResolvedValue({ ask: true } as never)
    const tree = await render()
    const answer = tree.root.findByType(FooterAnswer)
    expect(answer.findAllByType(StreetCaption)).toHaveLength(1)
    expect(answer.findAllByType(ErrorBox)).toHaveLength(0)
    expect(tree.root.findAllByType(StreetCaption)).toHaveLength(1)
  })

  test('a biometric that does not confirm after a refused create shows only its own line', async () => {
    create.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' })
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('allowance.review.refused'))
    street.mockResolvedValueOnce(null)
    await authorize(tree)
    expect(texts(tree)).toContain(t('street.notAuthorizedBiometric'))
    expect(texts(tree)).not.toContain(t('allowance.review.refused'))
    expect(create).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['an exit', new SpendHeldByExit('exit'), 'allowance.review.exitHeld'],
    ['the network', { tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' }, 'allowance.review.refused'],
    // Account 2's public mode not confirmed in this opening refuses before the SDK is asked (I20).
    ['account 2 not ready', new AllowanceNotReady('settings'), 'allowance.err.notReady'],
    // The operator's words for a phone clock behind and ahead, as F0 measured them (I8, P9).
    ['a clock behind', new Error(`${F0_STATUS}"timestamp 1797273467678 is too old (oldest allowed: 1797273528202)"`), 'allowance.err.clock'],
    ['a clock ahead', new Error(`${F0_STATUS}"timestamp 1797273957806 is too far in the future (max allowed: 1797273657971)"`), 'allowance.err.clock'],
  ])('a create refused by %s says so, starts no add, and Autorizar can go again (M8)', async (_label, cause, key) => {
    create.mockRejectedValueOnce(cause)
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t(key))
    expect(add).not.toHaveBeenCalled()
    await authorize(tree)
    expect(create).toHaveBeenCalledTimes(2)
  })

  test('a top-up that did not go through says the authorization holds and the dollars were not added', async () => {
    add.mockRejectedValueOnce(new SpendHeldByExit('exit'))
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('allowance.review.doneTopUpFailed'))
  })

  test.each([
    ['unknown', () => add.mockRejectedValueOnce(new AllowanceTransferUnknown('add', new Error('reset')))],
    ['pending', () => add.mockResolvedValueOnce('pending')],
  ])('a top-up with an %s outcome is never said added', async (_label, arrange) => {
    arrange()
    const tree = await render()
    await authorize(tree)
    expect(texts(tree)).toContain(t('allowance.review.doneTopUpUnknown'))
  })

  test('a top-up that never answers ends as unknown once the wait passes, is not sent again, and keeps the name', async () => {
    add.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    await authorize(tree)
    expect(add).toHaveBeenCalledTimes(1)
    expect(texts(tree)).not.toContain(t('allowance.review.doneTopUpUnknown'))
    await settle(30_000)
    expect(texts(tree)).toContain(t('allowance.review.doneTopUpUnknown'))
    await settle(60_000)
    expect(add).toHaveBeenCalledTimes(1)
    const stored = await readAllowanceStore('wallet-a')
    expect(stored.kind === 'present' && stored.record.names.get('new-1')).toBe('Aluguel')
  })
})

// The answer to a tap on Autorizar sits in the footer above the button, so it is in view without a
// scroll at any text size, never at the end of a body that may run behind the footer (I3 of round 3).
describe('the answer to Autorizar stays in view', () => {
  test('a refusal shows in the footer', async () => {
    create.mockRejectedValueOnce({ tag: 'InvalidInput', inner: ['bad spender'], message: 'bad spender' })
    const tree = await render()
    expect(footerTexts(tree)).not.toContain(t('allowance.review.refused'))
    await authorize(tree)
    expect(footerTexts(tree)).toContain(t('allowance.review.refused'))
  })

  test('a biometric that does not confirm shows its line in the footer', async () => {
    street.mockResolvedValue(null)
    const tree = await render()
    await authorize(tree)
    expect(footerTexts(tree)).toContain(t('street.notAuthorizedBiometric'))
  })

  test('the look for a create that never answered, and its end, show in the footer', async () => {
    create.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    await authorize(tree)
    await settle(30_000)
    expect(footerTexts(tree)).toContain(t('allowance.review.checking'))
    await settle(10_000)
    expect(footerTexts(tree)).toContain(t('allowance.review.unconfirmed'))
  })
})

describe('a create that never answered (D-b)', () => {
  test('is looked for twice, ten seconds apart, never sent again, and with no add (M5, M6, M8)', async () => {
    create.mockReturnValue(new Promise(() => {}))
    const tree = await render()
    await authorize(tree)
    expect(list).toHaveBeenCalledTimes(1)
    await settle(30_000)
    expect(texts(tree)).toContain(t('allowance.review.checking'))
    expect(list).toHaveBeenCalledTimes(2)
    await settle(9_000)
    expect(list).toHaveBeenCalledTimes(2)
    await settle(1_000)
    expect(list).toHaveBeenCalledTimes(3)
    expect(texts(tree)).toContain(t('allowance.review.unconfirmed'))
    expect(texts(tree)).not.toContain(t('allowance.review.done'))
    expectFootersPadded(tree)
    expect(create).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
    ReactTestRenderer.act(() => pressText(tree, t('allowance.menu')))
    expect(mockPopTo).toHaveBeenCalledWith('Allowances')
  })

  test('found in the list, it is done with no add even with the toggle on, and the name is saved', async () => {
    create.mockReturnValue(new Promise(() => {}))
    list.mockResolvedValueOnce({ allowances: [OLDER], complete: true })
    list.mockResolvedValue({ allowances: [OLDER, MADE], complete: true })
    const tree = await render()
    await authorize(tree)
    await settle(30_000)
    expect(texts(tree)).toContain(t('allowance.review.done'))
    expect(add).not.toHaveBeenCalled()
    expect(create).toHaveBeenCalledTimes(1)
    const stored = await readAllowanceStore('wallet-a')
    expect(stored.kind === 'present' && stored.record.names.get('new-1')).toBe('Aluguel')
    ReactTestRenderer.act(() => pressText(tree, t('allowance.review.seeIt')))
    expect(viewFromParam(mockNavigate.mock.calls[0][1].view).id).toBe('new-1')
    // Dated from the re-read that found it, which started once the create's wait ran out.
    expect(mockNavigate.mock.calls[0][1].readAt).toBe(NOW + 30_000)
  })

  test('one already in the list before the create is not taken for the new one', async () => {
    create.mockReturnValue(new Promise(() => {}))
    list.mockResolvedValue({ allowances: [OLDER, MADE], complete: true })
    const tree = await render()
    await authorize(tree)
    await settle(40_000)
    expect(texts(tree)).toContain(t('allowance.review.unconfirmed'))
  })
})
