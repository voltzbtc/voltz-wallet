import RNFS from 'react-native-fs'
import {
  forgetHandedOut,
  handedOutEra,
  needsNewAddress,
  noteAddress,
  readHandedOut,
  retireAddress,
  wasHandedOut,
} from '../src/wallet/onchainAddresses'

const DIR = '/mock/Documents/onchain-addresses'
const PATH = `${DIR}/w1.json`

beforeEach(() => {
  jest.restoreAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
})

const note = (walletId: string, address: string) => noteAddress(walletId, address, handedOutEra(walletId))
const retire = (walletId: string, address: string, deposits: string[]) =>
  retireAddress(walletId, address, deposits, handedOutEra(walletId))

// A read the platform refuses: the text read and the bytes read both fail.
const refuseReads = () => jest.spyOn(RNFS, 'readFile').mockRejectedValue(new Error('EACCES'))

const tear = async (text = '{"version":1,"wal') => {
  await RNFS.mkdir(DIR)
  await RNFS.writeFile(PATH, text, 'utf8')
}

describe('whether the active address was used (R2)', () => {
  const record = (known: string[], used: string | null = null) => ({ known, used, addresses: [] })

  test.each([
    ['no record and no deposit', record([]), [], false],
    ['no record and a deposit', record([]), ['a:0'], true],
    ['every deposit known', record(['a:0', 'b:1']), ['b:1', 'a:0'], false],
    ['one deposit more', record(['a:0']), ['a:0', 'b:1'], true],
    ['another output of a known transaction', record(['a:0']), ['a:1'], true],
    ['a known deposit gone from the list', record(['a:0', 'b:1']), ['b:1'], false],
    ['the active address retired, the new one never made', record(['a:0'], 'bc1qone'), ['a:0'], true],
    ['another address retired', record(['a:0'], 'bc1qold'), ['a:0'], false],
  ])('%s', (_name, held, deposits, expected) => {
    expect(needsNewAddress(held, deposits, 'bc1qone')).toBe(expected)
  })
})

describe('the record', () => {
  test('keeps every address, every deposit and the one retired last', async () => {
    await note('w1', 'bc1qone')
    await retire('w1', 'bc1qone', ['a:0'])
    await note('w1', 'bc1qtwo')
    await retire('w1', 'bc1qtwo', ['b:0', 'a:0'])

    expect(await readHandedOut('w1')).toMatchObject({
      known: ['a:0', 'b:0'],
      used: 'bc1qtwo',
      addresses: ['bc1qone', 'bc1qtwo'],
    })
  })

  test('is out of backups from before its first write', async () => {
    const mkdir = jest.spyOn(RNFS, 'mkdir')
    await note('w1', 'bc1qone')

    expect(mkdir).toHaveBeenCalledWith(DIR, { NSURLIsExcludedFromBackupKey: true })
  })

  test('an address already in it writes nothing', async () => {
    await note('w1', 'bc1qone')
    const write = jest.spyOn(RNFS, 'writeFile')
    await note('w1', 'bc1qone')

    expect(write).not.toHaveBeenCalled()
  })

  test('a torn file goes aside whole, its reader is told, and the next one starts again (R3)', async () => {
    await tear()

    await expect(readHandedOut('w1')).rejects.toMatchObject({ name: 'UnreadableFile' })
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe('{"version":1,"wal')
    expect(await readHandedOut('w1')).toEqual({ known: [], used: null, addresses: [] })
  })

  test('a read the platform refuses rejects, and nothing is written over the file (R3)', async () => {
    await note('w1', 'bc1qone')
    const before = await RNFS.readFile(PATH, 'utf8')
    const refused = refuseReads()

    await expect(readHandedOut('w1')).rejects.toThrow('EACCES')
    await expect(note('w1', 'bc1qtwo')).rejects.toThrow('EACCES')
    refused.mockRestore()
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(before)
    expect(await RNFS.exists(`${PATH}.unreadable`)).toBe(false)
  })
})

describe('whether an address was handed out (R5)', () => {
  test('answers for one on the list, in either case, and for one that is not', async () => {
    await note('w1', 'bc1qone')

    expect(await wasHandedOut('w1', 'BC1QONE')).toBe(true)
    expect(await wasHandedOut('w1', 'bc1qother')).toBe(false)
    expect(await wasHandedOut('w2', 'bc1qone')).toBe(false)
  })

  test('a list the platform will not read answers nothing', async () => {
    await note('w1', 'bc1qone')
    refuseReads()

    expect(await wasHandedOut('w1', 'bc1qother')).toBeNull()
  })

  test('a list once set aside never answers no again', async () => {
    await tear()

    expect(await wasHandedOut('w1', 'bc1qother')).toBeNull()
    expect(await wasHandedOut('w1', 'bc1qother')).toBeNull()
    await note('w1', 'bc1qone')
    expect(await wasHandedOut('w1', 'bc1qone')).toBe(true)
    expect(await wasHandedOut('w1', 'bc1qother')).toBeNull()
  })
})

describe('the record belongs to one wallet (R6)', () => {
  test("one wallet's writes and removal leave the other's as it was", async () => {
    await retire('w1', 'bc1qone', ['a:0'])
    await retire('w2', 'bc1qtwo', ['b:0'])
    const other = await readHandedOut('w2')

    await forgetHandedOut('w1')

    expect(await readHandedOut('w1')).toEqual({ known: [], used: null, addresses: [] })
    expect(await readHandedOut('w2')).toEqual(other)
  })

  test('a file that names another wallet is not read as this one', async () => {
    await tear(JSON.stringify({ version: 1, walletId: 'w2', known: ['a:0'], used: null, addresses: ['bc1qtwo'] }))

    expect(await wasHandedOut('w1', 'bc1qtwo')).toBeNull()
  })

  test('a removal takes the copies set aside and the temporary one', async () => {
    await note('w10', 'bc1qten')
    await tear()
    await readHandedOut('w1').catch(() => undefined)
    await RNFS.writeFile(`${PATH}.tmp`, 'cut', 'utf8')

    await forgetHandedOut('w1')

    expect((await RNFS.readDir(DIR)).map(entry => entry.name)).toEqual(['w10.json'])
  })

  test('a hand-out begun before the removal writes nothing after it', async () => {
    const era = handedOutEra('w1')
    await note('w1', 'bc1qone')
    await forgetHandedOut('w1')

    await expect(noteAddress('w1', 'bc1qone', era)).rejects.toThrow()
    await expect(retireAddress('w1', 'bc1qone', ['a:0'], era)).rejects.toThrow()
    expect(await RNFS.exists(PATH)).toBe(false)
  })

  test('a wallet with no record is removed with nothing there', async () => {
    await expect(forgetHandedOut('w1')).resolves.toBeUndefined()
  })
})
