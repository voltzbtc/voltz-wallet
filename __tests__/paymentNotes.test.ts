import { readFileSync } from 'fs'
import { join } from 'path'
import RNFS from 'react-native-fs'
import {
  capNote,
  exportNotesFor,
  forgetPaymentNotes,
  forgetUnlistedPaymentNotes,
  NOTE_MAX,
  noteLength,
  notesFor,
  paymentNotesEra,
  readNote,
  setNote,
  withPaymentNotes,
} from '../src/wallet/paymentNotes'
import type { HistoryItem } from '../src/wallet/payment'

const DIR = '/mock/Documents/payment-notes'
const PATH = `${DIR}/w1.json`

const fs = RNFS as unknown as { __reset: () => void; __isFile: (path: string) => boolean }

beforeEach(() => {
  fs.__reset()
  jest.restoreAllMocks()
})

const item = (id: string): HistoryItem => ({
  id,
  direction: 'sent',
  status: 'complete',
  amountSat: 21,
  feesSat: 0,
  timestamp: 1,
  asset: null,
})

// A read the platform refuses: the text read and the bytes read both fail for this one file.
function refuseReadsOf(path: string): void {
  const real = RNFS.readFile.bind(RNFS)
  jest.spyOn(RNFS, 'readFile').mockImplementation((async (at: string, encoding?: string) => {
    if (at === path) {
      throw new Error('EACCES')
    }
    return real(at, encoding)
  }) as never)
}

describe('a note per payment, per wallet (I1)', () => {
  test('two wallets with the same payment id each read their own note', async () => {
    await setNote('w1', 'pay', 'Pizza with Alice')
    await setNote('w2', 'pay', 'Rent, March')

    expect(await readNote('w1', 'pay')).toBe('Pizza with Alice')
    expect(await readNote('w2', 'pay')).toBe('Rent, March')
    expect(await notesFor('w1')).toEqual({ pay: 'Pizza with Alice' })
    expect(await notesFor('w2')).toEqual({ pay: 'Rent, March' })
    expect((await withPaymentNotes([item('pay'), item('other')], 'w1')).map(row => row.note)).toEqual([
      'Pizza with Alice',
      undefined,
    ])
    expect((await withPaymentNotes([item('pay')], 'w2'))[0].note).toBe('Rent, March')
  })

  test('a note shows only on the payment it was written for', async () => {
    await setNote('w1', 'pay-a', 'Coffee')

    expect(await readNote('w1', 'pay-b')).toBeNull()
    expect(await readNote('w1', '__proto__')).toBeNull()
    expect((await withPaymentNotes([item('pay-b'), item('constructor')], 'w1')).map(row => row.note)).toEqual([
      undefined,
      undefined,
    ])
  })

  test('no wallet reads no notes', async () => {
    await setNote('w1', 'pay', 'Coffee')
    const rows = [item('pay')]

    expect(await withPaymentNotes(rows, null)).toBe(rows)
  })

  test('a file that names another wallet is not read as this one', async () => {
    const theirs = JSON.stringify({ version: 1, walletId: 'w2', notes: { pay: { text: 'Theirs', updatedAt: 1 } } })
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, theirs, 'utf8')

    expect(await readNote('w1', 'pay')).toBeNull()
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(theirs)
  })
})

describe('the text kept', () => {
  test('is trimmed, and an empty text removes the note', async () => {
    await setNote('w1', 'pay', '  Pizza  \n')
    expect(await readNote('w1', 'pay')).toBe('Pizza')

    await setNote('w1', 'pay', '   ')
    expect(await readNote('w1', 'pay')).toBeNull()
    // The last note gone leaves no file behind.
    expect(fs.__isFile(PATH)).toBe(false)
  })

  test('an empty text on a payment with no note writes nothing', async () => {
    const write = jest.spyOn(RNFS, 'writeFile')

    await setNote('w1', 'pay', '')

    expect(write).not.toHaveBeenCalled()
  })

  test('is limited to 280 code points, so an emoji counts once', async () => {
    const emoji = '\u{1F355}'
    const full = emoji.repeat(NOTE_MAX)
    expect(full.length).toBe(NOTE_MAX * 2)
    expect(noteLength(full)).toBe(NOTE_MAX)

    await setNote('w1', 'pay', full)
    expect(await readNote('w1', 'pay')).toBe(full)

    await expect(setNote('w1', 'pay', `${full}x`)).rejects.toThrow('at most 280')
    expect(await readNote('w1', 'pay')).toBe(full)
  })

  test('capNote cuts on a code point, never inside a pair', () => {
    const emoji = '\u{1F355}'
    expect(capNote('a'.repeat(NOTE_MAX + 5))).toBe('a'.repeat(NOTE_MAX))
    expect(capNote(emoji.repeat(NOTE_MAX + 1))).toBe(emoji.repeat(NOTE_MAX))
    expect(capNote('short')).toBe('short')
  })

  test('capNote never cuts inside a joined emoji, a base with its marks or a flag', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    // The family starts at the last kept place, so it goes whole.
    expect(capNote(`${'a'.repeat(NOTE_MAX - 1)}${family}`)).toBe('a'.repeat(NOTE_MAX - 1))
    expect(capNote(`${'a'.repeat(NOTE_MAX - 3)}${family}`)).toBe('a'.repeat(NOTE_MAX - 3))
    expect(capNote(`${'a'.repeat(NOTE_MAX - 2)}${family}`)).toBe('a'.repeat(NOTE_MAX - 2))
    // The family ends exactly at the limit, so it stays whole.
    expect(capNote(`${'a'.repeat(NOTE_MAX - 5)}${family}b`)).toBe(`${'a'.repeat(NOTE_MAX - 5)}${family}`)
    // A base whose combining marks fall past the limit goes with them.
    expect(capNote(`${'a'.repeat(NOTE_MAX - 1)}e\u0301\u0302`)).toBe('a'.repeat(NOTE_MAX - 1))
    expect(capNote(`${'a'.repeat(NOTE_MAX - 1)}\u{1F44D}\u{1F3FD}`)).toBe('a'.repeat(NOTE_MAX - 1))
    // A flag is two regional indicators and is never split.
    const flag = '\u{1F1E7}\u{1F1F7}'
    expect(capNote(`${'a'.repeat(NOTE_MAX - 1)}${flag}`)).toBe('a'.repeat(NOTE_MAX - 1))
    expect(capNote(`${'a'.repeat(NOTE_MAX - 2)}${flag}x`)).toBe(`${'a'.repeat(NOTE_MAX - 2)}${flag}`)
  })

  test('the file holds the version, the wallet and the note with its time', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)

    await setNote('w1', 'pay', 'Pizza')

    expect(JSON.parse(await RNFS.readFile(PATH, 'utf8'))).toEqual({
      version: 1,
      walletId: 'w1',
      notes: { pay: { text: 'Pizza', updatedAt: 1_700_000_000_000 } },
    })
  })

  test('each wallet has a file of its own, named by its encoded id', async () => {
    await setNote('a/b', 'pay', 'Slash')

    expect(fs.__isFile(`${DIR}/a%2Fb.json`)).toBe(true)
    expect(await readNote('a/b', 'pay')).toBe('Slash')
  })

  // The notes are personal text in the clear, so the folder stays out of iCloud and computer backups.
  test('the folder is kept out of backups before every write', async () => {
    const mkdir = jest.spyOn(RNFS, 'mkdir')

    await setNote('w1', 'pay', 'One')
    await setNote('w1', 'pay', 'Two')

    expect(mkdir).toHaveBeenCalledTimes(2)
    for (const call of mkdir.mock.calls) {
      expect(call).toEqual([DIR, { NSURLIsExcludedFromBackupKey: true }])
    }
  })
})

describe('a file that cannot be read (I2)', () => {
  test('a torn file goes aside, reads as no note, and the next save starts empty', async () => {
    const torn = '{"version":1,"walletId":"w1","notes":{"pay":{"text":"Piz'
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, torn, 'utf8')

    expect(await readNote('w1', 'pay')).toBeNull()
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)

    await setNote('w1', 'other', 'Fresh')

    expect(JSON.parse(await RNFS.readFile(PATH, 'utf8')).notes).toEqual({
      other: { text: 'Fresh', updatedAt: expect.any(Number) },
    })
    // The torn bytes are still aside, never written over.
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)
  })

  test('a save that finds the file torn sets it aside before it writes', async () => {
    const torn = '{"version":1,'
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, torn, 'utf8')

    await setNote('w1', 'pay', 'New')

    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)
    expect(await readNote('w1', 'pay')).toBe('New')
  })

  test('a list read of a torn file answers no notes and sets it aside', async () => {
    const torn = 'not json'
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, torn, 'utf8')

    expect(await notesFor('w1')).toEqual({})
    expect(await RNFS.readFile(`${PATH}.unreadable`, 'utf8')).toBe(torn)
  })

  test('a read the platform refuses rejects, and a save writes nothing over the notes', async () => {
    await setNote('w1', 'pay', 'Kept')
    const before = await RNFS.readFile(PATH, 'utf8')
    refuseReadsOf(PATH)
    const write = jest.spyOn(RNFS, 'writeFile')

    await expect(readNote('w1', 'pay')).rejects.toThrow('EACCES')
    await expect(setNote('w1', 'pay', 'Over')).rejects.toThrow('EACCES')
    await expect(setNote('w1', 'pay', '')).rejects.toThrow('EACCES')

    expect(write).not.toHaveBeenCalled()
    expect(fs.__isFile(`${PATH}.unreadable`)).toBe(false)
    jest.restoreAllMocks()
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(before)
  })

  test('a list read the platform refuses answers no notes and never fails the list', async () => {
    await setNote('w1', 'pay', 'Kept')
    refuseReadsOf(PATH)
    const rows = [item('pay')]

    expect(await notesFor('w1')).toEqual({})
    expect(await withPaymentNotes(rows, 'w1')).toEqual(rows)
    expect(fs.__isFile(`${PATH}.unreadable`)).toBe(false)
  })

  // The export's read is the one that may not pass a refusal off as no notes.
  test('the export read rejects on a read the platform refuses, and reads the notes otherwise', async () => {
    await setNote('w1', 'pay', 'Kept')
    expect(await exportNotesFor('w1')).toEqual({ pay: 'Kept' })
    expect(await withPaymentNotes([item('pay')], 'w1', exportNotesFor)).toEqual([{ ...item('pay'), note: 'Kept' }])
    refuseReadsOf(PATH)

    await expect(exportNotesFor('w1')).rejects.toThrow('EACCES')
    await expect(withPaymentNotes([item('pay')], 'w1', exportNotesFor)).rejects.toThrow('EACCES')
    expect(fs.__isFile(`${PATH}.unreadable`)).toBe(false)
  })

  test('a save whose write fails rejects and leaves the previous file whole', async () => {
    await setNote('w1', 'pay', 'Before')
    const before = await RNFS.readFile(PATH, 'utf8')
    jest.spyOn(RNFS, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))

    await expect(setNote('w1', 'pay', 'After')).rejects.toThrow('ENOSPC')

    expect(await RNFS.readFile(PATH, 'utf8')).toBe(before)
    expect(await readNote('w1', 'pay')).toBe('Before')
  })
})

describe('forgetting a wallet (I3)', () => {
  test("removes the wallet's file, its copy and every copy set aside, and nothing of another wallet", async () => {
    await setNote('w1', 'pay', 'Mine')
    await setNote('w2', 'pay', 'Theirs')
    // A wallet whose encoded id starts like w1's file and its copies.
    await setNote('w1.json.unreadable', 'pay', 'Lookalike')
    await RNFS.writeFile(`${PATH}.tmp`, 'partial', 'utf8')
    await RNFS.writeFile(`${PATH}.unreadable`, 'torn 1', 'utf8')
    await RNFS.writeFile(`${PATH}.unreadable-1700000000000`, 'torn 2', 'utf8')
    await RNFS.writeFile(`${PATH}.tmp.unreadable`, 'torn copy', 'utf8')
    await RNFS.writeFile(`${PATH}.tmp.unreadable-1700000000001`, 'torn copy 2', 'utf8')
    await RNFS.writeFile(`${DIR}/w2.json.unreadable`, 'their torn', 'utf8')

    await forgetPaymentNotes('w1')

    const left = (await RNFS.readDir(DIR)).map(entry => entry.name).sort()
    expect(left).toEqual(['w1.json.unreadable.json', 'w2.json', 'w2.json.unreadable'])
    expect(await readNote('w1', 'pay')).toBeNull()
    expect(await readNote('w2', 'pay')).toBe('Theirs')
    expect(await readNote('w1.json.unreadable', 'pay')).toBe('Lookalike')
  })

  test('a wallet that never had a note forgets with nothing to remove', async () => {
    await expect(forgetPaymentNotes('w1')).resolves.toBeUndefined()
  })

  test('a save begun before the wallet was removed never brings its file back', async () => {
    const era = paymentNotesEra('w1')
    await setNote('w1', 'pay', 'Before')

    await forgetPaymentNotes('w1')
    await setNote('w1', 'pay', 'Late', era)

    expect(fs.__isFile(PATH)).toBe(false)
    // A wallet added later under the same id writes as any other.
    await setNote('w1', 'pay', 'New wallet')
    expect(await readNote('w1', 'pay')).toBe('New wallet')
  })

  test("the sweep takes every file no listed wallet owns, and each listed wallet's file and copies stay", async () => {
    await setNote('w1', 'pay', 'Mine')
    await setNote('w2', 'pay', 'Left behind')
    // A listed wallet whose encoded id starts like w2's file and its copies.
    await setNote('w2.json.unreadable', 'pay', 'Lookalike')
    await RNFS.writeFile(`${PATH}.unreadable`, 'torn, listed', 'utf8')
    await RNFS.writeFile(`${DIR}/w2.json.tmp`, 'partial', 'utf8')
    await RNFS.writeFile(`${DIR}/w2.json.unreadable-1700000000000`, 'torn', 'utf8')
    await RNFS.writeFile(`${DIR}/w2.json.tmp.unreadable`, 'torn copy', 'utf8')
    // A listed wallet whose write was cut after its copy and before the rename: the copy is its notes.
    const only = { version: 1, walletId: 'w3', notes: { pay: { text: 'Only copy', updatedAt: 1 } } }
    await RNFS.writeFile(`${DIR}/w3.json.tmp`, JSON.stringify(only), 'utf8')

    await forgetUnlistedPaymentNotes(async () => ['w1', 'w2.json.unreadable', 'w3'])

    const left = (await RNFS.readDir(DIR)).map(entry => entry.name).sort()
    expect(left).toEqual(['w1.json', 'w1.json.unreadable', 'w2.json.unreadable.json', 'w3.json.tmp'])
    expect(await readNote('w1', 'pay')).toBe('Mine')
    expect(await readNote('w3', 'pay')).toBe('Only copy')
    expect(await readNote('w2.json.unreadable', 'pay')).toBe('Lookalike')
  })

  test('a list that cannot be read takes nothing', async () => {
    await setNote('w2', 'pay', 'Left behind')

    await expect(
      forgetUnlistedPaymentNotes(async () => {
        throw new Error('EACCES')
      }),
    ).rejects.toThrow('EACCES')

    expect(await readNote('w2', 'pay')).toBe('Left behind')
  })
})

// A note leaves the device only in a file the person shares, so the module that keeps it reaches
// nothing but the disk (I4).
describe('the note module reaches only the disk (I4)', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'wallet', 'paymentNotes.ts'), 'utf8')

  test('imports only the file system and the durable file module', () => {
    const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]).sort()
    expect(imports).toEqual(['./durableFile', './payment', 'react-native-fs'])
    expect(source).toMatch(/import type \{ HistoryItem \} from '\.\/payment'/)
  })

  test('calls no network', () => {
    expect(source).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|require\(/)
  })
})

// The export's text goes only into the file the person shares, so the module that writes it is pure:
// no disk, no network, no gateway, no spend (I4).
describe('the CSV module reaches nothing (I4)', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'wallet', 'historyCsv.ts'), 'utf8')

  test('imports only the history types and the known tokens', () => {
    const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]).sort()
    expect(imports).toEqual(['./payment', './tokens'])
    expect(source).toMatch(/import type \{[^}]*\} from '\.\/payment'/)
  })

  test('calls no network and no SDK, gateway or spend function', () => {
    expect(source).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|require\(|import\(/)
    expect(source).not.toMatch(/\bspark[A-Z]\w*\(|gateway|Gateway/)
  })
})

// The receipt goes to another person and the note is private text, so neither the receipt's model
// nor its drawing reads it.
describe('the receipt never reads a note', () => {
  const code = (file: string[]): string =>
    readFileSync(join(__dirname, '..', 'src', ...file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')

  test.each([
    [['wallet', 'receipt.ts']],
    [['components', 'ReceiptShare.tsx']],
  ])('%j', file => {
    const source = code(file)
    expect(source).not.toMatch(/\.note\b/)
    expect(source).not.toMatch(/\[\s*['"]note['"]\s*\]/)
    expect(source).not.toMatch(/\{[^}]*\bnote\b[^}]*\}\s*=/)
    expect(source).not.toMatch(/paymentNotes/)
  })
})
