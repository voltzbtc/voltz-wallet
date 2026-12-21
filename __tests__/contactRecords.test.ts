import RNFS from 'react-native-fs'
import {
  contactRecordsEra,
  forgetAllContactRecords,
  forgetContactRecord,
  forgetContactRecords,
  readContactRecords,
  setContactSort,
  setContactSparkAddress,
  setFavourites,
  sparkAddressIn,
  staleEntryIn,
} from '../src/wallet/contactRecords'

const DIR = '/mock/Documents/contact-records'
const PATH = `${DIR}/w1.json`
const SPARK = 'spark1pgss9qe7ugrhm5qmz8ctjqhwcknq9vtg7zc2k8n4w'
const OTHER = 'spark1pgss8xyzqwertzu7p0asdfghjklmn3vcxyqwertzu'
const LN = 'ana@example.com'

const fs = RNFS as unknown as { __reset: () => void; __isFile: (path: string) => boolean }

beforeEach(() => {
  fs.__reset()
  jest.restoreAllMocks()
})

describe('a contact record belongs to one wallet (I4)', () => {
  test('two wallets with the same contact id each read their own address', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setContactSparkAddress('w2', 'c1', LN, OTHER)

    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBe(SPARK)
    expect(sparkAddressIn(await readContactRecords('w2'), 'c1', LN)).toBe(OTHER)
    expect(sparkAddressIn(await readContactRecords('w3'), 'c1', LN)).toBeNull()
  })

  test("a file that names another wallet is not read as this wallet's", async () => {
    await setContactSparkAddress('w2', 'c1', LN, OTHER)
    // The other wallet's file, copied under this wallet's name.
    await RNFS.writeFile(PATH, await RNFS.readFile(`${DIR}/w2.json`, 'utf8'), 'utf8')

    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBeNull()
    expect(sparkAddressIn(await readContactRecords('w2'), 'c1', LN)).toBe(OTHER)
  })

  test("forgetting a wallet drops its records and leaves another wallet's", async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setContactSparkAddress('w2', 'c1', LN, OTHER)

    await forgetContactRecords('w1')

    expect(fs.__isFile(PATH)).toBe(false)
    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBeNull()
    expect(sparkAddressIn(await readContactRecords('w2'), 'c1', LN)).toBe(OTHER)
  })

  test('a save begun before its wallet was forgotten writes nothing', async () => {
    const era = contactRecordsEra('w1')
    await forgetContactRecords('w1')

    await setContactSparkAddress('w1', 'c1', LN, SPARK, era)

    expect(fs.__isFile(PATH)).toBe(false)
  })

  test('the erase drops every wallet', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setContactSparkAddress('w2', 'c1', LN, OTHER)

    await forgetAllContactRecords()

    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBeNull()
    expect(sparkAddressIn(await readContactRecords('w2'), 'c1', LN)).toBeNull()
  })
})

describe('removing and unfavouriting (I4)', () => {
  test("removing a contact drops its address and its place among favourites, and no one else's", async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setContactSparkAddress('w1', 'c2', LN, OTHER)
    await setFavourites('w1', ['c2', 'c1'])

    await forgetContactRecord('w1', 'c1')

    const records = await readContactRecords('w1')
    expect(sparkAddressIn(records, 'c1', LN)).toBeNull()
    expect(sparkAddressIn(records, 'c2', LN)).toBe(OTHER)
    expect(records.favourites).toEqual(['c2'])
  })

  test('taking a contact out of the favourites keeps its address', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setFavourites('w1', ['c1'])

    await setFavourites('w1', [])

    const records = await readContactRecords('w1')
    expect(records.favourites).toEqual([])
    expect(sparkAddressIn(records, 'c1', LN)).toBe(SPARK)
  })

  test('favourites keep their order, each once', async () => {
    await setFavourites('w1', ['c3', 'c1', 'c3', 'c2'])

    expect((await readContactRecords('w1')).favourites).toEqual(['c3', 'c1', 'c2'])
  })

  test('clearing the address leaves nothing behind for a contact with nothing else', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)

    await setContactSparkAddress('w1', 'c1', LN, null)

    expect(fs.__isFile(PATH)).toBe(false)
  })
})

describe('only a Spark address is kept or offered (I3)', () => {
  test.each([
    ['a Lightning address', 'ana@example.com'],
    ['a Bitcoin address', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['a test network address', 'sparkrt1pgss9qe7ugrhm5qmz8ctjqhwcknq9vtg7zc2k8n4w'],
    ['an empty string', ''],
    ['garbage', 'hello world'],
  ])('%s is refused and nothing is written', async (_label, value) => {
    await expect(setContactSparkAddress('w1', 'c1', LN, value)).rejects.toThrow()

    expect(fs.__isFile(PATH)).toBe(false)
  })

  test('a stored value tampered into another kind of destination is not offered', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    const file = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    file.contacts.c1.sparkAddress = 'lnbc10u1pjexampleinvoice'
    await RNFS.writeFile(PATH, JSON.stringify(file), 'utf8')

    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBeNull()
  })
})

describe('a read that fails (I5)', () => {
  test('a torn file is set aside and reads as none, bytes kept', async () => {
    await RNFS.mkdir(DIR)
    await RNFS.writeFile(PATH, '{"version":1,"walle', 'utf8')

    expect(await readContactRecords('w1')).toEqual({ contacts: {}, favourites: [] })
    expect(fs.__isFile(`${PATH}.unreadable`)).toBe(true)
  })

  test('a read the platform refuses rejects, and a save then writes nothing over the file', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    const before = await RNFS.readFile(PATH, 'utf8')
    const real = RNFS.readFile.bind(RNFS)
    jest.spyOn(RNFS, 'readFile').mockImplementation((async (at: string, encoding?: string) => {
      if (at === PATH) {
        throw new Error('EACCES')
      }
      return real(at, encoding)
    }) as never)

    await expect(readContactRecords('w1')).rejects.toThrow()
    await expect(setFavourites('w1', ['c1'])).rejects.toThrow()

    jest.restoreAllMocks()
    expect(await RNFS.readFile(PATH, 'utf8')).toBe(before)
  })
})

describe('the sort, kept per device and per wallet (I8)', () => {
  test('each wallet keeps its own, and none reads as the name order', async () => {
    await setContactSort('w1', 'recent')

    expect((await readContactRecords('w1')).sort).toBe('recent')
    expect((await readContactRecords('w2')).sort).toBeUndefined()
  })

  test('an address or a favourite saved later keeps the sort, and the sort keeps them', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    await setContactSort('w1', 'recent')
    await setFavourites('w1', ['c1'])
    await forgetContactRecord('w1', 'c2')

    const read = await readContactRecords('w1')
    expect(read.sort).toBe('recent')
    expect(read.favourites).toEqual(['c1'])
    expect(sparkAddressIn(read, 'c1', LN)).toBe(SPARK)
  })

  test('a sort alone keeps the file, and forgetting the wallet drops it', async () => {
    await setContactSort('w1', 'recent')
    expect(fs.__isFile(PATH)).toBe(true)

    await forgetContactRecords('w1')
    expect((await readContactRecords('w1')).sort).toBeUndefined()
  })

  test('a stored sort that is not one reads as none, and the addresses beside it stay', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    const file = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    await RNFS.writeFile(PATH, JSON.stringify({ ...file, sort: 'loudest' }), 'utf8')

    const read = await readContactRecords('w1')
    expect(read.sort).toBeUndefined()
    expect(sparkAddressIn(read, 'c1', LN)).toBe(SPARK)
    await expect(setContactSort('w1', 'loudest' as never)).rejects.toThrow()
  })
})

describe('an entry is bound to the Lightning address it was saved beside (I9)', () => {
  test('the contact moved to another Lightning address, as another device can do, is offered nothing', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)

    const records = await readContactRecords('w1')
    expect(sparkAddressIn(records, 'c1', 'bruno@example.com')).toBeNull()
    expect(staleEntryIn(records, 'c1', 'bruno@example.com')).toBe(true)
  })

  test('the same address in another case or with spaces is the same address', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)

    const records = await readContactRecords('w1')
    expect(sparkAddressIn(records, 'c1', ' Ana@Example.com ')).toBe(SPARK)
    expect(staleEntryIn(records, 'c1', ' Ana@Example.com ')).toBe(false)
  })

  test('a save for the new address replaces the entry, and the old address gets nothing back', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)

    await setContactSparkAddress('w1', 'c1', 'bruno@example.com', OTHER)

    const records = await readContactRecords('w1')
    expect(sparkAddressIn(records, 'c1', 'bruno@example.com')).toBe(OTHER)
    expect(sparkAddressIn(records, 'c1', LN)).toBeNull()
  })

  test('a save of none for the new address drops the stale entry', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)

    await setContactSparkAddress('w1', 'c1', 'bruno@example.com', null)

    expect(fs.__isFile(PATH)).toBe(false)
  })

  test('a file with an entry bound to no address reads as torn and offers nothing', async () => {
    await setContactSparkAddress('w1', 'c1', LN, SPARK)
    const file = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    delete file.contacts.c1.forAddress
    await RNFS.writeFile(PATH, JSON.stringify(file), 'utf8')

    expect(sparkAddressIn(await readContactRecords('w1'), 'c1', LN)).toBeNull()
  })
})
