import * as Keychain from 'react-native-keychain'

// A Keychain that keeps what it is given, one entry per service, over the module mock. A test can make
// any operation on a service reject, as a Keychain that cannot be read or written does, and can make a
// read with a prompt answer nothing, as iOS does for an entry a new face or finger left unreadable.
// The Map is the test's, so a test that resets modules (a reinstall) keeps the same Keychain, as iOS
// keeps it across one.

export type KeychainStore = {
  entries: Map<string, string>
  // The account each entry was written under, which the decoy PIN's entry carries its wallet in.
  usernames: Map<string, string>
  failing: Map<string, Set<'get' | 'set' | 'has' | 'reset'>>
  // Services whose read behind a biometric prompt answers false, entry left in place.
  unreadable: Set<string>
  // Reads behind a biometric prompt, by service.
  prompts: string[]
  fail(service: string, ...ops: Array<'get' | 'set' | 'has' | 'reset'>): void
}

// `keychain` is the module of the current registry, which a test that resets modules passes again.
export function installKeychainStore(
  entries: Map<string, string> = new Map(),
  keychain: typeof Keychain = Keychain,
): KeychainStore {
  const store: KeychainStore = {
    entries,
    usernames: new Map(),
    failing: new Map(),
    unreadable: new Set(),
    prompts: [],
    fail(service, ...ops) {
      const set = store.failing.get(service) ?? new Set()
      ops.forEach(op => set.add(op))
      store.failing.set(service, set)
    },
  }
  const check = (service: string, op: 'get' | 'set' | 'has' | 'reset'): void => {
    if (store.failing.get(service)?.has(op)) {
      throw new Error(`keychain ${op} failed for ${service}`)
    }
  }
  jest.mocked(keychain.setGenericPassword).mockImplementation(async (username, password, options) => {
    const service = options?.service ?? ''
    check(service, 'set')
    entries.set(service, password)
    store.usernames.set(service, username)
    return false
  })
  jest.mocked(keychain.getGenericPassword).mockImplementation(async options => {
    const service = options?.service ?? ''
    check(service, 'get')
    if (options && 'authenticationPrompt' in options && options.authenticationPrompt) {
      store.prompts.push(service)
      if (store.unreadable.has(service)) {
        return false
      }
    }
    const password = entries.get(service)
    const username = store.usernames.get(service) ?? 'u'
    return password === undefined ? false : ({ username, password, service, storage: 'KC' } as never)
  })
  jest.mocked(keychain.hasGenericPassword).mockImplementation(async options => {
    const service = options?.service ?? ''
    check(service, 'has')
    return entries.has(service)
  })
  jest.mocked(keychain.resetGenericPassword).mockImplementation(async options => {
    const service = options?.service ?? ''
    check(service, 'reset')
    store.usernames.delete(service)
    return entries.delete(service)
  })
  jest.mocked(keychain.getAllGenericPasswordServices).mockImplementation(async () => [...entries.keys()])
  return store
}
