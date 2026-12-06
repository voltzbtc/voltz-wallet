import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text as NativeText } from 'react-native'
import { MenuRow } from '../src/components/MenuRow'
import { Text } from '../src/components/Text'

// A row's value is a setting in words, which wraps between words. An address or a link has no words to
// wrap at, so a row that shows one keeps it on one line and cuts it in the middle, where neither the
// host nor the name is lost.

async function valueOf(row: React.JSX.Element, value: string) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(row)
  })
  const own = tree.root.findAllByType(Text).find(node => node.props.children === value)!
  const native = tree.root.findAllByType(NativeText).find(node => node.props.children === value)!
  return { own, native }
}

test('a value in words wraps between words, on as many lines as it needs', async () => {
  const { own, native } = await valueOf(<MenuRow label="Language" value="Português (Brasil)" />, 'Português (Brasil)')
  expect(own.props.wholeWords).toBe(true)
  expect(native.props.numberOfLines).toBeUndefined()
  expect(native.props.ellipsizeMode).toBeUndefined()
})

test('an address value stays on one line, cut in the middle, never as whole words', async () => {
  const link = 'www.usevoltz.app/@yourname'
  const { own, native } = await valueOf(
    <MenuRow label="Payment link" value={link} valueIsAddress onPress={() => undefined} right={null} />,
    link,
  )
  expect(own.props.wholeWords).toBeFalsy()
  expect(native.props.numberOfLines).toBe(1)
  expect(native.props.ellipsizeMode).toBe('middle')
})
