import RNFS from 'react-native-fs'
import type { Spec } from '../NativeVoltzReceipt'

// The receipt's native side under Jest, wired by the suites that ask for it; every other suite runs with
// no module, as a binary built before it does. By default the phone is held by nothing and a PDF is
// written. A test pins the phone, makes a call fail, or leaves one in flight until it says how it ends.

let answer: () => Promise<string> = async () => 'none'
let write: () => Promise<void> = async () => undefined
let written: { path: string; widthMm: number; image: string }[] = []

// Leaves the calls of one kind in flight, and hands back what settles them all.
function held<T>(install: (call: () => Promise<T>) => void): (value: T) => void {
  let release: (value: T) => void = () => undefined
  const pending = new Promise<T>(resolve => {
    release = resolve
  })
  install(() => pending)
  return release
}

export const phone = {
  reads: 0,
  // What every read from now on answers, any string included, as a native side of another version could.
  lock(state: string): void {
    answer = async () => state
  },
  lockFails(): void {
    answer = async () => {
      throw new Error('lock state not read')
    }
  },
  // Leaves the reads from now on in flight, and hands back what answers them all.
  holdsLock(): (state: string) => void {
    return held<string>(call => (answer = call))
  },
  // Puts back everything here, the PDF included.
  reset(): void {
    answer = async () => 'none'
    write = async () => undefined
    written = []
    phone.reads = 0
  },
}

export const pdf = {
  // Each PDF written, with the width asked for and the bytes of the image it was made from.
  written: (): { path: string; widthMm: number; image: string }[] => written,
  fails(): void {
    write = async () => {
      throw new Error('E_FAILED: no space left')
    }
  },
  holds(): () => void {
    return held<void>(call => (write = call))
  },
}

const NativeVoltzReceipt: Pick<Spec, 'lockState' | 'writePdf'> = {
  lockState: () => {
    phone.reads += 1
    return answer()
  },
  // Reads the image and writes the file as the platform does, so an image that was never written, or a
  // folder nobody made, rejects here too.
  writePdf: async (png, path, widthMm) => {
    const image = await RNFS.readFile(png)
    await write()
    await RNFS.writeFile(path, `%PDF ${image}`, 'utf8')
    written.push({ path, widthMm, image })
  },
}

export default NativeVoltzReceipt
