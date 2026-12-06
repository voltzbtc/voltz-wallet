import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text, TextInput } from 'react-native'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { RefundDepositScreen } from '../src/screens/RefundDepositScreen'
import { GradientButton } from '../src/components/GradientButton'
import { StreetCheckNeeded } from '../src/wallet/errors'
import {
  sparkListUnclaimedDeposits,
  sparkRecommendedFees,
  sparkRefundAddress,
  sparkRefundDeposit,
  sparkStreetCheckRefund,
  type SparkDeposit,
  type StreetPrecheck,
} from '../src/wallet/spark'
import { approveSend, type StreetApproval } from '../src/wallet/streetGuard'
import { getBiometryKind } from '../src/wallet/biometrics'
import { REFUND_VBYTES, refusedRefundFee } from '../src/wallet/refund'
import { STREET_CAPTION, STREET_NOT_SENT } from '../src/hooks/useStreetBiometry'

// Street protection on the refund of a deposit nobody claimed. No design frame exists for this screen,
// so it follows Send's: the line over the limit, the biometric asked at the press, and the refusal that
// says nothing left, with Try again on the same refund. The precheck and approveSend are stood in for,
// since spark.ts and streetGuard.ts hold their own tests.

jest.mock('../src/wallet/spark', () => ({
  SYNC_WAIT_MS: 12_000,
  sparkListUnclaimedDeposits: jest.fn(),
  sparkRecommendedFees: jest.fn(),
  sparkRefundAddress: jest.fn(),
  sparkRefundDeposit: jest.fn(),
  sparkClaimDeposit: jest.fn(),
  sparkStreetCheckRefund: jest.fn(),
}))
jest.mock('../src/wallet/streetGuard', () => ({
  approveSend: jest.fn(),
}))
jest.mock('../src/wallet/biometrics', () => ({
  ...jest.requireActual('../src/wallet/biometrics'),
  getBiometryKind: jest.fn(async () => 'face'),
}))
jest.mock('../src/wallet/settings', () => ({
  ...jest.requireActual('../src/wallet/settings'),
  loadTxExplorers: jest.fn(async () => ({ selected: 'mempool', custom: [] })),
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate }),
  useRoute: () => ({ params: { txid: 'tx', vout: 1 } }),
  usePreventRemove: () => undefined,
}))

const stuck: SparkDeposit = {
  txid: 'tx',
  vout: 1,
  amountSat: 500_000,
  claimable: false,
  stage: 'stuck',
  refundable: true,
}
const rates = { fast: 10, medium: 5, slow: 1 }
const FEE = rates.medium * REFUND_VBYTES
const KEY = `refund|tx:1|bc1qdest|${FEE}|sats:500000`
const ASKS: StreetPrecheck = { ask: true, reason: 'over', key: KEY }
const APPROVAL: StreetApproval = Object.freeze({ street: 'approval' as const })

let tree: ReactTestRenderer.ReactTestRenderer | null = null

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  })
}

function shown(root: ReactTestRenderer.ReactTestRenderer): string[] {
  return root.root
    .findAllByType(Text)
    .flatMap(node => (Array.isArray(node.props.children) ? node.props.children : [node.props.children]))
    .filter((child): child is string => typeof child === 'string')
}

const button = (root: ReactTestRenderer.ReactTestRenderer, label: string) =>
  root.root.findAllByType(GradientButton).find(node => node.props.label === label)

async function press(root: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(root, label)
  if (!target) {
    throw new Error(`no button: ${label}\n${shown(root).join(' ')}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await flush()
}

async function toReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<RefundDepositScreen />)
  })
  await flush()
  const root = tree as ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    root.root.findByType(TextInput).props.onChangeText('bc1qdest')
  })
  await press(root, i18n.t('deposits.refundContinue'))
  await flush()
  expect(button(root, i18n.t('send.confirm'))).toBeDefined()
  return root
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(getBiometryKind).mockResolvedValue('face')
  jest.mocked(sparkListUnclaimedDeposits).mockResolvedValue([stuck])
  jest.mocked(sparkRecommendedFees).mockResolvedValue(rates)
  jest.mocked(sparkRefundAddress).mockImplementation(async input => input.trim())
  jest.mocked(sparkRefundDeposit).mockResolvedValue('refundtx')
  jest.mocked(sparkStreetCheckRefund).mockResolvedValue(ASKS)
  jest.mocked(approveSend).mockResolvedValue(APPROVAL)
})

afterEach(() => {
  ReactTestRenderer.act(() => {
    tree?.unmount()
  })
  tree = null
})

test('over the limit the review says why the biometric is asked, and Confirm carries its mark', async () => {
  const root = await toReview()
  expect(shown(root)).toContain(i18n.t(STREET_CAPTION.face))
  expect(button(root, i18n.t('send.confirm'))?.props.icon).toBeTruthy()
  expect(sparkStreetCheckRefund).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE)
})

test('Confirm asks the biometric and refunds with that approval (I1)', async () => {
  const root = await toReview()
  await press(root, i18n.t('send.confirm'))

  expect(approveSend).toHaveBeenCalledWith(KEY, {
    title: i18n.t('street.promptSend'),
    cancel: i18n.t('common.cancel'),
  })
  expect(sparkRefundDeposit).toHaveBeenCalledTimes(1)
  expect(sparkRefundDeposit).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE, { approval: APPROVAL })
})

test('a cancelled biometric refunds nothing, records no fee, and offers Try again (I6)', async () => {
  jest.mocked(approveSend).mockResolvedValueOnce(null)
  const root = await toReview()
  await press(root, i18n.t('send.confirm'))

  expect(sparkRefundDeposit).not.toHaveBeenCalled()
  expect(mockNavigate).not.toHaveBeenCalled()
  expect(await refusedRefundFee('tx', 1)).toBeNull()
  expect(shown(root)).toContain(i18n.t(STREET_NOT_SENT.face))
  expect(shown(root)).not.toContain(i18n.t(STREET_CAPTION.face))
  expect(button(root, i18n.t('common.retry'))?.props.icon).toBeTruthy()

  await press(root, i18n.t('common.retry'))
  expect(approveSend).toHaveBeenCalledTimes(2)
  expect(sparkRefundDeposit).toHaveBeenCalledTimes(1)
  expect(sparkRefundDeposit).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE, { approval: APPROVAL })
})

test('a refund the gate turns away shows the refusal without reading the list again', async () => {
  jest.mocked(sparkRefundDeposit).mockRejectedValueOnce(new StreetCheckNeeded('over'))
  const root = await toReview()
  const reads = jest.mocked(sparkListUnclaimedDeposits).mock.calls.length
  await press(root, i18n.t('send.confirm'))

  expect(shown(root)).toContain(i18n.t(STREET_NOT_SENT.face))
  // One read before the refund, as every confirm makes, and none after the refusal.
  expect(jest.mocked(sparkListUnclaimedDeposits).mock.calls.length).toBe(reads + 1)
  await press(root, i18n.t('common.retry'))
  expect(sparkRefundDeposit).toHaveBeenCalledTimes(2)
})

test('any other failure never says nothing was sent', async () => {
  jest.mocked(sparkRefundDeposit).mockRejectedValueOnce(new Error('broadcast refused'))
  const root = await toReview()
  await press(root, i18n.t('send.confirm'))
  expect(shown(root)).not.toContain(i18n.t(STREET_NOT_SENT.face))
})

test('under the limit nothing is asked and no line shows', async () => {
  jest.mocked(sparkStreetCheckRefund).mockResolvedValue({ ask: false })
  const root = await toReview()
  expect(shown(root)).not.toContain(i18n.t(STREET_CAPTION.face))
  await press(root, i18n.t('send.confirm'))
  expect(approveSend).not.toHaveBeenCalled()
  expect(sparkRefundDeposit).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE)
})

test('a precheck that fails shows no line and leaves the decision to the gate (I2)', async () => {
  jest.mocked(sparkStreetCheckRefund).mockRejectedValue(new Error('rates unreadable'))
  jest.mocked(sparkRefundDeposit).mockRejectedValueOnce(new StreetCheckNeeded('unknown'))
  const root = await toReview()
  expect(shown(root)).not.toContain(i18n.t(STREET_CAPTION.face))
  await press(root, i18n.t('send.confirm'))
  expect(approveSend).not.toHaveBeenCalled()
  expect(sparkRefundDeposit).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE)
  expect(shown(root)).toContain(i18n.t(STREET_NOT_SENT.face))
})

test('a precheck still in flight shows no line, and the press runs its own', async () => {
  jest.mocked(sparkStreetCheckRefund).mockReturnValueOnce(new Promise(() => undefined))
  const root = await toReview()
  expect(shown(root)).not.toContain(i18n.t(STREET_CAPTION.face))
  await press(root, i18n.t('send.confirm'))
  expect(sparkRefundDeposit).toHaveBeenCalledWith('tx', 1, 'bc1qdest', FEE, { approval: APPROVAL })
})
