import React from 'react'
import RNFS from 'react-native-fs'
import ReactTestRenderer from 'react-test-renderer'
import { FlatList, StyleSheet, Text } from 'react-native'
import i18n from '../src/i18n'
import { ContactsScreen } from '../src/screens/ContactsScreen'
import {
  sparkDeleteContact,
  sparkListContacts,
  sparkListHistory,
  sparkNotesWalletId,
  sparkSubscribeToPayments,
  sparkSyncState,
  type SparkContact,
} from '../src/wallet/spark'
import { readContactRecords, setContactSort, setFavourites } from '../src/wallet/contactRecords'
import type { HistoryItem } from '../src/wallet/payment'
import { ContactBookRow } from '../src/components/ContactBookRow'
import { LetterBar } from '../src/components/LetterBar'
import { SearchField } from '../src/components/SearchField'
import { SortControl } from '../src/components/SortControl'
import { Sheet } from '../src/components/Sheet'
import { space } from '../src/theme'
import { answerAfterReading, question } from './support/question'
import { clearance, COLUMN_CONTENT, expectHeld, PHONES, setSideInsets, WIDE } from './support/clearance'
import { restoreWindow, setWindow } from './support/window'

jest.mock('../src/wallet/spark', () => ({
  sparkInspectDestination: jest.fn(),
  sparkListContacts: jest.fn(),
  sparkListHistory: jest.fn(),
  sparkAddContact: jest.fn(),
  sparkUpdateContact: jest.fn(),
  sparkDeleteContact: jest.fn(),
  sparkSubscribeToPayments: jest.fn(),
  sparkSyncState: jest.fn(),
  sparkSyncWaitLeftMs: () => 0,
  sparkNotesWalletId: jest.fn(async () => 'w1'),
  sparkReadSparkAddress: jest.fn(),
  onSparkConnected: (cb: () => void) => {
    cb()
    return () => undefined
  },
  onSparkSynced: () => () => undefined,
}))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => {
  const react = require('react')
  return {
    useNavigation: () => ({ navigate: mockNavigate, popTo: jest.fn() }),
    useRoute: () => ({ params: {} }),
    useFocusEffect: (cb: () => void) => react.useEffect(cb, []),
  }
})

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await ReactTestRenderer.act(async () => {
      await Promise.resolve()
    })
  }
}

async function render(): Promise<ReactTestRenderer.ReactTestRenderer> {
  let tree!: ReactTestRenderer.ReactTestRenderer
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<ContactsScreen />)
  })
  await settle()
  return tree
}

const c = (id: string, name: string, address = `${id}@example.com`): SparkContact => ({ id, name, address })

// Twenty names, three under A, none under D, the rest one letter each.
const TWENTY = ['Aline', 'Ana', 'André', 'Beto', 'Caio', 'Eva', 'Fabi', 'Gil', 'Hugo', 'Ivo', 'Jade', 'Kaio', 'Lia', 'Maju', 'Nina', 'Otto', 'Paulo', 'Rui', 'Sara', 'Téo'].map(
  (name, i) => c(`c${i}`, name),
)

const names = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(ContactBookRow).map(row => row.props.name)

const letterHeadings = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root.findAllByType(FlatList)[0].props.data.flatMap((row: { kind: string; letter?: string }) => (row.kind === 'letter' ? [row.letter] : []))

async function search(tree: ReactTestRenderer.ReactTestRenderer, text: string): Promise<void> {
  await ReactTestRenderer.act(async () => tree.root.findByType(SearchField).props.onChangeText(text))
  await settle()
}

async function sortBy(tree: ReactTestRenderer.ReactTestRenderer, sort: 'name' | 'recent'): Promise<void> {
  await ReactTestRenderer.act(async () => tree.root.findByType(SortControl).props.onChange(sort))
  await settle()
}

async function hold(tree: ReactTestRenderer.ReactTestRenderer, name: string): Promise<void> {
  const row = tree.root.findAllByType(ContactBookRow).find(r => r.props.name === name)
  if (!row) {
    throw new Error(`no row for ${name}`)
  }
  await ReactTestRenderer.act(async () => row.props.onLongPress())
  await settle()
}

const allText = (tree: ReactTestRenderer.ReactTestRenderer): string =>
  tree.root
    .findAllByType(Text)
    .flatMap(node => [node.props.children].flat().filter((child): child is string => typeof child === 'string'))
    .join('\n')

const sheetTexts = (tree: ReactTestRenderer.ReactTestRenderer): string[] =>
  tree.root
    .findByType(Sheet)
    .findAllByType(Text)
    .flatMap(node => [node.props.children].flat().filter((child): child is string => typeof child === 'string'))

async function pressInSheet(tree: ReactTestRenderer.ReactTestRenderer, label: string): Promise<void> {
  const target = tree.root
    .findByType(Sheet)
    .findAll(n => typeof n.props.onPress === 'function')
    .find(n => n.findAllByType(Text).some(txt => txt.props.children === label))
  if (!target) {
    throw new Error(`nothing labelled ${label}`)
  }
  await ReactTestRenderer.act(async () => target.props.onPress())
  await settle()
}

const sent = (lnAddress: string, timestamp: number): HistoryItem =>
  ({ id: `${lnAddress}${timestamp}`, direction: 'sent', status: 'complete', timestamp, lnAddress }) as unknown as HistoryItem

beforeEach(async () => {
  jest.clearAllMocks()
  ;(RNFS as unknown as { __reset: () => void }).__reset()
  await i18n.changeLanguage('en-US')
  jest.mocked(sparkNotesWalletId).mockResolvedValue('w1')
  jest.mocked(sparkSubscribeToPayments).mockResolvedValue(() => undefined)
  jest.mocked(sparkSyncState).mockReturnValue('synced')
  jest.mocked(sparkListContacts).mockResolvedValue([c('a', 'João', 'joao@example.com'), c('b', 'Maju', 'majoca@example.com'), c('z', 'Bia', 'bia@x.org')])
  jest.mocked(sparkListHistory).mockResolvedValue([])
  jest.mocked(sparkDeleteContact).mockResolvedValue(undefined)
})

describe('search (I8)', () => {
  test('matches name and address ignoring case and accents, and hides the add row while searching', async () => {
    const tree = await render()
    expect(names(tree)).toEqual(['Bia', 'João', 'Maju'])

    await search(tree, 'JO')
    expect(names(tree)).toEqual(['João', 'Maju'])

    await search(tree, 'x.org')
    expect(names(tree)).toEqual(['Bia'])

    await search(tree, 'zzz')
    expect(names(tree)).toEqual([])
    expect(allText(tree)).toContain(i18n.t('contacts.noMatch'))
  })

  test('a contact the SDK lists twice appears once', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue([c('a', 'Ana'), c('a', 'Ana'), c('b', 'Bia')])
    const tree = await render()
    expect(names(tree)).toEqual(['Ana', 'Bia'])
    await search(tree, 'an')
    expect(names(tree)).toEqual(['Ana'])
  })
})

describe('the letter bar (I7)', () => {
  test('shows from 20 contacts, in the name order, with a heading per letter that has somebody', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY)
    const tree = await render()
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(1)
    expect(letterHeadings(tree).slice(0, 4)).toEqual(['A', 'B', 'C', 'E'])
  })

  test('is not there for 19 contacts, nor are the headings', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY.slice(0, 19))
    const tree = await render()
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(0)
    expect(letterHeadings(tree)).toEqual([])
  })

  test('hides while searching and in the recent order', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY)
    const tree = await render()
    await search(tree, 'a')
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(0)
    await search(tree, '')
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(1)
    await sortBy(tree, 'recent')
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(0)
  })

  test('a letter with nobody jumps to the nearest heading', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY)
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => undefined)
    const tree = await render()
    const bar = tree.root.findByType(LetterBar)
    const data = tree.root.findAllByType(FlatList)[0].props.data as Array<{ kind: string; letter?: string }>

    // D (index 3) has nobody; C and E are as near, and the later one wins.
    await ReactTestRenderer.act(async () => bar.props.onLetter(3))
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ index: data.findIndex(r => r.letter === 'E') }))

    await ReactTestRenderer.act(async () => bar.props.onLetter(1))
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ index: data.findIndex(r => r.letter === 'B') }))
    scroll.mockRestore()
  })

  test('is one adjustable control for the screen reader, each swipe one letter', async () => {
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY)
    const tree = await render()
    const strip = () => tree.root.findByProps({ testID: 'letter-bar' })
    expect(strip().props.accessibilityRole).toBe('adjustable')
    expect(strip().props.accessibilityValue).toEqual({ text: 'A' })
    await ReactTestRenderer.act(async () => strip().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }))
    expect(strip().props.accessibilityValue).toEqual({ text: 'B' })
  })

  test('follows the app language', async () => {
    await i18n.changeLanguage('ru')
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY.map((x, i) => ({ ...x, name: i < 10 ? `Анна ${i}` : `Борис ${i}` })))
    const tree = await render()
    expect(letterHeadings(tree)).toEqual(['А', 'Б'])
    expect(tree.root.findByType(LetterBar).props.letters[0]).toBe('А')
  })

  test('Traditional Chinese has no bar', async () => {
    await i18n.changeLanguage('zh-TW')
    jest.mocked(sparkListContacts).mockResolvedValue(TWENTY)
    const tree = await render()
    expect(tree.root.findAllByType(LetterBar)).toHaveLength(0)
  })
})

describe('the sort, kept per device and per wallet (I8)', () => {
  test('Recent puts the last person paid first, those never paid follow by name, and the choice is kept', async () => {
    jest.mocked(sparkListHistory).mockResolvedValue([sent('majoca@example.com', 300), sent('BIA@x.org', 100)])
    const tree = await render()
    await sortBy(tree, 'recent')
    expect(names(tree)).toEqual(['Maju', 'Bia', 'João'])
    expect((await readContactRecords('w1')).sort).toBe('recent')
    expect((await readContactRecords('w2')).sort).toBeUndefined()
  })

  test('a sort kept for the wallet is the one the screen opens in, and another wallet opens by name', async () => {
    jest.mocked(sparkListHistory).mockResolvedValue([sent('majoca@example.com', 300)])
    await setContactSort('w1', 'recent')
    const tree = await render()
    expect(tree.root.findByType(SortControl).props.value).toBe('recent')
    expect(names(tree)).toEqual(['Maju', 'Bia', 'João'])

    jest.mocked(sparkNotesWalletId).mockResolvedValue('w2')
    const other = await render()
    expect(other.root.findByType(SortControl).props.value).toBe('name')
  })

  test('a payment read that failed draws no order and says so', async () => {
    jest.mocked(sparkListHistory).mockRejectedValue(new Error('down'))
    const tree = await render()
    await sortBy(tree, 'recent')
    expect(names(tree)).toEqual([])
    expect(allText(tree)).toContain(i18n.t('history.loadFailed'))
  })

  test('records that could not be read are not written over by a sort', async () => {
    jest.mocked(sparkNotesWalletId).mockResolvedValue(null)
    const tree = await render()
    await sortBy(tree, 'recent')
    expect(tree.root.findByType(SortControl).props.value).toBe('recent')
    expect(await RNFS.exists('/mock/Documents/contact-records')).toBe(false)
  })
})

describe('a contact read that failed (I5)', () => {
  test('draws no search, no sort and no rows claiming there are none', async () => {
    jest.mocked(sparkListContacts).mockRejectedValue(new Error('down'))
    const tree = await render()
    expect(tree.root.findAllByType(SearchField)).toHaveLength(0)
    expect(tree.root.findAllByType(SortControl)).toHaveLength(0)
    expect(allText(tree)).not.toContain(i18n.t('contacts.empty'))
    expect(allText(tree)).toContain(i18n.t('contacts.loadFailed'))
  })
})

describe('holding a contact', () => {
  test('opens a sheet with the contact, then Add to favorites, Edit, and Remove last', async () => {
    const tree = await render()
    await hold(tree, 'Maju')
    const shown = sheetTexts(tree)
    expect(shown).toEqual(
      expect.arrayContaining(['Maju', 'majoca@example.com', i18n.t('contacts.favourite'), i18n.t('contacts.edit'), i18n.t('contacts.removeConfirm')]),
    )
    expect(shown.indexOf(i18n.t('contacts.removeConfirm'))).toBeGreaterThan(shown.indexOf(i18n.t('contacts.edit')))
  })

  test('Add to favorites keeps the favourite for this wallet only, and the row gains its star', async () => {
    const tree = await render()
    await hold(tree, 'Maju')
    await pressInSheet(tree, i18n.t('contacts.favourite'))

    expect((await readContactRecords('w1')).favourites).toEqual(['b'])
    expect((await readContactRecords('w2')).favourites).toEqual([])
    expect(tree.root.findAllByType(ContactBookRow).find(r => r.props.name === 'Maju')?.props.favourite).toBe(true)
    expect(tree.root.findByType(Sheet).props.visible).toBe(false)
  })

  test('taking a contact out of the favourites never deletes it (I4)', async () => {
    await setFavourites('w1', ['b', 'a'])
    const tree = await render()
    await hold(tree, 'Maju')
    await pressInSheet(tree, i18n.t('contacts.unfavourite'))

    expect((await readContactRecords('w1')).favourites).toEqual(['a'])
    expect(sparkDeleteContact).not.toHaveBeenCalled()
    expect(names(tree)).toContain('Maju')
  })

  test("another wallet's favourites show no star (I4)", async () => {
    await setFavourites('w2', ['b'])
    const tree = await render()
    expect(tree.root.findAllByType(ContactBookRow).some(r => r.props.favourite)).toBe(false)
  })

  test('records that could not be read offer no favourite', async () => {
    jest.mocked(sparkNotesWalletId).mockResolvedValue(null)
    const tree = await render()
    await hold(tree, 'Maju')
    expect(sheetTexts(tree)).not.toContain(i18n.t('contacts.favourite'))
    expect(sheetTexts(tree)).toContain(i18n.t('contacts.edit'))
  })

  // The editor is its own screen, opened once the hold sheet has left, since iOS shows nothing new over
  // a Modal still dismissing.
  test('Edit closes the sheet and opens the editor screen on the contact once it has gone', async () => {
    const tree = await render()
    await hold(tree, 'Maju')
    mockNavigate.mockClear()
    await pressInSheet(tree, i18n.t('contacts.edit'))
    expect(tree.root.findByType(Sheet).props.visible).toBe(false)
    expect(mockNavigate).not.toHaveBeenCalled()

    await ReactTestRenderer.act(async () => tree.root.findByType(Sheet).props.onDismiss())
    expect(mockNavigate).toHaveBeenCalledWith('ContactEdit', { contact: { id: 'b', name: 'Maju', address: 'majoca@example.com' } })
  })

  test('a sheet closed without Edit opens nothing once it has gone', async () => {
    const tree = await render()
    await hold(tree, 'Maju')
    mockNavigate.mockClear()
    await ReactTestRenderer.act(async () => tree.root.findByType(Sheet).props.onClose())
    await ReactTestRenderer.act(async () => tree.root.findByType(Sheet).props.onDismiss())
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  test('Remove asks first, saying what goes with it, and removes the contact and its record once confirmed', async () => {
    await setFavourites('w1', ['b'])
    const tree = await render()
    await hold(tree, 'Maju')
    await pressInSheet(tree, i18n.t('contacts.removeConfirm'))

    expect(question(tree)).toMatchObject({
      title: i18n.t('contacts.removeTitle', { name: 'Maju' }),
      body: i18n.t('contacts.removeBody'),
      danger: true,
    })
    expect(sparkDeleteContact).not.toHaveBeenCalled()

    await answerAfterReading(tree, i18n.t('contacts.removeConfirm'))
    await settle()
    expect(sparkDeleteContact).toHaveBeenCalledWith('b')
    expect((await readContactRecords('w1')).favourites).toEqual([])
  })
})

// The list fills the window, so its rows scroll with its indicator at the edge, and its content is the
// column that the search above it keeps.
describe('in every window', () => {
  afterEach(() => {
    setSideInsets(0, 0)
    restoreWindow()
  })

  test.each(PHONES)('$name keeps the content the list had', async ({ width, height }) => {
    setWindow(width, height)
    const tree = await render()
    expect(StyleSheet.flatten(tree.root.findByType(FlatList).props.contentContainerStyle)).toEqual({
      padding: space.xl,
      paddingTop: space.sm,
      paddingBottom: space.xl,
    })
  })

  test.each(WIDE)('$name holds the rows to the column and clears both sides', async window => {
    setWindow(window.width, window.height)
    setSideInsets(window.left, window.right)
    const tree = await render()
    expectHeld(tree.root, window, COLUMN_CONTENT)
    expect(clearance(tree.root.findByType(FlatList))).toEqual({ start: 0, end: 0 })
  })
})
