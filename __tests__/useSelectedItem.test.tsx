import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { useSelectedItem } from '../src/hooks/useSelectedItem'
import type { HistoryItem } from '../src/wallet/payment'

const pay = (id: string, status: HistoryItem['status'] = 'complete'): HistoryItem => ({
  id,
  direction: 'sent',
  status,
  amountSat: 21_000,
  feesSat: 0,
  timestamp: 1_700_000_300,
  method: 'spark',
  asset: null,
})
const A = pay('a')
const B = pay('b')
const LINKED = pay('linked')

let held: ReturnType<typeof useSelectedItem>
function Probe({ items }: { items: HistoryItem[] | null }): null {
  held = useSelectedItem(items)
  return null
}

const chosen = () => held[0]
const choose = (item: HistoryItem | null) => held[1](item)
const follow = (read: Promise<HistoryItem | null>) => held[2](read)

async function render(items: HistoryItem[] | null) {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Probe items={items} />)
  })
  return tree
}
const act = (run: () => void) => ReactTestRenderer.act(async () => run())

function link() {
  let answer!: (item: HistoryItem | null) => void
  let fail!: (cause: Error) => void
  const read = new Promise<HistoryItem | null>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  return { read, answer, fail }
}

test('nothing is chosen until a row is, and the choice is a live row of the list', async () => {
  const tree = await render([pay('a', 'pending'), B])
  expect(chosen()).toBeNull()

  await act(() => choose(A))
  expect(chosen()?.status).toBe('pending')
  await act(() => tree.update(<Probe items={[pay('new'), A, B]} />))
  expect(chosen()).toBe(A)
})

test('a row that leaves the list leaves its last copy, and a list read again never brings back a cleared choice', async () => {
  const tree = await render([A, B])
  await act(() => choose(A))
  await act(() => tree.update(<Probe items={[B]} />))
  expect(chosen()).toBe(A)

  await act(() => choose(null))
  await act(() => tree.update(<Probe items={[A, B]} />))
  expect(chosen()).toBeNull()
})

describe('a link', () => {
  test('chooses the payment its read finds, live when the list holds it and as read when it does not', async () => {
    const tree = await render([A, pay('b', 'pending')])
    await act(() => choose(A))
    const toRow = link()
    await act(() => follow(toRow.read))
    expect(chosen()).toBe(A)
    await act(() => toRow.answer(B))
    expect(chosen()?.id).toBe('b')
    expect(chosen()?.status).toBe('pending')

    const past = link()
    await act(() => follow(past.read))
    await act(() => past.answer(LINKED))
    expect(chosen()).toBe(LINKED)
    await act(() => tree.update(<Probe items={[A, B]} />))
    expect(chosen()).toBe(LINKED)
  })

  test('that finds nothing, or fails, leaves the choice', async () => {
    await render([A, B])
    await act(() => choose(A))
    const none = link()
    await act(() => follow(none.read))
    await act(() => none.answer(null))
    const failed = link()
    await act(() => follow(failed.read))
    await act(() => failed.fail(new Error('offline')))
    expect(chosen()).toBe(A)
  })

  // The answer comes in the same turn as the write, before any render, which is as late as a guard kept
  // by a render or an effect could still miss it.
  test.each<[string, HistoryItem | null]>([
    ['another row', B],
    ['the same row again', A],
    ['a close, a switch or a lock', null],
  ])('answered after %s is dropped', async (_, next) => {
    await render([A, B])
    await act(() => choose(A))
    const late = link()
    await act(() => follow(late.read))
    await act(() => {
      choose(next)
      late.answer(LINKED)
    })
    expect(chosen()).toBe(next)
  })

  test('answered after another link was pressed is dropped, whichever answers first', async () => {
    await render([A, B])
    await act(() => choose(A))
    const first = link()
    const second = link()
    await act(() => follow(first.read))
    await act(() => follow(second.read))
    await act(() => first.answer(LINKED))
    expect(chosen()).toBe(A)
    await act(() => second.answer(B))
    expect(chosen()).toBe(B)
  })
})

// A payment with no row is told apart by whether it ever had one, since one that lost its row and one a
// link found are drawn in different places.
test('says whether the choice has its row, lost it, or never had one', async () => {
  const standing = () => held[3]
  const tree = await render([A, B])
  expect(standing()).toBeNull()

  await act(() => choose(A))
  expect(standing()).toBe('listed')
  await act(() => tree.update(<Probe items={[B]} />))
  expect(standing()).toBe('left')

  await act(() => follow(Promise.resolve(LINKED)))
  expect(standing()).toBe('elsewhere')
  await act(() => tree.update(<Probe items={[B, LINKED]} />))
  expect(standing()).toBe('listed')
  await act(() => tree.update(<Probe items={[B]} />))
  expect(standing()).toBe('left')

  await act(() => choose(null))
  expect(standing()).toBeNull()
})
