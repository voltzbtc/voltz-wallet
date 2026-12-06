import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import {
  ensureRegistered,
  getActiveWalletId,
  loadAllWallets,
  loadRegistry,
  removeWalletEntry,
  reorderWallets,
  replaceUnreadableRegistry,
  setActiveWallet,
} from '../src/wallet/walletRegistry'
import { isDecoySessionRefuses, setSession } from '../src/wallet/session'

// The list as the session sees it (R1). The file is the same in both sessions, and nothing done in the
// decoy session writes another wallet into or out of it, or moves its pointer (I2).

const FILE = `${RNFS.DocumentDirectoryPath}/wallets.json`
const SEED = 'com.voltz.wallet.seed'
const A = { id: 'w_a', fingerprint: 'fp-a' }
const B = { id: 'w_b', fingerprint: 'fp-b' }
const D = { id: 'w_d', fingerprint: 'fp-d' }
const onDisk = { wallets: [A, B, D], active: 'w_a' }

const fileNow = async (): Promise<unknown> => JSON.parse(await RNFS.readFile(FILE, 'utf8'))

beforeEach(async () => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  const seeds = new Set([`${SEED}.w_a`, `${SEED}.w_b`, `${SEED}.w_d`, `${SEED}.w_new`])
  jest.mocked(Keychain.hasGenericPassword).mockImplementation(async options => seeds.has(options?.service ?? ''))
  await RNFS.writeFile(FILE, JSON.stringify(onDisk), 'utf8')
})

afterEach(() => {
  setSession({ kind: 'full' })
  jest.mocked(Keychain.hasGenericPassword).mockImplementation(async () => false)
})

describe('the full session', () => {
  it('sees the whole list, as before the decoy', async () => {
    expect(await loadRegistry()).toEqual(onDisk)
    expect(await loadAllWallets()).toEqual(onDisk)
    expect(await getActiveWalletId()).toBe('w_a')
  })
})

describe('the decoy session', () => {
  beforeEach(() => setSession({ kind: 'decoy', wallet: 'w_d' }))

  // Every screen reads loadRegistry, which holds I1 at the list.
  it('sees the decoy wallet alone, as the active one, while the file stays whole', async () => {
    expect(await loadRegistry()).toEqual({ wallets: [D], active: 'w_d' })
    expect(await getActiveWalletId()).toBe('w_d')
    expect(await loadAllWallets()).toEqual(onDisk)
  })

  it('sees no wallet once the list no longer names the decoy, and still never another as active', async () => {
    await RNFS.writeFile(FILE, JSON.stringify({ wallets: [A, B], active: 'w_a' }), 'utf8')
    expect(await loadRegistry()).toEqual({ wallets: [], active: null })
    // Never null, since callers fall back to the primary id, which may be another wallet.
    expect(await getActiveWalletId()).toBe('w_d')
  })

  it('fails a read of a file that cannot be read, as the full session does', async () => {
    await RNFS.writeFile(FILE, '{"wallets": [', 'utf8')
    await expect(loadRegistry()).rejects.toThrow()
    await expect(getActiveWalletId()).rejects.toThrow()
  })

  // The pointer on disk stays where it was (I2).
  it('makes the decoy wallet active without writing, and refuses any other', async () => {
    await setActiveWallet('w_d')
    expect(await fileNow()).toEqual(onDisk)
    let caught: unknown
    await setActiveWallet('w_b').catch(err => (caught = err))
    expect(isDecoySessionRefuses(caught)).toBe(true)
    expect(await fileNow()).toEqual(onDisk)
  })

  it('refuses to remove any wallet from the list, the decoy included', async () => {
    for (const id of ['w_a', 'w_d']) {
      let caught: unknown
      await removeWalletEntry(id).catch(err => (caught = err))
      expect(isDecoySessionRefuses(caught)).toBe(true)
    }
    expect(await fileNow()).toEqual(onDisk)
  })

  it('refuses to reorder the list or rebuild it', async () => {
    const refusals: unknown[] = []
    await reorderWallets(['w_d', 'w_b', 'w_a']).catch(err => refusals.push(err))
    await replaceUnreadableRegistry([D], 'w_d').catch(err => refusals.push(err))
    expect(refusals.map(isDecoySessionRefuses)).toEqual([true, true])
    expect(await fileNow()).toEqual(onDisk)
  })

  it('registers the decoy wallet again on its connect, keeping the pointer, and refuses any other', async () => {
    await ensureRegistered('w_d', 'fp-d2')
    expect(await fileNow()).toEqual({ wallets: [A, B, { id: 'w_d', fingerprint: 'fp-d2' }], active: 'w_a' })
    let caught: unknown
    await ensureRegistered('w_new', 'fp-new').catch(err => (caught = err))
    expect(isDecoySessionRefuses(caught)).toBe(true)
    expect((await fileNow()) as { wallets: unknown[] }).toEqual(
      expect.objectContaining({ wallets: expect.not.arrayContaining([expect.objectContaining({ id: 'w_new' })]) }),
    )
  })

  it('keeps the pointer as it was when registering the decoy over a file that names none', async () => {
    await RNFS.writeFile(FILE, JSON.stringify({ wallets: [A, B, D], active: null }), 'utf8')
    await ensureRegistered('w_d', 'fp-d')
    expect(await fileNow()).toEqual({ wallets: [A, B, D], active: null })
  })
})
