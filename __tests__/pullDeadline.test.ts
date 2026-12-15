import { sparkCharge, sparkPrepareCharge, sparkResumeCharge, sparkStartChargeOver } from '../src/wallet/spark'
import { ALLOWANCE_TOKEN, type AllowanceView } from '../src/wallet/allowance'
import { clearPullInDoubt, readPullInDoubt, type PullRecord } from '../src/wallet/pullInDoubt'
import { installKeychainStore } from './support/keychainStore'
import { EXPIRY, MAIN_ADDRESS, addressOf, main, startAllowances, stopAllowances } from './support/allowanceFixtures'

// A charge in doubt holds its pair until its deadline, expiryTime plus the operator's ten minutes and a
// margin for the clocks, has passed on both clocks: the wall clock, and in the boot the charge was
// prepared in, the boot clock counted from the prepare, so a wall clock set forward ends nothing early. In another boot, or with
// the boot clock unreadable, the wall clock decides. Past the deadline a call the operator answers without
// an end is final (lapsed) and the person may start over; a call with no answer keeps checking, and before
// the deadline nothing takes the record away (I24).

jest.mock('../src/config', () => ({
  getBreezSparkApiKey: () => 'test-spark-api-key',
  getBreezLnurlDomain: () => undefined,
}))
jest.mock('../src/wallet/seed', () => ({
  loadSeedFor: jest.fn(
    async () =>
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  ),
  loadPassphraseFor: jest.fn(async () => undefined),
  hasSeedFor: jest.fn(async () => true),
  PRIMARY_ID: 'primary',
}))
jest.mock('../src/wallet/walletRegistry', () => ({
  getActiveWalletId: jest.fn(async () => 'primary'),
  ensureRegistered: jest.fn(),
  setActiveWallet: jest.fn(),
}))
jest.mock('../src/wallet/fingerprint', () => ({
  fingerprintFromMnemonic: jest.fn(() => 'fp'),
  fingerprintFromMnemonicAsync: jest.fn(async () => 'fp'),
}))

const device = jest.requireMock('../specs/NativeVoltzPrivacy').device as {
  clockMs: number
  advance: (ms: number) => void
  reboot: (afterMs?: number) => void
  bootClockThrows: boolean
}

const P = addressOf(`02${'44'.repeat(32)}`)
const Q = addressOf(`03${'55'.repeat(32)}`)
const TEN = 10_000_000n
const WALL_MS = 1_765_000_000_000
// The mock prepares an expiry 300 s after the wall clock, and the deadline is 720 s after the expiry.
const TO_DEADLINE_MS = (300 + 600 + 120) * 1000

let wallMs = WALL_MS

// The mock SDK's prepare, which stamps the expiry from the wall clock it reads.
function pullPrepared(request: unknown): unknown {
  return (jest.requireMock('@breeztech/breez-sdk-spark-react-native') as {
    __pullPrepared: (r: unknown) => unknown
  }).__pullPrepared(request)
}

function grant(ownerAddress: string): AllowanceView {
  return {
    id: 'a1',
    ownerAddress,
    spenderAddress: MAIN_ADDRESS,
    tokenIdentifier: ALLOWANCE_TOKEN.identifier,
    maxPerPayment: TEN,
    maxTotal: 50_000_000n,
    spentAmount: 0n,
    expiryTime: EXPIRY,
    status: 'active',
  }
}

async function records(): Promise<PullRecord[]> {
  const read = await readPullInDoubt('primary')
  if (read.kind !== 'read') {
    throw new Error('torn')
  }
  return read.records
}

// A charge sent whose call came back with no outcome, so its record stays.
async function chargedWithoutAnswer(payer: string): Promise<PullRecord> {
  const prepared = await sparkPrepareCharge('primary', grant(payer), TEN)
  main.pullPayment.mockRejectedValueOnce(new Error('connection reset'))
  expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'checking' })
  const found = (await records()).find(record => record.response.payerAddress === payer)
  if (!found) {
    throw new Error('no record')
  }
  return found
}

// Moves the wall clock and, unless told otherwise, the boot clock by the same time.
function wait(ms: number, { boot = true } = {}) {
  wallMs += ms
  if (boot) {
    device.advance(ms)
  }
}

async function resumedWithoutAnswer() {
  main.pullPayment.mockClear()
  main.pullPayment.mockRejectedValueOnce(new Error('connection reset'))
  const resumed = await sparkResumeCharge('primary')
  expect(main.pullPayment).toHaveBeenCalledTimes(1)
  if (resumed.kind !== 'read') {
    throw new Error('torn')
  }
  return resumed.charges.map(charge => charge.outcome)
}

// A resume the operator answers without an end: the pull is still pending.
async function resumedAnswered() {
  main.pullPayment.mockClear()
  main.pullPayment.mockResolvedValueOnce({ txHash: 'pull_tx_1', status: 1, payment: undefined })
  const resumed = await sparkResumeCharge('primary')
  expect(main.pullPayment).toHaveBeenCalledTimes(1)
  if (resumed.kind !== 'read') {
    throw new Error('torn')
  }
  return resumed.charges.map(charge => charge.outcome)
}

beforeEach(async () => {
  installKeychainStore()
  await startAllowances()
  wallMs = WALL_MS
  jest.spyOn(Date, 'now').mockImplementation(() => wallMs)
  main.preparePullPayment.mockImplementation(async (request: unknown) => pullPrepared(request))
  main.pullPayment.mockImplementation(async () => ({
    txHash: 'pull_tx_1',
    status: 0,
    payment: undefined,
  }))
})

afterEach(async () => {
  jest.restoreAllMocks()
  await stopAllowances()
})

it('(a) past the deadline a call is made once per resume, is lapsed only on an answer, and keeps the record', async () => {
  const record = await chargedWithoutAnswer(P)
  wait(TO_DEADLINE_MS + 1)
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await records()).toEqual([record])
  expect(await resumedAnswered()).toEqual([{ kind: 'lapsed' }])
  expect(await records()).toEqual([record])
})

// D-p. A TokenAllowance refusal is the operator's own answer, so past the deadline it ends the wait.
it('(a2) past the deadline a permission refusal on a resume is lapsed and keeps the record', async () => {
  const record = await chargedWithoutAnswer(P)
  wait(TO_DEADLINE_MS + 1)
  main.pullPayment.mockClear()
  main.pullPayment.mockRejectedValueOnce({
    tag: 'TokenAllowance',
    inner: { reason: 6, details: 'over the total limit', docsUrl: '' },
    message: 'Token allowance error: over the total limit',
  })
  const resumed = await sparkResumeCharge('primary')
  expect(resumed).toEqual({ kind: 'read', charges: [{ record, outcome: { kind: 'lapsed' } }] })
  expect(await records()).toEqual([record])
})

it('(b) before the deadline a call without outcome keeps checking, and nothing takes the record', async () => {
  const record = await chargedWithoutAnswer(P)
  wait(TO_DEADLINE_MS - 1_000)
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)
  expect(await sparkStartChargeOver('primary', record)).toBe(false)
  expect(await records()).toEqual([record])
})

it('(c) starting over is refused before the deadline, and after it clears only that pair', async () => {
  const ofP = await chargedWithoutAnswer(P)
  const ofQ = await chargedWithoutAnswer(Q)
  expect(await sparkStartChargeOver('primary', ofP)).toBe(false)
  wait(TO_DEADLINE_MS + 1)
  expect(await sparkStartChargeOver('primary', ofP)).toBe(true)
  expect(await records()).toEqual([ofQ])
  // The pair charges again once its record went.
  const again = await sparkPrepareCharge('primary', grant(P), TEN)
  expect(await sparkCharge('primary', again)).toEqual({ kind: 'received' })
})

it('(d) a wall clock set past the deadline in the same boot is not lapsed while the boot clock is short', async () => {
  const record = await chargedWithoutAnswer(P)
  wait(10 * 86_400_000, { boot: false })
  device.advance(60_000)
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await sparkStartChargeOver('primary', record)).toBe(false)
  expect(await records()).toEqual([record])
})

it('(e) in another boot a wall clock past the deadline makes an answered call lapsed', async () => {
  const record = await chargedWithoutAnswer(P)
  wait(TO_DEADLINE_MS + 1, { boot: false })
  device.reboot(30_000)
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await resumedAnswered()).toEqual([{ kind: 'lapsed' }])
  expect(await sparkStartChargeOver('primary', record)).toBe(true)
  expect(await records()).toEqual([])
})

it('(f) a charge in doubt of one payer holds no other payer of the same token', async () => {
  const ofP = await chargedWithoutAnswer(P)
  const prepared = await sparkPrepareCharge('primary', grant(Q), TEN)
  expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'received' })
  expect(await records()).toEqual([ofP])
})

it('(g) a wall clock set past the deadline between the prepare and the charge waits the boot clock from the prepare', async () => {
  const prepared = await sparkPrepareCharge('primary', grant(P), TEN)
  wait(TO_DEADLINE_MS + 60_000, { boot: false })
  main.pullPayment.mockRejectedValueOnce(new Error('connection reset'))
  expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'checking' })
  const [record] = await records()
  expect(record.writtenAtSec).toBe(WALL_MS / 1000)
  wait(TO_DEADLINE_MS - 1)
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await sparkStartChargeOver('primary', record)).toBe(false)
  expect(await clearPullInDoubt('primary', record, { afterDeadline: true })).toBe(false)
  wait(1)
  expect(await sparkStartChargeOver('primary', record)).toBe(true)
  expect(await records()).toEqual([])
})

// The SDK stamps the pull inside the prepare, so the wall clock is read before the call and the boot
// clock after it, each on the side that makes the wait longer.
it('(h) the stamps bracket the prepare: a wall clock set forward while it runs shortens nothing', async () => {
  const bootBefore = device.clockMs
  main.preparePullPayment.mockImplementationOnce(async (request: unknown) => {
    const made = pullPrepared(request)
    wait(5_000)
    wait(10 * 60_000, { boot: false })
    return made
  })
  const prepared = await sparkPrepareCharge('primary', grant(P), TEN)
  main.pullPayment.mockRejectedValueOnce(new Error('connection reset'))
  expect(await sparkCharge('primary', prepared)).toEqual({ kind: 'checking' })
  const [record] = await records()
  expect(record.writtenAtSec).toBe(WALL_MS / 1000)
  expect(record.writtenBoot?.ms).toBe(bootBefore + 5_000)
  wait(TO_DEADLINE_MS - 1)
  expect(await sparkStartChargeOver('primary', record)).toBe(false)
  wait(1)
  expect(await sparkStartChargeOver('primary', record)).toBe(true)
})

// D3. Nothing tells the boots apart, so the wall clock decides as in another boot.
it('with the boot clock unreadable now, the wall clock decides', async () => {
  const record = await chargedWithoutAnswer(P)
  device.bootClockThrows = true
  wait(TO_DEADLINE_MS - 1_000, { boot: false })
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await sparkStartChargeOver('primary', record)).toBe(false)
  wait(2_000, { boot: false })
  expect(await resumedWithoutAnswer()).toEqual([{ kind: 'checking' }])
  expect(await resumedAnswered()).toEqual([{ kind: 'lapsed' }])
  expect(await sparkStartChargeOver('primary', record)).toBe(true)
})
