import { AllowanceNotReady, WalletNotActive, WalletNotConnected } from '../src/wallet/errors'
import { sparkConnectedWalletId, sparkSyncState, sparkSyncWaitLeftMs } from '../src/wallet/spark'
import {
  NOW_RETRIES,
  answerWaitsForWallet,
  answeredBeforeSync,
  waitsForWallet,
} from '../src/wallet/allowanceRead'

// R-c. What a read of the charges screens does after a refusal, or after an answer the main account's
// first sync was missing for: keep the skeleton, read again at once, show and read again on the next
// connect or sync, or show for good.

jest.mock('../src/wallet/spark', () => ({
  ...jest.requireActual('../src/wallet/spark'),
  sparkConnectedWalletId: jest.fn(() => 'w'),
  sparkSyncState: jest.fn(() => 'waiting'),
  sparkSyncWaitLeftMs: jest.fn(() => 0),
}))

const connected = jest.mocked(sparkConnectedWalletId)
const sync = jest.mocked(sparkSyncState)
const waitLeft = jest.mocked(sparkSyncWaitLeftMs)
const notSynced = new AllowanceNotReady('mainNotSynced')

beforeEach(() => {
  connected.mockReturnValue('w')
  sync.mockReturnValue('waiting')
  waitLeft.mockReturnValue(0)
})

describe('a refused read', () => {
  test('for a wallet that is not the connected one keeps its skeleton', () => {
    connected.mockReturnValue('other')
    expect(waitsForWallet(new WalletNotConnected('w'), 'w', 0)).toBe('wait')
    expect(waitsForWallet(notSynced, 'w', 0)).toBe('wait')
  })

  test('before the first sync keeps its skeleton while the wait runs', () => {
    waitLeft.mockReturnValue(5_000)
    expect(waitsForWallet(notSynced, 'w', 0)).toBe('wait')
  })

  // F3 r2 item 110: past the wait the refusal shows, and the Synced that comes late still reads again.
  test('before the first sync, past the wait, shows and reads again on the next sync', () => {
    expect(waitsForWallet(notSynced, 'w', 0)).toBe('later')
  })

  test('whose cause went away while it was out is made again at once', () => {
    expect(waitsForWallet(new WalletNotConnected('w'), 'w', 0)).toBe('now')
    sync.mockReturnValue('synced')
    expect(waitsForWallet(notSynced, 'w', 0)).toBe('now')
  })

  // F5 r1 item 124: a refusal that keeps answering the same never spins.
  test('is made again at once only so many times in a row, then shows and waits for the wallet', () => {
    const refused = new WalletNotConnected('w')
    for (let retried = 0; retried < NOW_RETRIES; retried++) {
      expect(waitsForWallet(refused, 'w', retried)).toBe('now')
    }
    expect(waitsForWallet(refused, 'w', NOW_RETRIES)).toBe('later')
    sync.mockReturnValue('synced')
    expect(waitsForWallet(notSynced, 'w', NOW_RETRIES)).toBe('later')
  })

  test('for anything else shows as it is', () => {
    expect(waitsForWallet(new Error('boom'), 'w', 0)).toBe('no')
    expect(waitsForWallet(new WalletNotActive('w'), 'w', 0)).toBe('no')
    expect(waitsForWallet(new AllowanceNotReady('off'), 'w', 0)).toBe('no')
  })
})

describe("an answer of account 2's reads", () => {
  test('discarded waits only while another wallet is connected', () => {
    expect(answerWaitsForWallet({ kind: 'discarded' }, 'w', 0)).toBe('no')
    connected.mockReturnValue('other')
    expect(answerWaitsForWallet({ kind: 'discarded' }, 'w', 0)).toBe('wait')
  })

  test('failed follows its cause, and counts the retries the same way', () => {
    expect(answerWaitsForWallet({ kind: 'failed', cause: notSynced }, 'w', 0)).toBe('later')
    sync.mockReturnValue('synced')
    expect(answerWaitsForWallet({ kind: 'failed', cause: notSynced }, 'w', 0)).toBe('now')
    expect(answerWaitsForWallet({ kind: 'failed', cause: notSynced }, 'w', NOW_RETRIES)).toBe('later')
    expect(answerWaitsForWallet({ kind: 'unanswered' }, 'w', 0)).toBe('no')
  })
})

// F5 r1 item 127: a list read before the first sync may miss what the sync brings.
describe('a list that answered before the first sync', () => {
  test('with rows shows them and reads again on the next sync', () => {
    waitLeft.mockReturnValue(5_000)
    expect(answeredBeforeSync(false, 0)).toBe('later')
  })

  test('empty keeps its skeleton while the wait runs, then shows and reads again on the next sync', () => {
    waitLeft.mockReturnValue(5_000)
    expect(answeredBeforeSync(true, 0)).toBe('wait')
    waitLeft.mockReturnValue(0)
    expect(answeredBeforeSync(true, 0)).toBe('later')
  })

  test('is made again at once when the sync landed while it was out, so many times in a row', () => {
    sync.mockReturnValue('synced')
    expect(answeredBeforeSync(true, 0)).toBe('now')
    expect(answeredBeforeSync(false, NOW_RETRIES)).toBe('later')
  })
})
