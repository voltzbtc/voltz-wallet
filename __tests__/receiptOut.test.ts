import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { AppState, Platform, Share } from 'react-native'
import RNFS from 'react-native-fs'
import { CARD_DIR, RECEIPT_PREFIX, shareCardImage, sharePdfFile } from '../src/wallet/addressCard'
import { counterOffers } from '../src/wallet/merchant'
import {
  canPickPrinter,
  canPrint,
  LOCK_READ_MS,
  lockState,
  PDF_WRITE_MS,
  pickPrinter,
  PRINT_ANSWERS,
  PRINTER_REACH_MS,
  printReceipt,
  printReceiptTo,
  RECEIPT_WIDTH_MM,
  receiptPdfName,
  writeReceiptPdf,
} from '../src/wallet/receiptOut'

jest.mock('../specs/NativeVoltzReceipt')
jest.mock('../specs/NativeVoltzShare')

const { phone, pdf, printer, picked } = jest.requireMock('../specs/NativeVoltzReceipt') as {
  phone: typeof import('../specs/__mocks__/NativeVoltzReceipt').phone
  pdf: typeof import('../specs/__mocks__/NativeVoltzReceipt').pdf
  printer: typeof import('../specs/__mocks__/NativeVoltzReceipt').printer
  picked: typeof import('../specs/__mocks__/NativeVoltzReceipt').picked
}
const device: { ownDepth: number } = jest.requireMock('../specs/NativeVoltzPrivacy').device
const { shareSheet } = jest.requireMock('../specs/NativeVoltzShare') as {
  shareSheet: typeof import('../specs/__mocks__/NativeVoltzShare').shareSheet
}

const ALLOWED = { phoneScreens: true }
const PNG = 'iVBORw0KGgo='
const PDF = 'voltz-receipt-2026-12-21.pdf'

const realOs = Platform.OS
const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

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

describe('the lock state', () => {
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

  test('opens nothing, since the counter reads the lock between it and the share', async () => {
    Platform.OS = 'android'
    const share = jest.spyOn(Share, 'share')
    const file = await writeReceiptPdf(PNG, PDF)
    expect(shareSheet.shared()).toEqual([])
    expect(share).not.toHaveBeenCalled()
    await sharePdfFile(file, 'text', 'title', 'subject')
    expect(shareSheet.shared().map(entry => entry.path)).toEqual([file])
  })

  test('removes the receipt an earlier share left, and goes with the next share itself', async () => {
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
  test('opens once on the drawn image, at the paper width and under the name asked for', async () => {
    await printReceipt(PNG, PDF)
    expect(printer.jobs()).toEqual([{ name: PDF, widthMm: RECEIPT_WIDTH_MM, image: PNG }])
  })

  test.each([...PRINT_ANSWERS])('hands over %s as the platform says it', async word => {
    printer.answers(word)
    expect(await printReceipt(PNG, PDF)).toBe(word)
  })

  test.each(['', 'COMPLETED', 'complete', 'unavailable'])(
    'the answer %p, which this build does not know, is no print that went out and no printer that is waited for',
    async word => {
      printer.answers(word)
      expect(await printReceipt(PNG, PDF)).toBe('unsent')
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

const COUNTER = { url: 'ipps://counter.local.:631/ipp/print', name: 'Counter' }

describe('the list of printers', () => {
  test('is an iPhone’s alone', () => {
    Platform.OS = 'ios'
    expect(canPickPrinter()).toBe(true)
    Platform.OS = 'android'
    expect(canPickPrinter()).toBe(false)
  })

  test('opens on the printer chosen, and answers the one picked or none', async () => {
    expect(await pickPrinter(null)).toBeNull()
    picked.chooses(COUNTER)
    expect(await pickPrinter(COUNTER)).toEqual(COUNTER)
    expect(picked.lists()).toEqual([null, COUNTER.url])
    expect(printer.jobs()).toEqual([])
  })

  test.each(['', '  '])('names a printer that gives its name as %j by its address', async name => {
    picked.chooses({ url: COUNTER.url, name })
    expect(await pickPrinter(null)).toEqual({ url: COUNTER.url, name: COUNTER.url })
  })

  test('is an activity of the app while it is up, and one that cannot open says so', async () => {
    const choose = picked.holdsList()
    const list = pickPrinter(null)
    await flush()
    expect(device.ownDepth).toBe(1)
    choose(null)
    await list
    expect(device.ownDepth).toBe(0)

    picked.listFails()
    await expect(pickPrinter(null)).rejects.toThrow()
    expect(device.ownDepth).toBe(0)
  })
})

describe('a print on the printer picked', () => {
  const print = (): ReturnType<typeof printReceiptTo> => printReceiptTo(PNG, PDF, COUNTER.url)

  test('goes to that printer once it is reached, at the paper width and under the name asked for', async () => {
    expect(await print()).toBe('completed')
    expect(picked.reached()).toEqual([COUNTER.url])
    expect(printer.jobs()).toEqual([{ name: PDF, widthMm: RECEIPT_WIDTH_MM, image: PNG, url: COUNTER.url }])
  })

  test.each<[string, () => void]>([
    ['is not there', () => picked.gone()],
    ['cannot be asked', () => picked.reachFails()],
  ])('sends nothing when the printer %s', async (_, arrange) => {
    arrange()
    expect(await print()).toBe('unavailable')
    expect(printer.jobs()).toEqual([])
  })

  test('gives up on a printer that never answers, and an answer after that prints nothing', async () => {
    jest.useFakeTimers()
    const answer = picked.holdsReach()
    const settled = jest.fn()
    print().then(settled)
    // UIPrinter.contactPrinter may take 30 seconds to say.
    await jest.advanceTimersByTimeAsync(30_000)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(PRINTER_REACH_MS - 30_000)
    expect(settled).toHaveBeenCalledWith('unavailable')
    answer(true)
    await jest.advanceTimersByTimeAsync(0)
    expect(printer.jobs()).toEqual([])
  })

  test('writes nothing for a printer that has not answered yet', async () => {
    const write = jest.spyOn(RNFS, 'writeFile')
    const answer = picked.holdsReach()
    const printed = print()
    await flush()
    expect(write).not.toHaveBeenCalled()
    answer(true)
    expect(await printed).toBe('completed')
    expect(write).toHaveBeenCalledTimes(1)
  })

  test.each([...PRINT_ANSWERS, 'unavailable'])('hands over %s as the platform says it', async word => {
    printer.answers(word)
    expect(await print()).toBe(word)
  })

  test('takes a word it does not know as no print that went out', async () => {
    printer.answers('COMPLETED')
    expect(await print()).toBe('unsent')
  })

  test('one that does not start is a failure, and neither it nor a file that is not written opens the print screen', async () => {
    printer.fails()
    expect(await print()).toBe('failed')
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
    await expect(print()).rejects.toThrow('ENOSPC')
    expect(printer.jobs().map(job => job.url)).toEqual([COUNTER.url])
  })
})

describe.each<[string, () => Promise<string>]>([
  ['the print screen', () => printReceipt(PNG, PDF)],
  ['the printer picked', () => printReceiptTo(PNG, PDF, COUNTER.url)],
])('the file of a print on %s', (_, print) => {
  // What is in the share folder. Nothing, before the first share or print makes it.
  const kept = async (): Promise<string[]> =>
    (await RNFS.readDir(CARD_DIR).catch(() => [])).map(entry => entry.path)

  test('takes nothing from a share whose sheet is still open', async () => {
    Platform.OS = 'ios'
    const share = jest.spyOn(Share, 'share').mockReturnValue(new Promise(() => undefined))
    shareCardImage(PNG, 'text', 'title').catch(() => undefined)
    await flush()
    const image = (share.mock.calls[0][0] as { url: string }).url.replace('file://', '')
    expect(await print()).toBe('completed')
    expect(await kept()).toEqual([image])
  })

  test('takes nothing from a PDF an app may still be reading', async () => {
    const file = await writeReceiptPdf(PNG, PDF)
    expect(await print()).toBe('completed')
    expect(await RNFS.exists(file)).toBe(true)
  })

  test('is still there when a share starts between its writing and the print', async () => {
    Platform.OS = 'android'
    const write = RNFS.writeFile
    jest.spyOn(RNFS, 'writeFile').mockImplementationOnce(async (path, content, encoding) => {
      await write(path, content, encoding as string)
      await shareCardImage('AAAA', 'text', 'title')
    })
    expect(await print()).toBe('completed')
    expect(printer.jobs()[0].image).toBe(PNG)
    expect(await kept()).toEqual(shareSheet.shared().map(entry => entry.path))
  })

  test('stays until the print is answered for, whatever share comes meanwhile, and goes then', async () => {
    Platform.OS = 'android'
    const ends = printer.holds()
    const printed = print()
    await flush()
    const [file] = await kept()
    expect(file.startsWith(`${CARD_DIR}/${RECEIPT_PREFIX}`)).toBe(true)
    await shareCardImage('AAAA', 'text', 'title')
    await writeReceiptPdf('AAAA', PDF)
    expect(await kept()).toContain(file)
    ends('noAnswer')
    await printed
    expect(await kept()).not.toContain(file)
  })

  test.each<[string, () => void]>([
    ['that went out', () => printer.answers('completed')],
    ['that did not start', () => printer.fails()],
  ])('leaves nothing behind after a print %s', async (__, arrange) => {
    arrange()
    await print()
    expect(await kept()).toEqual([])
  })

  test('that was cut short is not left behind, and the caller hears of it', async () => {
    Platform.OS = 'android'
    const write = RNFS.writeFile
    jest.spyOn(RNFS, 'writeFile').mockImplementationOnce(async (path, _content, encoding) => {
      await write(path, 'cut short', encoding as string)
      throw new Error('ENOSPC')
    })
    await expect(print()).rejects.toThrow('ENOSPC')
    expect(await kept()).toEqual([])
  })
})

// As a process leaves it by ending before its print did.
test('a print’s file left behind goes with the next share', async () => {
  Platform.OS = 'android'
  await RNFS.mkdir(CARD_DIR)
  await RNFS.writeFile(`${CARD_DIR}/${RECEIPT_PREFIX}1766491200000-1.png`, PNG, 'base64')
  await shareCardImage(PNG, 'text', 'title')
  expect((await RNFS.readDir(CARD_DIR)).map(entry => entry.path)).toEqual(shareSheet.shared().map(entry => entry.path))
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
