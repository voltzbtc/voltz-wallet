import type { Spec } from '../NativeVoltzBrowser'

// The Custom Tab under Jest. It keeps each URL it was asked to open, and a test can make it reject as
// the platform does when no browser is installed.

let opened: string[] = []
let failure: string | null = null

export const browserTab = {
  opened: (): string[] => opened,
  rejects(code: string): void {
    failure = code
  },
  reset(): void {
    opened = []
    failure = null
  },
}

const NativeVoltzBrowser: Pick<Spec, 'openTab'> = {
  openTab: async url => {
    if (failure !== null) {
      throw Object.assign(new Error('no tab'), { code: failure })
    }
    opened.push(url)
  },
}

export default NativeVoltzBrowser
