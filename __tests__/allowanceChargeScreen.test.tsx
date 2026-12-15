import React from 'react'
import { Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
import QRCode from 'react-native-qrcode-svg'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { Skeleton } from '../src/components/Skeleton'
import { Touch } from '../src/components/Touch'
import {
  sparkAllowanceBalance,
  sparkChargeAddress,
  sparkListGranted,
  sparkListGrantedToMe,
  sparkStartChargeOver,
  sparkSyncState,
  sparkSyncWaitLeftMs,
} from '../src/wallet/spark'
import { noteAllowanceIntroSeen, noteReceivedList, setAllowanceName } from '../src/wallet/allowanceStore'
import { readPullInDoubt, type PullRecord } from '../src/wallet/pullInDoubt'
import { resumeCharges, takeSettledCharges } from '../src/wallet/chargeResume'
import { exitHoldOnSend } from '../src/wallet/exitHold'
import { usdbFigure, viewToParam } from '../src/wallet/allowanceFormat'
import type { AllowanceView } from '../src/wallet/allowance'
import { OTHER_ADDRESS, OWN_ADDRESS, pressText, settle, sparkAddressOf, texts, USDB, viewOf } from './support/allowanceScreens'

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
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: undefined }),
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

const toMe = jest.mocked(sparkListGrantedToMe)
const records = jest.mocked(readPullInDoubt)
const resume = jest.mocked(resumeCharges)
const settled = jest.mocked(takeSettledCharges)
const hold = jest.mocked(exitHoldOnSend)
const startOver = jest.mocked(sparkStartChargeOver)
const sync = jest.mocked(sparkSyncState)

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

// The text as the screen draws it, no-break spaces read as spaces.
const say = (key: string, args?: Record<string, unknown>) => i18n.t(key, args).replace(/[  ]/g, ' ')

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(async () => {
  jest.useFakeTimers()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockNavigate.mockReset()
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

  test('an exit plan that cannot be read holds every row and names that', async () => {
    hold.mockResolvedValue('unread')
    const tree = await openReceived()
    expect(texts(tree)).toContain(say('emergencyExit.receiveHeldUnread'))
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
