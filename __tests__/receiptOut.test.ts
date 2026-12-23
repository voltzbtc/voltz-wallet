import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Platform, Share } from 'react-native'
import RNFS from 'react-native-fs'
import { CARD_DIR, shareCardImage, sharePdfFile } from '../src/wallet/addressCard'
import { counterOffers } from '../src/wallet/merchant'
import {
  LOCK_READ_MS,
  lockState,
  PDF_WRITE_MS,
  RECEIPT_WIDTH_MM,
  receiptPdfName,
  writeReceiptPdf,
} from '../src/wallet/receiptOut'

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')

const { phone, pdf } = jest.requireMock('../specs/NativeVoltzReceipt') as {
  phone: typeof import('../specs/__mocks__/NativeVoltzReceipt').phone
  pdf: typeof import('../specs/__mocks__/NativeVoltzReceipt').pdf
}
const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as {
  shareSheet: typeof import('../specs/__mocks__/NativeVoltzShare').shareSheet
}

const ALLOWED = { phoneScreens: true }
const PNG = 'iVBORw0KGgo='
const PDF = 'voltz-receipt-2026-12-21.pdf'

const realOs = Platform.OS

beforeEach(() => {
  phone.reset()
  shareSheet.reset()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
})

afterEach(() => {
  jest.useRealTimers()
  Platform.OS = realOs
})

describe('the lock state (I7)', () => {
  test.each(['none', 'pinned', 'locked', 'guided'])('hands over %s as the platform says it', async state => {
    phone.lock(state)
    expect(await lockState()).toBe(state)
  })

  test('is read again each time, since the person can pin the app between two presses', async () => {
    expect(await lockState()).toBe('none')
    phone.lock('pinned')
    expect(await lockState()).toBe('pinned')
    expect(phone.reads).toBe(2)
  })

  test('a read that fails is unknown, which opens none of the phone screens', async () => {
    phone.lockFails()
    const lock = await lockState()
    expect(lock).toBe('unknown')
    expect(counterOffers(ALLOWED, lock, 'none')).toEqual({ print: null, send: false })
  })

  test.each(['', 'NONE', 'pinning'])('the answer %p, which this build does not know, is unknown', async state => {
    phone.lock(state)
    expect(await lockState()).toBe('unknown')
  })

  test('a read that never answers settles as unknown, and an answer after that changes nothing', async () => {
    jest.useFakeTimers()
    const answers = phone.holdsLock()
    const settled = jest.fn()
    const read = lockState().then(settled)

    await jest.advanceTimersByTimeAsync(LOCK_READ_MS - 1)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await read
    expect(settled).toHaveBeenCalledWith('unknown')

    answers('none')
    await jest.advanceTimersByTimeAsync(LOCK_READ_MS)
    expect(settled).toHaveBeenCalledTimes(1)
  })
})

describe('the PDF', () => {
  test('is the drawn image on a page of the paper width, under its own name in a folder of its own', async () => {
    const file = await writeReceiptPdf(PNG, PDF)
    expect(file).toMatch(new RegExp(`^${CARD_DIR}/\\d+-\\d+/${PDF}$`))
    expect(pdf.written()).toEqual([{ path: file, widthMm: RECEIPT_WIDTH_MM, image: PNG }])
    expect(await RNFS.exists(file)).toBe(true)
  })

  test('leaves nothing beside it in its folder, so the image it was made from is not kept', async () => {
    const file = await writeReceiptPdf(PNG, PDF)
    const folder = file.slice(0, file.lastIndexOf('/'))
    expect((await RNFS.readDir(folder)).map(entry => entry.name)).toEqual([PDF])
  })

  test('opens nothing, since the counter reads the lock between it and the share (I7)', async () => {
    Platform.OS = 'android'
    const share = jest.spyOn(Share, 'share')
    const file = await writeReceiptPdf(PNG, PDF)
    expect(shareSheet.shared()).toEqual([])
    expect(share).not.toHaveBeenCalled()
    await sharePdfFile(file, 'text', 'title', 'subject')
    expect(shareSheet.shared().map(entry => entry.path)).toEqual([file])
  })

  test('removes the receipt an earlier share left, and goes with the next share itself (I11)', async () => {
    Platform.OS = 'android'
    const first = await writeReceiptPdf(PNG, PDF)
    const second = await writeReceiptPdf(PNG, PDF)
    expect(second).not.toBe(first)
    expect(await RNFS.exists(first)).toBe(false)
    await shareCardImage(PNG, 'text', 'title')
    expect(await RNFS.exists(second)).toBe(false)
  })

  test('one the platform could not write reaches the caller', async () => {
    pdf.fails()
    await expect(writeReceiptPdf(PNG, PDF)).rejects.toThrow('E_FAILED')
  })

  test('one the platform never answers is a failure in the end, not a wait with no end', async () => {
    jest.useFakeTimers()
    pdf.holds()
    const settled = jest.fn()
    const write = writeReceiptPdf(PNG, PDF).catch(settled)
    await jest.advanceTimersByTimeAsync(PDF_WRITE_MS - 1)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    await write
    expect(settled).toHaveBeenCalledWith(new Error('pdf not written'))
  })

  test("is named by the day on the phone's own calendar", () => {
    expect(receiptPdfName(new Date(2026, 0, 5, 23, 59).getTime())).toBe('voltz-receipt-2026-01-05.pdf')
    expect(receiptPdfName(new Date(2026, 11, 21, 0, 1).getTime())).toBe(PDF)
  })
})

test('receiptOut.ts is the one reader of the receipt module', () => {
  const root = join(__dirname, '..')
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? sources(join(dir, entry.name)) : [join(dir, entry.name)],
    )
  const readers = [...sources(join(root, 'src')), join(root, 'App.tsx')].filter(file =>
    /from '[^']*specs\/NativeVoltzReceipt'/.test(readFileSync(file, 'utf8')),
  )
  expect(readers.map(file => relative(root, file))).toEqual(['src/wallet/receiptOut.ts'])
})
