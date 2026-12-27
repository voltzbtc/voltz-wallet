import React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import ReactTestRenderer from 'react-test-renderer'
import { I18nManager, ScrollView, StyleSheet } from 'react-native'
import RNFS from 'react-native-fs'
import * as SafeArea from 'react-native-safe-area-context'
import App from '../App'
import { layout, space } from '../src/theme'
import { restoreWindow, setWindow } from './support/window'

// The stages outside the navigator, which draw their own sides.

jest.mock('../src/navigation/RootNavigator', () => ({ RootNavigator: () => null }))

const setRTL = (rtl: boolean): void => {
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, value: rtl })
}

let tree: ReactTestRenderer.ReactTestRenderer | null = null

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree?.unmount())
  tree = null
  setRTL(false)
  jest.restoreAllMocks()
  restoreWindow()
})

// What the welcome's scroll pads its content by.
async function welcome(width: number, insets = { left: 0, right: 0 }): Promise<Record<string, unknown>> {
  jest.spyOn(SafeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, ...insets })
  setWindow(width, 800)
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />)
  })
  for (let i = 0; i < 4; i++) {
    await ReactTestRenderer.act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  }
  return drawn()
}

const drawn = (): Record<string, unknown> =>
  StyleSheet.flatten(tree!.root.findByType(ScrollView).props.contentContainerStyle)

test('the welcome keeps every style of a phone', async () => {
  expect(await welcome(390)).toEqual({ flexGrow: 1, padding: space.xl, justifyContent: 'center' })
})

test('the welcome takes the step in a window with width to spare', async () => {
  const style = await welcome(1024)
  expect(1024 - Number(style.paddingStart) - Number(style.paddingEnd)).toBe(layout.step)
})

test.each([
  [false, space.xl, 62 + space.xl],
  [true, 62 + space.xl, space.xl],
])('the welcome clears an inset on the right (right to left %s)', async (rtl, start, end) => {
  await welcome(480, { left: 0, right: 62 })
  // Turned after the boot, which restarts an app whose direction is not its language's.
  setRTL(rtl)
  setWindow(466, 800)
  expect(drawn()).toMatchObject({ paddingStart: start, paddingEnd: end })
})

// A stage that took the sides as well would clear the inset twice over a Screen, and cut its scroll
// area and its fill short of the window.
test('no stage takes a side inset from around what it draws', async () => {
  await welcome(390)
  const edges = tree!.root.findAllByType(SafeArea.SafeAreaView).map(node => node.props.edges)
  expect(edges).toEqual([['top', 'bottom']])

  const source = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8')
  const stages = source.match(/<SafeAreaView\b[^>]*>/g)!
  expect(stages.length).toBeGreaterThan(1)
  for (const stage of stages) {
    expect(stage).toMatch(/edges=\{(STAGE_EDGES|\['top'\])\}/)
  }
})
