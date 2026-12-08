import RNFS from 'react-native-fs'
import { exitHoldOnSigner } from '../src/wallet/exitHold'
import {
  ChargeModeHeldByExit,
  ChargeModeOff,
  chargeModeAtBoot,
  endChargeMode,
  noteCharge,
  onChargeModeChanged,
  readChargeMode,
  startChargeMode,
} from '../src/wallet/merchantMode'
import { MAX_WATCHED, newCharge } from '../src/wallet/merchant'

jest.mock('../src/wallet/exitHold', () => ({ exitHoldOnSigner: jest.fn(async () => 'none') }))

const PATH = '/mock/Documents/merchant.json'
const NOW = 1_796_750_000_000

beforeEach(() => {
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  jest.mocked(exitHoldOnSigner).mockResolvedValue('none')
})

test('off until started, on for the wallet it was started for, off again once ended', async () => {
  const heard: boolean[] = []
  const stop = onChargeModeChanged(on => heard.push(on))
  expect(await readChargeMode()).toEqual({ kind: 'off' })

  await startChargeMode('b1bd', NOW)
  expect(await readChargeMode()).toEqual({ kind: 'on', record: { walletId: 'b1bd', since: NOW, charges: [] } })

  await endChargeMode()
  expect(await readChargeMode()).toEqual({ kind: 'off' })
  expect(await RNFS.exists(PATH)).toBe(false)
  expect(heard).toEqual([true, false])
  stop()
})

// I8.
test.each(['exit', 'unread'] as const)('does not start while the wallet exit is %s', async hold => {
  jest.mocked(exitHoldOnSigner).mockResolvedValue(hold)
  const heard: boolean[] = []
  const stop = onChargeModeChanged(on => heard.push(on))

  await expect(startChargeMode('b1bd', NOW)).rejects.toBeInstanceOf(ChargeModeHeldByExit)
  expect(await readChargeMode()).toEqual({ kind: 'off' })
  expect(heard).toEqual([])
  stop()
})

test('charges are kept for the wallet the mode is on for, and refused for any other', async () => {
  await startChargeMode('b1bd', NOW)
  const first = newCharge('lnbc1first', 7852, { typed: '21.00', currency: 'BRL', rate: 267_445.65 }, NOW)
  const kept = await noteCharge('b1bd', first, NOW)
  expect(kept).toEqual([first])

  await expect(noteCharge('6e5f', first, NOW)).rejects.toBeInstanceOf(ChargeModeOff)
  await endChargeMode()
  await expect(noteCharge('b1bd', first, NOW)).rejects.toBeInstanceOf(ChargeModeOff)
})

test('a restart reads the charges back, the newest MAX_WATCHED', async () => {
  await startChargeMode('b1bd', NOW)
  for (let i = 0; i <= MAX_WATCHED; i += 1) {
    await noteCharge('b1bd', newCharge(`lnbc1n${i}`, 100 + i, null, NOW + i), NOW + i)
  }
  const read = await readChargeMode()
  expect(read.kind).toBe('on')
  const charges = read.kind === 'on' ? read.record.charges : []
  expect(charges).toHaveLength(MAX_WATCHED)
  expect(charges[0].invoice).toBe('lnbc1n1')
  expect(charges[MAX_WATCHED - 1].invoice).toBe(`lnbc1n${MAX_WATCHED}`)
})

describe('the boot (I6)', () => {
  test('opens the mode only with the file on for the active wallet, a PIN set and no words owed', async () => {
    await startChargeMode('b1bd', NOW)
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(true)
    // Asked again, the file is still there.
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(true)
  })

  test('no file is a normal boot', async () => {
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
  })

  test('a file of another wallet is a normal boot, and goes', async () => {
    await startChargeMode('6e5f', NOW)
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
    expect(await RNFS.exists(PATH)).toBe(false)
  })

  test('a torn file is a normal boot, and goes', async () => {
    await RNFS.writeFile(PATH, '{"version":1,"walletId":"b1bd","since":', 'utf8')
    expect(await readChargeMode()).toEqual({ kind: 'torn' })
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
    expect(await RNFS.exists(PATH)).toBe(false)
  })

  test('a file of another shape is a normal boot', async () => {
    await RNFS.writeFile(PATH, JSON.stringify({ version: 1, walletId: 'b1bd', since: NOW, charges: [{ invoice: 3 }] }), 'utf8')
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
  })

  // A backup brings the file to a phone where no PIN is set yet; the first boot there takes it away.
  test('with no PIN set the file goes, so a PIN set later never opens the mode', async () => {
    await startChargeMode('b1bd', NOW)
    expect(await chargeModeAtBoot('b1bd', false, false)).toBe(false)
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
  })

  test('with words owed first the file goes', async () => {
    await startChargeMode('b1bd', NOW)
    expect(await chargeModeAtBoot('b1bd', true, true)).toBe(false)
    expect(await RNFS.exists(PATH)).toBe(false)
  })

  test('a read the platform refuses opens nothing and removes nothing', async () => {
    await startChargeMode('b1bd', NOW)
    const read = jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))
    expect(await chargeModeAtBoot('b1bd', true, false)).toBe(false)
    read.mockRestore()
    expect(await RNFS.exists(PATH)).toBe(true)
  })
})
