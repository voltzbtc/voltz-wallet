import RNFS from 'react-native-fs'
import NativeVoltzReceipt from '../../specs/NativeVoltzReceipt'
import { openShareFolder } from './addressCard'
import { answerWithin } from './answerWithin'
import type { LockState } from './merchant'

// How a receipt leaves the app beyond its image, and the one reader of specs/NativeVoltzReceipt.ts. What
// Paid may offer at the counter from the lock state read here is counterOffers' to say (merchant.ts).

// The platform answers from memory. A read still out after this is no answer, so a press that waits on
// it settles, and an answer that comes later is dropped.
export const LOCK_READ_MS = 2_000
// One page with one image. A write still out after this is a failure, so the button that waits on it settles.
export const PDF_WRITE_MS = 5_000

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
