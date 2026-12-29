import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo } from 'react-native'
import { useScreenReader } from '../src/hooks/useScreenReader'

let on = false
const remove = jest.fn()
function Probe({ asks }: { asks: boolean }): null {
  on = useScreenReader(asks)
  return null
}

beforeEach(() => {
  on = false
  remove.mockClear()
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((() => ({ remove })) as never)
})
afterEach(() => jest.restoreAllMocks())

const open = () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  ReactTestRenderer.act(() => {
    tree = ReactTestRenderer.create(<Probe asks />)
  })
  return tree
}

it('stops listening when the screen goes', () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockImplementation(() => new Promise(() => undefined))
  const tree = open()
  expect(remove).not.toHaveBeenCalled()
  ReactTestRenderer.act(() => tree.unmount())
  expect(remove).toHaveBeenCalledTimes(1)
})

// An answer after an unmount is dropped by React itself, so the case is held where the hook outlives its question.
it('takes no answer to a question it no longer asks', async () => {
  let answer: (value: boolean) => void = () => undefined
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockImplementation(
    () =>
      new Promise(resolve => {
        answer = resolve
      }),
  )
  const tree = open()
  ReactTestRenderer.act(() => tree.update(<Probe asks={false} />))
  await ReactTestRenderer.act(async () => answer(true))
  expect(on).toBe(false)
})

it('stays off, with nothing left unhandled, when the phone does not answer', async () => {
  const unhandled = jest.fn()
  process.on('unhandledRejection', unhandled)
  jest
    .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
    .mockImplementation(() => Promise.reject(new Error('no answer')))
  open()
  // Node names a rejection as unhandled only once the microtasks have run out.
  await ReactTestRenderer.act(() => new Promise<void>(resolve => setImmediate(resolve)))
  process.off('unhandledRejection', unhandled)
  expect(on).toBe(false)
  expect(unhandled).not.toHaveBeenCalled()
})
