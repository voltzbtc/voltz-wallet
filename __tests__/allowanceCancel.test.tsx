import React from 'react'
import { I18nManager, Modal, TextInput } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import { GradientButton } from '../src/components/GradientButton'
import RNFS from 'react-native-fs'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { AllowanceDetailScreen } from '../src/screens/AllowanceDetailScreen'
import { ChunkedAddress } from '../src/components/ChunkedAddress'
import { ScreenTitle } from '../src/components/ScreenTitle'
import { UnderLock } from '../src/components/UnderLock'
import { SparkConnectSuperseded, sparkListGranted, sparkRevokeAllowance } from '../src/wallet/spark'
import { noteGrantedList, readAllowanceStore, setAllowanceName } from '../src/wallet/allowanceStore'
import { usdbFigure, viewToParam } from '../src/wallet/allowanceFormat'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import { AllowanceIdentityMismatch, AllowanceNotReady, WalletNotActive } from '../src/wallet/errors'
import { shortAddress, type AllowanceView, type RevokeAnswer } from '../src/wallet/allowance'
import { pressText, settle, SPENDER, texts, USDB, viewOf } from './support/allowanceScreens'
import { getActiveWalletId } from '../src/wallet/walletRegistry'
import { formatDate } from '../src/wallet/history'
import { deviceDateTimePrefs } from '../src/wallet/deviceLocale'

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
const mockRoute: { params: { view: unknown; readAt?: number } } = { params: { view: null } }
// Leaves the screen and focuses it again, as the navigator does when the person comes back to it.
let mockRefocus: () => void = () => {}
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => mockRoute,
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

const revoke = jest.mocked(sparkRevokeAllowance)
const list = jest.mocked(sparkListGranted)

const tupleError = (tag: string, sentence: string) => ({ tag, inner: [sentence], message: sentence })

const DONE = 'Cancelled. No new charge can start.'
const NOT_CONFIRMED = "The network hasn't confirmed the cancellation yet. Try cancelling again."
const FAILED = "Not cancelled. The network didn't answer, try again."
const WAITING = 'Cancelling. Waiting for the network to confirm.'
const CANCEL = 'Cancel authorization'
const CHANGE_LIMITS = 'To change the limits, cancel this one and create another.'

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
// The list reads counted from here on are the cancel's, not the one T5 makes as it gains focus.
async function confirmCancel(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await settle()
  list.mockClear()
  ReactTestRenderer.act(() => pressText(tree, CANCEL))
  await settle(600)
  await ReactTestRenderer.act(async () => pressText(tree, CANCEL, true))
}

// A figure as texts() reads it, with its no-break spaces made plain.
const figure = (units: bigint) => usdbFigure(units).replace(/[\u00a0\u202f]/g, ' ')
// The review's no-interval line as T5 draws it for the default view, named by its payee's short address. It
// names what is left, 21 less the 2.1 already spent, and the most one charge can take now.
const NO_INTERVAL = i18n.t('allowance.review.noInterval', {
  name: shortAddress(SPENDER),
  total: figure(USDB(18.9)),
  per: figure(USDB(2.1)),
})
const noIntervalShown = (tree: ReactTestRenderer.ReactTestRenderer) =>
  texts(tree).some(text => text.startsWith('Charges have no interval.'))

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
  // While the cancel waits on the network the row says Cancelling, so the line that the total can go stays out.
  expect(seen.filter(frame => frame.includes(WAITING)).some(frame => frame.includes(NO_INTERVAL))).toBe(false)
  expect(list).toHaveBeenCalledTimes(4)
  const last = texts(tree)
  expect(last).toContain(NOT_CONFIRMED)
  expect(last).toContain(CANCEL)
  expect(status(tree)).toBe('Active')
  // Still active by the last read, so the line comes back (Figma C4b).
  expect(last).toContain(NO_INTERVAL)
})

test('Cancelled shows once a list read after the resolve says Revoked', async () => {
  revoke.mockImplementation(async () => {
    listed = 'revoked'
    return { outcome: 'resolved' }
  })
  const tree = render()
  await settle()
  expect(texts(tree)).toContain(NO_INTERVAL)
  await confirmCancel(tree)
  await settle(500)
  expect(texts(tree)).not.toContain(DONE)
  expect(status(tree)).toBe('Cancelling')
  expect(noIntervalShown(tree)).toBe(false)
  await settle(1_000)
  expect(texts(tree)).toContain(DONE)
  expect(status(tree)).toBe('Cancelled')
  expect(texts(tree)).not.toContain(CANCEL)
  expect(noIntervalShown(tree)).toBe(false)
  expect(list).toHaveBeenCalledTimes(1)
})

// The network can still list it as active for a while after a read said Revoked, and the cancel stays done.
test('a later read that still says Active brings back neither the Active status, the no-interval line nor the cancel', async () => {
  revoke.mockImplementation(async () => {
    listed = 'revoked'
    return { outcome: 'resolved' }
  })
  const tree = render()
  await confirmCancel(tree)
  await settle(1_500)
  expect(texts(tree)).toContain(DONE)
  list.mockReset().mockResolvedValue({ allowances: [viewOf({ status: 'active', spentAmount: USDB(5) })], complete: true })
  ReactTestRenderer.act(() => mockRefocus())
  await settle(1_000)
  const shown = texts(tree)
  // The figure only that read gives, so what follows is drawn over a view that says active.
  expect(shown).toContain(i18n.t('allowance.detail.usedOf', { used: '5.00', total: figure(USDB(21)) }))
  expect(shown).toContain(DONE)
  expect(status(tree)).toBe('Cancelled')
  expect(noIntervalShown(tree)).toBe(false)
  expect(shown).not.toContain(CANCEL)
  expect(shown).not.toContain(CHANGE_LIMITS)
})

// The line asks for a cancel, so it shows only where the cancel is offered.
describe('the line on changing the limits goes with the cancel', () => {
  test('both show on an active authorization', async () => {
    const tree = render()
    await settle()
    expect(texts(tree)).toEqual(expect.arrayContaining([CHANGE_LIMITS, CANCEL]))
  })

  test.each(['revoked', 'expired'] as const)('neither shows on one that is %s', async found => {
    mockRoute.params = { view: viewToParam(viewOf({ status: found })) }
    listed = found
    const tree = render()
    await settle()
    const shown = texts(tree)
    expect(shown).toContain('Rename')
    expect(shown).not.toContain(CHANGE_LIMITS)
    expect(shown).not.toContain(CANCEL)
  })
})

test('a focus read that started before the cancel and answers after it never puts Active back over Revoked', async () => {
  let answerFocus: (list: { allowances: AllowanceView[]; complete: boolean }) => void = () => {}
  list.mockImplementationOnce(() => new Promise(resolve => (answerFocus = resolve)))
  revoke.mockImplementation(async () => {
    listed = 'revoked'
    return { outcome: 'resolved' }
  })
  const tree = render()
  await confirmCancel(tree)
  await settle(1_500)
  expect(status(tree)).toBe('Cancelled')
  await ReactTestRenderer.act(async () => answerFocus({ allowances: [viewOf({ status: 'active' })], complete: true }))
  await settle()
  expect(status(tree)).toBe('Cancelled')
  expect(texts(tree)).toContain(DONE)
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
  // Any list read after the revoke would say Revoked.
  revoke.mockImplementation(async () => {
    listed = 'revoked'
    return { outcome: 'unanswered' }
  })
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

// F3 r1 item 91: T5 opens with the view T2 showed, which can be its stored list, so it reads the list
// again as it gains focus and says when the figures it keeps are not current.
describe('the figures as T5 gains focus', () => {
  const READ_AT = Date.UTC(2026, 10, 3, 12)
  const notUpdated = () =>
    `Not updated. Read ${formatDate(READ_AT / 1000, deviceDateTimePrefs())}.`
  const usedOf = (used: string) => `${used} of 21.00 USDB`

  test('T5 dates the allowance and shows its payee on an unlabelled row of its own (Figma C4b)', async () => {
    const CREATED = 1_764_000_000n
    const t = (key: string) => i18n.t(key)
    mockRoute.params = { view: viewToParam(viewOf({ createdAt: CREATED })), readAt: READ_AT }
    // Navigation params are serialized, and a bigint is not.
    expect(JSON.parse(JSON.stringify(mockRoute.params.view)).createdAt).toBe(CREATED.toString())
    // The focus read stays out, so what shows is what the opening screen handed over.
    list.mockImplementation(() => new Promise(() => {}))
    const tree = render()
    await settle()
    const shown = texts(tree)
    const created = shown.indexOf(t('allowance.detail.created'))
    expect(created).toBeGreaterThan(shown.indexOf(t('allowance.form.until')))
    expect(created).toBeLessThan(shown.indexOf(t('allowance.detail.status')))
    expect(shown[created + 1]).toBe(formatDate(Number(CREATED), deviceDateTimePrefs()).replace(/[\u00a0\u202f]/g, ' '))
    expect(shown).not.toContain(t('allowance.review.who'))
    expect(tree.root.findByType(ChunkedAddress).props).toMatchObject({ value: SPENDER, chunked: false })
    // T2's read said active, so the review's line repeats under the figures.
    expect(shown).toContain(NO_INTERVAL)
  })

  test('a view read back from disk says when it was created, with the list read failing and the figures marked', async () => {
    const CREATED = 1_764_000_000n
    await noteGrantedList('wallet-a', { allowances: [viewOf({ createdAt: CREATED })], complete: true }, READ_AT)
    const read = await readAllowanceStore('wallet-a')
    const kept = read.kind === 'present' ? read.record.granted : null
    expect(kept?.allowances).toHaveLength(1)
    mockRoute.params = { view: viewToParam(kept!.allowances[0]), readAt: kept!.readAt }
    list.mockRejectedValue(tupleError('NetworkError', 'connection reset'))
    const tree = render()
    await settle()
    const shown = texts(tree)
    const created = shown.indexOf(i18n.t('allowance.detail.created'))
    expect(created).toBeGreaterThan(-1)
    expect(shown[created + 1]).toBe(formatDate(Number(CREATED), deviceDateTimePrefs()).replace(/[\u00a0\u202f]/g, ' '))
    expect(shown).toContain(notUpdated())
  })

  test('a view kept on disk before its creation time was kept gains the created row from the first list read', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    const t = (key: string) => i18n.t(key)
    let answer: (value: { allowances: AllowanceView[]; complete: boolean }) => void = () => {}
    list.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    const tree = render()
    await settle()
    expect(texts(tree)).not.toContain(t('allowance.detail.created'))
    await ReactTestRenderer.act(async () => answer({ allowances: [viewOf({ createdAt: 1_764_000_000n })], complete: true }))
    await settle()
    expect(texts(tree)).toContain(t('allowance.detail.created'))
  })

  test('a reread shows what the list says now, and nothing about being stale', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    list.mockResolvedValue({ allowances: [viewOf({ spentAmount: USDB(5) })], complete: true })
    const tree = render()
    await settle()
    expect(list).toHaveBeenCalledWith('wallet-a')
    expect(texts(tree)).toContain(usedOf('5.00'))
    expect(texts(tree)).not.toContain(notUpdated())
  })

  test('a reread that fails keeps the figures it opened with, dated when their list was read', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    list.mockRejectedValue(tupleError('NetworkError', 'connection reset'))
    const tree = render()
    await settle()
    expect(texts(tree)).toContain(usedOf('2.10'))
    expect(texts(tree)).toContain(notUpdated())
  })

  test('a reread with no answer in the wait marks the figures the same', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    list.mockImplementation(() => new Promise(() => {}))
    const tree = render()
    await settle(29_000)
    expect(texts(tree)).not.toContain(notUpdated())
    await settle(1_500)
    expect(texts(tree)).toContain(notUpdated())
  })

  test('a list that no longer carries it marks the figures, and a view no list read says it was not read', async () => {
    mockRoute.params = { view: viewToParam(viewOf()) }
    list.mockResolvedValue({ allowances: [], complete: true })
    const tree = render()
    await settle()
    expect(texts(tree)).toContain("Couldn't read your authorizations right now.")
  })

  test('a read discarded for a wallet change changes nothing', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    list.mockRejectedValue(new SparkConnectSuperseded())
    const tree = render()
    await settle()
    expect(texts(tree)).toContain(usedOf('2.10'))
    expect(texts(tree)).not.toContain(notUpdated())
  })

  test('the cancel’s own read updates the figures and clears the mark', async () => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: READ_AT }
    list.mockRejectedValueOnce(tupleError('NetworkError', 'connection reset'))
    list.mockImplementation(async () => ({ allowances: [viewOf({ spentAmount: USDB(7) })], complete: true }))
    revoke.mockResolvedValue({ outcome: 'resolved' })
    const tree = render()
    await settle()
    expect(texts(tree)).toContain(notUpdated())
    await confirmCancel(tree)
    await settle(1_500)
    expect(texts(tree)).toContain(usedOf('7.00'))
    expect(texts(tree)).not.toContain(notUpdated())
  })
})

// The spec's T5 repeats T4's no-interval line while the authorization is active, and only on a list read
// that says so (I2 of the device round).
describe("the review's no-interval line on T5", () => {
  test('a view no list read shows no line, and the first read that says active brings it', async () => {
    let answer: (list: { allowances: AllowanceView[]; complete: boolean }) => void = () => {}
    list.mockImplementation(() => new Promise(resolve => (answer = resolve)))
    const tree = render()
    await settle()
    expect(status(tree)).toBe('Active')
    expect(noIntervalShown(tree)).toBe(false)
    await ReactTestRenderer.act(async () => answer({ allowances: [viewOf()], complete: true }))
    await settle()
    expect(texts(tree)).toContain(NO_INTERVAL)
  })

  test('a view no list read keeps no line once the read is given up', async () => {
    list.mockImplementation(() => new Promise(() => {}))
    const tree = render()
    await settle(31_000)
    expect(texts(tree)).toContain(i18n.t('allowance.list.failed'))
    expect(noIntervalShown(tree)).toBe(false)
  })

  test.each(['expired', 'exhausted', 'revoked'] as const)('a read that says %s takes the line away', async found => {
    mockRoute.params = { view: viewToParam(viewOf()), readAt: Date.UTC(2026, 10, 3, 12) }
    listed = found
    const tree = render()
    await settle()
    expect(status(tree)).toBe(i18n.t(`allowance.status.${found}`))
    expect(noIntervalShown(tree)).toBe(false)
  })

  test('a per-charge limit equal to the total says the whole of what is left can go in one charge', async () => {
    const whole = viewOf({ maxPerPayment: USDB(21) })
    list.mockImplementation(async () => ({ allowances: [whole], complete: true }))
    const tree = render()
    await settle()
    expect(texts(tree)).toContain(
      i18n.t('allowance.review.noIntervalOne', { name: shortAddress(SPENDER), total: figure(USDB(18.9)) }),
    )
    expect(texts(tree)).not.toContain(NO_INTERVAL)
  })

  // The line is about money that can still go, so after a charge it names what is left, never the terms
  // as created, which stay in the rows above it (I1 of round 3).
  test('after a partial spend the line names what is left, and the rows keep the terms as created', async () => {
    const spent = viewOf({ maxTotal: USDB(0.05), maxPerPayment: USDB(0.02), spentAmount: USDB(0.01) })
    mockRoute.params = { view: viewToParam(spent), readAt: Date.UTC(2026, 10, 3, 12) }
    list.mockImplementation(async () => ({ allowances: [spent], complete: true }))
    const tree = render()
    await settle()
    const shown = texts(tree)
    expect(shown).toContain(
      i18n.t('allowance.review.noInterval', {
        name: shortAddress(SPENDER),
        total: figure(USDB(0.04)),
        per: figure(USDB(0.02)),
      }),
    )
    expect(shown.some(text => text.startsWith('Charges have no interval.') && text.includes(figure(USDB(0.05))))).toBe(false)
    expect(shown).toContain(figure(USDB(0.05)))
  })

  test('what is left below the per-charge limit takes the line of one charge, with the figure left', async () => {
    const most = viewOf({ spentAmount: USDB(19.95) })
    list.mockImplementation(async () => ({ allowances: [most], complete: true }))
    const tree = render()
    await settle()
    expect(texts(tree)).toContain(
      i18n.t('allowance.review.noIntervalOne', { name: shortAddress(SPENDER), total: figure(USDB(1.05)) }),
    )
  })

  test('nothing left takes the line away while the operator still says active', async () => {
    const used = viewOf({ spentAmount: USDB(21) })
    list.mockImplementation(async () => ({ allowances: [used], complete: true }))
    const tree = render()
    await settle()
    expect(status(tree)).toBe('Active')
    expect(noIntervalShown(tree)).toBe(false)
  })
})

// F3 r1 item 109: a registry that cannot be read names no wallet, so T5 reads and writes nothing (I15).
test('a registry that does not answer reads no list, offers no cancel and saves no name', async () => {
  mockRoute.params = { view: viewToParam(viewOf()), readAt: Date.UTC(2026, 10, 3, 12) }
  jest.mocked(getActiveWalletId).mockRejectedValueOnce(new Error('registry unreadable'))
  const tree = render()
  await settle()
  expect(list).not.toHaveBeenCalled()
  expect(texts(tree)).not.toContain(CANCEL)
  expect(texts(tree).some(text => text.startsWith('Not updated.'))).toBe(true)
  expect(noIntervalShown(tree)).toBe(false)
  ReactTestRenderer.act(() => pressText(tree, 'Rename'))
  const input = tree.root.findAllByType(TextInput)[0]
  ReactTestRenderer.act(() => input.props.onChangeText('Gym'))
  ReactTestRenderer.act(() => pressText(tree, 'Save'))
  await settle()
  expect(texts(tree)).toContain("Couldn't save the name. Try again.")
  expect((await readAllowanceStore('primary')).kind).toBe('absent')
  expect((await readAllowanceStore('wallet-a')).kind).toBe('absent')
})

describe('a name in a right-to-left language', () => {
  let layout: jest.ReplaceProperty<boolean>
  beforeEach(async () => {
    await i18n.changeLanguage('he')
    layout = jest.replaceProperty(I18nManager, 'isRTL', true)
  })
  // The screen is still mounted here, so the language change lands inside act.
  afterEach(async () => {
    layout.restore()
    await ReactTestRenderer.act(async () => {
      await i18n.changeLanguage('en-US')
    })
  })

  test('the cancel question holds the address of a payee with no saved name', async () => {
    const tree = render()
    await settle()
    const held = `\u2068${shortAddress(SPENDER)}\u2069`
    expect(tree.root.findByType(ScreenTitle).props.title).toBe(held)
    ReactTestRenderer.act(() => pressText(tree, i18n.t('allowance.detail.cancel')))
    await settle(600)
    const body = i18n.t('allowance.cancel.body', { name: held })
    expect(body.split(held)).toHaveLength(2)
    expect(texts(tree)).toContain(body)
  })

  // The marks are invisible, so one that reached the field would be saved, and would stay in a paste.
  test('the rename field and the saved name carry no direction mark', async () => {
    const marks = /[\u2066-\u2069\u200e\u200f]/
    await setAllowanceName('wallet-a', 'allowance-1', '2 Irmaos')
    const tree = render()
    await settle()
    expect(tree.root.findByType(ScreenTitle).props.title).toBe('\u20682 Irmaos\u2069')
    ReactTestRenderer.act(() => pressText(tree, i18n.t('allowance.detail.rename')))
    expect(tree.root.findAllByType(TextInput)[0].props.value).toBe('2 Irmaos')
    ReactTestRenderer.act(() => pressText(tree, i18n.t('allowance.detail.save')))
    await settle()
    const read = await readAllowanceStore('wallet-a')
    const saved = read.kind === 'present' ? read.record.names.get('allowance-1') : undefined
    expect(saved).toBe('2 Irmaos')
    expect(saved).not.toMatch(marks)
  })
})

test('a rename is kept on the device and names the screen', async () => {
  const tree = render()
  await settle()
  // Unnamed, the title is the shortened address, which may break across lines; a name is words.
  expect(tree.root.findByType(ScreenTitle).props).toMatchObject({ title: shortAddress(SPENDER), identifier: true })
  ReactTestRenderer.act(() => pressText(tree, 'Rename'))
  const input = tree.root.findAllByType(TextInput)[0]
  ReactTestRenderer.act(() => input.props.onChangeText('  Gym  '))
  ReactTestRenderer.act(() => pressText(tree, 'Save'))
  await settle()
  const read = await readAllowanceStore('wallet-a')
  expect(read.kind === 'present' && read.record.names.get('allowance-1')).toBe('Gym')
  expect(texts(tree)[0]).toBe('Gym')
  expect(tree.root.findByType(ScreenTitle).props.identifier).toBe(false)
})

// Save is there only while the name differs from the one kept, compared as the store keeps it (I6).
test('the rename sheet offers Save only for a name other than the one kept, and hides it when put back', async () => {
  await setAllowanceName('wallet-a', 'allowance-1', 'Gym')
  const tree = render()
  await settle()
  ReactTestRenderer.act(() => pressText(tree, 'Rename'))
  const saveOffered = () =>
    !tree.root.findAllByType(GradientButton).find(node => node.props.label === 'Save')!.props.disabled
  expect(saveOffered()).toBe(false)
  ReactTestRenderer.act(() => tree.root.findAllByType(TextInput)[0].props.onChangeText('Gym 2'))
  expect(saveOffered()).toBe(true)
  ReactTestRenderer.act(() => tree.root.findAllByType(TextInput)[0].props.onChangeText(' Gym '))
  expect(saveOffered()).toBe(false)
  // A press that reaches it anyway keeps the sheet and writes nothing.
  const writes = jest.spyOn(RNFS, 'writeFile')
  ReactTestRenderer.act(() => pressText(tree, 'Save'))
  await settle()
  expect(writes).not.toHaveBeenCalled()
  expect(tree.root.findAllByType(TextInput)).toHaveLength(1)
})
