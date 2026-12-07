import { useSyncExternalStore } from 'react'
import { currentSession, onSessionChanged, type Session } from '../wallet/session'

const subscribe = (changed: () => void): (() => void) => onSessionChanged(() => changed())

// The session the last unlock opened, read again on every change. currentSession keeps one object per
// session, so a render that reads it twice sees the same answer.
export function useSession(): Session {
  return useSyncExternalStore(subscribe, currentSession)
}
