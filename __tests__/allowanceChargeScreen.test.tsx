import React from 'react'
import { AccessibilityInfo, ScrollView, StyleSheet, Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
import QRCode from 'react-native-qrcode-svg'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { AllowanceChargeScreen } from '../src/screens/AllowanceChargeScreen'
import { ConfirmSheet, type ConfirmRequest } from '../src/components/ConfirmSheet'
import { Field } from '../src/components/Field'
import { FooterAnswer } from '../src/components/Screen'
import { GradientButton } from '../src/components/GradientButton'
import { Skeleton } from '../src/components/Skeleton'
import { Touch } from '../src/components/Touch'
import {
  ALLOWANCE_SYNC_WAIT_MS,
  sparkAllowanceBalance,
  sparkCharge,
  sparkChargeAddress,
  sparkListGranted,
  sparkListGrantedToMe,
  sparkPrepareCharge,
  sparkStartChargeOver,
  sparkSyncState,
  sparkSyncWaitLeftMs,
} from '../src/wallet/spark'
import { noteAllowanceIntroSeen, noteReceivedList, setAllowanceName } from '../src/wallet/allowanceStore'
import { readPullInDoubt, type PreparedPull, type PullRecord } from '../src/wallet/pullInDoubt'
import { resumeCharges, takeSettledCharges } from '../src/wallet/chargeResume'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { exitHoldOnSend } from '../src/wallet/exitHold'
import { usdbFigure, viewToParam } from '../src/wallet/allowanceFormat'
import { ALLOWANCE_REASON, type AllowanceView, type PullOutcome } from '../src/wallet/allowance'
import {
  AllowanceNotReady,
  ChargeInDoubt,
  ChargeNotPrepared,
  ReceiveHeldByExit,
  WalletNotConnected,
} from '../src/wallet/errors'
import {
  expectFootersPadded,
  footerTexts,
  OTHER_ADDRESS,
  OWN_ADDRESS,
  pressText,
  settle,
  sparkAddressOf,
  texts,
  USDB,
  viewOf,
} from './support/allowanceScreens'

// T2's received tab and T8, the allowances granted to this wallet. Each row charges only once the records
// and the exit hold were read and its own pair is free; a charge in doubt or lapsed holds only its pair,
// and Start over is offered only on a lapse the resume answered (D-p) or a torn record, never on one the
// platform refused to read (D-e). Nobody-authorized-you is said only after a complete read under Synced.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkListGranted: jest.fn(async () => ({ allowances: [], complete: true })),
  sparkAllowanceBalance: jest.fn(async () => ({ kind: 'failed', cause: new Error('not here') })),
  onAllowanceSync: jest.fn(() => () => {}),
  closeAllowanceAccount: jest.fn(async () => undefined),
  sparkListGrantedToMe: jest.fn(),
  sparkChargeAddress: jest.fn(),
  sparkStartChargeOver: jest.fn(async () => true),
  sparkPrepareCharge: jest.fn(),
  sparkCharge: jest.fn(),
  sparkConnectedWalletId: jest.fn(() => 'wallet-a'),
  sparkSyncState: jest.fn(() => 'synced'),
  sparkSyncWaitLeftMs: jest.fn(() => 0),
}))
jest.mock('../src/wallet/pullInDoubt', () => ({
  ...jest.requireActual('../src/wallet/pullInDoubt'),
  readPullInDoubt: jest.fn(),
}))
jest.mock('../src/wallet/chargeResume', () => ({
  resumeCharges: jest.fn(),
  takeSettledCharges: jest.fn(() => []),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/exitHold', () => ({
  ...jest.requireActual('../src/wallet/exitHold'),
  exitHoldOnSigner: jest.fn(async () => 'none'),
  exitHoldOnSend: jest.fn(async () => 'none'),
}))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
const mockNavigate = jest.fn()
const mockGoBack = jest.fn()
let mockParams: unknown
// Leaves the screen and focuses it again, as the navigator does when the person comes back to it.
let mockRefocus: () => void = () => {}
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    useRoute: () => ({ params: mockParams }),
    useFocusEffect: (callback: () => void | (() => void)) =>
      react.useEffect(() => {
        let cleanup = callback()
        mockRefocus = () => {
          cleanup?.()
          cleanup = callback()
        }
        return () => cleanup?.()
      }, [callback]),
  }
})

const toMe = jest.mocked(sparkListGrantedToMe)
const records = jest.mocked(readPullInDoubt)
const resume = jest.mocked(resumeCharges)
const settled = jest.mocked(takeSettledCharges)
const hold = jest.mocked(exitHoldOnSend)
const startOver = jest.mocked(sparkStartChargeOver)
const sync = jest.mocked(sparkSyncState)
const prepareCharge = jest.mocked(sparkPrepareCharge)
const runCharge = jest.mocked(sparkCharge)
const activeWallet = jest.mocked(getActiveWalletId)

const RECEIVED_TAB = 'Authorized you'
const GRANTED_TAB = 'You authorized'
const CHARGE = 'Charge'
const SHOW_ADDRESS = 'Show my address'
const EMPTY = 'No one has authorized you yet. To be authorized, send your Spark address.'
const SEE_HISTORY = 'See History'
const START_OVER = 'Start over'
const UNREADABLE = "Couldn't read the record of the last charge. Check History before charging again."
const NOT_READ = "Couldn't read your authorizations right now."

const HOUSE_ADDRESS = sparkAddressOf(`02${'44'.repeat(32)}`)
const FUTURE = 4_000_000_000n
const PAST = 1n

const MARINA = viewOf({ id: 'allowance-1', ownerAddress: OTHER_ADDRESS, spenderAddress: OWN_ADDRESS })
const HOUSE = viewOf({ id: 'allowance-2', ownerAddress: HOUSE_ADDRESS, spenderAddress: OWN_ADDRESS })

function recordOf(view: AllowanceView, amount: bigint, expiryTime: bigint): PullRecord {
  return {
    walletId: 'wallet-a',
    writtenAtSec: 1,
    writtenBoot: null,
    response: {
      payerAddress: view.ownerAddress,
      tokenIdentifier: view.tokenIdentifier,
      receivers: [],
      amount,
      allowanceId: view.id,
      expiryTime,
      pullContext: new ArrayBuffer(0),
    },
  }
}

function preparedOf(view: AllowanceView, amount: bigint): PreparedPull {
  return recordOf(view, amount, FUTURE).response
}

// The text as the screen draws it, no-break spaces read as spaces.
const say = (key: string, args?: Record<string, unknown>) => i18n.t(key, args).replace(/[  ]/g, ' ')

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(async () => {
  jest.useFakeTimers()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockNavigate.mockReset()
  mockGoBack.mockReset()
  mockParams = undefined
  prepareCharge.mockReset().mockImplementation(async (_wallet, view, amount) => preparedOf(view, amount))
  runCharge.mockReset().mockResolvedValue({ kind: 'received' })
  jest.mocked(sparkListGranted).mockClear()
  jest.mocked(sparkAllowanceBalance).mockClear()
  toMe.mockReset().mockResolvedValue({ allowances: [MARINA, HOUSE], complete: true })
  records.mockReset().mockResolvedValue({ kind: 'read', records: [] })
  resume.mockReset().mockResolvedValue({ kind: 'read', charges: [] })
  settled.mockReset().mockReturnValue([])
  hold.mockReset().mockResolvedValue('none')
  startOver.mockReset().mockResolvedValue(true)
  sync.mockReset().mockReturnValue('synced')
  jest.mocked(sparkSyncWaitLeftMs).mockReset().mockReturnValue(0)
  jest.mocked(sparkChargeAddress).mockReset().mockResolvedValue(OWN_ADDRESS)
  await noteAllowanceIntroSeen('wallet-a')
  await setAllowanceName('wallet-a', MARINA.id, 'Marina')
  await setAllowanceName('wallet-a', HOUSE.id, 'House account')
})

const mounted: ReactTestRenderer.ReactTestRenderer[] = []

afterEach(() => {
  for (const tree of mounted.splice(0)) {
    try {
      ReactTestRenderer.act(() => tree.unmount())
    } catch {
      // Already unmounted by the test.
    }
  }
  jest.useRealTimers()
})

async function openReceived(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<AllowancesScreen />)
  })
  mounted.push(tree)
  await settle()
  ReactTestRenderer.act(() => pressText(tree, RECEIVED_TAB))
  await settle()
  return tree
}

// Whether each row's Charge answers, in the order the rows are drawn.
function charges(tree: ReactTestRenderer.ReactTestRenderer): boolean[] {
  return tree.root
    .findAllByType(Touch)
    .filter(node => node.findAllByType(Text).some(text => text.props.children === CHARGE))
    .map(node => node.props.disabled !== true)
}

function pressCharge(tree: ReactTestRenderer.ReactTestRenderer, row: number): void {
  const touches = tree.root
    .findAllByType(Touch)
    .filter(node => node.findAllByType(Text).some(text => text.props.children === CHARGE))
  ;(touches[row].props.onPress as () => void)()
}

describe('the two tabs (T2, D-c)', () => {
  test('the received tab hides the balance and New, lists who authorized this wallet, and offers the address', async () => {
    const tree = await openReceived()
    expect(texts(tree)).toEqual(expect.arrayContaining([GRANTED_TAB, RECEIVED_TAB, 'Marina', 'House account', SHOW_ADDRESS]))
    expectFootersPadded(tree)
    expect(texts(tree)).not.toContain('Balance for charges')
    expect(texts(tree)).not.toContain('New authorization')
    expect(toMe).toHaveBeenCalledWith('wallet-a')
    expect(texts(tree)).toContain(
      say('allowance.received.limits', { per: usdbFigure(USDB(2.1)), remaining: usdbFigure(USDB(18.9)) }),
    )
    expect(charges(tree)).toEqual([true, true])
  })

  test('the granted tab comes back with its balance and New', async () => {
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, GRANTED_TAB))
    await settle()
    expect(texts(tree)).toContain('New authorization')
    expect(texts(tree)).not.toContain(SHOW_ADDRESS)
  })

  test('a row with no name of its own goes by its payer\'s short address', async () => {
    const stranger = viewOf({ id: 'allowance-9', ownerAddress: HOUSE_ADDRESS })
    toMe.mockResolvedValue({ allowances: [stranger], complete: true })
    const tree = await openReceived()
    expect(texts(tree)).toContain(`${HOUSE_ADDRESS.slice(0, 6)}…${HOUSE_ADDRESS.slice(-8)}`)
  })

  // The row says how much one charge can take, so with less left than the per-charge limit it names
  // what is left (I1 of round 3).
  test('a row with less left than the per-charge limit names what one charge can take now', async () => {
    const most = viewOf({ id: 'allowance-8', ownerAddress: HOUSE_ADDRESS, spentAmount: USDB(19.95) })
    toMe.mockResolvedValue({ allowances: [most], complete: true })
    const tree = await openReceived()
    expect(texts(tree)).toContain(
      say('allowance.received.limits', { per: usdbFigure(USDB(1.05)), remaining: usdbFigure(USDB(1.05)) }),
    )
  })

  test('Charge on an active row opens the charge for that allowance', async () => {
    const tree = await openReceived()
    pressCharge(tree, 1)
    expect(mockNavigate).toHaveBeenCalledWith('AllowanceCharge', { view: viewToParam(HOUSE) })
  })

  test('Show my address opens the sheet with the address of the wallet read', async () => {
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, SHOW_ADDRESS))
    await settle()
    expect(sparkChargeAddress).toHaveBeenCalledWith('wallet-a')
    expect(tree.root.findAllByType(QRCode).map(q => q.props.value)).toEqual([OWN_ADDRESS])
  })
})

describe('what the list says (LEITURAS)', () => {
  test('a complete list read under Synced, with nobody in it, says so', async () => {
    toMe.mockResolvedValue({ allowances: [], complete: true })
    const tree = await openReceived()
    expect(texts(tree)).toContain(EMPTY)
  })

  test('an empty list read before the first sync keeps the skeleton while the wait runs', async () => {
    toMe.mockResolvedValue({ allowances: [], complete: true })
    sync.mockReturnValue('waiting')
    jest.mocked(sparkSyncWaitLeftMs).mockReturnValue(5_000)
    const tree = await openReceived()
    expect(texts(tree)).not.toContain(EMPTY)
    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
  })

  test('an empty list read past the wait with no sync says it was not read, never empty', async () => {
    toMe.mockResolvedValue({ allowances: [], complete: true })
    sync.mockReturnValue('stale')
    const tree = await openReceived()
    expect(texts(tree)).not.toContain(EMPTY)
    expect(texts(tree)).toContain(NOT_READ)
  })

  test('a failed read with nothing kept says it was not read, never empty', async () => {
    toMe.mockRejectedValue(new Error('offline'))
    const tree = await openReceived()
    expect(texts(tree)).toEqual(expect.arrayContaining([NOT_READ, 'Try again']))
    expect(texts(tree)).not.toContain(EMPTY)
  })

  test('an incomplete list shows as not updated, is not kept, and never says empty', async () => {
    toMe.mockResolvedValue({ allowances: [MARINA], complete: false })
    const tree = await openReceived()
    expect(texts(tree)).toContain('Marina')
    expect(texts(tree).some(text => text.startsWith('Not updated.'))).toBe(true)
    expect(texts(tree)).not.toContain(EMPTY)
  })

  test('a failed read shows the last complete list kept, as not updated', async () => {
    await noteReceivedList('wallet-a', { allowances: [HOUSE], complete: true }, 1_700_000_000_000)
    toMe.mockRejectedValue(new Error('offline'))
    const tree = await openReceived()
    expect(texts(tree)).toContain('House account')
    expect(texts(tree).some(text => text.startsWith('Not updated.'))).toBe(true)
    expect(texts(tree)).not.toContain(NOT_READ)
  })

  test('a read that never answers shows as not read once the wait is over', async () => {
    toMe.mockReturnValue(new Promise(() => {}))
    const tree = await openReceived()
    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
    await settle(30_000)
    expect(texts(tree)).toContain(NOT_READ)
  })
})

describe('Charge waits for the records and the exit hold', () => {
  test('no row charges while the records are still being read', async () => {
    records.mockReturnValue(new Promise(() => {}))
    const tree = await openReceived()
    expect(charges(tree)).toEqual([false, false])
  })

  test('no row charges while the exit hold is still being read', async () => {
    hold.mockReturnValue(new Promise(() => {}))
    const tree = await openReceived()
    expect(charges(tree)).toEqual([false, false])
  })

  test('an exit alive holds every row and says why', async () => {
    hold.mockResolvedValue('exit')
    const tree = await openReceived()
    expect(texts(tree)).toEqual(
      expect.arrayContaining([say('allowance.err.exitHeld'), 'Charging waits until the exit ends.']),
    )
    expect(charges(tree)).toEqual([false, false])
  })

  // An unread plan is not an exit known to be under way, so the screen does not say there is one.
  test('an exit plan that cannot be read holds every row and names that alone', async () => {
    hold.mockResolvedValue('unread')
    const tree = await openReceived()
    expect(texts(tree)).toContain(say('emergencyExit.receiveHeldUnread'))
    expect(texts(tree)).not.toContain(say('allowance.err.exitHeld'))
    expect(charges(tree)).toEqual([false, false])
  })
})

describe('a charge in doubt holds only its own pair (D-d)', () => {
  test('in doubt before its deadline: the notice and an inactive Charge on that row, the other still charges', async () => {
    records.mockResolvedValue({ kind: 'read', records: [recordOf(MARINA, USDB(2.1), FUTURE)] })
    const tree = await openReceived()
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(2.1)) }))
    expect(charges(tree)).toEqual([false, true])
    expect(texts(tree)).not.toContain(START_OVER)
  })

  test('past its deadline with no answer from the resume it stays in doubt, with no Start over (D-p)', async () => {
    records.mockResolvedValue({ kind: 'read', records: [recordOf(MARINA, USDB(2.1), PAST)] })
    resume.mockRejectedValue(new Error('offline'))
    const tree = await openReceived()
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(2.1)) }))
    expect(texts(tree)).not.toContain(START_OVER)
    expect(charges(tree)).toEqual([false, true])
  })

  // D-p. A resume with no operator answer past the deadline comes back checking, and the first pull may
  // still have landed, so the row stays in doubt without Start over.
  test('past its deadline with a resume that comes back checking it stays in doubt, with no Start over (D-p)', async () => {
    const record = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [record] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record, outcome: { kind: 'checking' } }] })
    const tree = await openReceived()
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(3)) }))
    expect(texts(tree)).not.toContain(START_OVER)
    expect(charges(tree)).toEqual([true, false])
  })

  test('lapsed: past its deadline and answered so, its row alone offers History and Start over', async () => {
    const record = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [record] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record, outcome: { kind: 'lapsed' } }] })
    const tree = await openReceived()
    expect(texts(tree)).toEqual(
      expect.arrayContaining([
        say('allowance.received.lapsed', { amount: usdbFigure(USDB(3)) }),
        SEE_HISTORY,
        START_OVER,
      ]),
    )
    expect(charges(tree)).toEqual([true, false])

    ReactTestRenderer.act(() => pressText(tree, SEE_HISTORY))
    expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Tabs', params: { screen: 'History' } })
  })

  test('Start over asks first, then takes only that record away and the pair charges again', async () => {
    const record = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [record] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record, outcome: { kind: 'lapsed' } }] })
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    expect(texts(tree)).toEqual(
      expect.arrayContaining(['Start over?', 'If the last charge arrived, charging again charges once more. Check History first.']),
    )
    expect(startOver).not.toHaveBeenCalled()

    records.mockResolvedValue({ kind: 'read', records: [] })
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(startOver).toHaveBeenCalledTimes(1)
    expect(startOver).toHaveBeenCalledWith('wallet-a', record)
    expect(charges(tree)).toEqual([true, true])
  })

  // The record is still there, so the pair keeps its words and its actions, and says why nothing changed.
  test.each<[string, () => void]>([
    ['refused', () => startOver.mockResolvedValue(false)],
    ['failed', () => startOver.mockRejectedValue(new Error('disk full'))],
  ])('a Start over that was %s leaves the row as it was and says so until it is asked again', async (_name, fail) => {
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    said.mockClear()
    const record = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [record] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record, outcome: { kind: 'lapsed' } }] })
    const tree = await openReceived()
    expect(texts(tree)).not.toContain(say('store.retry'))

    fail()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(texts(tree)).toEqual(
      expect.arrayContaining([
        say('allowance.received.lapsed', { amount: usdbFigure(USDB(3)) }),
        say('store.retry'),
        SEE_HISTORY,
        START_OVER,
      ]),
    )
    expect(charges(tree)).toEqual([true, false])
    expect(said.mock.calls.filter(([line]) => line === say('store.retry'))).toHaveLength(1)
    said.mockRestore()

    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    expect(texts(tree)).not.toContain(say('store.retry'))
  })

  test('a Start over that went through leaves the other lapsed pair its own', async () => {
    const marina = recordOf(MARINA, USDB(1.5), PAST)
    const house = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [marina, house] })
    resume.mockResolvedValue({
      kind: 'read',
      charges: [marina, house].map(record => ({ record, outcome: { kind: 'lapsed' } })),
    })
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    records.mockResolvedValue({ kind: 'read', records: [house] })
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(startOver).toHaveBeenCalledWith('wallet-a', marina)
    expect(charges(tree)).toEqual([true, false])
    expect(texts(tree)).toEqual(
      expect.arrayContaining([say('allowance.received.lapsed', { amount: usdbFigure(USDB(3)) }), START_OVER]),
    )
  })

  test('a Start over that did not go through is said on its own pair, until the list is read afresh', async () => {
    const marina = recordOf(MARINA, USDB(1.5), PAST)
    const house = recordOf(HOUSE, USDB(3), PAST)
    records.mockResolvedValue({ kind: 'read', records: [marina, house] })
    resume.mockResolvedValue({
      kind: 'read',
      charges: [marina, house].map(record => ({ record, outcome: { kind: 'lapsed' } })),
    })
    startOver.mockResolvedValue(false)
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(startOver).toHaveBeenCalledWith('wallet-a', marina)
    expect(texts(tree).filter(line => line === say('store.retry'))).toHaveLength(1)

    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(texts(tree)).not.toContain(say('store.retry'))
    expect(texts(tree).filter(line => line === START_OVER)).toHaveLength(2)
  })
})

describe('a record that cannot be read holds every pair (D-e)', () => {
  test('a record the platform refused to read offers History only, never Start over', async () => {
    records.mockRejectedValue(new Error('refused'))
    const tree = await openReceived()
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY]))
    expect(texts(tree)).not.toContain(START_OVER)
    expect(charges(tree)).toEqual([false, false])
  })

  test('a torn record offers History and Start over, which sets the torn record aside', async () => {
    records.mockResolvedValue({ kind: 'torn' })
    const tree = await openReceived()
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY, START_OVER]))
    expect(charges(tree)).toEqual([false, false])

    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    records.mockResolvedValue({ kind: 'read', records: [] })
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(startOver).toHaveBeenCalledWith('wallet-a', 'torn')
    expect(texts(tree)).not.toContain(UNREADABLE)
    expect(charges(tree)).toEqual([true, true])
  })

  test('a torn record that could not be set aside says so and keeps Start over', async () => {
    records.mockResolvedValue({ kind: 'torn' })
    startOver.mockResolvedValue(false)
    const tree = await openReceived()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    ReactTestRenderer.act(() => pressText(tree, START_OVER, true))
    await settle()
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, say('store.retry'), SEE_HISTORY, START_OVER]))
    expect(charges(tree)).toEqual([false, false])

    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await settle()
    expect(texts(tree)).not.toContain(say('store.retry'))
  })
})

describe('a charge the resume settled shows once on its row (D-n)', () => {
  test('received and not charged each on their own row', async () => {
    settled.mockReturnValueOnce([
      { payerAddress: MARINA.ownerAddress, tokenIdentifier: 'usdb', allowanceId: MARINA.id, amount: USDB(2.1), outcome: 'received' },
      { payerAddress: HOUSE.ownerAddress, tokenIdentifier: 'usdb', allowanceId: HOUSE.id, amount: USDB(3), outcome: 'notCharged' },
    ])
    const tree = await openReceived()
    expect(texts(tree)).toEqual(
      expect.arrayContaining([
        say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) }),
        "Not charged. The network didn't accept this charge.",
      ]),
    )
    expect(charges(tree)).toEqual([true, true])
  })
})

// T9, one charge. Charge opens only once this screen's own resume answered (D-l); the amount reaches the
// prepare in exact base units; a prepare or a charge capped at the wait says so, and a late prepare never
// opens the confirm (D-k); once a charge settles the screen says how and offers no other (D-m), and a
// rejected charge is judged by the pair's record on disk, never by its cause alone (D-j).

const PREPARING = 'Preparing'
const CHARGING = 'Charging'
const DONE = 'Done'
const MARINA_RECORD = recordOf(MARINA, USDB(1.5), FUTURE)

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (cause: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

async function openCharge(view: AllowanceView = MARINA): Promise<ReactTestRenderer.ReactTestRenderer> {
  mockParams = { view: viewToParam(view) }
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<AllowanceChargeScreen />)
  })
  mounted.push(tree)
  await settle()
  return tree
}

function chargeButton(tree: ReactTestRenderer.ReactTestRenderer): ReactTestRenderer.ReactTestInstance | undefined {
  return tree.root.findAllByType(GradientButton).find(b => b.props.label === CHARGE || b.props.label === PREPARING)
}

// Each button drawn, as its label, its variant and whether it carries an icon.
function footerButtons(tree: ReactTestRenderer.ReactTestRenderer): [string, string, boolean][] {
  return tree.root
    .findAllByType(GradientButton)
    .map(b => [b.props.label as string, (b.props.variant as string | undefined) ?? 'primary', b.props.icon !== undefined])
}

// Whether the screen offers a charge the person can start now.
function canCharge(tree: ReactTestRenderer.ReactTestRenderer): boolean {
  const button = chargeButton(tree)
  return button !== undefined && button.props.disabled !== true && button.props.loading !== true
}

// The field's error as drawn, no-break spaces read as spaces.
function fieldError(tree: ReactTestRenderer.ReactTestRenderer): string | undefined {
  return (tree.root.findByType(Field).props.error as string | undefined)?.replace(/[\u00a0\u202f]/g, ' ')
}

function typeAmount(tree: ReactTestRenderer.ReactTestRenderer, text: string): void {
  ReactTestRenderer.act(() => tree.root.findByType(Field).props.onChangeText(text))
}

async function tapCharge(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  ReactTestRenderer.act(() => {
    chargeButton(tree)?.props.onPress()
  })
  await settle()
}

function asked(tree: ReactTestRenderer.ReactTestRenderer): ConfirmRequest | null {
  return tree.root.findAllByType(ConfirmSheet)[0]?.props.request ?? null
}

// The sheet closes before it calls onConfirm, as ConfirmSheet does.
async function confirm(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  const sheet = tree.root.findByType(ConfirmSheet)
  const request = sheet.props.request as ConfirmRequest
  ReactTestRenderer.act(() => {
    sheet.props.onClose()
    request.onConfirm(false)
  })
  await settle()
}

async function chargeWith(outcome: PullOutcome | Promise<PullOutcome>): Promise<ReactTestRenderer.ReactTestRenderer> {
  runCharge.mockImplementation(async () => outcome)
  const tree = await openCharge()
  typeAmount(tree, '2.1')
  await tapCharge(tree)
  await confirm(tree)
  return tree
}

describe('T9 opens Charge only after its own resume answered (D-l)', () => {
  test('Charge stays off while the resume is out, and opens once it answers', async () => {
    const answer = deferred<Awaited<ReturnType<typeof resumeCharges>>>()
    resume.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(resume).toHaveBeenCalledWith('wallet-a')
    expect(canCharge(tree)).toBe(false)
    await tapCharge(tree)
    expect(prepareCharge).not.toHaveBeenCalled()

    answer.resolve({ kind: 'read', charges: [] })
    await settle()
    expect(canCharge(tree)).toBe(true)
  })

  // The answer may never come, so the record decides once the cap passes: none opens Charge, one on disk
  // stays in doubt.
  test('a resume with no answer by the cap counts as none, and the record decides', async () => {
    resume.mockReturnValue(new Promise(() => {}))
    const free = await openCharge()
    typeAmount(free, '2.1')
    expect(canCharge(free)).toBe(false)
    await settle(ALLOWANCE_SYNC_WAIT_MS)
    expect(canCharge(free)).toBe(true)

    records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] })
    const held = await openCharge()
    typeAmount(held, '2.1')
    await settle(ALLOWANCE_SYNC_WAIT_MS)
    expect(texts(held)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(canCharge(held)).toBe(false)
  })

  test('a resume that refuses has answered too', async () => {
    resume.mockRejectedValue(new ChargeInDoubt('busy'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(canCharge(tree)).toBe(true)
  })

  test('Charge stays off while the exit hold is out', async () => {
    hold.mockReturnValue(new Promise(() => {}))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(canCharge(tree)).toBe(false)
  })

  // A decoy session whose registry read fails must not reach the real wallet (I15).
  test('a session wallet that cannot be read is never taken to be the primary, and nothing is read or charged', async () => {
    activeWallet.mockRejectedValueOnce(new Error('registry unread'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(resume).not.toHaveBeenCalled()
    expect(records).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(say('allowance.charge.prepareFailed'))
    expect(canCharge(tree)).toBe(false)
    await tapCharge(tree)
    expect(prepareCharge).not.toHaveBeenCalled()
  })

  // A check still out from an earlier focus must not open Charge for a focus whose wallet is unknown.
  test('a resume answering after a later focus failed to read the wallet leaves Charge off', async () => {
    const answer = deferred<Awaited<ReturnType<typeof resumeCharges>>>()
    resume.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(resume).toHaveBeenCalledWith('wallet-a')

    activeWallet.mockRejectedValueOnce(new Error('registry unread'))
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    answer.resolve({ kind: 'read', charges: [] })
    await settle()

    expect(texts(tree)).toContain(say('allowance.charge.prepareFailed'))
    expect(canCharge(tree)).toBe(false)
    await tapCharge(tree)
    expect(prepareCharge).not.toHaveBeenCalled()
  })
})

describe('T9 reads the amount in USDB base units (trap 33)', () => {
  test('2,1 prepares exactly 2.1 USDB for the wallet and allowance asked', async () => {
    const tree = await openCharge()
    expect(texts(tree)).toEqual(expect.arrayContaining(['Charge Marina', say('allowance.charge.max', { max: usdbFigure(USDB(2.1)) })]))
    expectFootersPadded(tree)
    typeAmount(tree, '2,1')
    await tapCharge(tree)
    expect(prepareCharge).toHaveBeenCalledTimes(1)
    expect(prepareCharge).toHaveBeenCalledWith('wallet-a', expect.objectContaining({ id: MARINA.id }), 2_100_000n)
  })

  test('an amount past what a double holds reaches the prepare exact', async () => {
    const open = viewOf({ id: 'allowance-3', ownerAddress: OTHER_ADDRESS, spenderAddress: OWN_ADDRESS, maxPerPayment: null, maxTotal: null })
    const tree = await openCharge(open)
    typeAmount(tree, '9007199254.740993')
    await tapCharge(tree)
    expect(prepareCharge).toHaveBeenCalledWith('wallet-a', expect.objectContaining({ id: 'allowance-3' }), 9_007_199_254_740_993n)
  })

  test('above the most this charge takes, the field says the most and nothing is prepared', async () => {
    const tree = await openCharge()
    typeAmount(tree, '2.100001')
    expect(fieldError(tree)).toBe(say('allowance.charge.max', { max: usdbFigure(USDB(2.1)) }))
    expect(canCharge(tree)).toBe(false)
    await tapCharge(tree)
    expect(prepareCharge).not.toHaveBeenCalled()
  })

  test('more decimals than USDB has is refused before the prepare', async () => {
    const tree = await openCharge()
    typeAmount(tree, '0.0000001')
    expect(fieldError(tree)).toBe(say('allowance.form.err.decimals', { count: 6 }))
    expect(canCharge(tree)).toBe(false)
  })

  test('text that reads as no amount is not valid, and is not called zero', async () => {
    const tree = await openCharge()
    typeAmount(tree, '1.000,5')
    expect(fieldError(tree)).toBe(say('allowance.form.err.invalid'))
    expect(canCharge(tree)).toBe(false)
    typeAmount(tree, '0')
    expect(fieldError(tree)).toBe(say('allowance.form.err.zero'))
    expect(canCharge(tree)).toBe(false)
  })
})

describe('T9 prepares under the cap (D-k)', () => {
  test('while preparing the button says Preparing, and the answer opens the confirm with its amount', async () => {
    const answer = deferred<PreparedPull>()
    prepareCharge.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(chargeButton(tree)?.props).toEqual(expect.objectContaining({ label: PREPARING, loading: true }))
    expectFootersPadded(tree)
    expect(asked(tree)).toBeNull()

    answer.resolve(preparedOf(MARINA, USDB(2)))
    await settle()
    expect(asked(tree)?.title).toBe(i18n.t('allowance.charge.confirm', { amount: usdbFigure(USDB(2)), name: 'Marina' }))
    expect(runCharge).not.toHaveBeenCalled()
  })

  test.each([
    ['a name', MARINA, false],
    ['no name', viewOf({ id: 'allowance-9', ownerAddress: HOUSE_ADDRESS, spenderAddress: OWN_ADDRESS }), true],
  ])('the confirm over a payer with %s says whether its title is an identifier', async (_, view, identifier) => {
    prepareCharge.mockResolvedValue(preparedOf(view, USDB(2)))
    const tree = await openCharge(view)
    typeAmount(tree, '2')
    await tapCharge(tree)
    await settle()
    expect(asked(tree)).toMatchObject({ identifier })
  })

  test('a prepare with no answer by the cap says offline, and its late answer opens no confirm', async () => {
    const answer = deferred<PreparedPull>()
    prepareCharge.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await settle(ALLOWANCE_SYNC_WAIT_MS)
    expect(texts(tree)).toContain(say('allowance.charge.offline'))
    expect(canCharge(tree)).toBe(true)

    answer.resolve(preparedOf(MARINA, USDB(2.1)))
    await settle()
    expect(asked(tree)).toBeNull()
    expect(runCharge).not.toHaveBeenCalled()
  })

  test.each([
    ['the payer could not cover it', { tag: 'TokenAllowance', inner: { reason: ALLOWANCE_REASON.PayerInsufficientFunds, details: 'x', docsUrl: '' }, message: 'x' }, 'allowance.charge.couldNotCover'],
    ['a network error', { tag: 'NetworkError', inner: ['connection reset'], message: 'connection reset' }, 'allowance.charge.offline'],
    ['a cause with no words of its own', new Error('boom'), 'allowance.charge.prepareFailed'],
  ])('a prepare refused for %s says why above Charge and Charge stays on', async (_name, cause, key) => {
    prepareCharge.mockRejectedValue(cause)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(texts(tree)).toContain(say(key))
    expect(asked(tree)).toBeNull()
    expect(canCharge(tree)).toBe(true)
  })

  // The answer to a tap on Charge sits in the footer above the button, so the keyboard or a long body at
  // the largest text size never hides it (I3 of round 3).
  test('a refused prepare says why in the footer, in view without a scroll', async () => {
    prepareCharge.mockRejectedValue(new Error('boom'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(footerTexts(tree)).toContain(say('allowance.charge.prepareFailed'))
  })

  test("a prepare refused while the pair is in doubt shows T8's block for it and no Charge (D-q)", async () => {
    prepareCharge.mockImplementation(async () => {
      records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] })
      throw new ChargeInDoubt('pair')
    })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(tree)).not.toContain(say('allowance.charge.prepareFailed'))
    expect(canCharge(tree)).toBe(false)
  })

  test('a prepare refused by an exit holds the charge with the exit words', async () => {
    prepareCharge.mockRejectedValue(new ReceiveHeldByExit('exit'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(texts(tree)).toContain(say('allowance.charge.exitHeld'))
    expect(canCharge(tree)).toBe(false)
  })
})

// What keeps Charge from answering is read above the button, and only there.
describe('T9 says what holds Charge in the footer, once and alone', () => {
  const drawnTimes = (tree: ReactTestRenderer.ReactTestRenderer, line: string) =>
    texts(tree).filter(text => text === line).length
  const answers = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(FooterAnswer)
  const IN_DOUBT = () => say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) })

  test.each<[string, () => void, () => string]>([
    ['an exit', () => hold.mockResolvedValue('exit'), () => say('allowance.charge.exitHeld')],
    ['an exit record that could not be read', () => hold.mockResolvedValue('unread'), () => say('emergencyExit.receiveHeldUnread')],
    ['a charge of unknown outcome', () => records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] }), IN_DOUBT],
    ['a wallet that could not be read', () => activeWallet.mockRejectedValueOnce(new Error('registry unread')), () => say('allowance.charge.prepareFailed')],
  ])('%s found at focus', async (_name, found, line) => {
    found()
    const tree = await openCharge()
    expect(footerTexts(tree)).toContain(line())
    expect(drawnTimes(tree, line())).toBe(1)
    expect(answers(tree)).toHaveLength(1)
    expect(canCharge(tree)).toBe(false)
  })

  test.each<[string, () => void, () => string]>([
    ['an exit', () => prepareCharge.mockRejectedValue(new ReceiveHeldByExit('exit')), () => say('allowance.charge.exitHeld')],
    [
      'a charge of unknown outcome',
      () =>
        prepareCharge.mockImplementation(async () => {
          records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] })
          throw new ChargeInDoubt('pair')
        }),
      IN_DOUBT,
    ],
  ])('a tap on Charge refused by %s', async (_name, refuse, line) => {
    refuse()
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(footerTexts(tree)).toContain(line())
    expect(drawnTimes(tree, line())).toBe(1)
    expect(answers(tree)).toHaveLength(1)
  })

  // The last attempt charged nothing, and its line may ask to try again while Charge cannot answer.
  test.each<[string, () => void, () => string]>([
    ['an exit', () => hold.mockResolvedValue('exit'), () => say('allowance.charge.exitHeld')],
    ['a charge of unknown outcome', () => records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] }), IN_DOUBT],
    ['a wallet that could not be read', () => activeWallet.mockRejectedValueOnce(new Error('registry unread')), () => say('allowance.charge.prepareFailed')],
  ])("%s found at a later focus takes the last attempt's line away", async (_name, found, line) => {
    prepareCharge.mockRejectedValue({ tag: 'NetworkError', inner: ['connection reset'], message: 'connection reset' })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    expect(footerTexts(tree)).toContain(say('allowance.charge.offline'))

    found()
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(footerTexts(tree)).toContain(line())
    expect(texts(tree)).not.toContain(say('allowance.charge.offline'))
    expect(answers(tree)).toHaveLength(1)
  })

  // Their actions take Charge's place in the footer, so the reason stays above them in the body.
  test.each<[string, () => void, () => string]>([
    [
      'a lapsed charge',
      () => {
        const late = recordOf(MARINA, USDB(1.5), PAST)
        records.mockResolvedValue({ kind: 'read', records: [late] })
        resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'lapsed' } }] })
      },
      () => say('allowance.received.lapsed', { amount: usdbFigure(USDB(1.5)) }),
    ],
    ['a record that could not be read', () => records.mockRejectedValue(new Error('refused')), () => UNREADABLE],
  ])("%s keeps its words in the body, alone, over the last attempt's line too", async (_name, found, line) => {
    prepareCharge.mockRejectedValue({ tag: 'NetworkError', inner: ['connection reset'], message: 'connection reset' })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    found()
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(drawnTimes(tree, line())).toBe(1)
    expect(footerTexts(tree)).not.toContain(line())
    expect(texts(tree)).not.toContain(say('allowance.charge.offline'))
    expect(answers(tree)).toHaveLength(0)
  })
})

// A line that arrives on its own is said once to a screen reader, which hears nothing from a Notice or a title.
describe('T9 says aloud what appears on its own', () => {
  let said: jest.SpyInstance

  beforeEach(() => {
    said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    // Already a mock under React Native's own setup, so the spy keeps the calls of every test before it.
    said.mockClear()
  })

  afterEach(() => said.mockRestore())

  const lines = () => said.mock.calls.map(([line]) => (line as string).replace(/[\u00a0\u202f]/g, ' '))
  const late = recordOf(MARINA, USDB(1.5), PAST)

  test.each<[string, () => void, () => string]>([
    ['an exit', () => hold.mockResolvedValue('exit'), () => say('allowance.charge.exitHeld')],
    ['an exit record that could not be read', () => hold.mockResolvedValue('unread'), () => say('emergencyExit.receiveHeldUnread')],
    [
      'a charge of unknown outcome',
      () => records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] }),
      () => say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }),
    ],
    [
      'a lapsed charge',
      () => {
        records.mockResolvedValue({ kind: 'read', records: [late] })
        resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'lapsed' } }] })
      },
      () => say('allowance.received.lapsed', { amount: usdbFigure(USDB(1.5)) }),
    ],
    ['a record that could not be read', () => records.mockRejectedValue(new Error('refused')), () => UNREADABLE],
  ])('%s', async (_name, found, line) => {
    found()
    await openCharge()
    expect(lines()).toEqual([line()])
  })

  test('nothing while the pair is free', async () => {
    await openCharge()
    expect(lines()).toEqual([])
  })

  test.each<[string, PullOutcome, () => string]>([
    ['received', { kind: 'received' }, () => say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) })],
    ['not charged', { kind: 'notCharged' }, () => say('allowance.charge.notCharged')],
    [
      'checking, with its clock line',
      { kind: 'checking', reasonKey: 'allowance.err.clock' },
      () => `${say('allowance.charge.checking')} ${say('allowance.err.clock')}`,
    ],
  ])('how a charge settled: %s', async (_name, outcome, line) => {
    await chargeWith(outcome)
    expect(lines()).toEqual([line()])
  })

  // The charge writes its own pair's record, which a focus meanwhile reads as a pair in doubt.
  test('a charge in flight keeps the gate behind it quiet', async () => {
    const answer = deferred<PullOutcome>()
    runCharge.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    records.mockResolvedValue({ kind: 'read', records: [MARINA_RECORD] })
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(lines()).toEqual([])

    answer.resolve({ kind: 'received' })
    await settle()
    expect(lines()).toEqual([say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) })])
  })
})

describe('T9 says when Start over did not go through', () => {
  const late = recordOf(MARINA, USDB(1.5), PAST)
  const LAPSED = () => say('allowance.received.lapsed', { amount: usdbFigure(USDB(1.5)) })

  async function openLapsed(): Promise<ReactTestRenderer.ReactTestRenderer> {
    records.mockResolvedValue({ kind: 'read', records: [late] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'lapsed' } }] })
    const tree = await openCharge()
    expect(texts(tree)).toContain(LAPSED())
    return tree
  }

  test.each<[string, () => void]>([
    ['was refused', () => startOver.mockResolvedValue(false)],
    ['failed', () => startOver.mockRejectedValue(new Error('disk full'))],
    ['could not read the record', () => records.mockRejectedValueOnce(new Error('refused'))],
  ])('one that %s stays, keeps its actions and says so until it is asked again', async (_name, fail) => {
    const tree = await openLapsed()
    expect(footerTexts(tree)).not.toContain(say('store.retry'))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    fail()
    await confirm(tree)
    expect(mockGoBack).not.toHaveBeenCalled()
    expect(footerTexts(tree)).toContain(say('store.retry'))
    expect(tree.root.findAllByType(FooterAnswer)).toHaveLength(1)
    expect(texts(tree)).toContain(LAPSED())
    expect(footerButtons(tree).map(([label]) => label)).toEqual([SEE_HISTORY, START_OVER])
    expectFootersPadded(tree)

    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    expect(texts(tree)).not.toContain(say('store.retry'))
  })

  test('the next focus reads the pair afresh and drops the line', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(footerTexts(tree)).toContain(say('store.retry'))
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(texts(tree)).toContain(LAPSED())
    expect(texts(tree)).not.toContain(say('store.retry'))
  })

  // The read that follows can find the pair free, and a charge made then has asked for no Start over.
  test('a charge that lapses afterwards does not carry the line of the earlier one', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    records.mockResolvedValueOnce({ kind: 'read', records: [late] }).mockResolvedValue({ kind: 'read', records: [] })
    resume.mockResolvedValue({ kind: 'read', charges: [] })
    await confirm(tree)
    expect(texts(tree)).not.toContain(LAPSED())

    runCharge.mockResolvedValue({ kind: 'lapsed', reasonKey: 'allowance.err.clock' })
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.charge.lapsed'))
    expect(texts(tree)).not.toContain(say('store.retry'))
  })

  test('the pair keeps its words and offers no Charge while it is read again', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    resume.mockReturnValue(new Promise(() => {}))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(resume).toHaveBeenCalledTimes(2)
    expect(texts(tree)).toEqual(expect.arrayContaining([LAPSED(), say('store.retry'), START_OVER]))
    expect(chargeButton(tree)).toBeUndefined()
    await settle(ALLOWANCE_SYNC_WAIT_MS)
  })

  // The operator already answered past the deadline, which no later silence takes back.
  test.each<[string, () => void]>([
    ['fails', () => resume.mockRejectedValue(new Error('offline'))],
    ['never answers', () => resume.mockReturnValue(new Promise(() => {}))],
    ['hears nothing from the operator', () => resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'checking' } }] })],
  ])('a resume that %s after it leaves the pair lapsed, with the line and its actions', async (_name, silence) => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    silence()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    await settle(ALLOWANCE_SYNC_WAIT_MS)
    expect(resume).toHaveBeenCalledTimes(2)
    expect(texts(tree)).toContain(LAPSED())
    expect(footerTexts(tree)).toContain(say('store.retry'))
    expect(footerButtons(tree).map(([label]) => label)).toEqual([SEE_HISTORY, START_OVER])

    // The next one asked finds the same record and can still take it.
    startOver.mockResolvedValue(true)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).toHaveBeenLastCalledWith('wallet-a', late)
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  // Nothing on disk can be started over while it cannot be read, so nothing asks for that again.
  test('a record that cannot be read after it offers History alone and asks for no retry', async () => {
    const tree = await openLapsed()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    startOver.mockResolvedValue(false)
    records.mockResolvedValueOnce({ kind: 'read', records: [late] }).mockRejectedValue(new Error('refused'))
    await confirm(tree)
    expect(texts(tree)).toContain(UNREADABLE)
    expect(texts(tree)).not.toContain(say('store.retry'))
    expect(footerButtons(tree).map(([label]) => label)).toEqual([SEE_HISTORY])
  })

  // A charge that was heard to end is never lapsed again by a later silence.
  test('an end heard behind the question takes Start over away for good', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    const answer = deferred<Awaited<ReturnType<typeof resumeCharges>>>()
    resume.mockReturnValueOnce(answer.promise)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    answer.resolve({ kind: 'read', charges: [{ record: late, outcome: { kind: 'notCharged' } }] })
    await settle()
    resume.mockRejectedValue(new Error('offline'))
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(tree)).not.toContain(LAPSED())
    expect(texts(tree)).not.toContain(START_OVER)
  })

  // The clock can be set back while the screen is open, and the deadline is then ahead again.
  test('a deadline that is no longer past offers no Start over on an earlier answer', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    resume.mockRejectedValue(new Error('offline'))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    jest.setSystemTime(0)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(tree)).not.toContain(START_OVER)
  })

  // Start over on a charge that ended could charge twice, so an answer always replaces the earlier one.
  test.each<PullOutcome>([{ kind: 'received' }, { kind: 'notCharged' }, { kind: 'refused', key: 'allowance.charge.invalid' }])(
    'a charge that ended as $kind with its record still on disk offers no Start over',
    async outcome => {
      const tree = await openLapsed()
      startOver.mockResolvedValue(false)
      resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome }] })
      ReactTestRenderer.act(() => pressText(tree, START_OVER))
      await confirm(tree)
      expect(texts(tree)).not.toContain(LAPSED())
      expect(texts(tree)).not.toContain(START_OVER)
      expect(canCharge(tree)).toBe(false)
    },
  )

  test('another record of the pair was never answered past its deadline, so it stays in doubt', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    resume.mockRejectedValue(new Error('offline'))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    const other = recordOf(MARINA, USDB(1.5), PAST + 1n)
    records.mockResolvedValue({ kind: 'read', records: [other] })
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(tree)).not.toContain(START_OVER)
  })

  test('the next focus with no answer reads the pair as in doubt again', async () => {
    const tree = await openLapsed()
    startOver.mockResolvedValue(false)
    resume.mockRejectedValue(new Error('offline'))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(texts(tree)).toContain(LAPSED())
    ReactTestRenderer.act(() => mockRefocus())
    await settle()
    expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(tree)).not.toContain(START_OVER)
  })

  test('one that went through goes back once and says nothing', async () => {
    const tree = await openLapsed()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).toHaveBeenCalledWith('wallet-a', late)
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(texts(tree)).not.toContain(say('store.retry'))
  })

  test('a record already gone has nothing to take, and goes back', async () => {
    const tree = await openLapsed()
    records.mockResolvedValue({ kind: 'read', records: [] })
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).not.toHaveBeenCalled()
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  test('a torn file that could not be set aside keeps the screen and says so', async () => {
    records.mockResolvedValue({ kind: 'torn' })
    startOver.mockResolvedValue(false)
    const tree = await openCharge()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(mockGoBack).not.toHaveBeenCalled()
    expect(footerTexts(tree)).toContain(say('store.retry'))
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY, START_OVER]))
  })

  // The charge's own screen draws its footer apart from the form's.
  test('one asked after a charge lapsed here says so above its actions', async () => {
    const tree = await chargeWith({ kind: 'lapsed', reasonKey: 'allowance.err.clock' })
    records.mockResolvedValue({ kind: 'read', records: [recordOf(MARINA, USDB(2.1), PAST)] })
    startOver.mockResolvedValue(false)
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(mockGoBack).not.toHaveBeenCalled()
    const drawn = footerTexts(tree)
    expect(drawn).toEqual(expect.arrayContaining([say('store.retry'), SEE_HISTORY, START_OVER]))
    expect(drawn.indexOf(say('store.retry'))).toBeLessThan(drawn.indexOf(SEE_HISTORY))
    expect(texts(tree)).toContain(say('allowance.charge.lapsed'))

    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    expect(texts(tree)).not.toContain(say('store.retry'))
  })
})

describe('T9 holds the charge for an exit or a pair already in doubt', () => {
  test.each([
    ['exit', 'allowance.charge.exitHeld'],
    ['unread', 'emergencyExit.receiveHeldUnread'],
  ] as const)('an exit hold of %s found at focus shows its words and no Charge', async (found, key) => {
    hold.mockResolvedValue(found)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    expect(texts(tree)).toContain(say(key))
    expect(canCharge(tree)).toBe(false)
  })

  test('the hold is read again at the tap, and an exit found then prepares nothing', async () => {
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    hold.mockResolvedValue('exit')
    await tapCharge(tree)
    expect(prepareCharge).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(say('allowance.charge.exitHeld'))
  })

  test('a record past its deadline that no resume answered stays in doubt, and lapses once one did (D-p)', async () => {
    const late = recordOf(MARINA, USDB(1.5), PAST)
    records.mockResolvedValue({ kind: 'read', records: [late] })
    const waiting = await openCharge()
    expect(texts(waiting)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(waiting)).not.toContain(say('allowance.received.lapsed', { amount: usdbFigure(USDB(1.5)) }))
    expect(canCharge(waiting)).toBe(false)

    resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'checking', reasonKey: 'allowance.err.clock' } }] })
    const unanswered = await openCharge()
    expect(texts(unanswered)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
    expect(texts(unanswered)).not.toContain(START_OVER)
    expect(canCharge(unanswered)).toBe(false)

    resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'lapsed' } }] })
    const lapsed = await openCharge()
    expect(texts(lapsed)).toContain(say('allowance.received.lapsed', { amount: usdbFigure(USDB(1.5)) }))
    expect(canCharge(lapsed)).toBe(false)
  })

  // A lapsed pair charges nothing until it starts over, so its actions take Charge's place (D-p).
  test('a lapsed pair offers History and Start over in place of Charge, and Start over takes its record', async () => {
    const late = recordOf(MARINA, USDB(1.5), PAST)
    records.mockResolvedValue({ kind: 'read', records: [late] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record: late, outcome: { kind: 'lapsed' } }] })
    const tree = await openCharge()
    expect(texts(tree)).toEqual(expect.arrayContaining([SEE_HISTORY, START_OVER]))
    // History leads as the primary and Start over follows, neither with an icon (D8b).
    expect(footerButtons(tree)).toEqual([
      [SEE_HISTORY, 'primary', false],
      [START_OVER, 'secondary', false],
    ])
    expectFootersPadded(tree)
    expect(chargeButton(tree)).toBeUndefined()
    expect(tree.root.findAllByType(Field)).toEqual([])

    ReactTestRenderer.act(() => pressText(tree, SEE_HISTORY))
    expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Tabs', params: { screen: 'History' } })
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).toHaveBeenCalledWith('wallet-a', late)
    expect(prepareCharge).not.toHaveBeenCalled()
  })

  // A read the platform refused is not a torn file, so it is never set aside (D-e, trap 19).
  test('a record the platform refused to read holds the charge and offers History only', async () => {
    records.mockRejectedValue(new Error('refused'))
    const tree = await openCharge()
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY]))
    expect(texts(tree)).not.toContain(START_OVER)
    expect(chargeButton(tree)).toBeUndefined()
    expect(canCharge(tree)).toBe(false)
  })

  test('a torn record holds the charge and offers History and Start over, which sets the torn file aside', async () => {
    records.mockResolvedValue({ kind: 'torn' })
    const tree = await openCharge()
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY, START_OVER]))
    expect(chargeButton(tree)).toBeUndefined()
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).toHaveBeenCalledWith('wallet-a', 'torn')
    expect(prepareCharge).not.toHaveBeenCalled()
  })
})

describe('T9 says how a charge settled and offers no other (D-m)', () => {
  // The mark and the amount are the whole screen, so a short window or a large text size has to be able to
  // bring them back into view, and any other keeps them in the middle over Done.
  test('received stands in the middle of a body that scrolls, with Done outside it', async () => {
    const tree = await chargeWith({ kind: 'received' })
    const said = say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) })
    const body = tree.root.findAllByType(ScrollView).find(list => texts({ root: list } as never).includes(said))!
    expect(StyleSheet.flatten(body.props.contentContainerStyle)).toMatchObject({
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
    })
    expect(texts({ root: body } as never)).not.toContain(DONE)
  })

  test('received says Received with its amount, and Done goes back', async () => {
    const tree = await chargeWith({ kind: 'received' })
    expect(runCharge).toHaveBeenCalledWith('wallet-a', preparedOf(MARINA, USDB(2.1)))
    expect(texts(tree)).toEqual(expect.arrayContaining([say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) }), DONE]))
    expectFootersPadded(tree)
    expect(chargeButton(tree)).toBeUndefined()
    ReactTestRenderer.act(() => pressText(tree, DONE))
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  test('checking says checking, never Received, and offers no new charge (I10)', async () => {
    const tree = await chargeWith({ kind: 'checking' })
    expect(texts(tree)).toContain(say('allowance.charge.checking'))
    expect(texts(tree)).not.toContain(say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) }))
    expect(texts(tree)).not.toContain(say('allowance.err.clock'))
    expect(canCharge(tree)).toBe(false)
    expect(tree.root.findAllByType(Field)).toEqual([])
    expect(tree.root.findAllByType(GradientButton).map(b => [b.props.label, b.props.loading === true])).toEqual([[DONE, false]])
    expectFootersPadded(tree)
    ReactTestRenderer.act(() => pressText(tree, DONE))
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(prepareCharge).toHaveBeenCalledTimes(1)
  })

  test('checking with a clock reason adds the clock line, and any other reason adds nothing (D-h, D-i)', async () => {
    const clock = await chargeWith({ kind: 'checking', reasonKey: 'allowance.err.clock' })
    expect(texts(clock)).toEqual(expect.arrayContaining([say('allowance.charge.checking'), say('allowance.err.clock')]))

    const cover = await chargeWith({ kind: 'checking', reasonKey: 'allowance.charge.couldNotCover' })
    expect(texts(cover)).toContain(say('allowance.charge.checking'))
    expect(texts(cover)).not.toContain(say('allowance.charge.couldNotCover'))
  })

  test('after a checking charge, a new opening with the record on disk offers no charge for the pair (I10)', async () => {
    await chargeWith({ kind: 'checking' })
    records.mockResolvedValue({ kind: 'read', records: [recordOf(MARINA, USDB(2.1), FUTURE)] })
    resume.mockResolvedValue({ kind: 'read', charges: [{ record: recordOf(MARINA, USDB(2.1), FUTURE), outcome: { kind: 'checking' } }] })
    const again = await openCharge()
    typeAmount(again, '2.1')
    expect(texts(again)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(2.1)) }))
    expect(canCharge(again)).toBe(false)
    await tapCharge(again)
    expect(prepareCharge).toHaveBeenCalledTimes(1)
  })

  test('lapsed offers History and Start over, which asks first and takes the record on disk', async () => {
    const tree = await chargeWith({ kind: 'lapsed', reasonKey: 'allowance.err.clock' })
    expect(texts(tree)).toEqual(
      expect.arrayContaining([say('allowance.charge.lapsed'), say('allowance.err.clock'), SEE_HISTORY, START_OVER]),
    )
    expectFootersPadded(tree)
    expect(canCharge(tree)).toBe(false)
    ReactTestRenderer.act(() => pressText(tree, SEE_HISTORY))
    expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Tabs', params: { screen: 'History' } })

    const onDisk = recordOf(MARINA, USDB(2.1), PAST)
    records.mockResolvedValue({ kind: 'read', records: [onDisk] })
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    expect(startOver).not.toHaveBeenCalled()
    expect(asked(tree)?.title).toBe(say('allowance.received.startOverTitle'))
    await confirm(tree)
    expect(startOver).toHaveBeenCalledWith('wallet-a', onDisk)
  })

  test.each([
    ['not charged', { kind: 'notCharged' } as PullOutcome, 'allowance.charge.notCharged'],
    ['refused by the network', { kind: 'refused', key: 'allowance.charge.couldNotCover' } as PullOutcome, 'allowance.charge.couldNotCover'],
  ])('%s says so, with Done and no new charge', async (_name, outcome, key) => {
    const tree = await chargeWith(outcome)
    expect(texts(tree)).toEqual(expect.arrayContaining([say(key), DONE]))
    expect(chargeButton(tree)).toBeUndefined()
    expect(tree.root.findAllByType(Field)).toEqual([])
  })

  test('a charge with no answer by the cap says checking, and its late answer replaces it', async () => {
    const answer = deferred<PullOutcome>()
    runCharge.mockReturnValue(answer.promise)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(tree.root.findAllByType(GradientButton).map(b => b.props.label)).toEqual([CHARGING])
    expectFootersPadded(tree)
    expect(texts(tree)).not.toContain(say('allowance.charge.checking'))
    await settle(ALLOWANCE_SYNC_WAIT_MS)
    expect(texts(tree)).toContain(say('allowance.charge.checking'))
    expect(tree.root.findAllByType(GradientButton).map(b => [b.props.label, b.props.loading === true])).toEqual([[DONE, false]])

    answer.resolve({ kind: 'received' })
    await settle()
    expect(texts(tree)).toContain(say('allowance.charge.received', { amount: usdbFigure(USDB(2.1)) }))
  })

  test('two taps on the confirm in one tick make one charge (I14)', async () => {
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    const request = asked(tree) as ConfirmRequest
    ReactTestRenderer.act(() => {
      request.onConfirm(false)
      request.onConfirm(false)
    })
    await settle()
    expect(runCharge).toHaveBeenCalledTimes(1)
  })
})

describe('T9 judges a rejected charge by the record on disk (D-j)', () => {
  test('a rejection with the record still on disk says checking, never not saved', async () => {
    runCharge.mockImplementation(async () => {
      records.mockResolvedValue({ kind: 'read', records: [recordOf(MARINA, USDB(2.1), FUTURE)] })
      throw new Error('boom')
    })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.charge.checking'))
    expect(texts(tree)).not.toContain(say('allowance.charge.notSaved'))
    expect(canCharge(tree)).toBe(false)
  })

  test('a record read that fails after the rejection says checking too', async () => {
    runCharge.mockImplementation(async () => {
      records.mockRejectedValue(new Error('refused'))
      throw new Error('boom')
    })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.charge.checking'))
  })

  test('a rejection with no record says not saved, and Charge opens again', async () => {
    runCharge.mockRejectedValue(new Error('boom'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.charge.notSaved'))
    expect(canCharge(tree)).toBe(true)
  })

  // Typed refusals made before anything was sent, so the record was never the cause and nothing charged.
  test.each([
    ['another wallet', new WalletNotConnected('wallet-a')],
    ['the switch off', new AllowanceNotReady('off')],
    ['a pair already in doubt that cleared', new ChargeInDoubt('pair')],
    ['an answer not prepared here', new ChargeNotPrepared()],
  ])('a rejection with no record because of %s says not prepared, never not saved, and Charge opens again', async (_name, cause) => {
    runCharge.mockRejectedValue(cause)
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toContain(say('allowance.charge.prepareFailed'))
    expect(texts(tree)).not.toContain(say('allowance.charge.notSaved'))
    expect(canCharge(tree)).toBe(true)
  })

  test('a rejection with a torn record says unreadable, and Start over sets the torn file aside', async () => {
    runCharge.mockImplementation(async () => {
      records.mockResolvedValue({ kind: 'torn' })
      throw new Error('boom')
    })
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    await confirm(tree)
    expect(texts(tree)).toEqual(expect.arrayContaining([UNREADABLE, SEE_HISTORY, START_OVER]))
    ReactTestRenderer.act(() => pressText(tree, START_OVER))
    await confirm(tree)
    expect(startOver).toHaveBeenCalledWith('wallet-a', 'torn')
  })

  test("a rejection because another call holds the wallet's turn runs the resume again with Charge off", async () => {
    runCharge.mockRejectedValue(new ChargeInDoubt('busy'))
    const tree = await openCharge()
    typeAmount(tree, '2.1')
    await tapCharge(tree)
    const answer = deferred<Awaited<ReturnType<typeof resumeCharges>>>()
    resume.mockReturnValue(answer.promise)
    await confirm(tree)
    expect(resume).toHaveBeenCalledTimes(2)
    expect(texts(tree)).not.toContain(say('allowance.charge.notSaved'))
    expect(canCharge(tree)).toBe(false)
    answer.resolve({ kind: 'read', charges: [] })
    await settle()
    expect(canCharge(tree)).toBe(true)
  })
})
