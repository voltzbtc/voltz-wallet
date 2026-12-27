import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Keyboard } from 'react-native'
import type { TextInputRef } from '../src/components/Text'
import { FOCUS_AFTER_MS, FOCUS_AGAIN_MS, useFocusOnShow } from '../src/hooks/useFocusOnShow'

let held: ReturnType<typeof useFocusOnShow>
function Probe({ open }: { open: boolean }): null {
  held = useFocusOnShow(open)
  return null
}

const asked: string[] = []
const input = { focus: () => asked.push('focus'), blur: () => asked.push('blur') } as unknown as TextInputRef
let keyboard = false

beforeEach(() => {
  jest.useFakeTimers()
  asked.length = 0
  keyboard = false
  jest.spyOn(Keyboard, 'isVisible').mockImplementation(() => keyboard)
})
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

function render(open: boolean) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<Probe open={open} />)
  })
  held.field.current = input
  return tree
}

test('asks for the keyboard a moment after the sheet is shown, and no sooner', () => {
  render(true)
  jest.advanceTimersByTime(FOCUS_AFTER_MS * 2)
  expect(asked).toEqual([])
  held.onShow()
  jest.advanceTimersByTime(FOCUS_AFTER_MS - 1)
  expect(asked).toEqual([])
  keyboard = true
  jest.advanceTimersByTime(1)
  expect(asked).toEqual(['focus'])
})

test('a keyboard that came is not asked for again', () => {
  render(true)
  held.onShow()
  jest.advanceTimersByTime(FOCUS_AFTER_MS)
  keyboard = true
  jest.advanceTimersByTime(60_000)
  expect(asked).toEqual(['focus'])
})

// A field that already holds the focus asks for nothing, so it lets go of it first.
test('with no keyboard it asks once more, and stops there', () => {
  render(true)
  held.onShow()
  jest.advanceTimersByTime(FOCUS_AFTER_MS + FOCUS_AGAIN_MS)
  expect(asked).toEqual(['focus', 'blur', 'focus'])
  jest.advanceTimersByTime(60_000)
  expect(asked).toHaveLength(3)
})

test.each([
  ['before the first try', 0, []],
  ['between the two', FOCUS_AFTER_MS, ['focus']],
])('a sheet that closes %s asks for nothing more', (_name, ran, done) => {
  const tree = render(true)
  held.onShow()
  jest.advanceTimersByTime(ran)
  ReactTestRenderer.act(() => tree.update(<Probe open={false} />))
  jest.advanceTimersByTime(60_000)
  expect(asked).toEqual(done)
})

test('a sheet shown on something else, and one unmounted, ask for nothing', () => {
  const tree = render(false)
  held.onShow()
  jest.advanceTimersByTime(60_000)
  ReactTestRenderer.act(() => tree.update(<Probe open />))
  held.onShow()
  ReactTestRenderer.act(() => tree.unmount())
  jest.advanceTimersByTime(60_000)
  expect(asked).toEqual([])
})
