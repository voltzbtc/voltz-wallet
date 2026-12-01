import type { Spec } from '../NativeVoltzDnssec'

// The DNSSEC bridge under Jest. By default it stands for a build without the crate's artifacts, so
// every call rejects with E_UNAVAILABLE, as both native sides do then. A test that needs a verdict
// programs the JSON text the crate would answer, and can hold a call in flight to answer it late. Every
// call is recorded with its arguments, so a test can tell which text reached the verifier.

type Answer = (user: string, domain: string, payload: string) => string

export type DnssecCall = {
  method: 'step' | 'verify'
  user: string
  domain: string
  payload: string
}

const unavailable = (): never => {
  throw Object.assign(new Error('The DNSSEC verifier is not in this build.'), {
    code: 'E_UNAVAILABLE',
  })
}

let stepAnswer: Answer = unavailable
let verifyAnswer: Answer = unavailable
let gate: Promise<void> | null = null
let release: (() => void) | null = null

export const dnssecDevice = {
  calls: [] as DnssecCall[],
  // The crate is linked and answers through these.
  linked(step: Answer, verify: Answer): void {
    stepAnswer = step
    verifyAnswer = verify
  },
  // Calls wait until release(), as a slow device would make them.
  holds(): void {
    gate = new Promise<void>(resolve => {
      release = resolve
    })
  },
  release(): void {
    release?.()
    gate = null
    release = null
  },
  reset(): void {
    stepAnswer = unavailable
    verifyAnswer = unavailable
    gate = null
    release = null
    dnssecDevice.calls = []
  },
}

const answer = async (
  method: DnssecCall['method'],
  respond: () => Answer,
  user: string,
  domain: string,
  payload: string,
): Promise<string> => {
  dnssecDevice.calls.push({ method, user, domain, payload })
  if (gate) {
    await gate
  }
  return respond()(user, domain, payload)
}

const NativeVoltzDnssec: Spec = {
  step: (user, domain, answers) => answer('step', () => stepAnswer, user, domain, answers),
  verify: (user, domain, proof) => answer('verify', () => verifyAnswer, user, domain, proof),
}

export default NativeVoltzDnssec
