import React from 'react'
import ReactTestRenderer from 'react-test-renderer'
import { Dimensions, Platform, ScrollView, Share, Text } from 'react-native'
import Svg from 'react-native-svg'
import RNFS from 'react-native-fs'
import i18n from '../src/i18n'
import { ErrorBox } from '../src/components/ErrorBox'
import { GradientButton } from '../src/components/GradientButton'
import { Notice } from '../src/components/Notice'
import { PaperReceipt, paperReceiptLayout } from '../src/components/PaperReceipt'
import { ReceiptCard, receiptCardLayout } from '../src/components/ReceiptCard'
import { TransactionDetailSheet } from '../src/components/TransactionDetailSheet'
import { space } from '../src/theme'
import type { HistoryItem } from '../src/wallet/payment'
import { RECEIPT_WIDTH } from '../src/wallet/receipt'
import { RECEIPT_WIDTH_MM } from '../src/wallet/receiptOut'

// Share as PDF and Print on the receipt of a payment in the history, in a build that has the receipt's
// native side. Both draw on paper the receipt the image states, and leave the image as it is.

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')

const { phone, pdf, printer } = jest.requireMock('../specs/NativeVoltzReceipt') as Pick<
  typeof import('../specs/__mocks__/NativeVoltzReceipt'),
  'phone' | 'pdf' | 'printer'
>
const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as Pick<
  typeof import('../specs/__mocks__/NativeVoltzShare'),
  'shareSheet'
>

const PNG = 'iVBORw0KGgo='
const SENT: HistoryItem = {
  id: 'p21',
  direction: 'sent',
  status: 'complete',
  amountSat: 21_000,
  feesSat: 21,
  timestamp: Date.UTC(2026, 11, 8, 12) / 1000,
  method: 'lightning',
  asset: null,
  destination: 'seunome@usevoltz.app',
  lnAddress: 'seunome@usevoltz.app',
  invoice: 'lnbc210u1ptheirinvoice',
  paymentHash: 'de1349c105ffe29ab10b68492986aa6c081672d045b02d474570fbf5bda3a40d',
  preimage: '21'.repeat(32),
  description: 'private note',
}
const FILE = 'voltz-receipt-2026-12-08.pdf'

type Draw = (done: (png: string) => void, size: unknown) => void
const drawsPng: Draw = done => done(PNG)
const originalOs = Platform.OS
let tree: ReactTestRenderer.ReactTestRenderer

beforeAll(async () => {
  await i18n.changeLanguage('en-US')
})

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  phone.reset()
  shareSheet.reset()
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
})

afterEach(async () => {
  await ReactTestRenderer.act(async () => tree.unmount())
  Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true })
  jest.restoreAllMocks()
})

const sheet = (item: HistoryItem | null) => (
  <TransactionDetailSheet item={item} onClose={() => undefined} readPayment={async id => ({ ...SENT, id })} />
)

async function settle(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    for (let tick = 0; tick < 12; tick += 1) {
      await new Promise<void>(resolve => setImmediate(resolve))
    }
  })
}

const button = (key: string) =>
  tree.root.findAllByType(GradientButton).find(node => node.props.label === i18n.t(key))
const labels = () => tree.root.findAllByType(GradientButton).map(node => node.props.label as string)
const named = (...keys: string[]) => keys.map(key => i18n.t(key))
const LINES = ['receipt.sentToPrinter', 'receipt.notPrinted', 'receipt.printNoAnswer', 'receipt.failed']
const said = () => {
  const texts = tree.root.findAllByType(Text).map(node => node.props.children)
  return LINES.filter(key => texts.includes(i18n.t(key)))
}

async function press(key: string): Promise<void> {
  await ReactTestRenderer.act(async () => {
    button(key)!.props.onPress()
  })
  await settle()
}

async function openReceipt(): Promise<void> {
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(sheet(SENT))
  })
  await press('receipt.share')
}

// The paper is drawn from a copy made at the press, and asked for its PNG once it is laid out.
async function drawsPaper(draw: Draw = drawsPng): Promise<void> {
  const [copy] = tree.root.findAll(node => node.props.testID === 'paper-copy' && typeof node.type === 'string')
  for (const node of copy!.findAllByType(Svg)) {
    ;(node.instance as Svg).toDataURL = draw as never
  }
  await ReactTestRenderer.act(async () => {
    copy!.props.onLayout()
  })
  await settle()
}

async function printPaper(): Promise<void> {
  await press(button('receipt.printAgain') ? 'receipt.printAgain' : 'receipt.print')
  await drawsPaper()
}

test('offers the PDF and the print between the image and the text, in the one body that scrolls', async () => {
  await openReceipt()
  expect(labels()).toEqual(named('receipt.shareImage', 'receipt.sharePdf', 'receipt.print', 'receipt.shareText'))
  const [body, ...others] = tree.root.findAllByType(ScrollView)
  expect(others.length).toBe(0)
  expect(body!.findAllByType(GradientButton).length).toBe(4)
  // Nothing goes to paper before a press.
  expect(tree.root.findAllByType(PaperReceipt).length).toBe(0)
})

test('offers no print on a phone with no print screen', async () => {
  printer.absent()
  await openReceipt()
  expect(labels()).toEqual(named('receipt.shareImage', 'receipt.sharePdf', 'receipt.shareText'))
})

// The lock is the counter's question. Here the phone is in its owner's hands.
test('asks nothing of the phone’s lock', async () => {
  phone.lock('pinned')
  await openReceipt()
  await printPaper()
  expect(printer.jobs()).toHaveLength(1)
  expect(phone.reads).toBe(0)
})

test.each([
  ['receipt.sharePdf', 'brand'],
  ['receipt.print', 'ink'],
])('%s draws on paper what the image states, with the %s wordmark', async (key, mark) => {
  await openReceipt()
  const image = tree.root.findAllByType(ReceiptCard)[0]!.props.view
  await press(key)
  const [paper, ...others] = tree.root.findAllByType(PaperReceipt)
  expect(others.length).toBe(0)
  expect(paper!.props.mark).toBe(mark)
  expect(paper!.props.view).toEqual(image)
  // The proof goes to paper with it.
  expect(paper!.props.view.qr.payload).toContain('lnbc210u1ptheirinvoice')
  expect(JSON.stringify(paper!.props.view)).not.toContain('private note')
  const sizes: unknown[] = []
  await drawsPaper((done, size) => {
    sizes.push(size)
    done(PNG)
  })
  expect(sizes).toEqual([{ width: 768, height: Math.round(paperReceiptLayout(image).height * 2) }])
  expect(tree.root.findAllByType(PaperReceipt).length).toBe(0)
  // The image on screen stays the dark card.
  expect(tree.root.findAllByType(ReceiptCard).map(node => node.props.view)).toEqual([image])
})

test('the PDF leaves through the share sheet, by the day of the payment, with the text and a subject', async () => {
  await openReceipt()
  await press('receipt.sharePdf')
  await drawsPaper()
  expect(pdf.written().map(({ image, widthMm }) => ({ image, widthMm }))).toEqual([
    { image: PNG, widthMm: RECEIPT_WIDTH_MM },
  ])
  const [shared, ...others] = shareSheet.shared()
  expect(others).toEqual([])
  expect(shared!.path.endsWith(`/${FILE}`)).toBe(true)
  expect(shared).toMatchObject({ mime: 'application/pdf', title: 'Share receipt', subject: 'Payment sent' })
  expect(shared!.text).toContain('Invoice: lnbc210u1ptheirinvoice')
  expect(said()).toEqual([])
  expect(printer.jobs()).toEqual([])
})

test('the print goes to the print screen alone, by the day of the payment', async () => {
  const shared = jest.spyOn(Share, 'share')
  await openReceipt()
  await printPaper()
  expect(printer.jobs()).toEqual([{ name: FILE, widthMm: RECEIPT_WIDTH_MM, image: PNG }])
  expect(shareSheet.shared()).toEqual([])
  expect(shared).not.toHaveBeenCalled()
})

test.each<[string, string[], string, 'warning' | 'danger' | null]>([
  ['completed', ['receipt.sentToPrinter'], 'receipt.print', null],
  ['cancelled', [], 'receipt.print', null],
  ['saved', [], 'receipt.print', null],
  ['unsent', [], 'receipt.print', null],
  ['failed', ['receipt.notPrinted'], 'receipt.printAgain', 'danger'],
  ['blocked', ['receipt.printNoAnswer'], 'receipt.printAgain', 'warning'],
  ['noAnswer', ['receipt.printNoAnswer'], 'receipt.printAgain', 'warning'],
])('a print answered %s says %j over %s', async (word, lines, label, tone) => {
  await openReceipt()
  printer.answers(word)
  await printPaper()
  expect(said()).toEqual(lines)
  expect(labels()[2]).toBe(i18n.t(label))
  expect(tree.root.findAllByType(Notice).map(node => node.props.tone)).toEqual(tone ? [tone] : [])
  expect(printer.jobs()).toHaveLength(1)
})

test('while it prints it says nothing, takes no second print, and still shares', async () => {
  await openReceipt()
  const answer = printer.holds()
  await printPaper()
  expect(said()).toEqual([])
  expect(button('receipt.print')!.props).toMatchObject({ loading: true, disabled: true })
  await press('receipt.print')
  expect(tree.root.findAllByType(PaperReceipt).length).toBe(0)
  jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never)
  await press('receipt.shareText')
  expect(Share.share).toHaveBeenCalledTimes(1)
  await ReactTestRenderer.act(async () => answer('completed'))
  await settle()
  // The share came after, so what the printer did is not said under it.
  expect(said()).toEqual([])
  expect(button('receipt.print')!.props).toMatchObject({ loading: false, disabled: false })
  expect(printer.jobs()).toHaveLength(1)
})

// The sheet stands at its tallest under a receipt with a proof, so what an answer adds would push the last
// buttons out of sight.
test('an answer over the buttons takes its height from the preview, which has it back at the next press', async () => {
  const start = Dimensions.get('window')
  await ReactTestRenderer.act(async () => {
    const phoneSize = { ...start, width: 411, height: 914 }
    Dimensions.set({ window: phoneSize, screen: phoneSize })
  })
  try {
    await openReceipt()
    const drawn = (): number => {
      const { view, width } = tree.root.findAllByType(ReceiptCard).at(-1)!.props
      return (width * receiptCardLayout(view).height) / RECEIPT_WIDTH
    }
    const saysAt = async (height: number): Promise<void> => {
      const [answer] = tree.root.findAll(n => n.props.testID === 'receipt-answer' && typeof n.type === 'string')
      await ReactTestRenderer.act(async () => answer!.props.onLayout({ nativeEvent: { layout: { height } } }))
    }
    const alone = drawn()
    expect(alone).toBeCloseTo(914 * 0.45)
    printer.answers('noAnswer')
    await printPaper()
    expect(said()).toEqual(['receipt.printNoAnswer'])
    await saysAt(79)
    expect(drawn()).toBeCloseTo(alone - 79 - space.lg)
    // Never less than half of it, over an answer of the largest text.
    await saysAt(400)
    expect(drawn()).toBeCloseTo(alone / 2)
    await press('receipt.printAgain')
    expect(said()).toEqual([])
    expect(drawn()).toBeCloseTo(alone)
  } finally {
    await ReactTestRenderer.act(async () => Dimensions.set({ window: start, screen: start }))
  }
})

test('an answer after the sheet moved to another payment, or closed, says nothing', async () => {
  await openReceipt()
  const answer = printer.holds()
  await printPaper()
  await ReactTestRenderer.act(async () => tree.update(sheet({ ...SENT, id: 'p42' })))
  await press('receipt.share')
  expect(button('receipt.print')!.props.loading).toBe(false)
  await ReactTestRenderer.act(async () => answer('failed'))
  await settle()
  expect(said()).toEqual([])
  expect(button('receipt.print')).toBeDefined()
})

test.each([
  ['receipt.print', () => printer.jobs()],
  ['receipt.sharePdf', () => pdf.written()],
])('%s still being drawn when the sheet closes goes nowhere', async (key, out) => {
  await openReceipt()
  let answer!: (png: string) => void
  await press(key)
  await drawsPaper(done => (answer = done))
  await ReactTestRenderer.act(async () => tree.update(sheet(null)))
  await ReactTestRenderer.act(async () => answer(PNG))
  await settle()
  expect(out()).toEqual([])
  expect(shareSheet.shared()).toEqual([])
})

test.each<[string, () => Promise<void>]>([
  ['receipt.print', () => drawsPaper()],
  ['receipt.shareImage', async () => undefined],
])('the image %s writes after the sheet closed goes nowhere', async (key, draws) => {
  await openReceipt()
  for (const node of tree.root.findAllByType(Svg)) {
    ;(node.instance as Svg).toDataURL = drawsPng as never
  }
  const write = RNFS.writeFile
  let release!: () => void
  jest.spyOn(RNFS, 'writeFile').mockImplementationOnce(async (...args) => {
    await new Promise<void>(resolve => (release = resolve))
    return write(...args)
  })
  await press(key)
  await draws()
  await ReactTestRenderer.act(async () => tree.update(sheet(null)))
  await ReactTestRenderer.act(async () => release())
  await settle()
  expect(printer.jobs()).toEqual([])
  expect(shareSheet.shared()).toEqual([])
})

test('a PDF written after the sheet closed is not shared', async () => {
  await openReceipt()
  const write = pdf.holds()
  await press('receipt.sharePdf')
  await drawsPaper()
  await ReactTestRenderer.act(async () => tree.update(sheet(null)))
  await ReactTestRenderer.act(async () => write())
  await settle()
  expect(shareSheet.shared()).toEqual([])
})

test('a PDF that is not written says so and goes again at the press', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  await openReceipt()
  pdf.fails()
  await press('receipt.sharePdf')
  await drawsPaper()
  expect(said()).toEqual(['receipt.failed'])
  expect(tree.root.findByType(ErrorBox).props.message).toBe(i18n.t('receipt.failed'))
  expect(warn).toHaveBeenCalledTimes(1)
  expect(shareSheet.shared()).toEqual([])
  phone.reset()
  await press('receipt.sharePdf')
  await drawsPaper()
  expect(said()).toEqual([])
  expect(shareSheet.shared()).toHaveLength(1)
})
