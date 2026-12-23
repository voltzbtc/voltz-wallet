import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { AppState, Platform, Share } from 'react-native'
import RNFS from 'react-native-fs'
import { CARD_DIR, RECEIPT_PREFIX, shareCardImage, sharePdfFile } from '../src/wallet/addressCard'
import { counterOffers } from '../src/wallet/merchant'
import {
  canPrint,
  LOCK_READ_MS,
  lockState,
  PDF_WRITE_MS,
  PRINT_ANSWERS,
  printReceipt,
  RECEIPT_WIDTH_MM,
  receiptPdfName,
  writeReceiptPdf,
} from '../src/wallet/receiptOut'

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')

const { phone, pdf, printer } = jest.requireMock('../specs/NativeVoltzReceipt') as {
  phone: typeof import('../specs/__mocks__/NativeVoltzReceipt').phone
  pdf: typeof import('../specs/__mocks__/NativeVoltzReceipt').pdf
  printer: typeof import('../specs/__mocks__/NativeVoltzReceipt').printer
}
const device: { ownDepth: number } = jest.requireMock('../specs/NativeVoltzPrivacy').device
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
  jest.restoreAllMocks()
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

describe('whether the phone can print', () => {
  test('is what the phone says', async () => {
    expect(await canPrint()).toBe(true)
    printer.absent()
    expect(await canPrint()).toBe(false)
  })

  test('is no while nobody knows, on a read that fails and on one that never answers', async () => {
    printer.availabilityFails()
    expect(await canPrint()).toBe(false)

    jest.useFakeTimers()
    const answers = printer.holdsAvailability()
    const settled = jest.fn()
    const read = canPrint().then(settled)
    await jest.advanceTimersByTimeAsync(LOCK_READ_MS)
    await read
    answers(true)
    await jest.advanceTimersByTimeAsync(LOCK_READ_MS)
    expect(settled.mock.calls).toEqual([[false]])
  })
})

describe('the print screen', () => {
  const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

  test('opens once on the drawn image, at the paper width and under the name asked for', async () => {
    await printReceipt(PNG, PDF)
    expect(printer.jobs()).toEqual([{ name: PDF, widthMm: RECEIPT_WIDTH_MM, image: PNG }])
  })

  test('prints from a file in the share folder, which the next share removes (I11)', async () => {
    Platform.OS = 'android'
    await printReceipt(PNG, PDF)
    const [file] = await RNFS.readDir(CARD_DIR)
    expect(file.name.startsWith(RECEIPT_PREFIX)).toBe(true)
    await shareCardImage(PNG, 'text', 'title')
    expect(await RNFS.exists(file.path)).toBe(false)
  })

  test.each([...PRINT_ANSWERS])('hands over %s as the platform says it', async word => {
    printer.answers(word)
    expect(await printReceipt(PNG, PDF)).toBe(word)
  })

  test.each(['', 'COMPLETED', 'complete', 'unavailable'])(
    'the answer %p, which this build does not know, is no answer and never a print that went out (I2)',
    async word => {
      printer.answers(word)
      expect(await printReceipt(PNG, PDF)).toBe('noAnswer')
    },
  )

  test('one that does not open is a failure, and is not tried again', async () => {
    printer.fails()
    expect(await printReceipt(PNG, PDF)).toBe('failed')
    expect(printer.jobs()).toHaveLength(1)
  })

  test('nothing opens when the file cannot be written, and the caller hears of it', async () => {
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
    await expect(printReceipt(PNG, PDF)).rejects.toThrow('ENOSPC')
    expect(printer.jobs()).toEqual([])
  })

  test('waits for as long as the platform does, since the person may stay on that screen', async () => {
    jest.useFakeTimers()
    const ends = printer.holds()
    const settled = jest.fn()
    printReceipt(PNG, PDF).then(settled)
    await jest.advanceTimersByTimeAsync(3_600_000)
    expect(settled).not.toHaveBeenCalled()
    ends('completed')
    await jest.advanceTimersByTimeAsync(0)
    expect(settled).toHaveBeenCalledWith('completed')
  })

  describe('is an activity of the app', () => {
    let listeners: ((state: string) => void)[]
    const appState = (state: string): void => listeners.slice().forEach(listener => listener(state))
    beforeEach(() => {
      listeners = []
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, cb: (state: string) => void) => {
        listeners.push(cb)
        return { remove: () => (listeners = listeners.filter(listener => listener !== cb)) }
      }) as never)
    })

    test('from before it opens until the app is back in front, and not until the printer answers', async () => {
      const ends = printer.holds()
      const print = printReceipt(PNG, PDF)
      await flush()
      expect(printer.jobs()).toHaveLength(1)
      expect(device.ownDepth).toBe(1)

      // An active with no leave before it is not a return.
      appState('active')
      await flush()
      expect(device.ownDepth).toBe(1)

      appState('background')
      await flush()
      expect(device.ownDepth).toBe(1)
      appState('active')
      await flush()
      expect(device.ownDepth).toBe(0)

      ends('completed')
      expect(await print).toBe('completed')
      expect(device.ownDepth).toBe(0)
      expect(listeners).toEqual([])
    })

    test.each<[string, () => void]>([
      ['answers at once', () => printer.answers('cancelled')],
      ['does not open', () => printer.fails()],
    ])('and leaves nothing behind when it %s', async (_, arrange) => {
      arrange()
      await printReceipt(PNG, PDF)
      expect(device.ownDepth).toBe(0)
      expect(listeners).toEqual([])
    })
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
