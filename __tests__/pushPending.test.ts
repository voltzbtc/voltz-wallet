import RNFS from 'react-native-fs'
import { walletsStillToOpen } from '../src/wallet/pushPending'
import { loadRegistry } from '../src/wallet/walletRegistry'
import { loadWebhookState, type WebhookState } from '../src/wallet/webhookSecret'
import { loadWalletMeta } from '../src/wallet/walletMeta'
import { deletionHolds } from '../src/wallet/deletionMark'
import { setSession } from '../src/wallet/session'

// The wallets the line under Notifications names (pushPending.ts): those whose last registration did not
// sign the install's current epoch, read against the epoch file it never draws.

jest.mock('../src/wallet/walletRegistry', () => ({ loadRegistry: jest.fn() }))
jest.mock('../src/wallet/webhookSecret', () => ({ loadWebhookState: jest.fn() }))
jest.mock('../src/wallet/walletMeta', () => ({ loadWalletMeta: jest.fn() }))
jest.mock('../src/wallet/deletionMark', () => ({ deletionHolds: jest.fn() }))

const EPOCH_DIR = `${RNFS.DocumentDirectoryPath}/push-epoch`
const EPOCH_FILE = `${EPOCH_DIR}/epoch`
const EPOCH = 'ab'.repeat(16)
const OLDER = 'cd'.repeat(16)

const WALLETS = [
  { id: 'daily', fingerprint: 'f1' },
  { id: 'savings', fingerprint: 'f2' },
  { id: 'travel', fingerprint: 'f3' },
  { id: 'home', fingerprint: 'f4' },
  { id: 'spare', fingerprint: 'f5' },
]
const NAMES: Record<string, string> = { f1: 'Daily', f2: 'Savings', f3: 'Travel', f4: 'Home' }

// Each wallet's state as the last registration left it: an epoch after a v6, none after a v5, no
// entry when it never registered or was retired.
let states: Record<string, WebhookState | null>
let held: Set<string>

const registered = (epoch?: string): WebhookState => ({ secret: '5e'.repeat(32), webhookId: 'id', ...(epoch ? { epoch } : {}) })

beforeEach(async () => {
  jest.clearAllMocks()
  setSession({ kind: 'full' })
  if (await RNFS.exists(EPOCH_FILE)) {
    await RNFS.unlink(EPOCH_FILE)
  }
  await RNFS.mkdir(EPOCH_DIR)
  await RNFS.writeFile(EPOCH_FILE, EPOCH, 'utf8')
  states = {
    daily: registered(EPOCH),
    savings: registered(EPOCH),
    travel: registered(EPOCH),
    home: registered(EPOCH),
    spare: registered(EPOCH),
  }
  held = new Set()
  jest.mocked(loadRegistry).mockResolvedValue({ wallets: WALLETS, active: 'daily' })
  jest.mocked(loadWebhookState).mockImplementation(async id => states[id] ?? null)
  jest.mocked(loadWalletMeta).mockImplementation(async fp => (NAMES[fp] ? { name: NAMES[fp] } : {}))
  jest.mocked(deletionHolds).mockImplementation(async by => held.has(by.walletId ?? ''))
})

afterEach(() => {
  jest.restoreAllMocks()
  setSession({ kind: 'full' })
})

test('names each other wallet whose last registration signed an older epoch, a v5 or nothing, in list order', async () => {
  states.savings = registered(OLDER)
  states.travel = registered()
  states.spare = null
  // The unnamed one goes by its fingerprint.
  expect(await walletsStillToOpen()).toEqual(['Savings', 'Travel', 'f5'])
})

// Every unnamed wallet shares the default label, so the line names one by its fingerprint, as the
// in-app notice card does, and two of them never read the same.
test('names each wallet the person never named by its fingerprint, as the drawer shows it', async () => {
  jest.mocked(loadRegistry).mockResolvedValue({
    wallets: [
      { id: 'daily', fingerprint: 'f1' },
      { id: 'first', fingerprint: ' B1BD9E68 ' },
      { id: 'second', fingerprint: '367b18a8' },
      { id: 'blank', fingerprint: '2535f74e' },
    ],
    active: 'daily',
  })
  states.first = null
  states.second = registered(OLDER)
  states.blank = null
  // A name of spaces is no name.
  jest.mocked(loadWalletMeta).mockImplementation(async fp => (fp === '2535f74e' ? { name: '   ' } : {}))
  expect(await walletsStillToOpen()).toEqual(['b1bd9e68', '367b18a8', '2535f74e'])
})

test('names nothing once every wallet registered in the current epoch', async () => {
  expect(await walletsStillToOpen()).toEqual([])
})

// "Open Savings once so it notifies too" holds only while the phone notifies every wallet registered in
// this epoch, which the open wallet's own registration in it proves.
test.each([
  ['no entry, as with notifications off or no token', null],
  ['a v5, which keeps no epoch', registered()],
  ['an older epoch', registered(OLDER)],
])('names nothing while the open wallet holds %s', async (_label, open) => {
  states.daily = open
  states.savings = null
  expect(await walletsStillToOpen()).toEqual([])
})

test('never names the open wallet, even when its state changes between two reads, nor reads a list with no open wallet', async () => {
  states.savings = null
  // A v5 of the open wallet landing after the gate's read leaves it with no epoch for any later read.
  let reads = 0
  jest.mocked(loadWebhookState).mockImplementation(async id => {
    if (id === 'daily' && ++reads > 1) {
      return registered()
    }
    return states[id] ?? null
  })
  expect(await walletsStillToOpen()).toEqual(['Savings'])
  jest.mocked(loadRegistry).mockResolvedValue({ wallets: WALLETS, active: null })
  expect(await walletsStillToOpen()).toEqual([])
})

test.each([
  ['absent', null],
  ['empty', ''],
  ['torn', EPOCH.slice(0, 31)],
  ['in capitals', EPOCH.toUpperCase()],
  ['not an epoch', 'not an epoch'],
])('an epoch file %s names nothing, and none is drawn', async (_label, content) => {
  await RNFS.unlink(EPOCH_FILE)
  if (content !== null) {
    await RNFS.writeFile(EPOCH_FILE, content, 'utf8')
  }
  states.savings = null
  const writes = jest.spyOn(RNFS, 'writeFile')
  const mkdir = jest.spyOn(RNFS, 'mkdir')
  expect(await walletsStillToOpen()).toEqual([])
  expect(writes).not.toHaveBeenCalled()
  expect(mkdir).not.toHaveBeenCalled()
  expect(await RNFS.exists(EPOCH_FILE)).toBe(content !== null)
})

// A held wallet registers nothing on any connect, so opening it would never make it notify.
test('a wallet held by a deletion is never named', async () => {
  states.savings = null
  states.travel = null
  held.add('savings')
  expect(await walletsStillToOpen()).toEqual(['Travel'])
})

test.each([
  ['the epoch file', () => jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))],
  ['the wallet list', () => jest.mocked(loadRegistry).mockRejectedValue(new Error('unreadable'))],
  ['the open wallet\'s state', () => jest.mocked(loadWebhookState).mockRejectedValueOnce(new Error('keychain'))],
  ['another wallet\'s state', () => jest.mocked(loadWebhookState).mockImplementation(async id => {
    if (id === 'travel') {
      throw new Error('keychain')
    }
    return states[id] ?? null
  })],
  ['a deletion mark', () => jest.mocked(deletionHolds).mockRejectedValue(new Error('unreadable'))],
])('a read of %s that throws propagates, with no list guessed', async (_label, refuse) => {
  states.savings = null
  states.travel = null
  refuse()
  await expect(walletsStillToOpen()).rejects.toThrow()
})

test('the decoy session names nothing and reads nothing', async () => {
  states.savings = null
  setSession({ kind: 'decoy', wallet: 'daily' })
  const exists = jest.spyOn(RNFS, 'exists')
  expect(await walletsStillToOpen()).toEqual([])
  expect(exists).not.toHaveBeenCalled()
  expect(loadRegistry).not.toHaveBeenCalled()
  expect(loadWebhookState).not.toHaveBeenCalled()
})
