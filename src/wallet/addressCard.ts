import { AppState, PixelRatio, Platform, Share, type ShareContent, type ShareOptions } from 'react-native'
import RNFS from 'react-native-fs'
import { create } from 'qrcode'
import NativeVoltzShare from '../../specs/NativeVoltzShare'
import { textWidth } from './receipt'

// The card a lightning address is shared as: a square PNG with the address, its QR and the mark, and
// a line of text beside it. This module draws the QR's modules, writes the PNG, and is the one reader
// of specs/NativeVoltzShare.ts, which the history export's CSV (shareCsvFile) and a receipt's PDF
// (sharePdfFile) go through too.
// Nothing here calls the network: the image, the file and the text leave the device only through the
// system share sheet, to the app the person picks there.

// The side of the shared PNG in pixels, and of the card's viewBox: square, so a status that crops to
// a square loses nothing.
export const CARD_SIZE = 1080

// The folder the cards are written to, in the app's cache, one file per share. A fresh name each time,
// so an app still holding the grant for an earlier share never reads a later card, or one half written,
// from the same URI; the earlier files are removed when the next share starts (pruneCards). iOS removes
// its file once its sheet closes, and Android keeps the newest until the next share, since the app
// picked in the chooser reads it after the chooser has returned. The Android provider serves this
// folder and no other (android/app/src/main/res/xml/share_paths.xml).
export const CARD_DIR = `${RNFS.CachesDirectoryPath}/share`
export const CARD_PREFIX = 'voltz-address-'
// A payment receipt (ReceiptShare) shares through the same folder and the same path.
export const RECEIPT_PREFIX = 'voltz-receipt-'
const SHARE_PREFIXES = [CARD_PREFIX, RECEIPT_PREFIX]
// A shared file whose name the other app shows (the history CSV, a receipt's PDF) goes in a folder of its
// own, named like this, so the name stays clean while the path stays new.
const SHARE_FOLDER = /^\d+-\d+$/

let cardCount = 0

// The files of the prints that have no answer yet, which no share removes (withPrintImage).
const printing = new Set<string>()

// A name no earlier share used, in this run or a previous one.
export function newCardFile(prefix: string = CARD_PREFIX): string {
  cardCount += 1
  return `${CARD_DIR}/${prefix}${Date.now()}-${cardCount}.png`
}

// A folder no earlier share used, for a file that keeps its own name.
export function newShareFolder(): string {
  cardCount += 1
  return `${CARD_DIR}/${Date.now()}-${cardCount}`
}

// Removes everything an earlier share left, images of either kind and the folders of shared files,
// the newest included, so a grant an app still holds never reaches a later share. It leaves the file of
// a print under way, and takes one that a process left behind by ending before its print did. A failure
// leaves them for the next share, since an old file is only a file in the cache.
async function pruneCards(): Promise<void> {
  try {
    const files = await RNFS.readDir(CARD_DIR)
    await Promise.all(
      files
        .filter(
          file => SHARE_PREFIXES.some(prefix => file.name.startsWith(prefix)) || SHARE_FOLDER.test(file.name),
        )
        .filter(file => !printing.has(`${CARD_DIR}/${file.name}`))
        .map(file => RNFS.unlink(file.path).catch(() => undefined)),
    )
  } catch {
    // Nothing listed, nothing to remove.
  }
}

// react-native-qrcode-svg draws the app's QR from the same library at this level when given none, so
// the card's code is module for module the one on the screen for the same text.
const QR_LEVEL = 'M' as const

// How many modules a side the QR for `value` has at `level`, so a caller can size it.
export function qrModuleCount(value: string, level: 'L' | 'M' = QR_LEVEL): number {
  return create(value, { errorCorrectionLevel: level }).modules.size
}

// The dark modules of the QR for `value`, as one path in a square of `side` units with no quiet zone.
// `level` is the address card's own unless a caller needs the room a lower one leaves.
export function cardQrPath(value: string, side: number, level: 'L' | 'M' = QR_LEVEL): string {
  const modules = create(value, { errorCorrectionLevel: level }).modules
  const count = modules.size
  const cell = side / count
  const parts: string[] = []
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) {
        parts.push(`M${col * cell} ${row * cell}h${cell}v${cell}h${-cell}z`)
      }
    }
  }
  return parts.join('')
}

// The address in the largest type that keeps it on one line across `width`, up to `max` so a short
// name does not outweigh the code.
export function cardAddressFontSize(address: string, width: number, max: number): number {
  return address ? Math.min(Math.floor(width / textWidth(address, 1)), max) : max
}

// What toDataURL is asked to draw. Android counts pixels; iOS counts points and multiplies by the
// screen's scale, so both hand back a PNG of CARD_SIZE pixels a side. iOS also draws the viewBox onto
// the Svg's own bounds, so the Svg it exports is laid out at this size too (AddressShareSheet). Whole
// points, since iOS truncates the size it is given.
export function cardExportSize(): { width: number; height: number } {
  return exportSizeFor(CARD_SIZE, CARD_SIZE)
}

// The same for an image of any shape, `width` by `height` pixels.
export function exportSizeFor(width: number, height: number): { width: number; height: number } {
  if (Platform.OS !== 'ios') {
    return { width, height }
  }
  const scale = PixelRatio.get()
  return { width: Math.round(width / scale), height: Math.round(height / scale) }
}

// Opens the system share sheet and resolves when it settles, or when the app comes back to the front
// after having left it. On iOS the promise stays pending when an activity was picked and then
// cancelled, which would keep the sheet's buttons off for good, so a return to the app ends the wait.
// Says whether the sheet itself settled: a return that ended the wait leaves its file to the next
// share's prune, since whatever the person picked may still be reading it.
async function shareUntilBack(content: ShareContent, options?: ShareOptions): Promise<boolean> {
  let left = false
  let stop = (): void => undefined
  const returned = new Promise<false>(resolve => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        left = true
      } else if (left) {
        resolve(false)
      }
    })
    stop = () => sub.remove()
  })
  const shared = options ? Share.share(content, options) : Share.share(content)
  // A sheet that settles after the wait ended must not surface as an unhandled rejection.
  shared.catch(() => undefined)
  try {
    return await Promise.race([shared.then(() => true as const), returned])
  } finally {
    stop()
  }
}

// Removes what the earlier shares left and writes the PNG under a name none of them used, which it
// answers with.
async function writeCardImage(png: string, prefix: string): Promise<string> {
  await RNFS.mkdir(CARD_DIR)
  await pruneCards()
  const file = newCardFile(prefix)
  await RNFS.writeFile(file, png, 'base64')
  return file
}

// Writes the PNG of a receipt for `print`, answers what it answers, and removes the file after it. A print
// is no share. It takes nothing away, since a share may still be open or its file still being read by the
// app it went to, and a share started meanwhile leaves the print its file. Rejects when the file cannot be
// written, with `print` never called, or when `print` rejects.
export async function withPrintImage<T>(png: string, print: (file: string) => Promise<T>): Promise<T> {
  await RNFS.mkdir(CARD_DIR)
  const file = newCardFile(RECEIPT_PREFIX)
  printing.add(file)
  try {
    await RNFS.writeFile(file, png, 'base64')
    return await print(file)
  } finally {
    await RNFS.unlink(file).catch(() => undefined)
    printing.delete(file)
  }
}

// Removes what the earlier shares left and makes a folder none of them used, which it answers with.
export async function openShareFolder(): Promise<string> {
  await RNFS.mkdir(CARD_DIR)
  await pruneCards()
  const folder = newShareFolder()
  await RNFS.mkdir(folder)
  return folder
}

// Writes the PNG and opens the system share sheet on it with `message` beside it, so an app that takes
// only text still gets the address. Rejects when the file cannot be written or the sheet cannot open;
// a sheet the person closes is not a failure. `mayOpen` is asked with the file written, since the person can
// leave while it is, and a no removes the file and opens nothing.
export async function shareCardImage(
  png: string,
  message: string,
  title: string,
  prefix: string = CARD_PREFIX,
  mayOpen: () => boolean | Promise<boolean> = () => true,
): Promise<void> {
  const file = await writeCardImage(png, prefix)
  if (!(await mayOpen())) {
    await RNFS.unlink(file).catch(() => undefined)
    return
  }
  if (Platform.OS === 'android') {
    if (!NativeVoltzShare) {
      throw new Error('image share unavailable')
    }
    await NativeVoltzShare.shareFile(file, 'image/png', message, title, '')
    return
  }
  let remove = true
  try {
    remove = await shareUntilBack({ url: `file://${file}`, message }, { subject: title })
  } finally {
    if (remove) {
      await RNFS.unlink(file).catch(() => undefined)
    }
  }
}

// Writes `text` as a CSV named `name` in a folder of its own and opens the system share sheet on it,
// with no message beside it. Rejects when the file cannot be written or the sheet cannot open; a sheet
// the person closes is not a failure. iOS removes the folder once its sheet closes, and Android keeps
// it until the next share, as the card's file.
export async function shareCsvFile(text: string, name: string, title: string): Promise<void> {
  const folder = await openShareFolder()
  const file = `${folder}/${name}`
  await RNFS.writeFile(file, text, 'utf8')
  if (Platform.OS === 'android') {
    if (!NativeVoltzShare) {
      throw new Error('file share unavailable')
    }
    await NativeVoltzShare.shareFile(file, 'text/csv', '', title, '')
    return
  }
  let remove = true
  try {
    remove = await shareUntilBack({ url: `file://${file}` }, { subject: title })
  } finally {
    if (remove) {
      await RNFS.unlink(folder).catch(() => undefined)
    }
  }
}

// Opens the system share sheet on a PDF already written in a folder of its own (openShareFolder), with
// `message` beside it and `subject` for a mail app. `title` heads the chooser on Android, and iOS shows
// none. Rejects when the sheet cannot open; a sheet the person closes is not a failure. iOS removes the
// file once its sheet closes, and Android keeps it until the next share, as the card's file.
export async function sharePdfFile(file: string, message: string, title: string, subject: string): Promise<void> {
  if (Platform.OS === 'android') {
    if (!NativeVoltzShare) {
      throw new Error('file share unavailable')
    }
    await NativeVoltzShare.shareFile(file, 'application/pdf', message, title, subject)
    return
  }
  let remove = true
  try {
    remove = await shareUntilBack({ url: `file://${file}`, message }, { subject })
  } finally {
    if (remove) {
      await RNFS.unlink(file).catch(() => undefined)
    }
  }
}

// Text alone, for a bio or a chat that takes no image.
export async function shareAddressText(message: string): Promise<void> {
  await shareUntilBack({ message })
}
