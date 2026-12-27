import React, { useEffect } from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Text } from 'react-native'
import i18n from '../src/i18n'
import { TransactionDetailSheet } from '../src/components/TransactionDetailSheet'
import { Touch } from '../src/components/Touch'
import { Skeleton } from '../src/components/Skeleton'
import { FigureRow } from '../src/components/FigureRow'
import { useSelectedItem } from '../src/hooks/useSelectedItem'
import type { HistoryItem, HistoryLink } from '../src/wallet/payment'
import { hasReceipt } from '../src/wallet/receipt'
import { USDB as USDB_TOKEN } from '../src/wallet/tokens'

const HASH = '0x9F2C4E0B7D1A3C5E8F60A2B4C6D8E0F1A3B5C7D9E1F3A5B7C9D1E3F5A7B9A81B'
const USDB = { assetId: USDB_TOKEN.identifier, ticker: 'USDB', amount: '21', baseUnits: '21000000', decimals: 6 }

const send = (refund: NonNullable<NonNullable<HistoryItem['crossChainSend']>['refund']>): HistoryItem => ({
  id: 'aa11:0',
  direction: 'sent',
  status: 'failed',
  amountSat: 21_000_000,
  feesSat: 0,
  timestamp: 1_766_311_500,
  method: 'spark',
  asset: USDB,
  destination: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  crossChainSend: { chain: 'ethereum', asset: 'USDT', estimatedOut: '20.9', refund },
  delivery: 'refunded',
})
const REFUND: HistoryItem = {
  id: 'refund:1',
  direction: 'received',
  status: 'complete',
  amountSat: 21_000_000,
  feesSat: 0,
  timestamp: 1_766_327_520,
  method: 'spark',
  asset: USDB,
  refundOf: { send: { paymentId: 'aa11:0', walletId: 'primary' }, chain: 'ethereum' },
}
const FOUND = { paymentId: 'refund:1', walletId: 'primary' }

type ReadLink = (link: HistoryLink) => Promise<HistoryItem | null>

// The caller of the sheet holds the payment shown, so a link is followed through the holder both screens
// that open this sheet use.
function Held({ item, readLink }: { item: HistoryItem; readLink: ReadLink }): React.JSX.Element {
  const [shownItem, choose, follow] = useSelectedItem(null)
  useEffect(() => choose(item), [item, choose])
  return (
    <TransactionDetailSheet item={shownItem} onClose={() => choose(null)} readLink={readLink} onFollow={follow} />
  )
}

async function render(
  item: HistoryItem,
  readLink: ReadLink = async () => null,
): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<Held item={item} readLink={readLink} />)
  })
  return tree
}

function shown(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAllByType(Text)
    .map(node => (typeof node.props.children === 'string' ? node.props.children : ''))
    .join(' | ')
}

const rowNamed = (tree: ReactTestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(Touch).find(n => n.findAllByType(Text).some(node => node.props.children === label))

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

describe('the detail of a refunded send', () => {
  test('with its refund in the wallet reads returned and opens the refund in place', async () => {
    const readLink = jest.fn(async () => REFUND)
    const tree = await render(send({ txHash: HASH, found: FOUND }), readLink)

    expect(shown(tree)).toContain('Returned')
    expect(shown(tree)).toContain('Return transaction ID')
    await ReactTestRenderer.act(async () => rowNamed(tree, 'Refund')!.props.onPress())

    expect(readLink).toHaveBeenCalledWith(FOUND)
    expect(shown(tree)).toContain('Returned send')
    expect(shown(tree)).toContain('Completed')
  })

  test('with a read that answered without it says it is not in the wallet yet', async () => {
    const tree = await render(send({ txHash: HASH, absent: true }))

    expect(shown(tree)).toContain('Refund in progress')
    expect(shown(tree)).toContain('Not in the wallet yet')
    expect(shown(tree)).toContain('Return transaction ID')
    expect(rowNamed(tree, 'Refund')).toBeUndefined()
  })

  test('with an empty read before the first sync draws a skeleton and claims nothing', async () => {
    const tree = await render(send({ txHash: HASH, waiting: true }))

    expect(shown(tree)).toContain('Refund in progress')
    expect(shown(tree)).not.toContain('Not in the wallet yet')
    const row = tree.root.findAllByType(FigureRow).find(node => node.props.label === 'Refund')
    expect(row?.findAllByType(Skeleton)).toHaveLength(1)
    expect(rowNamed(tree, 'Refund')).toBeUndefined()
  })

  test('with no hash says it is not in the wallet and has nothing to copy', async () => {
    const tree = await render(send({ absent: true }))

    expect(shown(tree)).toContain('Not in the wallet yet')
    expect(shown(tree)).not.toContain('Return transaction ID')
  })

  test('with a read that failed or has not answered shows no refund row', async () => {
    const tree = await render(send({ txHash: HASH }))

    expect(shown(tree)).toContain('Refund in progress')
    expect(shown(tree)).not.toContain('Not in the wallet yet')
    expect(rowNamed(tree, 'Refund')).toBeUndefined()
  })
})

describe('the detail of a refund', () => {
  test('is titled returned, with no receipt, and opens its send', async () => {
    const readLink = jest.fn(async () => send({ txHash: HASH, found: FOUND }))
    const tree = await render(REFUND, readLink)

    expect(shown(tree)).toContain('Returned')
    expect(shown(tree)).not.toContain('Received')
    // The same transfer with nothing naming it has one, so only the link takes it away.
    expect(hasReceipt({ ...REFUND, refundOf: undefined })).toBe(true)
    expect(hasReceipt(REFUND)).toBe(false)
    await ReactTestRenderer.act(async () => rowNamed(tree, 'Returned send')!.props.onPress())

    expect(readLink).toHaveBeenCalledWith(REFUND.refundOf!.send)
    expect(shown(tree)).toContain('Destination network')
  })

  test('a link whose read opens nothing leaves the detail as it was', async () => {
    const tree = await render(REFUND, async () => null)
    const before = shown(tree)

    await ReactTestRenderer.act(async () => rowNamed(tree, 'Returned send')!.props.onPress())

    expect(shown(tree)).toBe(before)
  })

  test('a link answered after the sheet moved on to another payment is dropped', async () => {
    let answer!: (item: HistoryItem) => void
    const readLink = jest.fn(() => new Promise<HistoryItem | null>(resolve => (answer = resolve)))
    let tree!: ReactTestRenderer.ReactTestRenderer
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Held item={REFUND} readLink={readLink} />)
    })
    await ReactTestRenderer.act(async () => rowNamed(tree, 'Returned send')!.props.onPress())
    const other = send({ txHash: HASH, absent: true })
    await ReactTestRenderer.act(async () => {
      tree.update(<Held item={other} readLink={readLink} />)
    })

    await ReactTestRenderer.act(async () => answer(send({ txHash: HASH, found: FOUND })))

    expect(shown(tree)).toContain('Not in the wallet yet')
  })
})
