import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, ScrollView } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import i18n from '../src/i18n'
import { ConfirmSheet, type ConfirmRequest } from '../src/components/ConfirmSheet'
import { GradientButton } from '../src/components/GradientButton'
import { MenuRow } from '../src/components/MenuRow'
import { Toggle } from '../src/components/Toggle'

const request = (over: Partial<ConfirmRequest> = {}): ConfirmRequest => ({
  title: 'Remove?',
  body: 'It cannot come back.',
  confirm: 'Remove',
  cancel: 'Keep',
  danger: true,
  onConfirm: jest.fn(),
  ...over,
})

async function sheet(asked: ConfirmRequest | null, onClose = jest.fn()) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ConfirmSheet request={asked} onClose={onClose} />)
  })
  return tree
}

const button = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === label)!

test('confirming closes the sheet and then acts', async () => {
  const order: string[] = []
  const tree = await sheet(
    request({
      onConfirm: () => {
        order.push('acted')
      },
    }),
    jest.fn(() => {
      order.push('closed')
    }),
  )
  await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
  expect(order).toEqual(['closed', 'acted'])
})

test('the way out closes and does nothing else', async () => {
  const asked = request()
  const onClose = jest.fn()
  const tree = await sheet(asked, onClose)
  await ReactTestRenderer.act(async () => button(tree, 'Keep').props.onPress())
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(asked.onConfirm).not.toHaveBeenCalled()
})

test('what cannot come back is drawn as danger, and anything else as the plain action', async () => {
  expect(button(await sheet(request()), 'Remove').props.variant).toBe('danger')
  expect(button(await sheet(request({ danger: false })), 'Remove').props.variant).toBe('primary')
})

// A system dialog scrolls by itself. At the largest text sizes a long warning passes the sheet's cap,
// and a question that did not scroll would leave its confirm out of reach.
test('the question scrolls, with both answers inside it', async () => {
  const tree = await sheet(request())
  const labels = tree.root
    .findByType(ScrollView)
    .findAllByType(GradientButton)
    .map(node => node.props.label)
  expect(labels).toEqual(['Remove', 'Keep'])
})

// A choice that goes with the confirm, such as deleting a wallet's data along with removing it.
describe('an option', () => {
  const OPTION = { label: 'Also delete my data', note: 'What that means.' }

  test('is absent from a question that has none', async () => {
    const tree = await sheet(request())
    expect(tree.root.findAllByType(Toggle)).toHaveLength(0)
  })

  test('starts off, and confirming with it off says so', async () => {
    const onConfirm = jest.fn()
    const tree = await sheet(request({ option: OPTION, onConfirm }))
    expect(tree.root.findByType(Toggle).props.value).toBe(false)
    await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
    expect(onConfirm).toHaveBeenCalledWith(false)
  })

  test('turned on goes to the confirm, with its label and its note on screen', async () => {
    const onConfirm = jest.fn()
    const tree = await sheet(request({ option: OPTION, onConfirm }))
    const texts = JSON.stringify(tree.toJSON())
    expect(texts).toContain(OPTION.label)
    expect(texts).toContain(OPTION.note)
    expect(tree.root.findByType(Toggle).props.accessibilityLabel).toBe(OPTION.label)
    await ReactTestRenderer.act(async () => tree.root.findByType(Toggle).props.onValueChange(true))
    expect(tree.root.findByType(Toggle).props.value).toBe(true)
    await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
    expect(onConfirm).toHaveBeenCalledWith(true)
  })

  test('starts off again on the next question, whatever the last one was left at', async () => {
    const first = request({ option: OPTION })
    const tree = await sheet(first)
    await ReactTestRenderer.act(async () => tree.root.findByType(Toggle).props.onValueChange(true))
    const onConfirm = jest.fn()
    await ReactTestRenderer.act(async () => {
      tree.update(<ConfirmSheet request={request({ option: OPTION, onConfirm })} onClose={jest.fn()} />)
    })
    expect(tree.root.findByType(Toggle).props.value).toBe(false)
    await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
    expect(onConfirm).toHaveBeenCalledWith(false)
  })
})

// Something the answer may want at hand, such as the link a new name will have.
describe('a copy row', () => {
  const COPY = { label: 'New link', value: 'www.usevoltz.app/@alice', text: 'https://www.usevoltz.app/@alice' }
  const copyRow = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(MenuRow).find(row => row.props.label === COPY.label)

  beforeEach(() => {
    jest.mocked(Clipboard.setString).mockClear()
  })

  test('is absent from a question that has none', async () => {
    const tree = await sheet(request())
    expect(copyRow(tree)).toBeUndefined()
  })

  test('sits between the body and the answers, with its value and no chevron', async () => {
    const tree = await sheet(request({ copy: COPY }))
    const row = copyRow(tree)!
    expect(row.props.value).toBe(COPY.value)
    expect(row.props.right).toBeNull()
    const texts = JSON.stringify(tree.toJSON())
    expect(texts.indexOf('It cannot come back.')).toBeLessThan(texts.indexOf(COPY.label))
    expect(texts.indexOf(COPY.label)).toBeLessThan(texts.indexOf('"Remove"'))
  })

  test('a press copies its text, says so and announces it, and closes nothing', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const asked = request({ copy: COPY })
    const onClose = jest.fn()
    const tree = await sheet(asked, onClose)
    await ReactTestRenderer.act(async () => copyRow(tree)!.props.onPress())
    expect(Clipboard.setString).toHaveBeenCalledTimes(1)
    expect(Clipboard.setString).toHaveBeenCalledWith(COPY.text)
    expect(announce).toHaveBeenCalledWith(i18n.t('receive.copied'))
    expect(copyRow(tree)!.props.value).toBeUndefined()
    expect(JSON.stringify(tree.toJSON())).toContain(i18n.t('receive.copied'))
    expect(onClose).not.toHaveBeenCalled()
    expect(asked.onConfirm).not.toHaveBeenCalled()
    announce.mockRestore()
  })

  test('the mark goes back to the value after two seconds, and never carries over to the next question', async () => {
    jest.useFakeTimers()
    try {
      const tree = await sheet(request({ copy: COPY }))
      await ReactTestRenderer.act(async () => copyRow(tree)!.props.onPress())
      expect(copyRow(tree)!.props.value).toBeUndefined()
      await ReactTestRenderer.act(async () => {
        jest.advanceTimersByTime(2_000)
      })
      expect(copyRow(tree)!.props.value).toBe(COPY.value)

      await ReactTestRenderer.act(async () => copyRow(tree)!.props.onPress())
      await ReactTestRenderer.act(async () => {
        tree.update(<ConfirmSheet request={request({ copy: COPY })} onClose={jest.fn()} />)
      })
      expect(copyRow(tree)!.props.value).toBe(COPY.value)
    } finally {
      jest.useRealTimers()
    }
  })
})
