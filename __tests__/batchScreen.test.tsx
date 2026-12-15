import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, Dimensions, Text } from 'react-native'
import RNFS from 'react-native-fs'
import Clipboard from '@react-native-clipboard/clipboard'
import { bech32m } from '@scure/base'
import i18n from '../src/i18n'
import { BatchScreen } from '../src/screens/BatchScreen'
import { GradientButton } from '../src/components/GradientButton'
import { FooterAnswer } from '../src/components/Screen'
import { ConfirmSheet } from '../src/components/ConfirmSheet'
import { ReceivedOverlay } from '../src/components/ReceivedOverlay'
import { Field } from '../src/components/Field'
import { MenuRow } from '../src/components/MenuRow'
import { Skeleton } from '../src/components/Skeleton'
import {
  BatchInDoubt,
  BatchOutcomeUnknown,
  BatchLinesRefused,
  BatchNotReady,
  StreetCheckNeeded,
} from '../src/wallet/errors'
import {
  sparkConnectedWalletId,
  sparkDiscardBatch,
  sparkFindBatch,
  sparkGetWalletInfo,
  sparkPrepareSendBatch,
  sparkSendBatch,
  sparkStreetCheckBatch,
  sparkTokenBalance,
} from '../src/wallet/spark'
import {
  clearBatch,
  endBatchSend,
  noteBatchInFlight,
  readBatchInDoubt,
} from '../src/wallet/batchInDoubt'
import * as batchInDoubt from '../src/wallet/batchInDoubt'
import { leftOnDisk } from './support/batchRecord'
import { exitHoldOnSend } from '../src/wallet/exitHold'
import { approveSend } from '../src/wallet/streetGuard'
import { USDB } from '../src/wallet/tokens'
import { STREET_NOT_SENT } from '../src/hooks/useStreetBiometry'

// Pay several at once, driven through the real screen: the list, the review gated on the prepare and
// on a synced balance, the pay and its three ends, and the doubt that survives a restart. spark.ts is
// stood in for, since sparkBatch tests hold its own rules; batch.ts and batchInDoubt.ts are the real
// modules, the second over the in-memory fs.

jest.mock('../src/wallet/dollarMode', () => {
  const theme = require('../src/theme')
  return {
    useDollarMode: () => false,
    useAccent: () => ({ accent: theme.palettes.dark.primary, fill: theme.palettes.dark.primary, gradient: theme.gradients.primary }),
  }
})
jest.mock('../src/wallet/spark', () => ({
  onSparkConnected: () => () => undefined,
  onSparkSynced: () => () => undefined,
  sparkSyncWaitLeftMs: () => 0,
  sparkConnectedWalletId: jest.fn(() => 'primary'),
  sparkGetWalletInfo: jest.fn(),
  sparkTokenBalance: jest.fn(),
  sparkPrepareSendBatch: jest.fn(),
  sparkDiscardBatch: jest.fn(),
  sparkStreetCheckBatch: jest.fn(),
  sparkSendBatch: jest.fn(),
  sparkFindBatch: jest.fn(),
}))
jest.mock('../src/wallet/exitHold', () => ({
  exitHoldOnSend: jest.fn(async () => 'none'),
}))
jest.mock('../src/wallet/streetGuard', () => ({
  approveSend: jest.fn(),
}))
jest.mock('../src/wallet/biometrics', () => ({
  ...jest.requireActual('../src/wallet/biometrics'),
  getBiometryKind: jest.fn(async () => 'face'),
}))
const mockNavigate = jest.fn()
const mockGoBack = jest.fn()
const mockPrevent: { on: boolean; back: () => void } = { on: false, back: () => undefined }
// The newest focus callback, so a test can bring the screen back into focus.
const mockFocus: { run: () => unknown } = { run: () => undefined }
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => unknown) =>
    require('react').useEffect(() => {
      mockFocus.run = callback
      const cleanup = callback()
      return typeof cleanup === 'function' ? cleanup : undefined
    }, [callback]),
  useNavigation: () => ({ goBack: mockGoBack, navigate: mockNavigate, setOptions: jest.fn() }),
  useRoute: () => ({ params: { assetId: require('../src/wallet/tokens').USDB.identifier } }),
  usePreventRemove: (on: boolean, back: () => void) => {
    mockPrevent.on = on
    mockPrevent.back = back
  },
}))

// The SDK's own regtest address (spark-wallet address/mod.rs), its payload carried to mainnet, and a
// second mainnet address from another key.
const REGTEST = 'sparkrt1pgssyuuuhnrrdjswal5c3s3rafw9w3y5dd4cjy3duxlf7hjzkp0rqx6dc0nltx'
const MAINNET = bech32m.encode('spark', bech32m.decode(REGTEST, false).words, false)
const MAINNET_2 = bech32m.encode(
  'spark',
  bech32m.toWords(Uint8Array.from([0x0a, 0x21, 0x03, ...new Array(32).fill(7)])),
  false,
)

const LIST = `${MAINNET}\t21.00\n${MAINNET_2};10,50\n`
const ORDERS = [
  { address: MAINNET, amount: 21_000_000n },
  { address: MAINNET_2, amount: 10_500_000n },
]
const TOTAL = 31_500_000n
const QUOTE = { handle: 'spark_batch_1', total: TOTAL, count: 2, lines: ORDERS }

const tr = (key: string, options?: Record<string, unknown>) => i18n.t(key, options)

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

let mounted: ReactTestRenderer.ReactTestRenderer | null = null
afterEach(() => {
  ReactTestRenderer.act(() => {
    mounted?.unmount()
  })
  mounted = null
})

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<BatchScreen />)
  })
  await settle()
  mounted = tree
  return tree
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAllByType(Text)
    .flatMap(node => {
      const children = node.props.children
      return (Array.isArray(children) ? children : [children]).filter(
        (child): child is string => typeof child === 'string',
      )
    })
    .join('\n')
}

const button = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === label)

const leftRow = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(MenuRow).find(node => node.props.label === tr('batch.left', { token: 'USDB' }))

async function press(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = button(tree, label)
  if (!target) {
    throw new Error(`not found: ${label}`)
  }
  await ReactTestRenderer.act(async () => {
    target.props.onPress()
  })
  await settle()
}

async function paste(tree: ReactTestRenderer.ReactTestRenderer, text: string): Promise<void> {
  jest.mocked(Clipboard.getString).mockResolvedValue(text)
  await press(tree, tr('batch.pasteList'))
}

async function toReview(): Promise<ReactTestRenderer.ReactTestRenderer> {
  const tree = await render()
  await paste(tree, LIST)
  await press(tree, tr('batch.review'))
  expect(button(tree, tr('batch.pay', { count: 2 }))).toBeDefined()
  return tree
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(sparkConnectedWalletId).mockReturnValue('primary')
  jest.mocked(sparkGetWalletInfo).mockResolvedValue({
    sync: 'synced',
    recoverableSat: 0,
    balanceSat: 0,
    tokens: [{ identifier: USDB.identifier, ticker: 'USDB', name: 'USDB', decimals: 6, balanceBaseUnits: 210_000_000 }],
  })
  jest.mocked(sparkTokenBalance).mockResolvedValue({ balance: 210_000_000n, sync: 'synced' })
  jest.mocked(sparkPrepareSendBatch).mockResolvedValue(QUOTE)
  jest.mocked(sparkStreetCheckBatch).mockResolvedValue({ ask: false })
  jest.mocked(sparkSendBatch).mockResolvedValue({ status: 'complete', count: 2 })
  jest.mocked(sparkFindBatch).mockResolvedValue({ state: 'notFound' })
  jest.mocked(exitHoldOnSend).mockResolvedValue('none')
})

describe('the list', () => {
  test('a paste marks each line by its check, warns a repeat, and keeps Review off', async () => {
    const tree = await render()
    const regtest = REGTEST
    await paste(tree, [`${MAINNET} 21`, `${MAINNET},5`, `${regtest} 3`, `${MAINNET_2} 2.1000001`].join('\n'))

    const shown = texts(tree)
    expect(shown).toContain(tr('batch.appears', { count: 2 }))
    expect(shown).toContain(tr('batch.otherNetwork'))
    expect(shown).toContain(tr('batch.tooManyPlaces', { token: 'USDB', count: 6 }))
    expect(shown).toContain(tr('batch.fixLines', { count: 2 }))
    expect(shown).toContain(tr('batch.people', { count: 4 }))
    expect(button(tree, tr('batch.review'))?.props.disabled).toBe(true)
  })

  test('an empty read of the clipboard adds nothing', async () => {
    const tree = await render()
    await paste(tree, '')
    expect(button(tree, tr('batch.review'))).toBeUndefined()
    expect(texts(tree)).toContain(tr('batch.hint'))
  })

  test('101 lines are refused at the list, 100 are not (I9)', async () => {
    const tree = await render()
    await paste(tree, Array.from({ length: 101 }, () => `${MAINNET} 1`).join('\n'))
    expect(texts(tree)).toContain(tr('batch.tooMany', { count: 1 }))
    expect(button(tree, tr('batch.review'))?.props.disabled).toBe(true)

    const fresh = await render()
    await paste(fresh, Array.from({ length: 100 }, () => `${MAINNET} 1`).join('\n'))
    expect(button(fresh, tr('batch.review'))?.props.disabled).toBe(false)
  })

  test('the add sheet adds a checked line and refuses one with an issue', async () => {
    const tree = await render()
    await press(tree, tr('batch.addPerson'))
    const fields = () => tree.root.findAllByType(Field)
    await ReactTestRenderer.act(async () => {
      fields()[0].props.onChangeText(REGTEST)
      fields()[1].props.onChangeText('1')
    })
    await press(tree, tr('batch.add'))
    expect(fields()[1].props.error).toBe(tr('batch.otherNetwork'))

    await ReactTestRenderer.act(async () => {
      fields()[0].props.onChangeText(MAINNET)
    })
    await press(tree, tr('batch.add'))
    expect(texts(tree)).toContain(tr('batch.people', { count: 1 }))
  })

  test('a line the prepare refuses by its text is marked, and nothing is reviewed', async () => {
    jest.mocked(sparkPrepareSendBatch).mockRejectedValue(new BatchLinesRefused([1]))
    const tree = await render()
    await paste(tree, LIST)
    await press(tree, tr('batch.review'))
    expect(texts(tree)).toContain(tr('batch.refused'))
    expect(button(tree, tr('batch.pay', { count: 2 }))).toBeUndefined()
  })

  // Review follows everything the footer says, in the order a screen reader reads it, and the cap
  // holds the summary as well as the answer. Stacked, the summary alone fills the cap, so the answer
  // comes first there.
  describe('what stands above Review', () => {
    const start = Dimensions.get('window')
    const setWindow = (fontScale: number) => {
      const window = { ...start, width: 402, height: 874, fontScale }
      ReactTestRenderer.act(() => Dimensions.set({ window, screen: window }))
    }
    afterEach(() => ReactTestRenderer.act(() => Dimensions.set({ window: start, screen: start })))

    const answer = () => tr('batch.fixLines', { count: 1 })
    const people = () => tr('batch.people', { count: 2 })
    const held = () => tr('batch.youHave', { amount: '210.00 USDB' })

    test.each([
      [3.1, () => [answer(), people(), held()]],
      [1, () => [people(), held(), answer()]],
    ])('at font scale %s it is one capped area, with Review after it (I5)', async (fontScale, order) => {
      setWindow(fontScale)
      const tree = await render()
      await paste(tree, `${MAINNET} 21\n${REGTEST} 3`)

      const areas = tree.root.findAllByType(FooterAnswer)
      expect(areas).toHaveLength(1)
      const inside = areas[0].findAllByType(Text).map(node => [node.props.children].flat().join(''))
      expect(inside.filter(line => order().includes(line))).toEqual(order())
      expect(areas[0].findAllByType(GradientButton)).toHaveLength(0)

      const all = tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''))
      // The list in the body is headed by the count as well, so the count is not asked to be alone.
      for (const line of [answer(), held()]) {
        expect(all.filter(one => one === line)).toHaveLength(1)
        expect(all.indexOf(line)).toBeLessThan(all.lastIndexOf(tr('batch.review')))
      }
    })

    // The two swap places when the rows stack. Mounting the answer again would read it out again.
    test('a text size changed with the list open says the answer once', async () => {
      const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
      try {
        setWindow(3.1)
        const tree = await render()
        await paste(tree, `${MAINNET} 21\n${REGTEST} 3`)
        setWindow(1)
        expect(said.mock.calls.filter(([line]) => line === answer())).toHaveLength(1)
      } finally {
        said.mockRestore()
      }
    })

    test('an empty list draws no area above nothing', async () => {
      const tree = await render()
      expect(tree.root.findAllByType(FooterAnswer)).toHaveLength(0)
    })
  })
})

describe('the review (M3, I5, I11)', () => {
  test('Review stays off while the balance read is in flight', async () => {
    jest.mocked(sparkTokenBalance).mockReturnValue(new Promise(() => undefined))
    const tree = await render()
    await paste(tree, LIST)
    expect(button(tree, tr('batch.review'))?.props.disabled).toBe(true)
  })

  // The rows are the handle's own orders, so the review never shows a list Pay would not pay (I14).
  test("the review's rows, count and total are the handle's, whatever the list holds", async () => {
    const other = { address: MAINNET_2, amount: 5_000_000n }
    jest
      .mocked(sparkPrepareSendBatch)
      .mockResolvedValueOnce({ handle: 'spark_batch_9', total: 5_000_000n, count: 1, lines: [other] })
    const tree = await render()
    await paste(tree, LIST)
    await press(tree, tr('batch.review'))

    const shown = texts(tree)
    expect(shown).toContain(tr('batch.toPeople', { count: 1 }))
    expect(shown).toContain('5.00 USDB')
    expect(shown).not.toContain('21.00 USDB')
    expect(shown).not.toContain('10.50 USDB')
  })

  test('the review shows what the prepare answered, for the exact lines of the list', async () => {
    const tree = await toReview()
    expect(sparkPrepareSendBatch).toHaveBeenCalledTimes(1)
    expect(sparkPrepareSendBatch).toHaveBeenCalledWith(USDB.identifier, ORDERS)
    const shown = texts(tree)
    expect(shown).toContain(tr('batch.toPeople', { count: 2 }))
    expect(shown).toContain('31.50 USDB')
    expect(shown).toContain('21.00 USDB')
    expect(shown).toContain('10.50 USDB')
    // 210 less 31.50, left after the batch.
    expect(leftRow(tree)?.props.value).toBe('178.50 USDB')
  })

  test('a stale balance allows the review and keeps Pay off', async () => {
    jest.mocked(sparkTokenBalance).mockResolvedValue({ balance: 210_000_000n, sync: 'stale' })
    const tree = await toReview()
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.disabled).toBe(true)
    expect(texts(tree)).toContain(tr('batch.notUpdated'))
    expect(leftRow(tree)?.props.value).toBe(`178.50 USDB ${tr('home.notUpdated')}`)
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkSendBatch).not.toHaveBeenCalled()
  })

  test('a balance read that fails counts as stale: the review opens, Pay stays off, the error stays', async () => {
    jest.mocked(sparkTokenBalance).mockRejectedValue(new Error('read failed'))
    const tree = await render()
    await paste(tree, LIST)
    expect(texts(tree)).toContain(tr('batch.balanceFailed'))
    // No figure was ever read, so nothing stands in for one as if it were on its way.
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0)
    expect(button(tree, tr('batch.review'))?.props.disabled).toBe(false)

    await press(tree, tr('batch.review'))
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.disabled).toBe(true)
    expect(texts(tree)).toContain(tr('batch.balanceFailed'))
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkSendBatch).not.toHaveBeenCalled()
  })

  test('a figure whose next read fails is marked not updated and keeps Pay off', async () => {
    const tree = await toReview()
    jest.mocked(sparkTokenBalance).mockRejectedValue(new Error('read failed'))
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new BatchNotReady('notSynced'))
    await press(tree, tr('batch.pay', { count: 2 }))

    expect(sparkTokenBalance).toHaveBeenCalledTimes(2)
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.disabled).toBe(true)
    expect(leftRow(tree)?.props.value).toBe(`178.50 USDB ${tr('home.notUpdated')}`)
  })

  test('a total above the synced balance keeps Pay off', async () => {
    jest.mocked(sparkTokenBalance).mockResolvedValue({ balance: 30_000_000n, sync: 'synced' })
    const tree = await toReview()
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.disabled).toBe(true)
    expect(texts(tree)).toContain(tr('batch.moreThanYouHave', { amount: '30.00 USDB' }))
  })
})

describe('paying', () => {
  test('complete says paid, through the same overlay as a send (I6, M13)', async () => {
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkSendBatch).toHaveBeenCalledWith('spark_batch_1')
    const overlay = tree.root.findByType(ReceivedOverlay)
    expect(overlay.props.label).toBe(tr('batch.paid', { count: 2 }))
    expect(overlay.props.pending).toBeUndefined()
    expect(overlay.props.amount.value).toBe(31.5)
    expect(overlay.props.amount.unit).toBe('USDB')
  })

  // The record spark.ts kept is the one shown, at its own time, so one Start over clears it (I16).
  test('an unknown outcome shows the record spark.ts kept, and one Start over clears it', async () => {
    const kept = record('primary')
    const tree = await toReview()
    // spark.ts writes the record before sendBatch; the screen did not read it.
    await leftOnDisk(kept)
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new BatchOutcomeUnknown(new Error('timeout'), kept))
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))

    await press(tree, tr('batch.startOver'))
    const request = tree.root.findByType(ConfirmSheet).props.request
    await ReactTestRenderer.act(async () => {
      await request.onConfirm(false)
    })
    await settle()

    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    expect(texts(tree)).not.toContain(tr('batch.unknownTitle'))
    expect(button(tree, tr('batch.review'))).toBeDefined()
  })

  test('pending says on its way, never paid (I6)', async () => {
    jest.mocked(sparkSendBatch).mockResolvedValue({ status: 'pending', count: 2 })
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    const overlay = tree.root.findByType(ReceivedOverlay)
    expect(overlay.props.label).toBe(tr('batch.onItsWay', { count: 2 }))
    expect(overlay.props.pending).toBe(tr('send.pendingDelivery'))
  })

  test('failed says it could not send and shows no overlay', async () => {
    jest.mocked(sparkSendBatch).mockResolvedValue({ status: 'failed', count: 2 })
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(tree.root.findAllByType(ReceivedOverlay)).toHaveLength(0)
    expect(texts(tree)).toContain(tr('send.failed'))
  })

  test('an unknown outcome shows the doubt, with no way to pay the list again (I1)', async () => {
    jest
      .mocked(sparkSendBatch)
      .mockRejectedValue(new BatchOutcomeUnknown(new Error('timeout'), record('primary')))
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))

    expect(sparkSendBatch).toHaveBeenCalledTimes(1)
    const shown = texts(tree)
    expect(shown).toContain(tr('batch.unknownTitle'))
    expect(shown).toContain(tr('batch.unknownNotice', { count: 2 }))
    const labels = tree.root.findAllByType(GradientButton).map(node => node.props.label)
    expect(labels).toEqual([tr('batch.seeHistory'), tr('batch.startOver')])
    await press(tree, tr('batch.seeHistory'))
    expect(sparkSendBatch).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Tabs', params: { screen: 'History' } })
  })

  test('back does nothing while Pay is in flight', async () => {
    let answer!: (value: { status: 'complete'; count: number }) => void
    jest.mocked(sparkSendBatch).mockReturnValue(new Promise(resolve => (answer = resolve)))
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(mockPrevent.on).toBe(true)
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.loading).toBe(true)
    await ReactTestRenderer.act(async () => {
      mockPrevent.back()
    })
    expect(button(tree, tr('batch.pay', { count: 2 }))).toBeDefined()
    await ReactTestRenderer.act(async () => {
      answer({ status: 'complete', count: 2 })
    })
    await settle()
    expect(mockPrevent.on).toBe(false)
  })

  test('above the street limit a cancelled biometric sends nothing (I10)', async () => {
    jest.mocked(sparkStreetCheckBatch).mockResolvedValue({ ask: true, reason: 'over', key: 'k' })
    jest.mocked(approveSend).mockResolvedValue(null)
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkSendBatch).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(tr(STREET_NOT_SENT.face))
  })

  test('a street refusal from the send keeps the review, and nothing is in doubt', async () => {
    jest.mocked(sparkSendBatch).mockRejectedValue(new StreetCheckNeeded('over'))
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(texts(tree)).toContain(tr(STREET_NOT_SENT.face))
    expect(texts(tree)).not.toContain(tr('batch.unknownTitle'))
    expect(button(tree, tr('common.retry'))).toBeDefined()
  })
})

describe('a review the screen drops', () => {
  test('a pay that fails before the handle is spent lets the handle go', async () => {
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new Error('spark connected as another wallet'))
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkDiscardBatch).toHaveBeenCalledWith('spark_batch_1')
    expect(button(tree, tr('batch.review'))).toBeDefined()
  })

  test('back from the review lets the handle go', async () => {
    const tree = await toReview()
    await ReactTestRenderer.act(async () => {
      mockPrevent.back()
    })
    expect(sparkDiscardBatch).toHaveBeenCalledWith('spark_batch_1')
    expect(button(tree, tr('batch.review'))).toBeDefined()
  })

  test('a screen that goes away with a review lets the handle go', async () => {
    const tree = await toReview()
    expect(sparkDiscardBatch).not.toHaveBeenCalled()
    ReactTestRenderer.act(() => {
      tree.unmount()
    })
    mounted = null
    expect(sparkDiscardBatch).toHaveBeenCalledWith('spark_batch_1')
  })
})

describe('the exit hold (I3)', () => {
  test('a live exit read on focus holds the list, and nothing is prepared', async () => {
    jest.mocked(exitHoldOnSend).mockResolvedValue('exit')
    const tree = await render()
    expect(texts(tree)).toContain(tr('emergencyExit.sendHeld'))
    expect(button(tree, tr('batch.pasteList'))).toBeUndefined()
    expect(sparkPrepareSendBatch).not.toHaveBeenCalled()
  })

  test('an exit read at the press of Pay sends nothing', async () => {
    const tree = await toReview()
    jest.mocked(exitHoldOnSend).mockResolvedValue('unread')
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(sparkSendBatch).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(tr('emergencyExit.sendHeldUnread'))
  })
})

const record = (walletId: string) => ({
  walletId,
  at: 1_765_000_000,
  tokenIdentifier: USDB.identifier,
  total: TOTAL,
  lines: ORDERS,
})

describe('a batch in doubt (I2, I12)', () => {

  test('a record on disk opens the screen in doubt, and Start over rebuilds the list', async () => {
    await leftOnDisk(record('primary'))
    const tree = await render()
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
    expect(texts(tree)).toContain(tr('batch.unknownSubtitle', { count: 2, amount: '31.50 USDB' }))
    expect(sparkPrepareSendBatch).not.toHaveBeenCalled()
    expect(sparkFindBatch).toHaveBeenCalledWith('primary')

    await press(tree, tr('batch.startOver'))
    const request = tree.root.findByType(ConfirmSheet).props.request
    expect(request.body).toBe(tr('batch.startOverBody', { count: 2 }))
    await ReactTestRenderer.act(async () => {
      await request.onConfirm(false)
    })
    await settle()

    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    expect(texts(tree)).toContain(tr('batch.people', { count: 2 }))
    expect(button(tree, tr('batch.review'))?.props.disabled).toBe(false)
  })

  test("another wallet's record is not this session's doubt", async () => {
    await leftOnDisk(record('A'))
    jest.mocked(sparkConnectedWalletId).mockReturnValue('D')
    const tree = await render()
    expect(texts(tree)).not.toContain(tr('batch.unknownTitle'))
    expect(texts(tree)).toContain(tr('batch.hint'))
  })

  test('a batch found in the history clears the doubt and says how it ended', async () => {
    await leftOnDisk(record('primary'))
    jest.mocked(sparkFindBatch).mockResolvedValue({ state: 'found', status: 'pending', count: 2 })
    const tree = await render()
    const overlay = tree.root.findByType(ReceivedOverlay)
    expect(overlay.props.label).toBe(tr('batch.onItsWay', { count: 2 }))
  })

  test('no search runs on a balance that is not synced', async () => {
    await leftOnDisk(record('primary'))
    jest.mocked(sparkTokenBalance).mockResolvedValue({ balance: 210_000_000n, sync: 'waiting' })
    const tree = await render()
    expect(sparkFindBatch).not.toHaveBeenCalled()
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
  })
})

describe('errors with no name of their own', () => {
  test('a review, a payment and a balance that fail unnamed each say so in words', async () => {
    jest.mocked(sparkPrepareSendBatch).mockRejectedValueOnce(new Error('spark connected as another wallet'))
    const tree = await render()
    await paste(tree, LIST)
    await press(tree, tr('batch.review'))
    expect(texts(tree)).toContain(tr('send.reviewFailed'))
    expect(texts(tree)).not.toContain('errors.unknown')

    await press(tree, tr('batch.review'))
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new Error('spark batch not prepared'))
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(texts(tree)).toContain(tr('send.failed'))
    expect(texts(tree)).not.toContain('errors.unknown')
  })

  test('a balance read that fails unnamed says the balance could not be read', async () => {
    jest.mocked(sparkTokenBalance).mockRejectedValue(new Error('read failed'))
    const tree = await render()
    expect(texts(tree)).toContain(tr('batch.balanceFailed'))
    expect(texts(tree)).not.toContain('errors.unknown')
  })
})

describe('starting over', () => {
  // The pay owns the screen until it ends: a focus mid-send shows no doubt, so Start over cannot clear
  // the record of a send still under way, and the send's own end decides (I15, I17).
  test('a focus while Pay is in flight shows no doubt, and the send ends it', async () => {
    const kept = record('primary')
    let fail!: (cause: unknown) => void
    jest.mocked(sparkSendBatch).mockImplementationOnce(
      () => new Promise((_, reject) => (fail = reject)),
    )
    const tree = await toReview()
    await press(tree, tr('batch.pay', { count: 2 }))
    // spark.ts writes the record before sendBatch, which has not answered.
    const ticket = await noteBatchInFlight(kept)
    await ReactTestRenderer.act(async () => {
      mockFocus.run()
    })
    await settle()

    expect(texts(tree)).not.toContain(tr('batch.unknownTitle'))
    expect(button(tree, tr('batch.startOver'))).toBeUndefined()
    expect(button(tree, tr('batch.pay', { count: 2 }))?.props.loading).toBe(true)

    endBatchSend(ticket)
    await ReactTestRenderer.act(async () => {
      fail(new BatchOutcomeUnknown(new Error('timeout'), kept))
    })
    await settle()
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
    expect(button(tree, tr('batch.startOver'))).toBeDefined()
  })

  // A second screen can leave a record behind this one's review (I15): the doubt lets the review go, so
  // Start over lands on the record's list and Pay can never pay the handle reviewed before it.
  test('a doubt shown over a held review lets the review go, so the older handle is never paid', async () => {
    const tree = await toReview()
    const other = {
      ...record('primary'),
      total: 5_000_000n,
      lines: [{ address: MAINNET_2, amount: 5_000_000n }],
    }
    await leftOnDisk(other)
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new BatchInDoubt())
    await press(tree, tr('batch.pay', { count: 2 }))
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
    expect(sparkDiscardBatch).toHaveBeenCalledWith(QUOTE.handle)

    await press(tree, tr('batch.startOver'))
    const request = tree.root.findByType(ConfirmSheet).props.request
    await ReactTestRenderer.act(async () => {
      await request.onConfirm(false)
    })
    await settle()

    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'none' })
    expect(texts(tree)).toContain(tr('batch.people', { count: 1 }))
    expect(button(tree, tr('batch.pay', { count: 2 }))).toBeUndefined()
    expect(button(tree, tr('batch.review'))).toBeDefined()
    expect(sparkSendBatch).toHaveBeenCalledTimes(1)
  })

  // The read of the doubt drops an answer that lands while a pay is in flight, so it must not depend
  // on the pay's `finally` having run first. A read that answers in one tick lands before it.
  test('a doubt read that answers at once is shown, never dropped as a pay still in flight', async () => {
    const tree = await toReview()
    const kept = record('primary')
    jest.mocked(sparkSendBatch).mockRejectedValueOnce(new BatchInDoubt())
    const read = jest.spyOn(batchInDoubt, 'readBatchInDoubt').mockResolvedValue({ kind: 'doubt', record: kept })
    await press(tree, tr('batch.pay', { count: 2 }))
    await settle()
    read.mockRestore()

    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
    expect(button(tree, tr('batch.startOver'))).toBeDefined()
    expect(button(tree, tr('batch.pay', { count: 2 }))).toBeUndefined()
    expect(sparkSendBatch).toHaveBeenCalledTimes(1)
  })

  test('clears only the record on screen, and a batch noted since stays in doubt', async () => {
    await leftOnDisk(record('primary'))
    const tree = await render()
    await press(tree, tr('batch.startOver'))
    const request = tree.root.findByType(ConfirmSheet).props.request

    const later = { ...record('primary'), at: record('primary').at + 60 }
    await clearBatch('primary', record('primary'))
    await leftOnDisk(later)
    await ReactTestRenderer.act(async () => {
      await request.onConfirm(false)
    })
    await settle()

    expect(await readBatchInDoubt('primary')).toEqual({ kind: 'doubt', record: later })
    expect(texts(tree)).toContain(tr('batch.unknownTitle'))
  })
})
