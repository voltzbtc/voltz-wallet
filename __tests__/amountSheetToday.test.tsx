import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, Text } from 'react-native'
import '../src/i18n'
import { AmountSheet } from '../src/components/AmountSheet'
import { FontScaleProvider } from '../src/components/Text'
import { AMOUNT_CALLERS, type AmountCaller } from './support/amountCallers'
import { nativeTree } from './support/nativeTree'
import { restoreWindow, setWindow } from './support/window'

// The amount sheet in a window where everything it says fits: a phone standing up and a tablet. The
// snapshots were written from the sheet before it had any other form, so they hold every view of it and
// what is set on each. A short window changes the form (amountLayout.test.ts), never this one.

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 }
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }))

const WINDOWS = {
  '390 by 844': { width: 390, height: 844, top: 47, bottom: 34 },
  '411 by 914': { width: 411, height: 914, top: 24, bottom: 48 },
  '402 by 874': { width: 402, height: 874, top: 59, bottom: 34 },
  '834 by 1194': { width: 834, height: 1194, top: 24, bottom: 20 },
}
type Window = keyof typeof WINDOWS

const isRTL = Object.getOwnPropertyDescriptor(I18nManager, 'isRTL')
const setRTL = (value: boolean) => Object.defineProperty(I18nManager, 'isRTL', { value, configurable: true })
afterEach(() => {
  if (isRTL) {
    Object.defineProperty(I18nManager, 'isRTL', isRTL)
  }
  restoreWindow()
})

function mount(window: Window, caller: AmountCaller): ReactTestRenderer.ReactTestRenderer {
  const { width, height, top, bottom } = WINDOWS[window]
  Object.assign(mockInsets, { top, bottom })
  setWindow(width, height)
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(
      <FontScaleProvider>
        <AmountSheet {...AMOUNT_CALLERS[caller]} />
      </FontScaleProvider>,
    )
  })
  return tree
}

const treeAt = (window: Window, caller: AmountCaller): string => {
  const tree = mount(window, caller)
  const text = nativeTree(tree)
  ReactTestRenderer.act(() => tree.unmount())
  return text
}

// What one tree says otherwise than another of the same views, by its line in the snapshot of the first.
function changed(from: string, to: string): string {
  const before = from.split('\n')
  const after = to.split('\n')
  expect(after).toHaveLength(before.length)
  return after.flatMap((line, i) => (line === before[i] ? [] : [`${i}: ${line.trim()}`])).join('\n')
}

describe.each(Object.keys(AMOUNT_CALLERS) as AmountCaller[])('%s', caller => {
  test('is the tree it was, and another window moves only the figures of its own size', () => {
    const [phone, ...others] = Object.keys(WINDOWS) as [Window, ...Window[]]
    const drawn = treeAt(phone, caller)
    expect(drawn).toMatchSnapshot(phone)
    others.forEach(window => expect(changed(drawn, treeAt(window, caller))).toMatchSnapshot(window))
  })

  test('is the tree it was right to left', () => {
    const windows = Object.keys(WINDOWS) as Window[]
    const before = windows.map(window => treeAt(window, caller))
    setRTL(true)
    windows.forEach((window, i) => expect(changed(before[i]!, treeAt(window, caller))).toMatchSnapshot(window))
  })
})

test.each([
  ['left to right', false],
  ['right to left', true],
])('typed and refused, it is the tree it was, %s', async (_direction, rtl) => {
  setRTL(rtl)
  const tree = mount('390 by 844', 'Send')
  for (const digit of '210000') {
    await ReactTestRenderer.act(async () => {
      tree.root
        .findAll(n => typeof n.props.onPress === 'function')
        .find(n => n.findAllByType(Text).some(text => text.props.children === digit))!
        .props.onPress()
    })
  }
  expect(nativeTree(tree)).toMatchSnapshot()
})
