// The registration turn. Every registration this install signs with the gateway, device and watch, runs
// in it one at a time, and every signature takes a second later than the last one this process signed.
// The gateway keeps, per phone, the registration signed latest, so of two registrations the one that
// started later is the one it keeps, whatever order the network delivers them in
// (docs/push-notifications.md, The registration turn).
//
// A step that waits on the network or the SDK is bounded, as a forget run is (deviceForget.ts), so a
// request that never answers cannot hold every later registration; one that runs out ends the work with
// nothing more signed or sent, and the turn passes on.

export const STEP_WAIT_MS = 30_000

export class StepTimedOut extends Error {
  constructor(what: string) {
    super(`${what} gave no answer in ${STEP_WAIT_MS / 1000} s`)
    this.name = 'StepTimedOut'
  }
}

let queue: Promise<unknown> = Promise.resolve()

export function inRegistrationTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work)
  queue = run.catch(() => undefined)
  return run
}

/**
 * The turn for work a person waits on, such as a decoy save on its keypad: rejects with StepTimedOut when
 * the turn has not come within STEP_WAIT_MS, and the work then does nothing when its turn comes. Work that
 * started runs to its own end, each of its slow steps bounded on its own.
 */
export function inRegistrationTurnWithin<T>(work: () => Promise<T>, what: string): Promise<T> {
  let gaveUp = false
  let started = false
  let came: () => void = () => undefined
  const turnCame = new Promise<void>(resolve => {
    came = resolve
  })
  const run = inRegistrationTurn(async (): Promise<T | undefined> => {
    if (gaveUp) {
      return undefined
    }
    started = true
    came()
    return work()
  }) as Promise<T>
  return withinStep(turnCame, what).then(
    () => run,
    (error: unknown) => {
      if (started) {
        return run
      }
      gaveUp = true
      throw error
    },
  )
}

// The step's answer, or a StepTimedOut once STEP_WAIT_MS pass without one. The step itself keeps running:
// a request abandoned here can still reach the gateway, signed before every later signature, so it loses
// there.
export function withinStep<T>(step: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StepTimedOut(what)), STEP_WAIT_MS)
  })
  return Promise.race([step, bound]).finally(() => clearTimeout(timer))
}

let lastSigned = 0

/**
 * The second a statement to the gateway is signed at: `earliest` (the wall clock, or a floor of the
 * caller's own), or one past the last second this process signed, whichever is later. Stored before it
 * returns, so no two signatures of the process share a second.
 */
export function signedSecond(earliest: number): number {
  const at = Math.max(earliest, lastSigned + 1)
  lastSigned = at
  return at
}

// A fresh process for each test that pins a timestamp.
export function __resetRegistrationTurnForTests(): void {
  queue = Promise.resolve()
  lastSigned = 0
}
