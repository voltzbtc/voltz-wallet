import React from 'react'
import { Modal, TextInput } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import RNFS from 'react-native-fs'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import '../src/i18n'
import { AllowanceDetailScreen } from '../src/screens/AllowanceDetailScreen'
import { UnderLock } from '../src/components/UnderLock'
import { SparkConnectSuperseded, sparkListGranted, sparkRevokeAllowance } from '../src/wallet/spark'
import { readAllowanceStore } from '../src/wallet/allowanceStore'
import { viewToParam } from '../src/wallet/allowanceFormat'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { AllowanceIdentityMismatch, AllowanceNotReady, WalletNotActive } from '../src/wallet/errors'
import type { AllowanceView, RevokeAnswer } from '../src/wallet/allowance'
import { pressText, settle, texts, viewOf } from './support/allowanceScreens'

// T5's cancel. "Cancelled" shows only once a list read started after the revoke resolved says Revoked
// (I2); a revoke that failed or never answered never shows as done (I7), and is offered again; an exit
// alive never holds the cancel (I5); the cancel sheet closes when the lock lands.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkRevokeAllowance: jest.fn(),
  sparkListGranted: jest.fn(),
}))
jest.mock('../src/wallet/walletRegistry', () => ({ getActiveWalletId: jest.fn(async () => 'wallet-a') }))
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
const mockRoute: { params: { view: unknown } } = { params: { view: null } }
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => mockRoute,
    useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => callback(), [callback]),
  }
})

const revoke = jest.mocked(sparkRevokeAllowance)
const list = jest.mocked(sparkListGranted)

const tupleError = (tag: string, sentence: string) => ({ tag, inner: [sentence], message: sentence })

const DONE = 'Cancelled. No new charge can start.'
const NOT_CONFIRMED = "The network hasn't confirmed the cancellation yet. Try cancelling again."
const FAILED = "Not cancelled. The network didn't answer, try again."
const WAITING = 'Cancelling. Waiting for the network to confirm.'
const CANCEL = 'Cancel authorization'

let listed: AllowanceView['status'] = 'active'
// A state update outside act means the test read the screen before the update it asserts on had landed.
let outsideAct: string[] = []

beforeEach(() => {
  outsideAct = []
  const report = console.error
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('not wrapped in act')) {
      outsideAct.push(String(args[0]))
      return
    }
    report(...args)
  })
  jest.useFakeTimers()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  mockRoute.params = { view: viewToParam(viewOf()) }
  listed = 'active'
  jest.mocked(exitHoldOnSigner).mockResolvedValue('none')
  revoke.mockReset()
  list.mockReset()
  list.mockImplementation(async () => ({ allowances: [viewOf({ status: listed })], complete: true }))
})

afterEach(() => {
  jest.useRealTimers()
  jest.mocked(console.error).mockRestore()
  expect(outsideAct).toEqual([])
})

function render(locked = false): ReactTestRenderer.ReactTestRenderer {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <UnderLock locked={locked}>
        <AllowanceDetailScreen />
      </UnderLock>,
    )
  })
  return tree
}

// Opens the cancel question and confirms it, past the sheet's guard against a swapped request. The
// confirm is pressed inside an async act, so the revoke's answer and the state it sets land inside it.
async function confirmCancel(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await settle()
  ReactTestRenderer.act(() => pressText(tree, CANCEL))
  await settle(600)
  await ReactTestRenderer.act(async () => pressText(tree, CANCEL, true))
}

// What the Situação row says.
function status(tree: ReactTestRenderer.ReactTestRenderer): string {
  const all = texts(tree)
  return all[all.indexOf('Status') + 1]
}

test('a list that still says Active never shows Cancelled, and ends not confirmed with cancel offered again (I2)', async () => {
  revoke.mockResolvedValue({ outcome: 'resolved' })
  const tree = render()
  await confirmCancel(tree)
  const seen: string[][] = []
  for (let i = 0; i < 31; i++) {
    await settle(1_000)
    seen.push(texts(tree))
  }
  expect(seen.some(frame => frame.includes(DONE))).toBe(false)
  expect(seen.some(frame => frame.includes(WAITING))).toBe(true)
  expect(list).toHaveBeenCalledTimes(4)
  const last = texts(tree)
  expect(last).toContain(NOT_CONFIRMED)
  expect(last).toContain(CANCEL)
  expect(status(tree)).toBe('Active')
})

test('Cancelled shows once a list read after the resolve says Revoked', async () => {
  revoke.mockImplementation(async () => {
    listed = 'revoked'
    return { outcome: 'resolved' }
  })
  const tree = render()
  await confirmCancel(tree)
  await settle(500)
  expect(texts(tree)).not.toContain(DONE)
  expect(status(tree)).toBe('Cancelling')
  await settle(1_000)
  expect(texts(tree)).toContain(DONE)
  expect(status(tree)).toBe('Cancelled')
  expect(texts(tree)).not.toContain(CANCEL)
  expect(list).toHaveBeenCalledTimes(1)
})

// R-I3. The re-reads after a resolved revoke share one 30 s window that starts at the resolve: whatever the
// list read does, the screen reaches a final state by then, Cancelled only from a read that says Revoked.
describe('after a resolved revoke the screen settles within 30 s, whatever the list read does (R-I3)', () => {
  let resolvedAt = 0

  beforeEach(() => {
    revoke.mockImplementation(async () => {
      resolvedAt = Date.now()
      return { outcome: 'resolved' }
    })
  })

  // Runs the clock to the end of the window that started at the resolve.
  async function toWindowEnd(): Promise<void> {
    await settle()
    await settle(resolvedAt + 30_000 - Date.now())
  }

  function expectNotConfirmed(tree: ReactTestRenderer.ReactTestRenderer): void {
    const shown = texts(tree)
    expect(shown).toContain(NOT_CONFIRMED)
    expect(shown).not.toContain(WAITING)
    expect(shown).not.toContain(DONE)
    expect(shown).toContain(CANCEL)
    expect(status(tree)).toBe('Active')
  }

  test('a read that never answers', async () => {
    list.mockImplementation(() => new Promise(() => {}))
    const tree = render()
    await confirmCancel(tree)
    await toWindowEnd()
    expectNotConfirmed(tree)
  })

  test('reads that answer Active slowly share the window rather than each taking their own', async () => {
    list.mockImplementation(
      () =>
        new Promise(resolve =>
          setTimeout(() => resolve({ allowances: [viewOf({ status: 'active' })], complete: true }), 12_000),
        ),
    )
    const tree = render()
    await confirmCancel(tree)
    await toWindowEnd()
    expectNotConfirmed(tree)
  })

  test.each([
    ['discarded for a wallet change', () => new WalletNotActive('wallet-a')],
    ['discarded for a closed instance', () => new SparkConnectSuperseded()],
    ['failed', () => new Error('boom')],
  ])('a read %s counts as not confirmed', async (_name, cause) => {
    list.mockImplementation(async () => {
      throw cause()
    })
    const tree = render()
    await confirmCancel(tree)
    await toWindowEnd()
    expectNotConfirmed(tree)
  })

  test('an answer that comes after the window changes nothing', async () => {
    list.mockImplementation(
      () =>
        new Promise(resolve =>
          setTimeout(() => resolve({ allowances: [viewOf({ status: 'revoked' })], complete: true }), 40_000),
        ),
    )
    const tree = render()
    await confirmCancel(tree)
    await toWindowEnd()
    await settle(20_000)
    expectNotConfirmed(tree)
  })
})

test('a revoke with no answer is not confirmed, reads no list, and offers cancel again', async () => {
  revoke.mockResolvedValue({ outcome: 'unanswered' })
  listed = 'revoked'
  const tree = render()
  await confirmCancel(tree)
  await settle(31_000)
  const shown = texts(tree)
  expect(shown).toContain(NOT_CONFIRMED)
  expect(shown).not.toContain(DONE)
  expect(status(tree)).toBe('Active')
  expect(shown).toContain(CANCEL)
  expect(list).not.toHaveBeenCalled()
})

test.each([
  ['a network error', tupleError('NetworkError', 'connection reset')],
  ['a Spark refusal', tupleError('SparkError', 'request too large')],
])('%s shows Not cancelled and keeps the row active (I7)', async (_name, cause) => {
  revoke.mockResolvedValue({ outcome: 'rejected', cause } as RevokeAnswer)
  const tree = render()
  await confirmCancel(tree)
  await settle(31_000)
  const shown = texts(tree)
  expect(shown).toContain(FAILED)
  expect(shown).not.toContain(DONE)
  expect(status(tree)).toBe('Active')
  expect(shown).toContain(CANCEL)
})

// R-I1. Account 2 opens through the gates before a revoke, so a cancel before the main account's first
// sync is refused as not ready; the general words for that say nothing was authorized, false of a cancel.
test.each([
  ['the main account not synced yet', new AllowanceNotReady('mainNotSynced')],
  ['account 2 busy', new AllowanceNotReady('busy')],
  ['an identity that does not match', new AllowanceIdentityMismatch()],
])('a refusal for %s shows Not cancelled, never that nothing was authorized (R-I1)', async (_name, cause) => {
  revoke.mockResolvedValue({ outcome: 'rejected', cause })
  const tree = render()
  await confirmCancel(tree)
  await settle()
  const shown = texts(tree)
  expect(shown).toContain(FAILED)
  expect(shown.join(' ')).not.toContain('Nothing was authorized')
  expect(status(tree)).toBe('Active')
  expect(shown).toContain(CANCEL)
})

test('a clock refusal takes the clock words', async () => {
  revoke.mockResolvedValue({ outcome: 'rejected', cause: tupleError('SparkError', 'Stale revoke request') })
  const tree = render()
  await confirmCancel(tree)
  await settle()
  expect(texts(tree).join(' ')).toContain("created while your phone's clock was ahead")
})

test('an exit alive still sends the revoke (I5)', async () => {
  jest.mocked(exitHoldOnSigner).mockResolvedValue('exit')
  revoke.mockResolvedValue({ outcome: 'resolved' })
  const tree = render()
  await confirmCancel(tree)
  await settle()
  expect(revoke).toHaveBeenCalledWith('wallet-a', 'allowance-1')
})

test('one revoke in flight: the cancel is not offered while it runs', async () => {
  let answer!: (value: RevokeAnswer) => void
  revoke.mockImplementation(() => new Promise(resolve => (answer = resolve)))
  const tree = render()
  await confirmCancel(tree)
  await settle(100)
  expect(texts(tree)).not.toContain(CANCEL)
  expect(status(tree)).toBe('Cancelling')
  expect(revoke).toHaveBeenCalledTimes(1)
  await ReactTestRenderer.act(async () => answer({ outcome: 'unanswered' }))
  expect(texts(tree)).toContain(CANCEL)
})

test('the cancel question closes when the lock lands, and stays closed after it lifts', async () => {
  const tree = render(false)
  await settle()
  ReactTestRenderer.act(() => pressText(tree, CANCEL))
  const visible = () => tree.root.findAllByType(Modal).some(modal => modal.props.visible === true)
  expect(visible()).toBe(true)
  ReactTestRenderer.act(() => {
    tree.update(
      <UnderLock locked>
        <AllowanceDetailScreen />
      </UnderLock>,
    )
  })
  await settle()
  expect(visible()).toBe(false)
  ReactTestRenderer.act(() => {
    tree.update(
      <UnderLock locked={false}>
        <AllowanceDetailScreen />
      </UnderLock>,
    )
  })
  await settle(1_000)
  expect(visible()).toBe(false)
  expect(revoke).not.toHaveBeenCalled()
})

test('a rename is kept on the device and names the screen', async () => {
  const tree = render()
  await settle()
  ReactTestRenderer.act(() => pressText(tree, 'Rename'))
  const input = tree.root.findAllByType(TextInput)[0]
  ReactTestRenderer.act(() => input.props.onChangeText('  Gym  '))
  ReactTestRenderer.act(() => pressText(tree, 'Save'))
  await settle()
  const read = await readAllowanceStore('wallet-a')
  expect(read.kind === 'present' && read.record.names.get('allowance-1')).toBe('Gym')
  expect(texts(tree)[0]).toBe('Gym')
})
