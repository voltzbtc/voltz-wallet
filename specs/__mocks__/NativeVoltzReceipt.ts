import type { Spec } from '../NativeVoltzReceipt'

// The receipt's native side under Jest, wired by the suites that ask for it; every other suite runs with
// no module, as a binary built before it does. By default the phone is held by nothing. A test pins it,
// makes the read fail, or leaves a read in flight until it says what the read answers.

let answer: () => Promise<string> = async () => 'none'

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
    let release: (state: string) => void = () => undefined
    const held = new Promise<string>(resolve => {
      release = resolve
    })
    answer = () => held
    return release
  },
  reset(): void {
    answer = async () => 'none'
    phone.reads = 0
  },
}

const NativeVoltzReceipt: Pick<Spec, 'lockState'> = {
  lockState: () => {
    phone.reads += 1
    return answer()
  },
}

export default NativeVoltzReceipt
