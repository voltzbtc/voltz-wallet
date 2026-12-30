import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { AccessibilityInfo, PixelRatio, Platform, ScrollView, Share, Text } from 'react-native'
import Svg, { Text as SvgText } from 'react-native-svg'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { TransactionDetailSheet } from '../src/components/TransactionDetailSheet'
import { GradientButton } from '../src/components/GradientButton'
import { RECEIPT_GAPS, ReceiptCard, receiptCardLayout } from '../src/components/ReceiptCard'
import { rhythm, space } from '../src/theme'
import { CARD_DIR, RECEIPT_PREFIX } from '../src/wallet/addressCard'
import { RECEIPT_WIDTH } from '../src/wallet/receipt'
import type { HistoryItem } from '../src/wallet/payment'

// Share receipt on a payment's detail: read the payment again, draw the receipt in place of the
// detail, and send the PNG and the text only through the system share sheet. This suite runs without the
// receipt's native side, as an iPhone build does. receiptShareOut.test.tsx has the PDF and the print.

jest.mock('../specs/NativeVoltzShare')

const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as {
  shareSheet: {
    shared: () => { path: string; text: string; title: string; content: string }[]
    reset: () => void
  }
}

const PREIMAGE = '21'.repeat(32)
const HASH = 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d'
const LINK = `https://www.usevoltz.app/r#1.LNBC210U1PTHEPAYEESTEXT.${PREIMAGE}`
const PNG = 'iVBORw0KGgo='

const SENT: HistoryItem = {
  id: 'p21',
  direction: 'sent',
  status: 'complete',
  amountSat: 21_000,
  feesSat: 21,
  timestamp: 1_764_624_060,
  method: 'lightning',
  asset: null,
  destination: 'seunome@usevoltz.app',
  lnAddress: 'seunome@usevoltz.app',
  invoice: 'lnbc210u1pthepayeestext',
  paymentHash: HASH,
  preimage: PREIMAGE,
  description: 'private note',
}

const originalOs = Platform.OS
const onAndroid = () => Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  shareSheet.reset()
})

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

type Tree = ReactTestRenderer.ReactTestRenderer

async function render(item: HistoryItem | null, readPayment: (id: string) => Promise<HistoryItem>): Promise<Tree> {
  let tree!: Tree
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <TransactionDetailSheet item={item} onClose={() => undefined} readPayment={readPayment} />,
    )
  })
  return tree
}

const button = (tree: Tree, key: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === i18n.t(key))

const texts = (tree: Tree) =>
  tree.root
    .findAllByType(Text)
    .map(node => (typeof node.props.children === 'string' ? node.props.children : ''))
    .join(' ')

async function flush(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    for (let tick = 0; tick < 4; tick += 1) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
  })
}

async function press(tree: Tree, key: string): Promise<void> {
  await ReactTestRenderer.act(async () => button(tree, key)?.props.onPress())
  await flush()
}

describe('Share receipt on the detail (I1)', () => {
  test('is offered on a completed payment to someone', async () => {
    const tree = await render(SENT, async () => SENT)
    expect(button(tree, 'receipt.share')).toBeDefined()
  })

  test.each(['pending', 'failed'] as const)('is not offered on a %s payment', async status => {
    const tree = await render({ ...SENT, status }, async () => SENT)
    expect(button(tree, 'receipt.share')).toBeUndefined()
  })

  test('is not offered on a conversion between the wallet’s own assets', async () => {
    const tree = await render({ ...SENT, direction: 'converted' }, async () => SENT)
    expect(button(tree, 'receipt.share')).toBeUndefined()
  })
})

describe('the read before the receipt', () => {
  test('reads the payment again, and the button waits for it', async () => {
    let answer!: (item: HistoryItem) => void
    const read = jest.fn(() => new Promise<HistoryItem>(resolve => (answer = resolve)))
    const tree = await render(SENT, read)
    await press(tree, 'receipt.share')
    expect(read).toHaveBeenCalledWith('p21')
    expect(button(tree, 'receipt.share')?.props.loading).toBe(true)
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
    await ReactTestRenderer.act(async () => answer(SENT))
    await flush()
    expect(tree.root.findAllByType(ReceiptCard).length).toBeGreaterThan(0)
  })

  test('draws nothing and says so when the read fails', async () => {
    const tree = await render(SENT, () => Promise.reject(new Error('offline')))
    await press(tree, 'receipt.share')
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
    expect(texts(tree)).toContain(i18n.t('receipt.checkFailed'))
  })

  test('draws nothing when the read no longer finds it completed', async () => {
    const tree = await render(SENT, async () => ({ ...SENT, status: 'pending' }))
    await press(tree, 'receipt.share')
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
    expect(texts(tree)).toContain(i18n.t('receipt.checkFailed'))
  })

  test('says it could not check when the read never answers', async () => {
    jest.useFakeTimers()
    const tree = await render(SENT, () => new Promise<HistoryItem>(() => undefined))
    await ReactTestRenderer.act(async () => button(tree, 'receipt.share')?.props.onPress())
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(10_000)
    })
    expect(texts(tree)).toContain(i18n.t('receipt.checkFailed'))
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
  })

  test('drops a read that answers after the sheet closed', async () => {
    let answer!: (item: HistoryItem) => void
    const read = () => new Promise<HistoryItem>(resolve => (answer = resolve))
    const tree = await render(SENT, read)
    await press(tree, 'receipt.share')
    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={null} onClose={() => undefined} readPayment={read} />)
    })
    await ReactTestRenderer.act(async () => answer(SENT))
    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={SENT} onClose={() => undefined} readPayment={read} />)
    })
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
    expect(button(tree, 'receipt.share')?.props.loading).toBeFalsy()
  })

  test('drops a read for a payment the sheet no longer shows', async () => {
    let answer!: (item: HistoryItem) => void
    const read = () => new Promise<HistoryItem>(resolve => (answer = resolve))
    const other: HistoryItem = { ...SENT, id: 'p42', amountSat: 42_000 }
    const tree = await render(SENT, read)
    await press(tree, 'receipt.share')
    await ReactTestRenderer.act(async () => {
      tree.update(<TransactionDetailSheet item={other} onClose={() => undefined} readPayment={read} />)
    })
    await ReactTestRenderer.act(async () => answer(SENT))
    await flush()
    expect(tree.root.findAllByType(ReceiptCard).length).toBe(0)
  })

  test('states the payment as the read has it, not as the list did', async () => {
    const tree = await render(SENT, async () => ({ ...SENT, feesSat: 42 }))
    await press(tree, 'receipt.share')
    const [card] = tree.root.findAllByType(ReceiptCard)
    expect(card.props.view.rows[0]).toEqual({ label: 'Fee', value: '42 sats' })
  })
})

describe('the preview and what leaves', () => {
  async function opened(): Promise<Tree> {
    const tree = await render(SENT, async () => SENT)
    await press(tree, 'receipt.share')
    for (const node of tree.root.findAllByType(Svg)) {
      ;(node.instance as Svg).toDataURL = (done: (png: string) => void) => done(PNG)
    }
    return tree
  }

  test.each(['ios', 'android'])('offers neither a PDF nor a print on a %s build that has no native side for them', async os => {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
    const tree = await opened()
    await flush()
    expect(tree.root.findAllByType(GradientButton).map(node => node.props.label)).toEqual([
      i18n.t('receipt.shareImage'),
      i18n.t('receipt.shareText'),
    ])
  })

  // The card alone is most of a phone's height, so the buttons under it pass the sheet's cap.
  test('scrolls the card and both buttons as one', async () => {
    const tree = await opened()
    const [body, ...others] = tree.root.findAllByType(ScrollView)
    expect(others).toHaveLength(0)
    expect(body!.findAllByType(ReceiptCard).length).toBeGreaterThan(0)
    const buttons = tree.root.findAllByType(GradientButton)
    expect(buttons).toHaveLength(2)
    expect(body!.findAllByType(GradientButton)).toEqual(buttons)
  })

  test('draws the receipt without the note, the invoice or any local currency', async () => {
    const tree = await opened()
    const [card] = tree.root.findAllByType(ReceiptCard)
    expect(card.props.view.title).toBe('Payment sent')
    expect(card.props.view.amount).toBe('21 000 sats')
    expect(card.props.view.ids).toEqual([
      { label: 'Proof (preimage)', value: PREIMAGE },
      { label: 'Payment hash', value: HASH },
    ])
    // The invoice is too long to print: it rides in the link of the QR alone.
    expect(card.props.view.qr.payload).toBe(LINK)
    expect(card.props.view.qr.level).toBe('L')
    const { title, amount, rows, ids, qr } = card.props.view
    const printed = JSON.stringify({ title, amount, rows, ids, note: qr.note, label: card.props.label })
    for (const absent of ['private note', 'lnbc210u1pthepayeestext', '$']) {
      expect(printed.toLowerCase()).not.toContain(absent)
    }
  })

  test('on Android sends the PNG from the share folder with the text and its full proof', async () => {
    onAndroid()
    const tree = await opened()
    await press(tree, 'receipt.shareImage')
    const [sent] = shareSheet.shared()
    expect(sent.path.startsWith(`${CARD_DIR}/${RECEIPT_PREFIX}`)).toBe(true)
    expect(sent.text).toContain(`Payment hash: ${HASH}`)
    expect(sent.text).toContain(`Proof (preimage): ${PREIMAGE}`)
    // The link of the QR, letter by letter.
    expect(sent.text).toContain(`Check at: ${LINK}`)
    expect(sent.text).not.toContain('private note')
    expect(sent.title).toBe(i18n.t('receipt.share'))
  })

  test('on iOS exports the copy laid out at the export size, as tall as the proof needs', async () => {
    jest.spyOn(PixelRatio, 'get').mockReturnValue(3)
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await render(SENT, async () => SENT)
    await press(tree, 'receipt.share')
    const drawn: unknown[] = []
    for (const node of tree.root.findAllByType(Svg)) {
      ;(node.instance as Svg).toDataURL = (done: (png: string) => void, options?: object) => {
        drawn.push({ width: node.props.width, height: node.props.height, options })
        done(PNG)
      }
    }
    await press(tree, 'receipt.shareImage')
    const [card] = tree.root.findAllByType(ReceiptCard)
    const height = receiptCardLayout(card.props.view).height
    expect(height).toBeGreaterThan(1350)
    const size = { width: RECEIPT_WIDTH / 3, height: Math.round(height / 3) }
    expect(drawn).toEqual([{ ...size, options: size }])
    expect(share).toHaveBeenCalledTimes(1)
    const copy = tree.root.findAll(node => node.props.testID === 'receipt-card-export' && typeof node.type === 'string')
    expect(copy[0].props.importantForAccessibility).toBe('no-hide-descendants')
  })

  test('a drawing that never answers leaves one line and both buttons ready', async () => {
    onAndroid()
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const tree = await render(SENT, async () => SENT)
    await press(tree, 'receipt.share')
    for (const node of tree.root.findAllByType(Svg)) {
      ;(node.instance as Svg).toDataURL = () => undefined
    }
    const spoken = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear()
    jest.useFakeTimers()
    // The press answers only once the drawing gives up, so it is not waited for.
    await ReactTestRenderer.act(async () => {
      button(tree, 'receipt.shareImage')?.props.onPress()
    })
    await ReactTestRenderer.act(async () => {
      jest.advanceTimersByTime(5_000)
    })
    jest.useRealTimers()
    await flush()
    expect(texts(tree)).toContain(i18n.t('receipt.failed'))
    expect(spoken.mock.calls).toEqual([[i18n.t('receipt.failed')]])
    expect(button(tree, 'receipt.shareImage')?.props.disabled).toBe(false)
    expect(shareSheet.shared()).toEqual([])
  })

  test('opens no link and calls no network on the way out', async () => {
    onAndroid()
    const fetched = jest.fn()
    const realFetch = global.fetch
    global.fetch = fetched as never
    try {
      const tree = await opened()
      await press(tree, 'receipt.shareImage')
    } finally {
      global.fetch = realFetch
    }
    expect(fetched).not.toHaveBeenCalled()
  })

  test('the text alone carries the same lines', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
    const tree = await opened()
    await press(tree, 'receipt.shareText')
    const message = (share.mock.calls[0][0] as { message: string }).message
    expect(message.split('\n').slice(0, 3)).toEqual(['Payment sent', '21 000 sats', 'Fee: 21 sats'])
  })
})

// Every space on the card is a step of the design system, and the drawing keeps exactly those spaces.
describe('the card’s spacing', () => {
  const U = RECEIPT_WIDTH / 360
  const view = {
    title: 'Payment sent',
    amount: '21\u00a0000 sats',
    rows: [
      { label: 'Fee', value: '21 sats' },
      { label: 'Network', value: 'Lightning' },
    ],
    ids: [
      { label: 'Proof (preimage)', value: PREIMAGE },
      { label: 'Payment hash', value: HASH },
    ],
    qr: { payload: LINK, level: 'L' as const, note: 'Scan to check the proof.' },
  }

  test('takes each space from space or rhythm', () => {
    const tokens = new Set<number>([...Object.values(space), ...Object.values(rhythm)])
    for (const [name, value] of Object.entries(RECEIPT_GAPS)) {
      expect([name, tokens.has(value)]).toEqual([name, true])
    }
    expect(RECEIPT_GAPS.markToTitle).toBe(rhythm.headerToContent)
    expect(RECEIPT_GAPS.titleToAmount).toBe(rhythm.titleToSubtitle)
    expect(RECEIPT_GAPS.amountToList).toBe(rhythm.titleToContent)
    expect(RECEIPT_GAPS.listToQr).toBe(rhythm.section)
    expect(RECEIPT_GAPS.labelToValue).toBeLessThan(RECEIPT_GAPS.rowPadding * 2)
  })

  test('draws the parts exactly those spaces apart, with one list and no gap inside it', () => {
    const l = receiptCardLayout(view)
    expect(l.markTop).toBe(space.xl * U)
    expect(l.amountTop - l.titleTop).toBe((24 + rhythm.titleToSubtitle) * U)
    expect(l.entries[0].top - l.amountTop).toBe((48 + rhythm.titleToContent) * U)
    for (let i = 1; i < l.entries.length; i += 1) {
      expect(l.entries[i].top).toBe(l.entries[i - 1].top + l.entries[i - 1].height)
    }
    // An identifier row holds its padding, the label, the group's space, two lines of hash and padding again.
    expect(l.entries[2].height).toBe((space.md * 2 + 20 + space.sm + 2 * 14) * U)
    const lastEntry = l.entries[l.entries.length - 1]
    expect(l.qrTop - (lastEntry.top + lastEntry.height)).toBe(rhythm.section * U)
    expect(l.noteTop - (l.qrTop + l.qrFrame)).toBe(space.sm * U)
    expect(l.height - (l.noteTop + l.noteLines.length * 16 * U)).toBe(space.xl * U)
  })

  test('ends a card with no QR one margin under its list', () => {
    const l = receiptCardLayout({ ...view, qr: null })
    const lastEntry = l.entries[l.entries.length - 1]
    expect(l.height - (lastEntry.top + lastEntry.height)).toBe(space.xl * U)
  })
})

// A receipt never cuts what it states: a value too long to sit beside its label goes under it whole.
describe('a long row value', () => {
  const U = RECEIPT_WIDTH / 360
  const TAPROOT = 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'
  const LONG_NAME = 'mellowpanda55@usevoltz.app'
  const viewWith = (rows: { label: string; value: string }[]) => ({
    title: 'Payment sent',
    amount: '21 sats',
    rows,
    ids: [],
    qr: null,
  })

  async function drawn(rows: { label: string; value: string }[]): Promise<{ id: string | undefined; text: string }[]> {
    let tree!: Tree
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<ReceiptCard view={viewWith(rows)} width={300} label="receipt" />)
    })
    return tree.root
      .findAllByType(SvgText)
      .map(node => ({ id: node.props.testID as string | undefined, text: String(node.props.children) }))
  }

  test('states an on-chain address and a long lightning address in full, under their label', async () => {
    for (const value of [TAPROOT, LONG_NAME]) {
      const drawnTexts = await drawn([
        { label: 'Network', value: 'Bitcoin' },
        { label: 'Destination', value },
      ])
      expect(drawnTexts.filter(t => t.id === 'receipt-card-id').map(t => t.text).join('')).toBe(value)
      expect(drawnTexts.filter(t => t.id === 'receipt-card-value').map(t => t.text)).toEqual(['Bitcoin'])
      expect(drawnTexts.map(t => t.text)).toContain('Destination')
      expect(drawnTexts.filter(t => t.text.includes('\u2026')).length).toBe(0)
    }
  })

  test('keeps a value that fits beside its label on its line', async () => {
    const drawnTexts = await drawn([{ label: 'Destination', value: 'seunome@usevoltz.app' }])
    expect(drawnTexts.filter(t => t.id === 'receipt-card-value').map(t => t.text)).toEqual(['seunome@usevoltz.app'])
    expect(drawnTexts.filter(t => t.id === 'receipt-card-id').length).toBe(0)
  })

  test('gives a value under its label the place of an identifier, in its own order', () => {
    const l = receiptCardLayout(
      viewWith([
        { label: 'Destination', value: TAPROOT },
        { label: 'Output', value: '1' },
      ]),
    )
    expect(l.entries.map(entry => entry.kind)).toEqual(['id', 'row'])
    expect(l.entries[0].height).toBe((space.md * 2 + 20 + space.sm + 2 * 14) * U)
    expect(l.entries[1].top).toBe(l.entries[0].top + l.entries[0].height)
  })
})
