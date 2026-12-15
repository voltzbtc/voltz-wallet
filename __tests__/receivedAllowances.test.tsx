import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { ReceivedAllowances } from '../src/components/ReceivedAllowances'
import { ReceivedAllowanceRow } from '../src/components/ReceivedAllowanceRow'
import { ALLOWANCE_SYNC_WAIT_MS, sparkConnectedWalletId, sparkListGrantedToMe, sparkSyncState } from '../src/wallet/spark'
import { readPullInDoubt, type PullRecord } from '../src/wallet/pullInDoubt'
import { resumeCharges } from '../src/wallet/chargeResume'
import { exitHoldOnSend } from '../src/wallet/exitHold'
import { noteReceivedList } from '../src/wallet/allowanceStore'
import type { AllowanceView } from '../src/wallet/allowance'
import { onWalletReady } from '../src/wallet/allowanceRead'
import { usdbFigure } from '../src/wallet/allowanceFormat'
import { ACCOUNT2_ADDRESS, OTHER_ADDRESS, OWN_ADDRESS, USDB, settle, texts, viewOf } from './support/allowanceScreens'

// T8 rendered alone, for what its reads do after they answer: a list cut short is read again, the exit
// hold is the listed wallet's, and the focus resume has a cap (cleanup item 210).

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkListGrantedToMe: jest.fn(),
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
jest.mock('../src/wallet/exitHold', () => ({
  ...jest.requireActual('../src/wallet/exitHold'),
  exitHoldOnSend: jest.fn(async () => 'none'),
}))
jest.mock('../src/wallet/allowanceRead', () => ({
  ...jest.requireActual('../src/wallet/allowanceRead'),
  onWalletReady: jest.fn(() => () => {}),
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

const toMe = jest.mocked(sparkListGrantedToMe)
const records = jest.mocked(readPullInDoubt)
const resume = jest.mocked(resumeCharges)
const hold = jest.mocked(exitHoldOnSend)

const MARINA = viewOf({ id: 'allowance-1', ownerAddress: OTHER_ADDRESS, spenderAddress: OWN_ADDRESS })
const FUTURE = 4_000_000_000n

const notUpdated = (tree: ReactTestRenderer.ReactTestRenderer): boolean =>
  texts(tree).some(text => text.startsWith('Not updated.'))
const say = (key: string, args?: Record<string, unknown>) => i18n.t(key, args).replace(/[\u00a0\u202f]/g, ' ')

function recordOf(amount: bigint): PullRecord {
  return {
    walletId: 'wallet-a',
    writtenAtSec: 1,
    writtenBoot: null,
    response: {
      payerAddress: MARINA.ownerAddress,
      tokenIdentifier: MARINA.tokenIdentifier,
      receivers: [],
      amount,
      allowanceId: MARINA.id,
      expiryTime: FUTURE,
      pullContext: new ArrayBuffer(0),
    },
  }
}

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(() => {
  jest.useFakeTimers()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  toMe.mockReset().mockResolvedValue({ allowances: [MARINA], complete: true })
  records.mockReset().mockResolvedValue({ kind: 'read', records: [] })
  resume.mockReset().mockResolvedValue({ kind: 'read', charges: [] })
  hold.mockReset().mockResolvedValue('none')
  jest.mocked(sparkConnectedWalletId).mockReturnValue('wallet-a')
  jest.mocked(sparkSyncState).mockReturnValue('synced')
  jest.mocked(onWalletReady).mockClear()
})

const mounted: ReactTestRenderer.ReactTestRenderer[] = []

afterEach(() => {
  for (const tree of mounted.splice(0)) {
    ReactTestRenderer.act(() => tree.unmount())
  }
  jest.useRealTimers()
})

async function open(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<ReceivedAllowances walletId="wallet-a" onCharge={jest.fn()} onHistory={jest.fn()} />)
  })
  mounted.push(tree)
  await settle()
  return tree
}

// The wallet connects or syncs, as onWalletReady tells the tab.
async function walletReady(): Promise<void> {
  const ready = jest.mocked(onWalletReady).mock.calls.at(-1)![0]
  await ReactTestRenderer.act(async () => ready())
  await settle()
}

test('a list cut short under Synced shows as not current, and the next connect or sync reads it again', async () => {
  toMe.mockResolvedValue({ allowances: [MARINA], complete: false })
  const tree = await open()
  expect(notUpdated(tree)).toBe(true)

  toMe.mockResolvedValue({ allowances: [MARINA], complete: true })
  await walletReady()
  expect(toMe).toHaveBeenCalledTimes(2)
  expect(notUpdated(tree)).toBe(false)
})

test('a complete list read under Synced is not read again on the next connect or sync', async () => {
  await open()
  await walletReady()
  expect(toMe).toHaveBeenCalledTimes(1)
})

// Mid-switch the connected wallet is another one; the hold is the one T2 named from the registry.
test('the exit hold is read for the listed wallet, not for whichever is connected', async () => {
  jest.mocked(sparkConnectedWalletId).mockReturnValue('wallet-b')
  hold.mockImplementation(async id => (id === 'wallet-a' ? 'exit' : 'none'))
  const tree = await open()
  expect(hold).toHaveBeenCalledWith('wallet-a')
  expect(texts(tree)).toContain(say('allowance.err.exitHeld'))
})

test('a focus resume with no answer by the cap reads the records again, and the record decides', async () => {
  records.mockResolvedValue({ kind: 'read', records: [recordOf(USDB(1.5))] })
  resume.mockReturnValue(new Promise(() => {}))
  const tree = await open()
  expect(records).toHaveBeenCalledTimes(1)
  expect(texts(tree)).toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))

  records.mockResolvedValue({ kind: 'read', records: [] })
  await settle(ALLOWANCE_SYNC_WAIT_MS)
  expect(records).toHaveBeenCalledTimes(2)
  expect(texts(tree)).not.toContain(say('allowance.received.inDoubt', { amount: usdbFigure(USDB(1.5)) }))
})

describe('the active ones are drawn first', () => {
  const ENDED = viewOf({ ...MARINA, id: 'ended', status: 'revoked' })
  const JOANA = viewOf({ ...MARINA, id: 'joana', ownerAddress: ACCOUNT2_ADDRESS })
  const RECEIVED = [ENDED, MARINA, JOANA]

  // Each row as drawn, by the authorization it draws, with what the list gives it.
  const drawn = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(ReceivedAllowanceRow).map(row => ({
      id: (row.props.view as AllowanceView).id,
      divider: row.props.divider as boolean,
      chargeable: row.props.chargeable as boolean,
      block: (row.props.block as { kind: string } | null)?.kind ?? null,
    }))

  test('a cancelled one received first is drawn last, and only the last row has no divider', async () => {
    toMe.mockResolvedValue({ allowances: RECEIVED, complete: true })
    expect(drawn(await open())).toEqual([
      { id: MARINA.id, divider: true, chargeable: true, block: null },
      { id: 'joana', divider: true, chargeable: true, block: null },
      { id: 'ended', divider: false, chargeable: false, block: null },
    ])
  })

  test('the kept list is drawn in the same order, as not current', async () => {
    await noteReceivedList('wallet-a', { allowances: RECEIVED, complete: true }, Date.UTC(2026, 11, 1))
    toMe.mockRejectedValue({ tag: 'NetworkError', inner: ['down'], message: 'down' })
    const tree = await open()
    expect(drawn(tree).map(row => row.id)).toEqual([MARINA.id, 'joana', 'ended'])
    expect(notUpdated(tree)).toBe(true)
  })

  test('the block of a charge in doubt stays on the row its record names, and its pair stays held', async () => {
    toMe.mockResolvedValue({ allowances: RECEIVED, complete: true })
    records.mockResolvedValue({ kind: 'read', records: [recordOf(USDB(1.5))] })
    resume.mockReturnValue(new Promise(() => {}))
    expect(drawn(await open())).toEqual([
      { id: MARINA.id, divider: true, chargeable: false, block: 'inDoubt' },
      { id: 'joana', divider: true, chargeable: true, block: null },
      { id: 'ended', divider: false, chargeable: false, block: null },
    ])
  })

  test('with its own authorization gone, the block sits once, on the first row drawn of its pair', async () => {
    toMe.mockResolvedValue({ allowances: [ENDED, viewOf({ ...MARINA, id: 'newer' }), JOANA], complete: true })
    records.mockResolvedValue({ kind: 'read', records: [recordOf(USDB(1.5))] })
    resume.mockReturnValue(new Promise(() => {}))
    expect(drawn(await open())).toEqual([
      { id: 'newer', divider: true, chargeable: false, block: 'inDoubt' },
      { id: 'joana', divider: true, chargeable: true, block: null },
      { id: 'ended', divider: false, chargeable: false, block: null },
    ])
  })
})
