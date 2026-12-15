import RNFS from 'react-native-fs'
import * as Keychain from 'react-native-keychain'
import { addAndActivateWallet, addFirstWallet, removeWalletById } from '../src/wallet/wallet'
import { readNote, setNote } from '../src/wallet/paymentNotes'
import { loadRegistry } from '../src/wallet/walletRegistry'

// A removal whose forget of the notes fails leaves the file behind, and the next removal takes it.

jest.mock('../src/wallet/spark', () => ({
  connectActiveSpark: jest.fn(),
  connectSpark: jest.fn(),
  disconnectSpark: jest.fn(async () => undefined),
  closeAllowanceAccount: jest.fn(async () => undefined),
  disconnectSparkWhenIdle: jest.fn(async () => undefined),
  sparkEraseLocalData: jest.fn(async () => undefined),
  whileSparkErasing: jest.fn(async (erase: () => Promise<void>) => erase()),
  SparkReconnectBusy: class extends Error {},
}))

const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'
const THIRD = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const DIR = `${RNFS.DocumentDirectoryPath}/payment-notes`

const keychain = new Map<string, string>()

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  keychain.clear()
  jest.restoreAllMocks()
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (_user, password, options) => {
    keychain.set(options?.service ?? '', password)
    return false
  })
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options => {
    const password = keychain.get(options?.service ?? '')
    return password === undefined ? false : ({ username: 'u', password } as never)
  })
  jest.mocked(Keychain.hasGenericPassword).mockImplementation(async options => keychain.has(options?.service ?? ''))
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => keychain.delete(options?.service ?? ''))
  jest.mocked(Keychain.getAllGenericPasswordServices).mockImplementation(async () => [...keychain.keys()])
})

const fingerprintOf = async (id: string): Promise<string> =>
  (await loadRegistry()).wallets.find(wallet => wallet.id === id)!.fingerprint

const notesFiles = async (): Promise<string[]> => (await RNFS.readDir(DIR)).map(entry => entry.name).sort()

test("a removal takes the notes an earlier removal could not, and keeps every listed wallet's", async () => {
  const kept = await addFirstWallet(WORDS, undefined, 'typed')
  const stuck = await addAndActivateWallet(OTHER, undefined, 'typed')
  const next = await addAndActivateWallet(THIRD, undefined, 'typed')
  await setNote(kept, 'pay', 'Kept')
  await setNote(stuck, 'pay', 'Stuck')
  await setNote(next, 'pay', 'Next')

  // The platform refuses to delete the stuck wallet's notes for as long as the first removal runs.
  const stuckPath = `${DIR}/${encodeURIComponent(stuck)}.json`
  let refusing = true
  const unlink = RNFS.unlink.bind(RNFS)
  jest.spyOn(RNFS, 'unlink').mockImplementation((async (at: string) => {
    if (refusing && at === stuckPath) {
      throw new Error('EPERM')
    }
    return unlink(at)
  }) as never)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)

  await removeWalletById(stuck, await fingerprintOf(stuck))
  expect(await notesFiles()).toContain(`${encodeURIComponent(stuck)}.json`)

  refusing = false
  await removeWalletById(next, await fingerprintOf(next))

  expect(await notesFiles()).toEqual([`${encodeURIComponent(kept)}.json`])
  expect(await readNote(kept, 'pay')).toBe('Kept')
})
