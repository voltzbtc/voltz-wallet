import RNFS from 'react-native-fs'
import type { Spec } from '../NativeVoltzShare'

// The Android file share under Jest, wired by the tests that ask for it. Like the platform it reads
// the file it is handed, so a share of a file that was never written, or was removed before the
// chooser started, rejects here as it would on a phone, and it refuses a type the module does not
// share. Each share is kept with the bytes it found.

// `subject` is there only when the share carried one, as the extra on the platform's intent is.
export type SharedImage = {
  path: string
  mime: string
  text: string
  title: string
  content: string
  subject?: string
}

const SHARED_TYPES = ['image/png', 'text/csv', 'application/pdf']

let shared: SharedImage[] = []
let failure: string | null = null

export const shareSheet = {
  shared: (): SharedImage[] => shared,
  rejects(message: string): void {
    failure = message
  },
  reset(): void {
    shared = []
    failure = null
  },
}

const NativeVoltzShare: Pick<Spec, 'shareFile'> = {
  shareFile: async (path, mime, text, title, subject) => {
    if (failure !== null) {
      throw new Error(failure)
    }
    if (!SHARED_TYPES.includes(mime)) {
      throw new Error('E_FAILED: type not shared')
    }
    if (!(await RNFS.exists(path))) {
      throw new Error('E_FAILED: no such file')
    }
    const content = await RNFS.readFile(path)
    shared.push({ path, mime, text, title, content, ...(subject ? { subject } : {}) })
  },
}

export default NativeVoltzShare
