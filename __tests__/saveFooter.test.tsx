import React, { useState } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { TextInput, View } from 'react-native'
import { SaveFooter } from '../src/components/SaveFooter'
import { Screen } from '../src/components/Screen'
import { GradientButton } from '../src/components/GradientButton'
import { ErrorBox } from '../src/components/ErrorBox'
import { SWAP_GUARD_MS } from '../src/hooks/useSwapGuard'
import { space } from '../src/theme'
import { touchReaches } from './support/swapGuard'

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}))

// The steady clock the guard reads, set by each test. Swapped by hand and put back, since the React
// Native preset's `performance.now` is already a jest.fn.
let clock = 0
const realNow = performance.now
beforeEach(() => {
  clock = 1_000
  performance.now = () => clock
})
afterEach(() => {
  performance.now = realNow
})

function Editor({ onSave }: { onSave: () => void }): React.JSX.Element {
  const [value, setValue] = useState('Ana')
  return (
    <Screen scroll keyboard footer={<SaveFooter shown={value !== 'Ana'} label="Save" onPress={onSave} />}>
      <TextInput value={value} onChangeText={setValue} />
    </Screen>
  )
}

async function render(onSave: () => void): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Editor onSave={onSave} />)
  })
  return tree
}

const saveButton = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === 'Save')

async function type(tree: ReactTestRenderer.ReactTestRenderer, text: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree.root.findByType(TextInput).props.onChangeText(text)
  })
}

async function pressSave(tree: ReactTestRenderer.ReactTestRenderer): Promise<void> {
  await ReactTestRenderer.act(async () => {
    saveButton(tree)!.props.onPress()
  })
}

test('is absent until a value changes, and goes when it is put back', async () => {
  const tree = await render(jest.fn())
  expect(saveButton(tree)).toBeUndefined()
  await type(tree, 'Anna')
  expect(saveButton(tree)).toBeDefined()
  await type(tree, 'Ana')
  expect(saveButton(tree)).toBeUndefined()
})

// Where the footer comes up over Remove, a tap on its way there lands on Save.
test('ignores a press for its first half second, then saves once a press comes after it', async () => {
  const onSave = jest.fn()
  const tree = await render(onSave)
  await type(tree, 'Anna')
  clock += SWAP_GUARD_MS - 1
  await pressSave(tree)
  expect(onSave).not.toHaveBeenCalled()
  clock += 1
  await pressSave(tree)
  expect(onSave).toHaveBeenCalledTimes(1)
})

// A press fires as the finger lifts, so a finger that came down too soon must not reach Save at all.
test('a touch that starts in its first half second never reaches it', async () => {
  const tree = await render(jest.fn())
  await type(tree, 'Anna')
  clock += SWAP_GUARD_MS - 1
  expect(touchReaches(saveButton(tree)!)).toBe(false)
  clock += 1
  expect(touchReaches(saveButton(tree)!)).toBe(true)
})

test('arms the guard again each time it appears', async () => {
  const onSave = jest.fn()
  const tree = await render(onSave)
  await type(tree, 'Anna')
  clock += SWAP_GUARD_MS
  await type(tree, 'Ana')
  await type(tree, 'Annie')
  await pressSave(tree)
  expect(onSave).not.toHaveBeenCalled()
})

// Screen lays a footer out in a tree of its own, so a footer that came and went would remount the body,
// and the field being typed in would lose its focus and its keyboard.
test('coming and going leaves the body mounted', async () => {
  const tree = await render(jest.fn())
  const field = tree.root.findByType(TextInput).instance
  await type(tree, 'Anna')
  expect(tree.root.findByType(TextInput).instance).toBe(field)
  await type(tree, 'Ana')
  expect(tree.root.findByType(TextInput).instance).toBe(field)
})

test('with nothing to save it is the gap after the body, and with Save it is padded by space.xl', async () => {
  const tree = await render(jest.fn())
  const footer = tree.root.findByType(SaveFooter)
  expect(footer.findByType(View).props.style).toEqual({ height: space.xl })
  await type(tree, 'Anna')
  expect(tree.root.findByType(SaveFooter).findAllByType(View)[0].props.style).toEqual(
    expect.objectContaining({ padding: space.xl }),
  )
})

test('an answer stays when Save goes', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <SaveFooter shown={false} label="Save" onPress={jest.fn()} answer={<ErrorBox message="Not saved" />} />,
    )
  })
  expect(tree.root.findByType(ErrorBox).props.message).toBe('Not saved')
  expect(saveButton(tree)).toBeUndefined()
})
