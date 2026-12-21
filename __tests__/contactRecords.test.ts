import RNFS from 'react-native-fs'
import {
  contactPhotoIn,
  contactRecordsEra,
  forgetAllContactRecords,
  forgetContactRecord,
  forgetContactRecords,
  readContactRecords,
  saveContactEntry,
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

const fs = RNFS as unknown as {
  __reset: () => void
  __isFile: (path: string) => boolean
  __isDir: (dir: string) => boolean
}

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

describe('the photo, kept beside one Lightning address (M3, I9)', () => {
  const PHOTOS = '/mock/Documents/contact-photos'
  const PICKED = '/mock/Caches/picked.jpg'
  const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }
  const BRUNO = 'bruno@example.com'

  async function pick(at = PICKED): Promise<string> {
    await RNFS.mkdir('/mock/Caches')
    await RNFS.writeFile(at, `bytes of ${at}`, 'utf8')
    return `file://${at}`
  }

  const photoFiles = async (walletId: string): Promise<string[]> =>
    fs.__isDir(`${PHOTOS}/${walletId}`) ? (await RNFS.readDir(`${PHOTOS}/${walletId}`)).map(entry => entry.name).sort() : []

  test('a saved photo is copied into the wallet folder and drawn with its crop', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: CROP } })

    const photo = contactPhotoIn('w1', await readContactRecords('w1'), 'c1', LN)
    expect(photo?.crop).toEqual(CROP)
    expect(photo?.path).toMatch(/^\/mock\/Documents\/contact-photos\/w1\/c1-\d+\.jpg$/)
    expect(await RNFS.readFile(photo!.path, 'utf8')).toBe(`bytes of ${PICKED}`)
    expect(contactPhotoIn('w2', await readContactRecords('w2'), 'c1', LN)).toBeNull()
  })

  test('a contact moved to another Lightning address draws no photo, and the same address in other case does', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    const records = await readContactRecords('w1')

    expect(contactPhotoIn('w1', records, 'c1', BRUNO)).toBeNull()
    expect(contactPhotoIn('w1', records, 'c1', ' Ana@Example.com ')).not.toBeNull()
  })

  test('a save carrying the entry from the address it was shown with to a new one keeps the photo', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: CROP }, sparkAddress: SPARK })
    const before = await photoFiles('w1')

    await saveContactEntry('w1', 'c1', { from: LN, to: BRUNO }, {})

    const records = await readContactRecords('w1')
    expect(contactPhotoIn('w1', records, 'c1', BRUNO)?.crop).toEqual(CROP)
    expect(sparkAddressIn(records, 'c1', BRUNO)).toBe(SPARK)
    expect(contactPhotoIn('w1', records, 'c1', LN)).toBeNull()
    expect(await photoFiles('w1')).toEqual(before)
  })

  test('a save from the address the contact has now drops a stale photo and its file', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })

    // Moved to Bruno on another device; this device saves the contact as it now reads it.
    await saveContactEntry('w1', 'c1', { from: BRUNO, to: BRUNO }, { sparkAddress: OTHER })

    const records = await readContactRecords('w1')
    expect(contactPhotoIn('w1', records, 'c1', BRUNO)).toBeNull()
    expect(sparkAddressIn(records, 'c1', BRUNO)).toBe(OTHER)
    expect(await photoFiles('w1')).toEqual([])
  })

  test('a new photo replaces the old file once the write landed', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    const first = contactPhotoIn('w1', await readContactRecords('w1'), 'c1', LN)!.path
    jest.spyOn(Date, 'now').mockReturnValue(4_000_000_000_000)

    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick('/mock/Caches/second.jpg'), crop: CROP } })

    const second = contactPhotoIn('w1', await readContactRecords('w1'), 'c1', LN)!.path
    expect(second).not.toBe(first)
    expect(await RNFS.readFile(second, 'utf8')).toBe('bytes of /mock/Caches/second.jpg')
    expect(await photoFiles('w1')).toEqual(['c1-4000000000000.jpg'])
  })

  test('a write that fails drops the copy and keeps the photo the entry names', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    const kept = await photoFiles('w1')
    const uri = await pick('/mock/Caches/second.jpg')
    jest.spyOn(Date, 'now').mockReturnValue(4_000_000_000_000)
    jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('disk full'))

    await expect(saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri, crop: null } })).rejects.toThrow()

    jest.restoreAllMocks()
    expect(await photoFiles('w1')).toEqual(kept)
    expect(contactPhotoIn('w1', await readContactRecords('w1'), 'c1', LN)?.path).toBe(`${PHOTOS}/w1/${kept[0]}`)
  })

  test('removing the photo drops the file, and an entry with nothing left goes', async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })

    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: null })

    expect(await photoFiles('w1')).toEqual([])
    expect(fs.__isFile(PATH)).toBe(false)
  })

  test("removing a contact removes its photo file, and not the photo of a contact whose id begins with its", async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    await saveContactEntry('w1', 'c1-2', { from: BRUNO, to: BRUNO }, { photo: { uri: await pick(), crop: null } })

    await forgetContactRecord('w1', 'c1')

    const records = await readContactRecords('w1')
    expect(contactPhotoIn('w1', records, 'c1', LN)).toBeNull()
    expect((await photoFiles('w1')).every(name => name.startsWith('c1-2-'))).toBe(true)
    expect(await photoFiles('w1')).toHaveLength(1)
    expect(contactPhotoIn('w1', records, 'c1-2', BRUNO)).not.toBeNull()
  })

  test("removing a contact removes its photo even when the records' write fails", async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    // Another contact keeps the file in use, so the removal writes it rather than deleting it.
    await setContactSparkAddress('w1', 'c2', BRUNO, SPARK)
    jest.spyOn(RNFS, 'writeFile').mockRejectedValue(new Error('disk full'))

    await expect(forgetContactRecord('w1', 'c1')).rejects.toThrow()

    jest.restoreAllMocks()
    expect(await photoFiles('w1')).toEqual([])
  })

  test("forgetting a wallet removes its photos and leaves another wallet's; the erase removes all", async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    await saveContactEntry('w2', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })

    await forgetContactRecords('w1')

    expect(fs.__isDir(`${PHOTOS}/w1`)).toBe(false)
    expect(await photoFiles('w2')).toHaveLength(1)

    await forgetAllContactRecords()

    expect(fs.__isDir(PHOTOS)).toBe(false)
  })

  test('a photo save begun before its wallet was forgotten copies nothing', async () => {
    const era = contactRecordsEra('w1')
    await forgetContactRecords('w1')

    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } }, era)

    expect(fs.__isDir(`${PHOTOS}/w1`)).toBe(false)
  })

  test("an entry naming another contact's file, or a path, draws nothing", async () => {
    await saveContactEntry('w1', 'c1', { from: LN, to: LN }, { photo: { uri: await pick(), crop: null } })
    const file = JSON.parse(await RNFS.readFile(PATH, 'utf8'))
    for (const tampered of ['c2-1.jpg', '../w2/c1-1.jpg', 'c1-1.jpg/../../x']) {
      file.contacts.c1.photo.file = tampered
      await RNFS.writeFile(PATH, JSON.stringify(file), 'utf8')
      expect(contactPhotoIn('w1', await readContactRecords('w1'), 'c1', LN)).toBeNull()
    }
  })
})
