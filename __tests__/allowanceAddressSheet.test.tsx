import React from 'react'
import { Share } from 'react-native'
import ReactTestRenderer from 'react-test-renderer'
import Clipboard from '@react-native-clipboard/clipboard'
import QRCode from 'react-native-qrcode-svg'
// Rendering in isolation bypasses App.tsx, so i18n must be initialized or t() returns raw keys.
import i18n from '../src/i18n'
import { AllowanceAddressSheet } from '../src/components/AllowanceAddressSheet'
import { GradientButton } from '../src/components/GradientButton'
import { Skeleton } from '../src/components/Skeleton'
import { UnderLock } from '../src/components/UnderLock'
import { ALLOWANCE_SYNC_WAIT_MS, sparkChargeAddress, sparkConnectedWalletId } from '../src/wallet/spark'
import { exitHoldOnSend } from '../src/wallet/exitHold'
import { ReceiveHeldByExit } from '../src/wallet/errors'
import { OWN_ADDRESS, pressText, settle, texts } from './support/allowanceScreens'

// T10, the address payers grant allowances to. It is read for the wallet asked, hidden while an exit is
// alive or its plan unreadable (the hold read again at each tap), says so when it cannot be read or does
// not answer in time, drops an answer for a sheet closed or a wallet no longer connected, and closes
// when the lock lands.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkChargeAddress: jest.fn(),
  sparkConnectedWalletId: jest.fn(() => 'wallet-a'),
}))
jest.mock('../src/wallet/exitHold', () => ({
  ...jest.requireActual('../src/wallet/exitHold'),
  exitHoldOnSend: jest.fn(async () => 'none'),
}))

const address = jest.mocked(sparkChargeAddress)
const hold = jest.mocked(exitHoldOnSend)
const connected = jest.mocked(sparkConnectedWalletId)

const COPY = 'Copy'
const COPIED = 'Copied'
const SHARE = 'Share'
const FAILED = "Couldn't show the address right now."
const RETRY = 'Try again'
const HELD = 'The address stays hidden until the exit ends.'

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(() => {
  jest.useFakeTimers()
  address.mockReset().mockResolvedValue(OWN_ADDRESS)
  hold.mockReset().mockResolvedValue('none')
  connected.mockReset().mockReturnValue('wallet-a')
  jest.mocked(Clipboard.setString).mockClear()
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
  jest.restoreAllMocks()
  jest.useRealTimers()
})

function sheet(visible: boolean, onClose = jest.fn(), locked = false, walletId: string | null = 'wallet-a') {
  return (
    <UnderLock locked={locked}>
      <AllowanceAddressSheet walletId={walletId} visible={visible} onClose={onClose} />
    </UnderLock>
  )
}

async function open(onClose = jest.fn()): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(sheet(true, onClose))
  })
  mounted.push(tree)
  await settle()
  return tree
}

const button = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(GradientButton).find(b => b.props.label === label)

const qrs = (tree: ReactTestRenderer.ReactTestRenderer) => tree.root.findAllByType(QRCode).map(q => q.props.value)

test('reads the address of the wallet asked and shows it as a code, with Copy and Share', async () => {
  const tree = await open()
  expect(address).toHaveBeenCalledWith('wallet-a')
  expect(qrs(tree)).toEqual([OWN_ADDRESS])
  expect(texts(tree)).toEqual(
    expect.arrayContaining(['Your Spark address', 'Send this address to whoever will authorize you to charge.']),
  )
  expect(button(tree, COPY)?.props.disabled).toBe(false)
  expect(button(tree, SHARE)?.props.disabled).toBe(false)
})

test('shows a skeleton in the code\'s place while the read is out, with Copy and Share off', async () => {
  address.mockReturnValue(new Promise(() => {}))
  const tree = await open()
  expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
  expect(qrs(tree)).toEqual([])
  expect(button(tree, COPY)?.props.disabled).toBe(true)
  expect(button(tree, SHARE)?.props.disabled).toBe(true)
})

test('Copy puts the address on the clipboard and says Copied for a moment', async () => {
  const tree = await open()
  ReactTestRenderer.act(() => pressText(tree, COPY))
  await settle()
  expect(Clipboard.setString).toHaveBeenCalledWith(OWN_ADDRESS)
  expect(texts(tree)).toContain(COPIED)
  await settle(2000)
  expect(texts(tree)).toContain(COPY)
  expect(texts(tree)).not.toContain(COPIED)
})

test('Share hands the address to the share sheet', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
  const tree = await open()
  ReactTestRenderer.act(() => pressText(tree, SHARE))
  await settle()
  expect(share).toHaveBeenCalledWith({ message: OWN_ADDRESS })
})

test('a read that fails says so with Try again, and no code', async () => {
  address.mockRejectedValueOnce(new Error('offline'))
  const tree = await open()
  expect(texts(tree)).toEqual(expect.arrayContaining([FAILED, RETRY]))
  expect(qrs(tree)).toEqual([])
  expect(button(tree, COPY)).toBeUndefined()

  ReactTestRenderer.act(() => pressText(tree, RETRY))
  await settle()
  expect(address).toHaveBeenCalledTimes(2)
  expect(qrs(tree)).toEqual([OWN_ADDRESS])
  expect(texts(tree)).not.toContain(FAILED)
})

test('a read that does not answer within the wait shows as failed', async () => {
  address.mockReturnValue(new Promise(() => {}))
  const tree = await open()
  await settle(ALLOWANCE_SYNC_WAIT_MS - 1)
  expect(texts(tree)).not.toContain(FAILED)
  await settle(1)
  expect(texts(tree)).toContain(FAILED)
  expect(tree.root.findAllByType(Skeleton)).toHaveLength(0)
})

describe('an exit under way hides the address', () => {
  test('an exit alive shows why, reads no address, and offers neither Copy nor Share', async () => {
    hold.mockResolvedValue('exit')
    const tree = await open()
    expect(hold).toHaveBeenCalledWith('wallet-a')
    expect(address).not.toHaveBeenCalled()
    expect(texts(tree)).toEqual(expect.arrayContaining([i18n.t('allowance.err.exitHeld'), HELD]))
    expect(qrs(tree)).toEqual([])
    expect(button(tree, COPY)).toBeUndefined()
    expect(button(tree, SHARE)).toBeUndefined()
  })

  // An unread plan is not an exit known to be under way, so the sheet does not say there is one.
  test('an exit plan that cannot be read names that alone', async () => {
    hold.mockResolvedValue('unread')
    const tree = await open()
    expect(texts(tree)).toContain(i18n.t('emergencyExit.receiveHeldUnread'))
    expect(texts(tree)).not.toContain(i18n.t('allowance.err.exitHeld'))
    expect(qrs(tree)).toEqual([])
  })

  test('a refusal of the read for the exit shows the same', async () => {
    address.mockRejectedValueOnce(new ReceiveHeldByExit('exit'))
    const tree = await open()
    expect(texts(tree)).toContain(HELD)
    expect(texts(tree)).not.toContain(FAILED)
  })

  test('an exit that started once the code is up stops Copy and Share at the tap', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await open()
    hold.mockResolvedValue('exit')
    ReactTestRenderer.act(() => pressText(tree, COPY))
    await settle()
    expect(Clipboard.setString).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(HELD)
    expect(qrs(tree)).toEqual([])
    expect(share).not.toHaveBeenCalled()
  })
})

test('an answer that comes once the sheet closed is dropped, and the next opening reads again', async () => {
  let answer!: (value: string) => void
  address.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  const tree = await open()
  ReactTestRenderer.act(() => tree.update(sheet(false)))
  await settle()
  address.mockReturnValue(new Promise(() => {}))
  ReactTestRenderer.act(() => tree.update(sheet(true)))
  await settle()
  // The first opening's answer lands while the second one's read is still out.
  await ReactTestRenderer.act(async () => answer('spark1late'))
  await settle()
  expect(qrs(tree)).toEqual([])
  expect(tree.root.findAllByType(Skeleton).length).toBeGreaterThan(0)
  expect(address).toHaveBeenCalledTimes(2)
})

test('a tap once another wallet is connected copies nothing', async () => {
  const tree = await open()
  connected.mockReturnValue('wallet-b')
  ReactTestRenderer.act(() => pressText(tree, COPY))
  await settle()
  expect(Clipboard.setString).not.toHaveBeenCalled()
  expect(qrs(tree)).toEqual([])
})

test('closes when the lock lands', async () => {
  const onClose = jest.fn()
  const tree = await open(onClose)
  ReactTestRenderer.act(() => tree.update(sheet(true, onClose, true)))
  await settle()
  expect(onClose).toHaveBeenCalled()
})
