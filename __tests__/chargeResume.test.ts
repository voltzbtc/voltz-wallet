import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { __setAllowancesLiveForTests } from '../src/wallet/allowance'
import type { PullOutcome } from '../src/wallet/allowance'
import { resumeCharges, startChargeResume, takeSettledCharges } from '../src/wallet/chargeResume'
import { ChargeInDoubt, ReceiveHeldByExit } from '../src/wallet/errors'
import type { PullRecord } from '../src/wallet/pullInDoubt'
import type { SparkPullResume } from '../src/wallet/spark'

const mockSynced = new Set<() => void>()
const mockConnected = jest.fn<string | null, []>()
const mockResume = jest.fn<Promise<SparkPullResume>, [string]>()

jest.mock('../src/wallet/spark', () => ({
  onSparkSynced: (cb: () => void) => {
    mockSynced.add(cb)
    return () => {
      mockSynced.delete(cb)
    }
  },
  sparkConnectedWalletId: () => mockConnected(),
  sparkResumeCharge: (walletId: string) => mockResume(walletId),
}))

// The resume run on each Synced (D-b, I21) and the note of what a resume settled in this opening, which the
// received tab shows once on the pair's row (D-n).

const record = (walletId: string, payerAddress: string, amount: bigint = 5_000_000n): PullRecord =>
  ({
    walletId,
    writtenAtSec: 1_800_000_000,
    writtenBoot: null,
    response: {
      payerAddress,
      tokenIdentifier: 'btkn1usdb',
      receivers: [{ amount, receiverAddress: null }],
      amount,
      allowanceId: `grant-${payerAddress}`,
      expiryTime: 1_800_000_600n,
      pullContext: new ArrayBuffer(4),
    },
  }) as unknown as PullRecord

const read = (...charges: { record: PullRecord; outcome: PullOutcome }[]): SparkPullResume => ({ kind: 'read', charges })

const fireSynced = (): void => {
  for (const cb of [...mockSynced]) {
    cb()
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve()
  }
}

let stop: (() => void) | null = null

beforeEach(() => {
  mockConnected.mockReset().mockReturnValue('primary')
  mockResume.mockReset().mockResolvedValue(read())
  __setAllowancesLiveForTests(true)
  takeSettledCharges('primary')
  takeSettledCharges('second')
})

afterEach(() => {
  stop?.()
  stop = null
  __setAllowancesLiveForTests(null)
})

describe('the resume on each Synced (D-b)', () => {
  test('with the switch off, a Synced resumes nothing (I21)', async () => {
    __setAllowancesLiveForTests(false)
    stop = startChargeResume()

    fireSynced()
    await settle()

    expect(mockResume).not.toHaveBeenCalled()
  })

  test('resumes the connected wallet, never another one', async () => {
    mockConnected.mockReturnValue('second')
    stop = startChargeResume()

    fireSynced()
    await settle()

    expect(mockResume).toHaveBeenCalledTimes(1)
    expect(mockResume).toHaveBeenCalledWith('second')
  })

  test('with no wallet connected, a Synced resumes nothing', async () => {
    mockConnected.mockReturnValue(null)
    stop = startChargeResume()

    fireSynced()
    await settle()

    expect(mockResume).not.toHaveBeenCalled()
  })

  test('reads the switch at each Synced, not once at the start', async () => {
    __setAllowancesLiveForTests(false)
    stop = startChargeResume()
    __setAllowancesLiveForTests(true)

    fireSynced()
    await settle()

    expect(mockResume).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['busy', new ChargeInDoubt('busy')],
    ['unread', new ChargeInDoubt('unread')],
    ['held by an exit', new ReceiveHeldByExit('exit')],
    ['anything else', new Error('boom')],
  ])('a resume refused as %s is swallowed and notes nothing', async (_name, cause) => {
    mockResume.mockRejectedValue(cause)
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    stop = startChargeResume()

    fireSynced()
    await settle()
    await new Promise(resolve => setImmediate(resolve))

    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(takeSettledCharges('primary')).toEqual([])
  })

  test('stopping it hears no later Synced', async () => {
    stop = startChargeResume()
    stop()
    stop = null

    fireSynced()
    await settle()

    expect(mockResume).not.toHaveBeenCalled()
  })

  test('a Synced settles a charge, and the received tab finds it once', async () => {
    mockResume.mockResolvedValue(read({ record: record('primary', 'spark1payer'), outcome: { kind: 'received' } }))
    stop = startChargeResume()

    fireSynced()
    await settle()

    expect(takeSettledCharges('primary')).toEqual([
      {
        payerAddress: 'spark1payer',
        tokenIdentifier: 'btkn1usdb',
        allowanceId: 'grant-spark1payer',
        amount: 5_000_000n,
        outcome: 'received',
      },
    ])
    expect(takeSettledCharges('primary')).toEqual([])
  })
})

describe('the note of settled charges (D-n)', () => {
  test('notes received and not charged, and nothing still open', async () => {
    mockResume.mockResolvedValue(
      read(
        { record: record('primary', 'spark1a'), outcome: { kind: 'received' } },
        { record: record('primary', 'spark1b'), outcome: { kind: 'notCharged' } },
        { record: record('primary', 'spark1c'), outcome: { kind: 'checking' } },
        { record: record('primary', 'spark1d'), outcome: { kind: 'lapsed', reasonKey: 'allowance.err.clock' } },
      ),
    )

    const answer = await resumeCharges('primary')

    expect(answer.kind).toBe('read')
    expect(takeSettledCharges('primary').map(charge => [charge.payerAddress, charge.outcome])).toEqual([
      ['spark1a', 'received'],
      ['spark1b', 'notCharged'],
    ])
  })

  test("keeps each wallet's note apart", async () => {
    mockResume.mockResolvedValueOnce(read({ record: record('primary', 'spark1a'), outcome: { kind: 'received' } }))
    mockResume.mockResolvedValueOnce(read({ record: record('second', 'spark1b'), outcome: { kind: 'notCharged' } }))

    await resumeCharges('primary')
    await resumeCharges('second')

    expect(takeSettledCharges('second').map(charge => charge.payerAddress)).toEqual(['spark1b'])
    expect(takeSettledCharges('primary').map(charge => charge.payerAddress)).toEqual(['spark1a'])
  })

  test('a later outcome of the same pair replaces the earlier one', async () => {
    mockResume.mockResolvedValueOnce(read({ record: record('primary', 'spark1a', 1n), outcome: { kind: 'notCharged' } }))
    mockResume.mockResolvedValueOnce(read({ record: record('primary', 'spark1a', 2n), outcome: { kind: 'received' } }))

    await resumeCharges('primary')
    await resumeCharges('primary')

    expect(takeSettledCharges('primary')).toEqual([expect.objectContaining({ amount: 2n, outcome: 'received' })])
  })

  test('a torn record answers torn and notes nothing', async () => {
    mockResume.mockResolvedValue({ kind: 'torn' })

    expect(await resumeCharges('primary')).toEqual({ kind: 'torn' })
    expect(takeSettledCharges('primary')).toEqual([])
  })

  test('a refused resume reaches the screen that asked, unchanged', async () => {
    const busy = new ChargeInDoubt('busy')
    mockResume.mockRejectedValue(busy)

    await expect(resumeCharges('primary')).rejects.toBe(busy)
  })
})

// D-b. The hook is started once, by the app itself, so it runs whatever screen is open and no screen starts
// a second one that would resume each Synced twice.
test('the app starts the resume once, and nothing else starts it', () => {
  const app = readFileSync(join(__dirname, '../App.tsx'), 'utf8')
  expect(app.split('useEffect(() => startChargeResume(), [])')).toHaveLength(2)

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : [path]
    })
  const starters = files(join(__dirname, '../src'))
    .filter(path => /\.tsx?$/.test(path) && !path.endsWith('chargeResume.ts'))
    .filter(path => readFileSync(path, 'utf8').includes('startChargeResume'))
  expect(starters).toEqual([])
})
