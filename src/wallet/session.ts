// The session the last unlock opened. The real PIN opens the full one, which sees every wallet; the
// decoy PIN opens one that sees only the decoy wallet. Held in memory alone, so nothing on disk tells
// the two apart and a new process starts in the full session, behind the lock, until a PIN chooses.
// Imports no other wallet module, so every module that refuses in the decoy session can read it.

export type Session = { kind: 'full' } | { kind: 'decoy'; wallet: string }

const FULL: Session = Object.freeze({ kind: 'full' as const })

let session: Session = FULL

const listeners = new Set<(s: Session) => void>()

export function currentSession(): Session {
  return session
}

export function inDecoy(): boolean {
  return session.kind === 'decoy'
}

const same = (a: Session, b: Session): boolean =>
  a.kind === b.kind && (a.kind === 'full' || (b.kind === 'decoy' && a.wallet === b.wallet))

// Listeners hear a change only, so unlocking again into the same session remounts nothing.
export function setSession(next: Session): void {
  const copy: Session = next.kind === 'full' ? FULL : Object.freeze({ kind: 'decoy' as const, wallet: next.wallet })
  if (same(session, copy)) {
    return
  }
  session = copy
  listeners.forEach(fn => fn(copy))
}

export function onSessionChanged(fn: (s: Session) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// What an act that would reach past the decoy wallet throws in the decoy session: removing, adding or
// switching to another wallet, rewriting the list, the real PIN's settings, the biometric entry.
export class DecoySessionRefuses extends Error {
  constructor(what: string) {
    super(`refused in the decoy session: ${what}`)
    this.name = 'DecoySessionRefuses'
  }
}

// Read by name, which survives any transpilation of the class.
export function isDecoySessionRefuses(err: unknown): boolean {
  return (err as Error | null)?.name === 'DecoySessionRefuses'
}

// Throws DecoySessionRefuses outside the full session.
export function refuseInDecoy(what: string): void {
  if (session.kind !== 'full') {
    throw new DecoySessionRefuses(what)
  }
}
