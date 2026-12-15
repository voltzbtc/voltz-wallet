import React from 'react'
import { Dimensions, StyleSheet, Text } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { AllowancesScreen } from '../src/screens/AllowancesScreen'
import { AllowanceRow } from '../src/components/AllowanceRow'
import { Skeleton } from '../src/components/Skeleton'
import {
  closeAllowanceAccount,
  onAllowanceSync,
  sparkAllowanceBalance,
  sparkListGranted,
} from '../src/wallet/spark'
import {
  noteAllowanceIntroSeen,
  noteGrantedList,
  noteSpentSeen,
  readAllowanceStore,
  setAllowanceName,
} from '../src/wallet/allowanceStore'
import * as allowanceStore from '../src/wallet/allowanceStore'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { GradientButton } from '../src/components/GradientButton'
import { palettes, radius, space } from '../src/theme'
import { WalletNotActive, WalletNotConnected } from '../src/wallet/errors'
import { NOW_RETRIES } from '../src/wallet/allowanceRead'
import type { AllowanceSync } from '../src/wallet/spark'
import type { AllowanceBalance, AllowanceView, RevokeAnswer } from '../src/wallet/allowance'
import { expectFootersPadded, pressText, settle, texts, USDB, viewOf } from './support/allowanceScreens'
import { formatDate } from '../src/wallet/history'
import { deviceDateTimePrefs } from '../src/wallet/deviceLocale'
import { getActiveWalletId } from '../src/wallet/walletRegistry'

// T1 and T2, the payer's list. The intro shows on a first open and is kept as seen only on Got it; the
// used notice shows once per opening, and the amounts it compared are saved once the list is drawn, so
// it never repeats; the card shows a figure only as its sync allows; a list that fails or never answers
// shows the last complete one as not updated, or says it could not be read; and account 2 closes on leave.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkListGranted: jest.fn(),
  sparkAllowanceBalance: jest.fn(),
  onAllowanceSync: jest.fn(() => () => {}),
  closeAllowanceAccount: jest.fn(async () => undefined),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/exitHold', () => ({
  ...jest.requireActual('../src/wallet/exitHold'),
  exitHoldOnSigner: jest.fn(async () => 'none'),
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

// The module object the screens read, which a namespace import would copy.
const spark = jest.requireMock('../src/wallet/spark') as typeof import('../src/wallet/spark')
const list = jest.mocked(sparkListGranted)
const balance = jest.mocked(sparkAllowanceBalance)

const INTRO_OK = 'Got it'
const NOT_READ = "Couldn't read your authorizations right now."
const SYNCED: AllowanceBalance['sync'] = { state: 'synced', lastSyncedAt: 1 }

function figure(sync: AllowanceBalance['sync'], usdb = USDB(21)) {
  return { kind: 'read' as const, sync, usdb, sats: 0n }
}

let granted: AllowanceView[]

beforeEach(() => {
  jest.useFakeTimers()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockNavigate.mockReset()
  granted = [viewOf()]
  list.mockReset()
  list.mockImplementation(async () => ({ allowances: granted, complete: true }))
  balance.mockReset()
  balance.mockResolvedValue(figure(SYNCED))
  jest.mocked(onAllowanceSync).mockClear()
  jest.mocked(closeAllowanceAccount).mockClear()
  jest.mocked(exitHoldOnSigner).mockReset().mockResolvedValue('none')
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
  jest.mocked(RNFS.writeFile).mockRestore?.()
  jest.useRealTimers()
})

async function open(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<AllowancesScreen />)
  })
  mounted.push(tree)
  await settle()
  return tree
}

// What the screen was told last through onAllowanceSync.
async function tell(state: AllowanceSync['state']): Promise<void> {
  const listener = jest.mocked(onAllowanceSync).mock.calls.at(-1)![1] as (sync: AllowanceSync) => void
  await ReactTestRenderer.act(async () => listener({ state, lastSyncedAt: 9 } as AllowanceSync))
  await settle()
}

async function seenIntro(): Promise<void> {
  await noteAllowanceIntroSeen('wallet-a')
}

// F3 r1 item 109: a registry that cannot be read names no wallet, so T2 reads and writes nothing (I15).
describe('the wallet', () => {
  test('a registry that does not answer reads no wallet, and a retry that it answers opens the list', async () => {
    await seenIntro()
    const read = jest.spyOn(allowanceStore, 'readAllowanceStore')
    jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
    try {
      const tree = await open()
      expect(texts(tree)).toContain(NOT_READ)
      expect(texts(tree)).not.toContain(INTRO_OK)
      expect(read).not.toHaveBeenCalled()
      expect(list).not.toHaveBeenCalled()
      ReactTestRenderer.act(() => pressText(tree, 'Try again'))
      await settle()
      expect(read).toHaveBeenCalledWith('wallet-a')
      expect(list).toHaveBeenCalledWith('wallet-a')
      expect(texts(tree)).not.toContain(NOT_READ)
    } finally {
      read.mockRestore()
    }
  })
})

describe('the intro (T1)', () => {
  test('shows on a first open, reads nothing of account 2, and Got it keeps it as seen and shows the list', async () => {
    const tree = await open()
    expect(texts(tree)).toContain(INTRO_OK)
    expectFootersPadded(tree)
    expect(list).not.toHaveBeenCalled()
    expect(balance).not.toHaveBeenCalled()

    ReactTestRenderer.act(() => pressText(tree, INTRO_OK))
    await settle()
    expect(texts(tree)).not.toContain(INTRO_OK)
    expect(texts(tree)).toContain('Balance for charges')
    const read = await readAllowanceStore('wallet-a')
    expect(read.kind === 'present' && read.record.introSeenAt).not.toBeNull()
    expect(list).toHaveBeenCalledWith('wallet-a')
  })

  test('does not show again once seen', async () => {
    await seenIntro()
    const tree = await open()
    expect(texts(tree)).not.toContain(INTRO_OK)
    expect(texts(tree)).toContain('Balance for charges')
  })

  test('a refused write still shows the list, and the intro comes back next time', async () => {
    const tree = await open()
    const refused = jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('disk full'))
    ReactTestRenderer.act(() => pressText(tree, INTRO_OK))
    await settle()
    expect(texts(tree)).toContain('Balance for charges')
    refused.mockRestore()
    ReactTestRenderer.act(() => tree.unmount())
    const again = await open()
    expect(texts(again)).toContain(INTRO_OK)
  })
})

describe('the used notice', () => {
  test('shows what was used since the last look, once per opening, and never repeats on the next', async () => {
    await seenIntro()
    await setAllowanceName('wallet-a', 'allowance-1', 'Gym')
    await noteSpentSeen('wallet-a', [{ id: 'allowance-1', spentAmount: USDB(1) }])
    granted = [viewOf({ spentAmount: USDB(3.1) })]

    const first = await open()
    const notice = texts(first).find(text => text.startsWith('Gym used'))
    expect(notice).toMatch(/^Gym used 2\.10 USDB of the limit/)
    ReactTestRenderer.act(() => first.unmount())

    const second = await open()
    expect(texts(second).some(text => text.startsWith('Gym used'))).toBe(false)
    const read = await readAllowanceStore('wallet-a')
    expect(read.kind === 'present' && read.record.spentSeen.get('allowance-1')).toBe(USDB(3.1))
  })

  test('stays for the rest of the opening, while syncs read the list again', async () => {
    await seenIntro()
    await noteSpentSeen('wallet-a', [{ id: 'allowance-1', spentAmount: USDB(1) }])
    granted = [viewOf({ spentAmount: USDB(3.1) })]
    const tree = await open()
    const noticed = () => texts(tree).some(text => text.includes('used 2.10 USDB of the limit'))
    expect(noticed()).toBe(true)
    await tell('synced')
    await tell('synced')
    expect(list.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(noticed()).toBe(true)
  })

  // R-I5. A reread within the opening that sees more used updates the notice on screen first, and only
  // then saves the amount as seen, so a saved amount is always one a notice showed.
  test('a reread that sees more used updates the notice, and saves the amount only once it shows', async () => {
    await seenIntro()
    await setAllowanceName('wallet-a', 'allowance-1', 'Gym')
    await noteSpentSeen('wallet-a', [{ id: 'allowance-1', spentAmount: USDB(1) }])
    granted = [viewOf({ spentAmount: USDB(2.1) })]
    const tree = await open()
    const notice = () => texts(tree).filter(text => text.startsWith('Gym used'))
    expect(notice()).toEqual([expect.stringMatching(/^Gym used 1\.10 USDB of the limit/)])

    const saved: { amount: bigint | undefined; shown: string[] }[] = []
    const real = jest.requireActual('../src/wallet/allowanceStore').noteSpentSeen as typeof noteSpentSeen
    const spy = jest.spyOn(allowanceStore, 'noteSpentSeen').mockImplementation(async (wallet, views) => {
      saved.push({ amount: views.find(view => view.id === 'allowance-1')?.spentAmount, shown: notice() })
      return real(wallet, views)
    })
    try {
      granted = [viewOf({ spentAmount: USDB(3) })]
      await tell('synced')
      expect(notice()).toEqual([expect.stringMatching(/^Gym used 2\.00 USDB of the limit/)])
      const read = await readAllowanceStore('wallet-a')
      expect(read.kind === 'present' && read.record.spentSeen.get('allowance-1')).toBe(USDB(3))
      const of3 = saved.filter(entry => entry.amount === USDB(3))
      expect(of3.length).toBeGreaterThan(0)
      for (const entry of of3) {
        expect(entry.shown).toEqual([expect.stringMatching(/^Gym used 2\.00 USDB of the limit/)])
      }
    } finally {
      spy.mockRestore()
    }
  })

  test('an authorization first seen in this opening notes the use that follows within it', async () => {
    await seenIntro()
    granted = [viewOf({ spentAmount: USDB(2.1) })]
    const tree = await open()
    const used = () => texts(tree).filter(text => text.includes('since you last looked'))
    expect(used()).toEqual([])
    granted = [viewOf({ spentAmount: USDB(3.1) })]
    await tell('synced')
    expect(used()).toEqual([expect.stringContaining('used 1.00 USDB of the limit')])
  })

  test('a notice keeps what it showed when a reread sees no more used', async () => {
    await seenIntro()
    await noteSpentSeen('wallet-a', [{ id: 'allowance-1', spentAmount: USDB(1) }])
    granted = [viewOf({ spentAmount: USDB(2.1) })]
    const tree = await open()
    await tell('synced')
    expect(texts(tree).filter(text => text.includes('since you last looked'))).toEqual([
      expect.stringContaining('used 1.10 USDB of the limit'),
    ])
  })

  test('a first look at an authorization notes no use', async () => {
    await seenIntro()
    const tree = await open()
    expect(texts(tree).some(text => text.includes('used') && text.includes('since you last looked'))).toBe(false)
  })
})

describe('the list', () => {
  test('loads under skeletons, then draws a row per authorization that opens its detail', async () => {
    await seenIntro()
    let answer!: (value: { allowances: AllowanceView[]; complete: boolean }) => void
    list.mockImplementation(() => new Promise(resolve => (answer = resolve)))
    const readAt = Date.now()
    const tree = await open()
    expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThanOrEqual(3)
    await ReactTestRenderer.act(async () => answer({ allowances: granted, complete: true }))
    await settle()
    expect(texts(tree)).toContain('Used 2.10 of 21.00 USDB')
    ReactTestRenderer.act(() => pressText(tree, 'spark1…q7q8f3um'))
    // T5 dates the figures it keeps by when this list's read started (F3 r1 item 91).
    expect(mockNavigate).toHaveBeenCalledWith('AllowanceDetail', { view: expect.any(Object), readAt })
  })

  // The rows as drawn, by the authorization each one draws, and whether a divider follows it.
  const drawn = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(AllowanceRow).map(row => ({
      id: (row.props.view as AllowanceView).id,
      divider: row.props.divider as boolean,
    }))
  const CANCELLED_FIRST = [viewOf({ id: 'ended', status: 'revoked' }), viewOf({ id: 'live' }), viewOf({ id: 'live-2' })]
  const ACTIVE_FIRST = [
    { id: 'live', divider: true },
    { id: 'live-2', divider: true },
    { id: 'ended', divider: false },
  ]

  test('a cancelled one received first is drawn after the active ones, which open their own detail', async () => {
    await seenIntro()
    await setAllowanceName('wallet-a', 'live', 'Gym')
    granted = CANCELLED_FIRST
    const tree = await open()
    expect(drawn(tree)).toEqual(ACTIVE_FIRST)
    ReactTestRenderer.act(() => pressText(tree, 'Gym'))
    expect(mockNavigate).toHaveBeenCalledWith('AllowanceDetail', {
      view: expect.objectContaining({ id: 'live', status: 'active' }),
      readAt: expect.any(Number),
    })
    // Only what is drawn is ordered; the record keeps the list as it was received.
    const read = await readAllowanceStore('wallet-a')
    expect(read.kind === 'present' && read.record.granted?.allowances.map(view => view.id)).toEqual(['ended', 'live', 'live-2'])
  })

  test('the kept list is drawn in the same order, as not updated', async () => {
    await seenIntro()
    await noteGrantedList('wallet-a', { allowances: CANCELLED_FIRST, complete: true }, Date.UTC(2026, 11, 1))
    list.mockRejectedValue({ tag: 'NetworkError', inner: ['down'], message: 'down' })
    const tree = await open()
    expect(drawn(tree)).toEqual(ACTIVE_FIRST)
    expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(true)
  })

  test('a list that fails with nothing kept says so and offers to try again', async () => {
    await seenIntro()
    list.mockRejectedValue({ tag: 'NetworkError', inner: ['down'], message: 'down' })
    const tree = await open()
    expect(texts(tree)).toContain(NOT_READ)
    list.mockImplementation(async () => ({ allowances: granted, complete: true }))
    ReactTestRenderer.act(() => pressText(tree, 'Try again'))
    await settle()
    expect(texts(tree)).not.toContain(NOT_READ)
    expect(texts(tree)).toContain('spark1…q7q8f3um')
  })

  test('a list that never answers shows the kept one as not updated at 30 s, and not before', async () => {
    await seenIntro()
    await noteGrantedList('wallet-a', { allowances: [viewOf({ id: 'kept' })], complete: true }, Date.UTC(2026, 11, 1))
    list.mockImplementation(() => new Promise(() => {}))
    const tree = await open()
    await settle(29_999)
    expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(false)
    await settle(1)
    expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(true)
    expect(texts(tree)).toContain('spark1…q7q8f3um')
  })

  test('an incomplete list is never shown as the list, and the kept one shows as not updated', async () => {
    await seenIntro()
    await noteGrantedList('wallet-a', { allowances: [viewOf({ id: 'kept' })], complete: true }, Date.UTC(2026, 11, 1))
    list.mockResolvedValue({ allowances: [], complete: false })
    const tree = await open()
    expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(true)
    expect(texts(tree)).not.toContain('No authorizations yet.')
  })

  // F3 r1 item 92: a reread that does not bring the whole list never swaps the one on screen for an older one.
  test('an incomplete reread keeps the list this opening shows, not the one kept before it', async () => {
    await seenIntro()
    await noteGrantedList('wallet-a', { allowances: [viewOf({ id: 'kept', spentAmount: USDB(5) })], complete: true }, Date.UTC(2026, 11, 1))
    const tree = await open()
    expect(texts(tree)).toContain('Used 2.10 of 21.00 USDB')
    list.mockResolvedValue({ allowances: [], complete: false })
    await tell('waiting')
    expect(texts(tree)).toContain('Used 2.10 of 21.00 USDB')
    expect(texts(tree)).not.toContain('Used 5.00 of 21.00 USDB')
    expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(true)
  })

  test('a reread that fails dates the list it keeps by when that list was read', async () => {
    await seenIntro()
    const readAt = Date.now()
    const tree = await open()
    jest.setSystemTime(readAt + 3 * 86_400_000)
    list.mockRejectedValue({ tag: 'NetworkError', inner: ['down'], message: 'down' })
    await tell('waiting')
    const caption = i18n.t('allowance.list.notUpdated', { date: formatDate(readAt / 1000, deviceDateTimePrefs()) })
    expect(texts(tree)).toContain(caption.replace(/[\u00a0\u202f]/g, ' '))
  })

  // Cleanup item 209, the same family: a discarded list ends its skeleton, and leaves a list on screen as it is.
  test('a discarded list with the wallet still connected ends the skeleton, and keeps a list shown', async () => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
    try {
      await seenIntro()
      list.mockRejectedValue(new WalletNotActive('wallet-a'))
      const tree = await open()
      expect(texts(tree)).toContain(NOT_READ)
      expect(tree.root.findAllByType(Skeleton)).toHaveLength(0)

      list.mockImplementation(async () => ({ allowances: granted, complete: true }))
      ReactTestRenderer.act(() => pressText(tree, 'Try again'))
      await settle()
      expect(texts(tree)).toContain('spark1…q7q8f3um')
      list.mockRejectedValue(new WalletNotActive('wallet-a'))
      await tell('synced')
      expect(texts(tree)).toContain('spark1…q7q8f3um')
      expect(texts(tree).some(text => text.startsWith('Not updated'))).toBe(false)
    } finally {
      jest.restoreAllMocks()
    }
  })

  test('a discarded received list with the wallet still connected ends the skeleton', async () => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
    const toMe = jest.spyOn(spark, 'sparkListGrantedToMe').mockRejectedValue(new WalletNotActive('wallet-a'))
    try {
      await seenIntro()
      const tree = await open()
      ReactTestRenderer.act(() => pressText(tree, 'Authorized you'))
      await settle()
      expect(toMe).toHaveBeenCalled()
      expect(texts(tree)).toContain(NOT_READ)
    } finally {
      jest.restoreAllMocks()
    }
  })

  test('a network without the feature says so over the kept list', async () => {
    await seenIntro()
    await noteGrantedList('wallet-a', { allowances: [viewOf({ id: 'kept' })], complete: true }, Date.UTC(2026, 11, 1))
    list.mockRejectedValue({ tag: 'TokenAllowance', inner: { reason: 0 }, message: 'not enabled' })
    const tree = await open()
    expect(texts(tree)).toContain("Authorized charges aren't available on the network right now. Cancelling still works.")
    expect(texts(tree)).toContain('spark1…q7q8f3um')
  })

  test('an empty list proven complete says there are none', async () => {
    await seenIntro()
    granted = []
    const tree = await open()
    expect(texts(tree)).toContain('No authorizations yet.')
  })
})

// F3 r1 item 93: leaving T5 while its cancel is out keeps the row saying so on T2.
describe('a cancel T5 left out', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('shows its row cancelling until it answers, then reads the list again', async () => {
    await seenIntro()
    let answer!: (value: RevokeAnswer) => void
    const out = new Promise<RevokeAnswer>(resolve => (answer = resolve))
    jest.spyOn(spark, 'sparkRevokesInFlight').mockReturnValue(new Map([['allowance-1', out]]))
    const tree = await open()
    expect(texts(tree)).toContain('Cancelling')
    granted = [viewOf({ status: 'revoked' })]
    const reads = list.mock.calls.length
    await ReactTestRenderer.act(async () => answer({ outcome: 'resolved' }))
    await settle()
    expect(list).toHaveBeenCalledTimes(reads + 1)
    expect(texts(tree)).not.toContain('Cancelling')
    expect(texts(tree)).toContain('Cancelled')
  })

  test('says nothing of a cancel for another authorization', async () => {
    await seenIntro()
    jest.spyOn(spark, 'sparkRevokesInFlight').mockReturnValue(new Map([['another', new Promise(() => {})]]))
    const tree = await open()
    expect(texts(tree)).not.toContain('Cancelling')
    expect(texts(tree)).toContain('Active')
  })
})

// F5 r1 item 124: a refusal that keeps naming the connected wallet as not connected never spins.
describe('a read refused again and again for the connected wallet', () => {
  const stillNotConnected = new WalletNotConnected('wallet-a')

  beforeEach(() => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('the list is made again only so many times in a row, then says it could not be read', async () => {
    await seenIntro()
    list.mockRejectedValue(stillNotConnected)
    const tree = await open()
    expect(list).toHaveBeenCalledTimes(1 + NOW_RETRIES)
    expect(texts(tree)).toContain(NOT_READ)
  })

  test('the received list is made again only so many times in a row, then says it could not be read', async () => {
    await seenIntro()
    const toMe = jest.spyOn(spark, 'sparkListGrantedToMe').mockRejectedValue(stillNotConnected)
    const tree = await open()
    ReactTestRenderer.act(() => pressText(tree, 'Authorized you'))
    await settle()
    expect(toMe).toHaveBeenCalledTimes(1 + NOW_RETRIES)
    expect(texts(tree)).toContain(NOT_READ)
  })
})

describe('the card', () => {
  test.each([
    ['synced', SYNCED, ['21.00 USDB'], ['Balance not updated']],
    ['stale after a first sync', { state: 'stale', lastSyncedAt: 5 }, ['21.00 USDB', 'Balance not updated'], []],
    ['stale with no sync ever', { state: 'stale', lastSyncedAt: null }, ['Not read yet'], ['21.00 USDB']],
  ] as Array<[string, AllowanceBalance['sync'], string[], string[]]>)('%s', async (_name, sync, shown, hidden) => {
    await seenIntro()
    balance.mockResolvedValue(figure(sync))
    const tree = await open()
    for (const text of shown) {
      expect(texts(tree)).toContain(text)
    }
    for (const text of hidden) {
      expect(texts(tree)).not.toContain(text)
    }
  })

  test('waiting shows no figure, only a skeleton', async () => {
    await seenIntro()
    balance.mockResolvedValue(figure({ state: 'waiting', lastSyncedAt: 5 }))
    const tree = await open()
    expect(texts(tree)).not.toContain('21.00 USDB')
    expect(texts(tree)).not.toContain('Not read yet')
  })

  test('a failed read offers to try again, and a discarded one changes nothing', async () => {
    await seenIntro()
    balance.mockResolvedValue({ kind: 'failed', cause: new Error('x') })
    const tree = await open()
    expect(texts(tree)).toContain('Not read yet')
    balance.mockResolvedValue({ kind: 'discarded' })
    const sync = jest.mocked(onAllowanceSync).mock.calls.at(-1)![1] as (sync: AllowanceSync) => void
    await ReactTestRenderer.act(async () => sync({ state: 'synced', lastSyncedAt: 9 } as AllowanceSync))
    await settle()
    expect(texts(tree)).toContain('Not read yet')
  })

  // With the wallet still the connected one, nothing else would end the skeleton (R-I4, cleanup item 209).
  test('a discarded read with the wallet still connected ends the skeleton, and keeps a figure shown', async () => {
    jest.spyOn(spark, 'sparkConnectedWalletId').mockReturnValue('wallet-a')
    try {
      await seenIntro()
      balance.mockResolvedValue({ kind: 'discarded' })
      const tree = await open()
      expect(texts(tree)).toContain('Not read yet')

      balance.mockResolvedValue(figure(SYNCED))
      await tell('synced')
      expect(texts(tree)).toContain('21.00 USDB')
      balance.mockResolvedValue({ kind: 'discarded' })
      await tell('synced')
      expect(texts(tree)).toContain('21.00 USDB')
      expect(texts(tree)).not.toContain('Not read yet')
    } finally {
      jest.restoreAllMocks()
    }
  })

  test('a Synced told after opening reads the figure again and keeps the first sync', async () => {
    await seenIntro()
    balance.mockResolvedValue({ kind: 'unanswered' })
    const tree = await open()
    expect(texts(tree)).toContain('Not read yet')
    balance.mockResolvedValue(figure(SYNCED, USDB(5)))
    const sync = jest.mocked(onAllowanceSync).mock.calls.at(-1)![1] as (sync: AllowanceSync) => void
    await ReactTestRenderer.act(async () => sync({ state: 'synced', lastSyncedAt: 9 } as AllowanceSync))
    await settle()
    expect(texts(tree)).toContain('5.00 USDB')
    const read = await readAllowanceStore('wallet-a')
    expect(read.kind === 'present' && read.record.syncedAt).not.toBeNull()
  })

  test('Activity opens the card activity', async () => {
    await seenIntro()
    const tree = await open()
    ReactTestRenderer.act(() => pressText(tree, 'Activity'))
    expect(mockNavigate).toHaveBeenCalledWith('AllowanceActivity')
  })
})

test('leaving closes account 2 and stops listening', async () => {
  await seenIntro()
  const unsubscribe = jest.fn()
  jest.mocked(onAllowanceSync).mockReturnValue(unsubscribe)
  const tree = await open()
  expect(closeAllowanceAccount).not.toHaveBeenCalled()
  ReactTestRenderer.act(() => tree.unmount())
  expect(closeAllowanceAccount).toHaveBeenCalledTimes(1)
  expect(unsubscribe).toHaveBeenCalled()
})

describe('the ways in from T2 (F4)', () => {
  const button = (tree: ReactTestRenderer.ReactTestRenderer, key: string) =>
    tree.root.findAll(node => node.type === GradientButton && node.props.label === i18n.t(key))[0]

  test('New authorization opens T3', async () => {
    await seenIntro()
    const tree = await open()
    expect(button(tree, 'allowance.new').props.disabled).toBe(false)
    ReactTestRenderer.act(() => pressText(tree, i18n.t('allowance.new')))
    expect(mockNavigate).toHaveBeenCalledWith('AllowanceNew')
  })

  test.each([
    ['an exit', () => jest.mocked(exitHoldOnSigner).mockResolvedValue('exit')],
    ['an exit record it cannot read', () => jest.mocked(exitHoldOnSigner).mockResolvedValue('unread')],
    ['a read of the record that fails', () => jest.mocked(exitHoldOnSigner).mockRejectedValue(new Error('disk'))],
  ])('under %s, New authorization stays inactive', async (_name, arrange) => {
    arrange()
    await seenIntro()
    const tree = await open()
    expect(button(tree, 'allowance.new').props.disabled).toBe(true)
  })

  test.each([
    ['allowance.balance.add', 'allowance.move.addNote'],
    ['allowance.balance.moveBack', 'allowance.move.backNote'],
  ])('%s opens the move sheet in its direction', async (label, note) => {
    await seenIntro()
    const tree = await open()
    expect(texts(tree)).not.toContain(i18n.t(note))
    ReactTestRenderer.act(() => button(tree, label).props.onPress())
    await settle()
    expect(texts(tree)).toContain(i18n.t(note))
  })
})

// Beside the status chip the text loses the chip's width, which at the largest text size breaks its words.
describe("a row's status at each text size", () => {
  const start = Dimensions.get('window')
  const setScale = (fontScale: number): void => {
    const window = { ...start, width: 402, height: 874, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
  }
  afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

  const NAME = 'Gym'

  type Node = ReactTestRenderer.ReactTestInstance
  const styleOf = (node: Node) => StyleSheet.flatten(node.props.style) ?? {}
  // The host views from a text up to the row's own, nearest first.
  const holders = (row: Node, text: Node): Node[] => {
    const found: Node[] = []
    for (let node = text.parent; node && node !== row; node = node.parent) {
      if (typeof node.type === 'string') {
        found.push(node)
      }
    }
    return found
  }

  // The row's own texts, the status chip, and the view that holds the text block and the chip.
  async function parts(tree: ReactTestRenderer.ReactTestRenderer) {
    const row = tree.root.findByType(AllowanceRow)
    const all = row.findAllByType(Text)
    const status = all.find(node => node.props.children === i18n.t('allowance.status.active'))!
    const name = all.find(node => node.props.children === NAME)!
    const [chip, holder] = holders(row, status)
    const [block, blockHolder] = holders(row, name)
    return { all, name, chip, holder, block, blockHolder }
  }

  async function openAt(fontScale: number) {
    setScale(fontScale)
    await seenIntro()
    await setAllowanceName('wallet-a', 'allowance-1', NAME)
    return open()
  }

  test('at 3.1 the chip goes under the text at the start side, as wide as its label, and the name takes two lines', async () => {
    const { all, name, chip, holder, block, blockHolder } = await parts(await openAt(3.1))
    expect(holder === blockHolder).toBe(true)
    expect(styleOf(holder)).toMatchObject({ gap: space.md, paddingVertical: space.md })
    expect(styleOf(holder).flexDirection).toBeUndefined()
    expect(styleOf(block)).toEqual({ gap: space.xs })
    expect(styleOf(chip)).toMatchObject({
      alignSelf: 'flex-start',
      borderRadius: radius.full,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
      backgroundColor: palettes.dark.surfaceRaised,
    })
    expect(name.props.numberOfLines).toBe(2)
    // No text shares a line with the chip: none of their holders lays its children out in a row.
    expect(all).toHaveLength(4)
    const inARow = all.flatMap(node => holders(holder.parent!, node)).filter(view => styleOf(view).flexDirection === 'row')
    expect(inARow).toHaveLength(0)
  })

  test('at 1 the chip stays beside the text, and the name takes one line', async () => {
    const { name, chip, holder, block, blockHolder } = await parts(await openAt(1))
    expect(holder === blockHolder).toBe(true)
    expect(styleOf(holder)).toMatchObject({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md })
    expect(styleOf(block)).toEqual({ flex: 1, gap: space.xs })
    expect(styleOf(chip).alignSelf).toBeUndefined()
    expect(name.props.numberOfLines).toBe(1)
  })

  test('a text size changed with the list open lays the row out on views mounted for it', async () => {
    const tree = await openAt(3.1)
    const stacked = (await parts(tree)).holder
    setScale(1)
    const beside = (await parts(tree)).holder
    expect(styleOf(beside).flexDirection).toBe('row')
    expect(beside === stacked).toBe(false)
  })
})

// The pinned address button takes the list's height when its label wraps over three lines.
describe("the received tab's pinned button at each text size", () => {
  const start = Dimensions.get('window')
  afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

  async function singleLineAt(fontScale: number): Promise<boolean> {
    const window = { ...start, width: 402, height: 874, fontScale }
    ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    await seenIntro()
    const tree = await open()
    ReactTestRenderer.act(() => pressText(tree, i18n.t('allowance.tab.received')))
    await settle()
    return tree.root.findByType(GradientButton).props.singleLine
  }

  test('keeps its label on one line that shrinks where the text is largest', async () => {
    expect(await singleLineAt(3.571)).toBe(true)
  })

  test('leaves its label as it was at the default size', async () => {
    expect(await singleLineAt(1)).toBeFalsy()
  })
})
