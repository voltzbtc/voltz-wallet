import RNFS from 'react-native-fs'
import {
  BitcoinNetwork,
  connect,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  SdkEvent_Tags,
} from '@breeztech/breez-sdk-spark-react-native'
import { __setEmergencyExitLiveForTests } from '../src/wallet/emergencyExit'
import { ReceiveHeldByExit } from '../src/wallet/errors'
import { saveExitPlan } from '../src/wallet/exitPlan'
import { depositMark, forgetHandedOut, readHandedOut } from '../src/wallet/onchainAddresses'
import {
  connectSpark,
  disconnectSpark,
  sparkBuyBitcoinUrl,
  sparkExitDestination,
  sparkNoteResumed,
  sparkReceive,
} from '../src/wallet/spark'

import { planOf } from './support/exitFixtures'

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => 'usevoltz.app',
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(async () => 'abandon '.repeat(11) + 'about'),
  loadPassphraseFor: jest.fn(async () => undefined),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))
jest.mock('../src/wallet/lnurlDomainPref', () => ({
  ...jest.requireActual('../src/wallet/lnurlDomainPref'),
  domainFor: jest.fn(async () => undefined),
}))

const MNEMONIC = `${'abandon '.repeat(11)}about`
const DIR = `${RNFS.DocumentDirectoryPath}/onchain-addresses`

type Sdk = Record<
  | 'getInfo'
  | 'parse'
  | 'receivePayment'
  | 'buyBitcoin'
  | 'listUnclaimedDeposits'
  | 'listPayments'
  | 'addEventListener',
  jest.Mock
>
const sdk = (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as { __sdkInstance: Sdk }).__sdkInstance

// The operators' side of one wallet, as the SDK answers it: the active address, every one made, the
// deposits waiting and the history.
let made: string[]
let waiting: { txid: string; vout: number }[]
let history: unknown[]
let refuseNew: boolean

const active = (): string => made[made.length - 1]
// Numbered from 2, since bech32 data has no 1.
const makeNew = (): string => {
  made.push(`bc1qaddress${made.length + 2}`)
  return active()
}
const paid = (txId: string, details: unknown = { tag: 'Deposit', inner: { txId, vout: 0 } }) => ({
  id: `pay-${txId}`,
  paymentType: PaymentType.Receive,
  status: PaymentStatus.Completed,
  method: PaymentMethod.Deposit,
  amount: 21_000n,
  details,
})

const asksNew = (request: { paymentMethod: unknown }): boolean => {
  const method = request.paymentMethod as { fields?: { newAddress?: boolean }; inner?: { newAddress?: boolean } }
  return (method.fields ?? method.inner)?.newAddress === true
}
const newAsked = (): number => sdk.receivePayment.mock.calls.filter(([request]) => asksNew(request)).length

const hears = async (event: unknown): Promise<void> => {
  const listener = sdk.addEventListener.mock.calls[sdk.addEventListener.mock.calls.length - 1][0]
  await listener.onEvent(event)
}
const synced = () => hears({ tag: SdkEvent_Tags.Synced })

async function open(walletId = 'primary'): Promise<void> {
  await disconnectSpark()
  await connectSpark(MNEMONIC, walletId)
  await synced()
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>(r => {
    resolve = r
  })
  return { promise, resolve }
}

async function until(reached: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !reached(); i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
  expect(reached()).toBe(true)
}

const address = async (): Promise<string> => (await sparkReceive('onchain')).destination

beforeEach(async () => {
  jest.restoreAllMocks()
  __setEmergencyExitLiveForTests(true)
  await disconnectSpark()
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  made = ['bc1qaddress2']
  waiting = []
  history = []
  refuseNew = false
  jest.mocked(connect).mockResolvedValue(sdk as never)
  sdk.getInfo.mockResolvedValue({ identityPubkey: `02${'b'.repeat(64)}`, balanceSats: 0n, tokenBalances: new Map() })
  sdk.listUnclaimedDeposits.mockImplementation(async () => ({ deposits: waiting }))
  sdk.listPayments.mockImplementation(async () => ({ payments: history }))
  sdk.receivePayment.mockImplementation(async (request: { paymentMethod: unknown }) => {
    if (asksNew(request)) {
      if (refuseNew) {
        throw new Error('operators unreachable')
      }
      return { paymentRequest: makeNew(), fee: 0n }
    }
    return { paymentRequest: active(), fee: 0n }
  })
  await open()
})

afterEach(() => __setEmergencyExitLiveForTests(null))

describe('a new address after each use (R2)', () => {
  test('with no deposit the same address goes out every time', async () => {
    expect([await address(), await address()]).toEqual(['bc1qaddress2', 'bc1qaddress2'])
    expect(newAsked()).toBe(0)
  })

  test.each([
    ['waiting to be claimed', [{ txid: 'a', vout: 0 }], []],
    ['in the history', [], [paid('a')]],
    ['in the history with no details yet', [], [{ ...paid('a'), details: undefined }]],
  ])('a deposit %s retires the address once', async (_name, nowWaiting, nowHistory) => {
    expect(await address()).toBe('bc1qaddress2')
    waiting = nowWaiting
    history = nowHistory

    expect([await address(), await address()]).toEqual(['bc1qaddress3', 'bc1qaddress3'])
    expect(newAsked()).toBe(1)
  })

  test('a deposit known while it waited is the same one once claimed', async () => {
    waiting = [{ txid: 'a', vout: 0 }]
    expect(await address()).toBe('bc1qaddress3')
    waiting = []
    history = [paid('a')]

    expect(await address()).toBe('bc1qaddress3')
  })

  // The SDK takes a claimed deposit off the waiting list before its payment is stored.
  test('a deposit only an event named counts', async () => {
    await address()
    await hears({ tag: SdkEvent_Tags.ClaimedDeposits, inner: { claimedDeposits: [{ txid: 'a', vout: 0 }] } })
    expect(await address()).toBe('bc1qaddress3')
    history = [paid('a')]

    expect(await address()).toBe('bc1qaddress3')
  })

  test('a wallet with no record and a deposit counts as used, once, across restarts', async () => {
    history = [paid('a'), paid('b')]
    expect(await address()).toBe('bc1qaddress3')
    await open()

    expect(await address()).toBe('bc1qaddress3')
  })

  test('a payment that is no deposit, or that leaves the wallet, retires nothing', async () => {
    history = [
      { ...paid('a', { tag: 'Lightning', inner: {} }), method: PaymentMethod.Lightning },
      { ...paid('b'), paymentType: PaymentType.Send },
    ]
    expect(await address()).toBe('bc1qaddress2')
  })

  test('the history is asked for whole, in one read', async () => {
    await address()
    expect(sdk.listPayments).toHaveBeenCalledWith(
      expect.objectContaining({ typeFilter: [PaymentType.Receive], statusFilter: undefined, limit: undefined, offset: undefined }),
    )
  })

  test('a new address that could not be made is owed to the next request', async () => {
    waiting = [{ txid: 'a', vout: 0 }]
    refuseNew = true
    expect(await sparkReceive('onchain')).toEqual({ destination: 'bc1qaddress2', feeSat: 0, mayBeUsed: true })
    refuseNew = false

    expect([await address(), await address()]).toEqual(['bc1qaddress3', 'bc1qaddress3'])
  })
})

describe('the address shown is the one the SDK answers (R1)', () => {
  test('one made elsewhere since is the one handed out, whatever the record holds', async () => {
    await address()
    makeNew()
    expect(await address()).toBe('bc1qaddress3')
  })

  test("with no answer from the SDK the request fails with the SDK's error, though the record has one", async () => {
    await address()
    sdk.receivePayment.mockRejectedValue(new Error('operators unreachable'))
    await expect(address()).rejects.toThrow('operators unreachable')
  })
})

describe('an uncertain read hands out the active address and makes none (R3)', () => {
  beforeEach(() => {
    waiting = [{ txid: 'a', vout: 0 }]
  })

  const MAY_BE_USED = { destination: 'bc1qaddress2', feeSat: 0, mayBeUsed: true }
  const syncFailed = () =>
    sdk.getInfo.mockResolvedValue({ balanceSats: 0n, tokenBalances: new Map(), lastSyncError: { tag: 'Network' } })

  const refused = (path: string) => {
    const real = RNFS.readFile
    return jest
      .spyOn(RNFS, 'readFile')
      .mockImplementation((at: string, encoding?: string) =>
        at.includes(path) ? Promise.reject(new Error('EACCES')) : real(at, encoding),
      )
  }

  test.each<[string, () => unknown]>([
    ['the waiting list failed', () => sdk.listUnclaimedDeposits.mockRejectedValue(new Error('db'))],
    ['the history failed', () => sdk.listPayments.mockRejectedValue(new Error('db'))],
    ['the record is refused by the platform', () => refused('onchain-addresses')],
  ])('%s', async (_name, breaks) => {
    breaks()
    expect(await sparkReceive('onchain')).toEqual(MAY_BE_USED)
    expect(newAsked()).toBe(0)
  })

  test('the last sync failed and no deposit is in sight', async () => {
    waiting = []
    syncFailed()
    expect(await sparkReceive('onchain')).toEqual(MAY_BE_USED)
    expect(newAsked()).toBe(0)
  })

  // A sync brings deposits and takes none away, so one in sight needs no sync to count.
  test.each<[string, () => unknown]>([
    ['the last sync failed', () => syncFailed()],
    ['the connection has not synced since the app came back', () => sparkNoteResumed()],
    [
      'the connection gave up waiting for its sync',
      () => {
        sparkNoteResumed()
        const later = Date.now() + 13_000
        jest.spyOn(Date, 'now').mockReturnValue(later)
      },
    ],
  ])('a deposit in sight counts at once when %s (R2)', async (_name, stalls) => {
    stalls()
    jest.useFakeTimers({ doNotFake: ['Date', 'setImmediate', 'nextTick'] })
    try {
      // No timer is let run, so a wait for the sync would never end.
      expect(await sparkReceive('onchain')).toEqual({ destination: 'bc1qaddress3', feeSat: 0 })
    } finally {
      jest.useRealTimers()
    }
  })

  test('once a sync names no more deposits, the address handed out before it is not called used', async () => {
    waiting = []
    sparkNoteResumed()
    const asked = sparkReceive('onchain')
    await new Promise(resolve => setImmediate(resolve))
    await synced()
    expect(await asked).toEqual({ destination: 'bc1qaddress2', feeSat: 0 })
  })

  test('the record is torn, and it is kept aside', async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(`${DIR}/primary.json`, 'torn', 'utf8')

    expect(await address()).toBe('bc1qaddress2')
    expect(newAsked()).toBe(0)
    expect(await RNFS.readFile(`${DIR}/primary.json.unreadable`, 'utf8')).toBe('torn')
  })

  test.each<[string, () => unknown]>([
    [
      'a connection that has not synced',
      () => {
        waiting = []
        sparkNoteResumed()
      },
    ],
    ['a list that never answers', () => sdk.listPayments.mockReturnValue(new Promise(() => undefined))],
  ])('%s holds the request no longer than its wait', async (_name, stalls) => {
    stalls()
    jest.useFakeTimers()
    try {
      const asked = sparkReceive('onchain')
      await jest.advanceTimersByTimeAsync(3_001)
      expect(await asked).toEqual(MAY_BE_USED)
      expect(newAsked()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })

  // Past its own wait the connection is not waited for, so nothing but its unsynced mark stops the read.
  test('a connection that gave up waiting for its sync makes none, and holds nothing', async () => {
    waiting = []
    sparkNoteResumed()
    const later = Date.now() + 13_000
    jest.spyOn(Date, 'now').mockReturnValue(later)
    expect(await sparkReceive('onchain')).toEqual(MAY_BE_USED)
    expect(newAsked()).toBe(0)
  })

  test('a deposit the sync brings inside the wait counts', async () => {
    waiting = []
    sparkNoteResumed()
    const asked = address()
    await new Promise(resolve => setImmediate(resolve))
    waiting = [{ txid: 'a', vout: 0 }]
    await synced()
    expect(await asked).toBe('bc1qaddress3')
  })

  test('a deposit brought by a sync that lands while the lists are read counts', async () => {
    waiting = []
    sparkNoteResumed()
    sdk.listPayments.mockImplementationOnce(async () => {
      waiting = [{ txid: 'a', vout: 0 }]
      await synced()
      return { payments: [] }
    })
    expect(await address()).toBe('bc1qaddress3')
  })
})

// A receive never waits for good on what only says whether the address was used.
describe('what does not answer in time', () => {
  beforeEach(() => {
    waiting = [{ txid: 'a', vout: 0 }]
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
  })
  afterEach(() => jest.useRealTimers())

  const answeredIn = async (ms: number) => {
    const answered = jest.fn()
    const quote = sparkReceive('onchain')
    quote.then(answered, answered)
    await jest.advanceTimersByTimeAsync(ms - 1)
    expect(answered).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(answered).toHaveBeenCalledTimes(1)
    return quote
  }

  test('lists that never do cost the request 3 s', async () => {
    sdk.listPayments.mockReturnValue(new Promise(() => undefined))
    expect(await answeredIn(3_000)).toMatchObject({ destination: 'bc1qaddress2', mayBeUsed: true })
    expect(newAsked()).toBe(0)
  })

  test('a disk that never does costs it 2 s for each of its two records, and no address is made', async () => {
    const stuck = deferred()
    jest.spyOn(RNFS, 'writeFile').mockReturnValue(stuck.promise)
    expect(await answeredIn(4_000)).toMatchObject({ destination: 'bc1qaddress2', mayBeUsed: true })
    expect(newAsked()).toBe(0)
    // The writes wait in one line, and the next test writes too.
    stuck.resolve()
  })
})

describe('an exit that holds the wallet (R4)', () => {
  const heldWhileReading = async (hold: () => Promise<unknown>): Promise<unknown> => {
    waiting = [{ txid: 'a', vout: 0 }]
    const reading = deferred()
    sdk.listPayments.mockImplementationOnce(async () => {
      await reading.promise
      return { payments: [] }
    })
    const asked = address().catch((err: unknown) => err)
    await until(() => sdk.listPayments.mock.calls.length > 0)
    await hold()
    reading.resolve()
    return asked
  }

  test('one that started while the deposits were read refuses, and no address is made', async () => {
    const refusal = await heldWhileReading(() => saveExitPlan(planOf({ walletId: 'primary' })))
    expect(refusal).toBeInstanceOf(ReceiveHeldByExit)
    expect(newAsked()).toBe(0)
  })

  test('a plan that cannot be read by then refuses the same', async () => {
    const refusal = await heldWhileReading(async () => {
      await saveExitPlan(planOf({ walletId: 'primary' }))
      const real = RNFS.readFile
      jest
        .spyOn(RNFS, 'readFile')
        .mockImplementation((at: string, encoding?: string) =>
          at.includes('exit-plan-') ? Promise.reject(new Error('EACCES')) : real(at, encoding),
        )
    })
    expect(refusal).toBeInstanceOf(ReceiveHeldByExit)
    expect(newAsked()).toBe(0)
  })

  test('a purchase is refused too when the exit started during its read of the active address', async () => {
    sdk.receivePayment.mockImplementationOnce(async () => {
      await saveExitPlan(planOf({ walletId: 'primary' }))
      return { paymentRequest: active(), fee: 0n }
    })
    await expect(sparkBuyBitcoinUrl()).rejects.toBeInstanceOf(ReceiveHeldByExit)
    expect(sdk.buyBitcoin).not.toHaveBeenCalled()
  })
})

describe('the destination of an exit (R5)', () => {
  const ask = (text: string) => {
    sdk.parse.mockResolvedValue({
      tag: 'BitcoinAddress',
      inner: [{ address: text, network: BitcoinNetwork.Bitcoin, source: {} }],
    })
    return sparkExitDestination(text)
  }
  const own = { status: 'refused', reason: 'own' }

  test('every address handed out is refused, the archived one with the operators gone as well', async () => {
    await address()
    waiting = [{ txid: 'a', vout: 0 }]
    await address()

    expect(await ask('bc1qaddress2')).toEqual(own)
    expect(await ask('bc1qaddress3')).toEqual(own)
    sdk.receivePayment.mockRejectedValue(new Error('operators unreachable'))
    expect(await ask('BC1QADDRESS2')).toEqual(own)
    expect(await ask('bc1qstranger')).toEqual({ status: 'unchecked', address: 'bc1qstranger' })
  })

  // The address a wallet showed before the list existed is archived by the first hand-out that keeps one.
  test('the address archived by the very first hand-out is on the list', async () => {
    history = [paid('a')]
    expect(await address()).toBe('bc1qaddress3')
    expect(await ask('bc1qaddress2')).toEqual(own)
  })

  test('the active address is refused with nothing on the list', async () => {
    expect(await ask('bc1qaddress2')).toEqual(own)
  })

  test('a stranger passes once both answered', async () => {
    await address()
    expect(await ask('bc1qstranger')).toEqual({ status: 'ok', address: 'bc1qstranger' })
  })

  test('a list that cannot be read leaves it unchecked', async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(`${DIR}/primary.json`, 'torn', 'utf8')
    expect(await ask('bc1qstranger')).toEqual({ status: 'unchecked', address: 'bc1qstranger' })
    expect(await ask('bc1qstranger')).toEqual({ status: 'unchecked', address: 'bc1qstranger' })
  })

  test('an address made but not shown yet is on the list before the request answers', async () => {
    waiting = [{ txid: 'a', vout: 0 }]
    await address()
    expect((await readHandedOut('primary')).addresses).toEqual(['bc1qaddress2', 'bc1qaddress3'])
  })

  test('the address Moonpay was given is refused, and so is the one the purchase archived', async () => {
    sdk.buyBitcoin.mockImplementation(async () => ({
      url: `https://buy.moonpay.com/?apiKey=k&walletAddress=${makeNew()}&colorCode=1&signature=s`,
    }))
    await sparkBuyBitcoinUrl()
    makeNew()

    expect(await ask('bc1qaddress2')).toEqual(own)
    expect(await ask('bc1qaddress3')).toEqual(own)
  })

  test.each<[string, () => unknown]>([
    ['the active address could not be read', () => sdk.receivePayment.mockRejectedValue(new Error('down'))],
    ['the list could not be written', () => jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('full'))],
  ])('a purchase opens though %s', async (_name, breaks) => {
    sdk.buyBitcoin.mockResolvedValue({ url: 'https://buy.moonpay.com/?walletAddress=bc1qpaid' })
    breaks()
    expect(await sparkBuyBitcoinUrl()).toBe('https://buy.moonpay.com/?walletAddress=bc1qpaid')
  })
})

describe('a wallet switched while the request is out (R6)', () => {
  test("writes nothing of the first wallet's into the second's, and answers no address", async () => {
    waiting = [{ txid: 'a', vout: 0 }]
    const answer = deferred()
    const real = sdk.receivePayment.getMockImplementation()!
    sdk.receivePayment.mockImplementation(async (request: { paymentMethod: unknown }) => {
      const res = await real(request)
      if (asksNew(request)) {
        await answer.promise
      }
      return res
    })
    const asked = address().catch((err: unknown) => err)
    await until(() => newAsked() === 1)
    await open('other')
    answer.resolve()

    expect(await asked).toEqual(new Error('spark not connected'))
    expect(await readHandedOut('other')).toEqual({ known: [], used: null, addresses: [] })
    expect((await readHandedOut('primary')).addresses).toEqual(['bc1qaddress2', 'bc1qaddress3'])
  })

  test('makes no address when the switch came before one was asked for', async () => {
    waiting = [{ txid: 'a', vout: 0 }]
    const reading = deferred()
    sdk.listPayments.mockImplementationOnce(async () => {
      await reading.promise
      return { payments: [] }
    })
    const asked = address().catch((err: unknown) => err)
    await until(() => sdk.listPayments.mock.calls.length > 0)
    await open('other')
    reading.resolve()

    expect(await asked).toEqual(new Error('spark not connected'))
    expect(newAsked()).toBe(0)
  })

  test('each wallet has its own list for the exit', async () => {
    await address()
    makeNew()
    await open('other')
    sdk.parse.mockResolvedValue({
      tag: 'BitcoinAddress',
      inner: [{ address: 'bc1qaddress2', network: BitcoinNetwork.Bitcoin, source: {} }],
    })
    expect(await sparkExitDestination('bc1qaddress2')).toEqual({ status: 'ok', address: 'bc1qaddress2' })
  })
})

describe('one hand-out makes at most one address (R7)', () => {
  beforeEach(() => {
    waiting = [{ txid: 'a', vout: 0 }]
  })

  test('two at once share it', async () => {
    expect(await Promise.all([address(), address()])).toEqual(['bc1qaddress3', 'bc1qaddress3'])
    expect(newAsked()).toBe(1)
  })

  describe('one made after a deposit was heard, with an earlier one still out', () => {
    const heard = () => hears({ tag: SdkEvent_Tags.NewDeposits, inner: { newDeposits: [{ txid: 'a', vout: 0 }] } })
    // An earlier request whose lists were read, held at the operators' answer until it is let go.
    const earlierHeld = async (fails?: Error) => {
      const gate = deferred()
      sdk.receivePayment.mockImplementationOnce(async () => {
        const paymentRequest = active()
        await gate.promise
        if (fails) {
          throw fails
        }
        return { paymentRequest, fee: 0n }
      })
      const quote = address()
      await until(() => sdk.receivePayment.mock.calls.length > 0 && sdk.getInfo.mock.calls.length > asked)
      await new Promise(resolve => setImmediate(resolve))
      return { quote, letGo: gate.resolve }
    }
    let asked: number
    beforeEach(() => {
      asked = sdk.getInfo.mock.calls.length
    })

    test('does not take its answer', async () => {
      waiting = []
      const earlier = await earlierHeld()
      await heard()
      const later = [address(), address()]
      await new Promise(resolve => setImmediate(resolve))
      earlier.letGo()
      expect(await earlier.quote).toBe('bc1qaddress2')
      expect(await Promise.all(later)).toEqual(['bc1qaddress3', 'bc1qaddress3'])
      expect(newAsked()).toBe(1)
    })

    test('makes no second address for the deposit the earlier one is replacing it for', async () => {
      asked = -1
      const earlier = await earlierHeld()
      await heard()
      const later = address()
      await new Promise(resolve => setImmediate(resolve))
      earlier.letGo()
      expect(await Promise.all([earlier.quote, later])).toEqual(['bc1qaddress3', 'bc1qaddress3'])
      expect(newAsked()).toBe(1)
    })

    test('does not fail with it', async () => {
      waiting = []
      const earlier = await earlierHeld(new Error('down'))
      await heard()
      const later = address()
      await new Promise(resolve => setImmediate(resolve))
      earlier.letGo()
      await expect(earlier.quote).rejects.toThrow('down')
      expect(await later).toBe('bc1qaddress3')
    })

    test('asks nothing and writes nothing for a wallet removed while it waited', async () => {
      waiting = []
      const earlier = await earlierHeld()
      await heard()
      const later = address()
      await new Promise(resolve => setImmediate(resolve))
      await disconnectSpark()
      await forgetHandedOut('primary')
      const asks = sdk.receivePayment.mock.calls.length
      earlier.letGo()
      await expect(earlier.quote).rejects.toThrow('spark not connected')
      await expect(later).rejects.toThrow('spark not connected')
      expect(sdk.receivePayment).toHaveBeenCalledTimes(asks)
      expect(await RNFS.exists(`${DIR}/primary.json`)).toBe(false)
    })

    // The words come back under the same id, so the connection answers for a wallet with a new record.
    test('writes nothing for a wallet removed and added again while it waited', async () => {
      waiting = []
      const earlier = await earlierHeld()
      await heard()
      const later = address()
      await new Promise(resolve => setImmediate(resolve))
      await disconnectSpark()
      await forgetHandedOut('primary')
      await connectSpark(MNEMONIC)
      earlier.letGo()
      await Promise.allSettled([earlier.quote, later])
      expect(await RNFS.exists(`${DIR}/primary.json`)).toBe(false)
    })
  })

  test('a failed one is not shared with the next', async () => {
    sdk.receivePayment.mockRejectedValueOnce(new Error('down'))
    await expect(address()).rejects.toThrow('down')
    expect(await address()).toBe('bc1qaddress3')
  })

  test('a record that cannot be written makes no address, however often it is asked for', async () => {
    jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('full'))
    expect([await address(), await address(), await address()]).toEqual(Array(3).fill('bc1qaddress2'))
    expect((await sparkReceive('onchain')).mayBeUsed).toBe(true)
    expect(newAsked()).toBe(0)
  })

  // The write that keeps the retired address lands and the one after the new address does not.
  test('nor does one that stops being writable once an address was made', async () => {
    await address()
    waiting = [{ txid: 'b', vout: 0 }]
    const real = RNFS.writeFile
    let writes = 0
    jest.spyOn(RNFS, 'writeFile').mockImplementation(async (at: string, text: string) => {
      writes += 1
      if (writes > 1) {
        throw new Error('full')
      }
      return real(at, text, 'utf8')
    })
    expect([await address(), await address(), await address()]).toEqual(Array(3).fill('bc1qaddress4'))
  })
})

describe('nothing about an address leaves the device (R8)', () => {
  test('no line is logged with an address or a transaction id, failures included', async () => {
    const lines: unknown[][] = []
    ;(['log', 'info', 'warn', 'error', 'debug'] as const).forEach(level =>
      jest.spyOn(console, level).mockImplementation((...line: unknown[]) => {
        lines.push(line)
      }),
    )
    waiting = [{ txid: 'txsecret', vout: 0 }]
    await address()
    await hears({ tag: SdkEvent_Tags.NewDeposits, inner: { newDeposits: [{ txid: 'txsecret2', vout: 0 }] } })
    jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('full'))
    await address()
    sdk.receivePayment.mockRejectedValue(new Error('down'))
    await address().catch(() => undefined)

    expect(JSON.stringify(lines)).not.toMatch(/bc1q|txsecret/)
  })

  test('the gateway and every other host hear nothing', async () => {
    const fetched = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'))
    waiting = [{ txid: 'a', vout: 0 }]
    await address()
    expect(fetched).not.toHaveBeenCalled()
  })
})

describe('the mark a screen keeps its code under (R9)', () => {
  test('moves once for each deposit heard of, and not for an event that names none', async () => {
    const before = depositMark()
    const event = { tag: SdkEvent_Tags.NewDeposits, inner: { newDeposits: [{ txid: 'a', vout: 0 }] } }
    await hears(event)
    expect(depositMark()).toBe(before + 1)
    await hears(event)
    await hears({ tag: SdkEvent_Tags.PaymentSucceeded, inner: { payment: paid('a') } })
    await synced()
    expect(depositMark()).toBe(before + 1)
  })

  test('moves when a request finds a deposit nothing had named', async () => {
    const before = depositMark()
    history = [paid('a')]
    await address()
    expect(depositMark()).toBeGreaterThan(before)
  })
})
