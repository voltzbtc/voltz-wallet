import { AppState, Platform } from 'react-native'
import RNFS from 'react-native-fs'
import NativeVoltzReceipt from '../../specs/NativeVoltzReceipt'
import { openShareFolder, withPrintImage } from './addressCard'
import { answerWithin } from './answerWithin'
import type { LockState } from './merchant'
import { asOwnActivity } from './relock'
import type { PickedPrinter } from './settings'

// How a receipt leaves the app beyond its image, and the one reader of specs/NativeVoltzReceipt.ts. What
// Paid may offer at the counter from the lock state read here is counterOffers' to say (merchant.ts).

// The platform answers from memory. A read still out after this is no answer, so a press that waits on
// it settles, and an answer that comes later is dropped.
export const LOCK_READ_MS = 2_000
// One page with one image. A write still out after this is a failure, so the button that waits on it settles.
export const PDF_WRITE_MS = 5_000

// UIPrinter.contactPrinter can take 30 seconds, per its documentation. A printer still not heard from after
// this one is not available, and an answer that comes later prints nothing.
export const PRINTER_REACH_MS = 35_000

// The width a receipt has outside the screen, that of the narrow paper it is drawn for. A head of 58 mm
// paper prints 48 of them, 384 dots, and a page this wide shrinks onto those exactly, a dot for each unit
// of the drawing.
export const RECEIPT_WIDTH_MM = 58

const KNOWN: readonly string[] = ['none', 'pinned', 'locked', 'guided'] satisfies LockState[]

// Whether this binary can hand over a receipt at the counter at all. Without the native side every lock
// read is `unknown`, so the owner's settings for the receipt would govern nothing and are not offered.
export const counterHasReceipts = (): boolean => Boolean(NativeVoltzReceipt)

// Never rejects, and never answers `none` unless the platform just said so: a binary without the module, a
// failed read, one that does not answer and a word this build does not know are all `unknown`, which
// closes the phone's screens as a lock does.
export async function lockState(): Promise<LockState> {
  if (!NativeVoltzReceipt) {
    return 'unknown'
  }
  try {
    const state = await answerWithin(NativeVoltzReceipt.lockState(), LOCK_READ_MS)
    return state !== null && KNOWN.includes(state) ? (state as LockState) : 'unknown'
  } catch {
    return 'unknown'
  }
}

// The name a receipt's PDF goes out under, with no personal data: the day of `ms`, on the phone's own
// calendar.
export function receiptPdfName(ms: number): string {
  const day = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `voltz-receipt-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.pdf`
}

// Whether this build can make a PDF at all, so that no button offers one where it cannot.
export function canMakePdf(): boolean {
  return NativeVoltzReceipt !== null
}

// Writes the receipt drawn in `png`, base64, as a PDF named `name`, and answers its path for sharePdfFile
// (addressCard.ts). It opens nothing, so at the counter the lock is read after it and right before the
// share. Rejects when there is no PDF to share.
export async function writeReceiptPdf(png: string, name: string): Promise<string> {
  if (!NativeVoltzReceipt) {
    throw new Error('pdf unavailable')
  }
  const folder = await openShareFolder()
  const image = `${folder}/image.png`
  const file = `${folder}/${name}`
  await RNFS.writeFile(image, png, 'base64')
  const wrote = NativeVoltzReceipt.writePdf(image, file, RECEIPT_WIDTH_MM).then(() => true)
  if (!(await answerWithin(wrote, PDF_WRITE_MS))) {
    throw new Error('pdf not written')
  }
  await RNFS.unlink(image).catch(() => undefined)
  return file
}

// What became of a receipt handed to the phone's print screen. Only `completed` is the printer side saying
// it is done, and even that is no proof that paper came out. `cancelled` is the person closing the screen
// or stopping the job, `saved` a receipt that ended as a file, and `unsent` one that no printer was seen to
// take, as when the person leaves the print screen for good. `blocked` and `noAnswer` are a printer's alone.
// After either the job may still print by itself, so nothing here sends one again.
export const PRINT_ANSWERS = ['completed', 'saved', 'cancelled', 'unsent', 'failed', 'blocked', 'noAnswer'] as const
export type PrintAnswer = (typeof PRINT_ANSWERS)[number]

// Whether the phone has a print screen to open. A read that fails or does not answer is no.
export async function canPrint(): Promise<boolean> {
  if (!NativeVoltzReceipt) {
    return false
  }
  try {
    return (await answerWithin(NativeVoltzReceipt.printAvailable(), LOCK_READ_MS)) === true
  } catch {
    return false
  }
}

// Runs a print as an activity of the app's own, since Android pauses the app under the print screen. The
// answer can come long after that screen has closed, so the return to the front ends the bracket and not
// the answer, or a real leave meanwhile would be timed as part of the print (docs/app-lock.md).
async function overPrintScreen(start: () => Promise<string>): Promise<string> {
  let left = false
  let back: () => void = () => undefined
  const returned = new Promise<void>(resolve => {
    back = resolve
  })
  const sub = AppState.addEventListener('change', state => {
    if (state !== 'active') {
      left = true
    } else if (left) {
      back()
    }
  })
  try {
    // Inside an object, since a promise that a promise resolves to is waited for.
    const { job } = await asOwnActivity(async () => {
      const started = start()
      await Promise.race([started, returned])
      return { job: started }
    })
    return await job
  } finally {
    sub.remove()
  }
}

// Opens the phone's print screen on the receipt drawn in `png`, base64, and answers what became of it. It
// shows the owner's printers and files, so `mayOpen` is asked with the file written, right before the call,
// and a no is `unsent` with nothing opened. Rejects only when the receipt's own file could not be written,
// or `mayOpen` rejects. A screen that did not open is `failed`, and a word this build does not know is
// `unsent`, since it proves no printer.
export async function printReceipt(
  png: string,
  name: string,
  mayOpen: () => boolean | Promise<boolean> = () => true,
): Promise<PrintAnswer> {
  if (!NativeVoltzReceipt) {
    return 'failed'
  }
  const native = NativeVoltzReceipt
  return withPrintImage(png, async file => {
    if (!(await mayOpen())) {
      return 'unsent'
    }
    try {
      const word = await overPrintScreen(() => native.print(file, name, RECEIPT_WIDTH_MM))
      return PRINT_ANSWERS.find(answer => answer === word) ?? 'unsent'
    } catch {
      return 'failed'
    }
  })
}

// Whether a printer can be picked ahead for the counter to print on with no print screen. Android has no
// public call for it, so there every print opens the print screen.
export const canPickPrinter = (): boolean => Platform.OS === 'ios' && Boolean(NativeVoltzReceipt)

// Opens the system's list of printers, on `current` when there is one, and answers the printer picked, or
// null when the list was closed without a choice. The list shows what is on the owner's network, so charge
// mode never opens it. Rejects when it cannot open.
export async function pickPrinter(current: PickedPrinter | null): Promise<PickedPrinter | null> {
  if (!NativeVoltzReceipt) {
    throw new Error('printers unavailable')
  }
  const native = NativeVoltzReceipt
  const picked = await asOwnActivity(() => native.pickPrinter(current?.url ?? null))
  // A printer that gives no name is told apart by its address.
  return picked && { url: picked.url, name: picked.name.trim() || picked.url }
}

// Prints the receipt drawn in `png`, base64, on the printer at `url`, with no screen of the phone's. A
// printer that cannot be reached is `unavailable`, with nothing sent, and neither that nor a failure ever
// opens the print screen, which would show the owner's things to whoever holds the phone. Rejects only
// when the receipt's own file could not be written.
export async function printReceiptTo(png: string, name: string, url: string): Promise<PrintAnswer | 'unavailable'> {
  if (!NativeVoltzReceipt) {
    return 'failed'
  }
  const native = NativeVoltzReceipt
  try {
    if ((await answerWithin(native.reachPrinter(url), PRINTER_REACH_MS)) !== true) {
      return 'unavailable'
    }
  } catch {
    return 'unavailable'
  }
  return withPrintImage(png, async file => {
    try {
      const word = await native.printTo(file, name, RECEIPT_WIDTH_MM, url)
      return word === 'unavailable' ? word : (PRINT_ANSWERS.find(answer => answer === word) ?? 'unsent')
    } catch {
      return 'failed'
    }
  })
}
