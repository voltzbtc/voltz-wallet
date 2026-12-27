import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { ScrollView, Text } from 'react-native'
import '../src/i18n'
import { ConfirmBody, ConfirmSheet, type ConfirmRequest } from '../src/components/ConfirmSheet'
import { GradientButton } from '../src/components/GradientButton'
import { Sheet } from '../src/components/Sheet'
import { Skeleton } from '../src/components/Skeleton'
import { Toggle } from '../src/components/Toggle'
import { Txt } from '../src/components/Txt'
import { touchReaches } from './support/swapGuard'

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

afterEach(() => jest.useRealTimers())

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

// A domain has no place to break between words, so kept whole it would shrink the question around it.
test('a title keeps its words whole unless it holds an identifier', async () => {
  const title = async (over: Partial<ConfirmRequest>) =>
    (await sheet(request(over))).root.findAllByType(Txt).find(node => node.props.children === 'Remove?')!.props
  expect(await title({})).toMatchObject({ wholeWords: true, unspacedWraps: true })
  expect((await title({ identifier: true })).wholeWords).toBe(false)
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

// A body still being read, as the allowances warning before a removal is while account 2 answers.
describe('a pending body', () => {
  test('draws a skeleton in place of the body, and the confirm waits', async () => {
    const asked = request({ body: undefined, pending: true })
    const tree = await sheet(asked)
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(3)
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).not.toContain('It cannot come back.')
    expect(button(tree, 'Remove').props.disabled).toBe(true)
    expect(button(tree, 'Keep').props.disabled).toBeFalsy()
  })

  test('a question that is not pending draws its body and no skeleton', async () => {
    const tree = await sheet(request())
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0)
    expect(button(tree, 'Remove').props.disabled).toBeFalsy()
  })
})

// A confirm that leads to the next question in the same sheet, since a second Modal cannot be presented
// while the first is leaving.
test('a confirm that leads on acts without closing the sheet', async () => {
  const asked = request({ leadsOn: true })
  const onClose = jest.fn()
  const tree = await sheet(asked, onClose)
  await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
  expect(asked.onConfirm).toHaveBeenCalledTimes(1)
  expect(onClose).not.toHaveBeenCalled()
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
    jest.useFakeTimers()
    const first = request({ option: OPTION })
    const tree = await sheet(first)
    await ReactTestRenderer.act(async () => tree.root.findByType(Toggle).props.onValueChange(true))
    const onConfirm = jest.fn()
    await ReactTestRenderer.act(async () => {
      tree.update(<ConfirmSheet request={request({ option: OPTION, onConfirm })} onClose={jest.fn()} />)
    })
    expect(tree.root.findByType(Toggle).props.value).toBe(false)
    // A question that changes in the same sheet takes its confirm 500 ms after it arrives.
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(500)
    })
    await ReactTestRenderer.act(async () => button(tree, 'Remove').props.onPress())
    expect(onConfirm).toHaveBeenCalledWith(false)
  })
})

// A question that changes inside the same sheet ignores its confirm for 500 ms from the change,
// drawn as it is, so the second tap of a double tap never answers it. Cancel never waits, and a
// question that opens with its sheet is not held, since the sheet slides in under it.
describe('a question that changes in the same sheet', () => {
  beforeEach(() => jest.useFakeTimers())

  // A sheet whose first question leads on to `next`, as the allowances warning does to a removal's.
  async function leadingTo(next: ConfirmRequest, onClose: () => void) {
    function Host() {
      const [asked, setAsked] = React.useState<ConfirmRequest>(
        (): ConfirmRequest =>
          request({
            confirm: 'Remove anyway',
            leadsOn: true,
            onConfirm: (): void => setAsked(next),
          }),
      )
      return <ConfirmSheet request={asked} onClose={onClose} />
    }
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Host />)
    })
    return tree
  }

  const press = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
    ReactTestRenderer.act(async () => button(tree, label).props.onPress())

  const wait = (ms: number) =>
    ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(ms)
    })

  test('the next question ignores its confirm until 500 ms after the swap, drawn as it acts', async () => {
    const next = request()
    const onClose = jest.fn()
    const tree = await leadingTo(next, onClose)

    await press(tree, 'Remove anyway')
    await press(tree, 'Remove')
    expect(button(tree, 'Remove').props).toMatchObject({ variant: 'danger', disabled: undefined })
    await wait(300)
    await press(tree, 'Remove')
    await wait(199)
    await press(tree, 'Remove')
    expect(next.onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await wait(1)
    await press(tree, 'Remove')
    expect(next.onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // A press fires as the finger lifts, so a slow one that started too soon must not reach the confirm.
  test('a touch that starts inside the 500 ms never reaches the confirm, and the way out is never held', async () => {
    const tree = await leadingTo(request(), jest.fn())
    expect(touchReaches(button(tree, 'Remove anyway'))).toBe(true)

    await press(tree, 'Remove anyway')
    await wait(499)
    expect(touchReaches(button(tree, 'Remove'))).toBe(false)
    expect(touchReaches(button(tree, request().cancel))).toBe(true)
    await wait(1)
    expect(touchReaches(button(tree, 'Remove'))).toBe(true)
  })

  test.each([
    [
      'as the next request',
      (asked: ConfirmRequest) => ({ ...asked, body: 'Nothing held.', pending: false }),
    ],
    ['in place', (asked: ConfirmRequest) => Object.assign(asked, { pending: false })],
  ])('a pending body that ends %s ignores the confirm for 500 ms', async (_how, end) => {
    const waiting = request({ body: undefined, pending: true })
    const onClose = jest.fn()
    const tree = await sheet(waiting, onClose)

    const ended = end(waiting)
    await ReactTestRenderer.act(async () => {
      tree.update(<ConfirmSheet request={ended} onClose={onClose} />)
    })
    expect(button(tree, 'Remove').props.disabled).toBe(false)
    await press(tree, 'Remove')
    await wait(300)
    await press(tree, 'Remove')
    expect(ended.onConfirm).not.toHaveBeenCalled()

    await wait(200)
    await press(tree, 'Remove')
    expect(ended.onConfirm).toHaveBeenCalledTimes(1)
  })

  // Fake timers move the steady clock with advanceTimersByTime, while setSystemTime moves only the
  // wall clock, as a change of the phone's time does.
  test('a wall clock set back inside the window does not hold the confirm past 500 ms', async () => {
    const next = request()
    const onClose = jest.fn()
    const tree = await leadingTo(next, onClose)

    await press(tree, 'Remove anyway')
    jest.setSystemTime(Date.now() - 3_600_000)
    await wait(500)
    await press(tree, 'Remove')
    expect(next.onConfirm).toHaveBeenCalledTimes(1)
  })

  test('a wall clock set forward inside the window does not let the second tap through', async () => {
    const next = request()
    const onClose = jest.fn()
    const tree = await leadingTo(next, onClose)

    await press(tree, 'Remove anyway')
    await wait(100)
    jest.setSystemTime(Date.now() + 3_600_000)
    await press(tree, 'Remove')
    expect(next.onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  test('Cancel right after a swap closes the sheet', async () => {
    const next = request()
    const onClose = jest.fn()
    const tree = await leadingTo(next, onClose)

    await press(tree, 'Remove anyway')
    await press(tree, 'Keep')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(next.onConfirm).not.toHaveBeenCalled()
  })

  test('a question that opens with its sheet takes the confirm at once, first and after a close', async () => {
    const first = request()
    const onClose = jest.fn()
    const tree = await sheet(first, onClose)
    await press(tree, 'Remove')
    expect(first.onConfirm).toHaveBeenCalledTimes(1)

    const again = request()
    await ReactTestRenderer.act(async () => {
      tree.update(<ConfirmSheet request={null} onClose={onClose} />)
    })
    await ReactTestRenderer.act(async () => {
      tree.update(<ConfirmSheet request={again} onClose={onClose} />)
    })
    await press(tree, 'Remove')
    expect(again.onConfirm).toHaveBeenCalledTimes(1)
  })
})

// A sheet that asks in its own panel swaps its content for the question where its own buttons were,
// and nothing slides in under it, so the second tap of a double tap lands on the question's confirm.
// That question ignores its confirm for 500 ms from when it appears, as one that changes does.
describe('a question swapped into a panel already open', () => {
  beforeEach(() => jest.useFakeTimers())

  // An open panel whose own button swaps its content for `asked`, as Contacts does with a removal.
  async function panelAsking(asked: ConfirmRequest, onClose: () => void) {
    function Host() {
      const [asking, setAsking] = React.useState<ConfirmRequest | null>(null)
      return (
        <Sheet visible onClose={onClose} closeLabel="Close">
          {asking ? (
            <ConfirmBody
              request={asking}
              onClose={() => {
                setAsking(null)
                onClose()
              }}
            />
          ) : (
            <GradientButton label="Remove contact" variant="danger" onPress={() => setAsking(asked)} />
          )}
        </Sheet>
      )
    }
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Host />)
    })
    await ReactTestRenderer.act(async () => button(tree, 'Remove contact').props.onPress())
    return tree
  }

  const press = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
    ReactTestRenderer.act(async () => button(tree, label).props.onPress())

  const wait = (ms: number) =>
    ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(ms)
    })

  test('ignores its confirm until 500 ms after it appears, drawn as it acts', async () => {
    const asked = request()
    const onClose = jest.fn()
    const tree = await panelAsking(asked, onClose)

    await press(tree, 'Remove')
    expect(button(tree, 'Remove').props).toMatchObject({ variant: 'danger', disabled: undefined })
    await wait(300)
    await press(tree, 'Remove')
    await wait(199)
    await press(tree, 'Remove')
    expect(asked.onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await wait(1)
    await press(tree, 'Remove')
    expect(asked.onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('a confirm that leads on is held the same, and then acts once', async () => {
    const asked = request({ leadsOn: true })
    const onClose = jest.fn()
    const tree = await panelAsking(asked, onClose)

    await press(tree, 'Remove')
    expect(asked.onConfirm).not.toHaveBeenCalled()
    await wait(500)
    await press(tree, 'Remove')
    expect(asked.onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  test('Cancel right after it appears closes it', async () => {
    const asked = request()
    const onClose = jest.fn()
    const tree = await panelAsking(asked, onClose)

    await press(tree, 'Keep')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(asked.onConfirm).not.toHaveBeenCalled()
  })

  test('a way to look first, right after it appears, closes it and runs', async () => {
    const look = jest.fn()
    const asked = request({ extra: { label: 'Look first', onPress: look } })
    const onClose = jest.fn()
    const tree = await panelAsking(asked, onClose)

    await press(tree, 'Look first')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(look).toHaveBeenCalledTimes(1)
    expect(asked.onConfirm).not.toHaveBeenCalled()
  })
})
