import {
  DecoySessionRefuses,
  currentSession,
  inDecoy,
  isDecoySessionRefuses,
  onSessionChanged,
  refuseInDecoy,
  setSession,
} from '../src/wallet/session'

afterEach(() => setSession({ kind: 'full' }))

test('a process starts in the full session', () => {
  expect(currentSession()).toEqual({ kind: 'full' })
  expect(inDecoy()).toBe(false)
  expect(() => refuseInDecoy('anything')).not.toThrow()
})

test('the decoy session names its wallet and refuses what reaches past it', () => {
  setSession({ kind: 'decoy', wallet: 'w_d' })
  expect(currentSession()).toEqual({ kind: 'decoy', wallet: 'w_d' })
  expect(inDecoy()).toBe(true)
  let caught: unknown
  try {
    refuseInDecoy('removing a wallet')
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(DecoySessionRefuses)
  expect(isDecoySessionRefuses(caught)).toBe(true)
  expect(isDecoySessionRefuses(new Error('other'))).toBe(false)
})

test('listeners hear a change of session, never the same session set again, and stop when let go', () => {
  const heard: unknown[] = []
  const stop = onSessionChanged(s => heard.push(s))
  setSession({ kind: 'full' })
  setSession({ kind: 'decoy', wallet: 'w_d' })
  setSession({ kind: 'decoy', wallet: 'w_d' })
  setSession({ kind: 'decoy', wallet: 'w_e' })
  setSession({ kind: 'full' })
  stop()
  setSession({ kind: 'decoy', wallet: 'w_d' })
  expect(heard).toEqual([
    { kind: 'decoy', wallet: 'w_d' },
    { kind: 'decoy', wallet: 'w_e' },
    { kind: 'full' },
  ])
})

test('the session a caller holds cannot be changed under the module', () => {
  const given = { kind: 'decoy' as const, wallet: 'w_d' }
  setSession(given)
  given.wallet = 'w_a'
  expect(currentSession()).toEqual({ kind: 'decoy', wallet: 'w_d' })
})
