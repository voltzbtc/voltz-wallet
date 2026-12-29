import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Platform } from 'react-native'
import i18n from '../src/i18n'
import { FontScaleProvider } from '../src/components/Text'
import { MerchantScreen } from '../src/screens/MerchantScreen'
import { sparkFindChargeRecords } from '../src/wallet/spark'
import { act, closeCounter, openCounter, pass, resetReceipt, WALLET, walkTo } from './support/counter'
import { nativeTree as wholeTree } from './support/nativeTree'
import { restoreWindow, setWindow } from './support/window'

// The charge screen in a window where its one column holds: a counter's terminal, a phone standing up and a
// tablet. The snapshots were written from the screen before it had any other form, so they hold every view of
// each step and what is set on it. A short window changes the form (chargeLayout.test.ts), never this one.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))
jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')
jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))
jest.mock('../src/wallet/fiatDisplay', () => ({ resolveDisplayCurrency: jest.fn(async () => 'BRL') }))
jest.mock('../src/wallet/spark', () => require('./support/counter').sdkDouble())

const WINDOWS = {
  '390 by 844': { width: 390, height: 844, top: 47, bottom: 34 },
  '360 by 720': { width: 360, height: 720, top: 24, bottom: 48 },
  '411 by 914': { width: 411, height: 914, top: 24, bottom: 48 },
  '402 by 874': { width: 402, height: 874, top: 59, bottom: 34 },
  '834 by 1194': { width: 834, height: 1194, top: 24, bottom: 20 },
}
type Window = { width: number; height: number; top: number; bottom: number; text?: number }

const isRTL = Object.getOwnPropertyDescriptor(I18nManager, 'isRTL')
const setRTL = (value: boolean) => Object.defineProperty(I18nManager, 'isRTL', { value, configurable: true })

// The receipt tells the time where the phone is, which is not the same on every machine that runs this.
const nativeTree = (tree: ReactTestRenderer.ReactTestRenderer): string =>
  wholeTree(tree).replace(/\d\d\/\d\d\/\d{4} · \d\d:\d\d/g, 'when it was paid')

jest.setTimeout(60_000)
beforeAll(async () => {
  await i18n.changeLanguage('pt-BR')
})
afterEach(() => {
  if (isRTL) {
    Object.defineProperty(I18nManager, 'isRTL', isRTL)
  }
  closeCounter()
  restoreWindow()
})

async function counter(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await act(() => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <MerchantScreen walletId={WALLET} onExit={() => undefined} />
      </FontScaleProvider>,
    )
  })
  return tree
}

/** The views of a counter opened again on a charge that the history has not answered about yet. */
async function restoring({ width, height, top, bottom }: Window): Promise<string> {
  await openCounter()
  Object.assign(mockInsets, { top, bottom })
  setWindow(width, height)
  const before = await counter()
  await walkTo(before, 'code')
  await act(() => before.unmount())
  jest.mocked(sparkFindChargeRecords).mockImplementationOnce(() => new Promise(() => undefined))
  const tree = await counter()
  await pass(3_000)
  const drawn = nativeTree(tree)
  await act(() => tree.unmount())
  closeCounter()
  return drawn
}

/** The views of each step of one sale. */
async function sale({ width, height, top, bottom, text }: Window): Promise<Record<string, string>> {
  await openCounter()
  resetReceipt()
  Object.assign(mockInsets, { top, bottom })
  setWindow(width, height, text)
  const tree = await counter()
  const drawn: Record<string, string> = {}
  await walkTo(tree, 'notMade', step => {
    drawn[step] = nativeTree(tree)
  })
  await act(() => tree.unmount())
  closeCounter()
  return drawn
}

// What one tree says otherwise than another of the same views, by its line in the snapshot of the first.
function changed(from: string, to: string): string {
  const before = from.split('\n')
  const after = to.split('\n')
  expect(after).toHaveLength(before.length)
  return after.flatMap((line, i) => (line === before[i] ? [] : [`${i}: ${line.trim()}`])).join('\n')
}

describe.each(['ios', 'android'] as const)('on %s', os => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os)
  })

  test('each step is the tree it was, and another window moves only the figures of its own size', async () => {
    const [phone, ...others] = Object.keys(WINDOWS) as (keyof typeof WINDOWS)[]
    const steps = await sale(WINDOWS[phone!])
    expect(Object.keys(steps)).toHaveLength(12)
    Object.entries(steps).forEach(([step, drawn]) => expect(drawn).toMatchSnapshot(step))
    for (const window of others) {
      jest.replaceProperty(Platform, 'OS', os)
      const there = await sale(WINDOWS[window])
      Object.keys(steps).forEach(step =>
        expect(changed(steps[step]!, there[step]!)).toMatchSnapshot(`${step}, ${window}`),
      )
    }
  })

  test('each step is the tree it was right to left', async () => {
    for (const window of Object.keys(WINDOWS) as (keyof typeof WINDOWS)[]) {
      jest.replaceProperty(Platform, 'OS', os)
      setRTL(false)
      const before = await sale(WINDOWS[window])
      jest.replaceProperty(Platform, 'OS', os)
      setRTL(true)
      const after = await sale(WINDOWS[window])
      Object.keys(before).forEach(step =>
        expect(changed(before[step]!, after[step]!)).toMatchSnapshot(`${step}, ${window}`),
      )
    }
  })

  test('and so is the counter while a charge left open is looked up', async () => {
    const [phone, ...others] = Object.keys(WINDOWS) as (keyof typeof WINDOWS)[]
    const first = await restoring(WINDOWS[phone!])
    expect(first).toMatchSnapshot('restoring')
    for (const window of others) {
      jest.replaceProperty(Platform, 'OS', os)
      expect(changed(first, await restoring(WINDOWS[window]))).toMatchSnapshot(`restoring, ${window}`)
    }
    jest.replaceProperty(Platform, 'OS', os)
    setRTL(true)
    expect(changed(first, await restoring(WINDOWS[phone!]))).toMatchSnapshot('restoring, right to left')
  })

  test('and at twice the text size, where all of it still fits', async () => {
    const steps = await sale({ ...WINDOWS['411 by 914'], text: 2 })
    Object.entries(steps).forEach(([step, drawn]) => expect(drawn).toMatchSnapshot(step))
  })
})
