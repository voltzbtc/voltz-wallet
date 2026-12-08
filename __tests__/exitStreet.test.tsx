import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { space } from '../src/theme'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { EmergencyExitScreen } from '../src/screens/EmergencyExitScreen'
import { GradientButton } from '../src/components/GradientButton'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { forgetExitPlan, loadExitPlan } from '../src/wallet/exitPlan'
import {
  sparkCheckRecoverFunds,
  sparkConnectedWalletId,
  sparkExitDestination,
  sparkExitFeeRate,
  sparkPrepareRecoverFunds,
  sparkRecoverFunds,
  sparkStreetCheckExit,
  sparkSyncState,
} from '../src/wallet/spark'
import { approveSend, type StreetApproval } from '../src/wallet/streetGuard'
import { getBiometryKind } from '../src/wallet/biometrics'
import { STREET_NOT_MOVED, STREET_NOT_SENT } from '../src/hooks/useStreetBiometry'
import { DESTINATION, quoteOf, recoveryOf } from './support/exitFixtures'

// Street protection on the emergency exit's start (A14): while it is on every exit asks the biometric,
// startExit asks it right before the build, and a cancel says nothing was moved and offers Try again on
// the same quote. The precheck and approveSend are stood in for; startExit and the screen are real.

jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  ...jest.requireActual('../src/wallet/walletRegistry'),
  getActiveWalletId: jest.fn(async () => 'primary'),
}))
jest.mock('../src/wallet/chainRelay', () => ({
  broadcastTx: jest.fn(async () => ({ status: 'sent', host: 'mempool.space' })),
  broadcastPackage: jest.fn(async () => ({ status: 'sent', host: 'mempool.space' })),
  readFunding: jest.fn(async () => ({ status: 'read', confirmed: [], pendingSat: 0 })),
}))
jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  connectActiveSpark: jest.fn(async () => undefined),
  sparkConnectedWalletId: jest.fn(() => 'primary'),
  sparkSyncState: jest.fn(() => 'stale'),
  sparkExitDestination: jest.fn(),
  sparkExitFeeRate: jest.fn(async () => 10n),
  sparkPrepareRecoverFunds: jest.fn(),
  sparkRecoverFunds: jest.fn(),
  sparkCheckRecoverFunds: jest.fn(),
  sparkStopSpendsOnItsOwn: jest.fn(async () => true),
  sparkStreetCheckExit: jest.fn(),
}))
jest.mock('../src/wallet/streetGuard', () => ({
  ...jest.requireActual('../src/wallet/streetGuard'),
  approveSend: jest.fn(),
}))
jest.mock('../src/wallet/biometrics', () => ({
  ...jest.requireActual('../src/wallet/biometrics'),
  getBiometryKind: jest.fn(async () => 'face'),
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: { selection: 'recoverable' } }),
    useFocusEffect: (effect: () => void | (() => void)) => react.useEffect(effect, [effect]),
    usePreventRemove: () => undefined,
  }
})

const KEY = 'exit|key'
const APPROVAL: StreetApproval = Object.freeze({ street: 'approval' as const })
const t = (key: string): string => i18n.t(`emergencyExit.${key}`)
const recover = jest.mocked(sparkRecoverFunds)

let tree: ReactTestRenderer.ReactTestRenderer | null = null

const flush = async (): Promise<void> => {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>(resolve => setImmediate(resolve))
    await new Promise<void>(resolve => setImmediate(resolve))
  })
}

function shown(root: ReactTestRenderer.ReactTestRenderer): string[] {
  const flat = (children: unknown): string[] =>
    Array.isArray(children) ? children.flatMap(flat) : typeof children === 'string' ? [children] : []
  return root.root.findAllByType(Text).flatMap(node => flat(node.props.children))
}

const button = (root: ReactTestRenderer.ReactTestRenderer, label: string) =>
  root.root.findAllByType(GradientButton).find(node => node.props.label === label)

async function tap(root: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(root, label)
  if (!target) {
    throw new Error(`no button: ${label}\n${shown(root).join(' ')}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await flush()
  await flush()
}

async function toReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<EmergencyExitScreen />)
  })
  await flush()
  await flush()
  const root = tree as ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    root.root.findByType(TextInput).props.onChangeText(DESTINATION)
  })
  await tap(root, t('continue'))
  expect(button(root, t('start'))).toBeDefined()
  return root
}

beforeEach(async () => {
  __setEmergencyExitLiveForTests(true)
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(getBiometryKind).mockResolvedValue('face')
  jest.mocked(sparkSyncState).mockReturnValue('stale')
  jest.mocked(sparkConnectedWalletId).mockReturnValue('primary')
  jest.mocked(sparkExitFeeRate).mockResolvedValue(10n)
  jest.mocked(sparkExitDestination).mockResolvedValue({ status: 'ok', address: DESTINATION })
  jest
    .mocked(sparkPrepareRecoverFunds)
    .mockResolvedValue(quoteOf({ funding: undefined, cpfpFeeSats: 0n, fanoutFeeSats: 0n, totalFeeSats: 3_000n }))
  jest.mocked(sparkCheckRecoverFunds).mockImplementation(async recovery => ({ recovery, verdict: 'valid' }))
  jest.mocked(sparkStreetCheckExit).mockResolvedValue({ ask: true, reason: 'everything', key: KEY })
  jest.mocked(approveSend).mockResolvedValue(APPROVAL)
  recover.mockResolvedValue(recoveryOf({ fundingInputs: [] }))
  await forgetExitPlan('primary')
})

afterEach(() => {
  __setEmergencyExitLiveForTests(null)
  ReactTestRenderer.act(() => {
    tree?.unmount()
  })
  tree = null
})

test('Start asks the biometric for the exit and builds with that approval (I1)', async () => {
  const root = await toReview()
  await tap(root, t('start'))

  expect(approveSend).toHaveBeenCalledWith(KEY, {
    title: i18n.t('street.promptExit'),
    cancel: i18n.t('common.cancel'),
  })
  expect(recover).toHaveBeenCalledTimes(1)
  expect(recover.mock.calls[0][2]).toEqual({ approval: APPROVAL })
  expect(jest.mocked(approveSend).mock.invocationCallOrder[0]).toBeLessThan(recover.mock.invocationCallOrder[0])
})

test('a cancelled biometric builds nothing, writes no plan, and offers Try again (A14, I6)', async () => {
  jest.mocked(approveSend).mockResolvedValueOnce(null)
  const root = await toReview()
  await tap(root, t('start'))

  expect(recover).not.toHaveBeenCalled()
  expect(await loadExitPlan('primary')).toBeNull()
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(shown(root)).toContain(i18n.t(STREET_NOT_MOVED.face))
  expect(shown(root)).not.toContain(i18n.t(STREET_NOT_SENT.face))
  const retry = button(root, i18n.t('common.retry'))
  expect(retry?.props.icon).toBeTruthy()
  expect(button(root, t('start'))).toBeUndefined()

  // The box sits md above the button, the footer's rowGap included (frame A14).
  const box = root.root.find(n => n.props.accessibilityRole === 'alert' && n.type === View)
  let footer = box.parent
  while (footer && !(footer.type === View && StyleSheet.flatten(footer.props.style)?.rowGap !== undefined)) {
    footer = footer.parent
  }
  const gap =
    Number(StyleSheet.flatten(box.props.style).marginBottom ?? 0) +
    Number(StyleSheet.flatten(footer?.props.style).rowGap ?? 0)
  expect(gap).toBe(space.md)

  await tap(root, i18n.t('common.retry'))
  expect(approveSend).toHaveBeenCalledTimes(2)
  expect(recover).toHaveBeenCalledTimes(1)
  expect(recover.mock.calls[0][2]).toEqual({ approval: APPROVAL })
  expect(shown(root)).not.toContain(i18n.t(STREET_NOT_MOVED.face))
  expect(shown(root)).toContain(t('trackTitle'))
})

test('a build that fails for another reason never says nothing was moved', async () => {
  recover.mockRejectedValue(new Error('boom'))
  const root = await toReview()
  await tap(root, t('start'))
  expect(shown(root)).toContain(t('startFailedNoFee'))
  expect(shown(root)).not.toContain(i18n.t(STREET_NOT_MOVED.face))
  expect(button(root, i18n.t('common.retry'))).toBeUndefined()
})

test('with the protection off nothing is asked', async () => {
  jest.mocked(sparkStreetCheckExit).mockResolvedValue({ ask: false })
  const root = await toReview()
  await tap(root, t('start'))
  expect(approveSend).not.toHaveBeenCalled()
  expect(recover).toHaveBeenCalledTimes(1)
  expect(recover.mock.calls[0][2]).toEqual({ approval: undefined })
})
