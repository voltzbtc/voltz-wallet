import {
  LETTER_BAR_FROM,
  OTHER,
  byName,
  byRecent,
  contactIndex,
  lastPaidByAddress,
  nearestSection,
  searchContacts,
} from '../src/wallet/contactBook'
import type { HistoryItem } from '../src/wallet/payment'

const c = (id: string, name: string, address = `${id}@example.com`) => ({ id, name, address })

const letters = (lang: string, names: string[]) => names.map(contactIndex(lang).letterOf)

describe('the letters follow the app language (I7)', () => {
  it('Latin files accents and letters with no decomposition under A to Z, anything else under # at the end', () => {
    expect(letters('pt-BR', ['Ádria', 'élio', 'Łukasz', 'Øystein', 'İpek', '42 Padaria', '😀 Bia', ' bruno'])).toEqual([
      'A',
      'E',
      'L',
      'O',
      'I',
      OTHER,
      OTHER,
      'B',
    ])
    const bar = contactIndex('en-US').letters
    expect(bar?.[0]).toBe('A')
    expect(bar?.[bar.length - 1]).toBe(OTHER)
    expect(bar).toHaveLength(27)
  })

  it('Russian uses Cyrillic letters, Ё under Е, Й its own, and Latin names under #', () => {
    expect(letters('ru', ['Анна', 'ёжик', 'Йорк', 'Иван', 'Борис', 'Anna'])).toEqual(['А', 'Е', 'Й', 'И', 'Б', OTHER])
    expect(contactIndex('ru').letters?.slice(0, 3)).toEqual(['А', 'Б', 'В'])
  })

  it('Korean files a syllable under its initial, a doubled one under the plain one', () => {
    expect(letters('ko', ['김민수', '나래', '또리', '쌍둥이', '한결', 'ㄲ', 'Kim'])).toEqual(['ㄱ', 'ㄴ', 'ㄷ', 'ㅅ', 'ㅎ', 'ㄱ', OTHER])
    expect(contactIndex('ko').letters?.slice(0, 3)).toEqual(['ㄱ', 'ㄴ', 'ㄷ'])
  })

  it('Japanese files kana by row, katakana and voiced kana included, and kanji under #', () => {
    expect(letters('ja', ['あおい', 'がく', 'サクラ', 'たろう', 'ぴよ', 'ゆき', 'ワタル', 'んー', '山田', 'ヴィ'])).toEqual([
      'あ',
      'か',
      'さ',
      'た',
      'は',
      'や',
      'わ',
      'わ',
      OTHER,
      'あ',
    ])
    expect(contactIndex('ja').letters?.slice(0, 3)).toEqual(['あ', 'か', 'さ'])
  })

  it('Simplified Chinese files Han names by the first letter of their pinyin, and Latin names by their letter', () => {
    expect(letters('zh', ['张伟', '王芳', '李娜', '刘洋', '陈静', '杨磊', '黄敏', '赵强', '周杰', '徐明', '孙丽', '马超', '郭靖', '高峰', '林', 'Ana'])).toEqual(
      ['Z', 'W', 'L', 'L', 'C', 'Y', 'H', 'Z', 'Z', 'X', 'S', 'M', 'G', 'G', 'L', 'A'],
    )
  })

  it('Traditional Chinese, Hindi and Thai have no bar', () => {
    expect(contactIndex('zh-TW').letters).toBeNull()
    expect(contactIndex('hi').letters).toBeNull()
    expect(contactIndex('th').letters).toBeNull()
  })

  it('Arabic, Urdu and Hebrew use their own letters, folding the forms a name can begin with', () => {
    expect(letters('ar', ['أحمد', 'إيمان', 'سارة', 'John'])).toEqual(['ا', 'ا', 'س', OTHER])
    expect(letters('ur', ['پرویز', 'کامران', 'كريم'])).toEqual(['پ', 'ک', 'ک'])
    expect(letters('he', ['אבי', 'דנה', 'ךל'])).toEqual(['א', 'ד', 'כ'])
  })
})

describe('the name order', () => {
  it('groups by letter in the bar order, # last, by name inside each letter', () => {
    const sections = byName([c('1', 'Bia'), c('2', '9 Lojas'), c('3', 'ana'), c('4', 'André'), c('5', 'Aline')], 'pt-BR')
    expect(sections.map(s => [s.letter, s.contacts.map(x => x.name)])).toEqual([
      ['A', ['Aline', 'ana', 'André']],
      ['B', ['Bia']],
      [OTHER, ['9 Lojas']],
    ])
  })

  it('in a language with no bar every contact is one group, by name', () => {
    const sections = byName([c('1', '陳'), c('2', 'Ana')], 'zh-TW')
    expect(sections).toHaveLength(1)
    expect(sections[0].contacts).toHaveLength(2)
  })

  it('the bar shows from 20 contacts', () => {
    expect(LETTER_BAR_FROM).toBe(20)
  })
})

describe('search (I8)', () => {
  const book = [c('1', 'João', 'joao@example.com'), c('2', 'Maju', 'majoca@example.com'), c('3', 'Bia', 'bia@x.org')]

  it('matches name and address, ignoring case and accents', () => {
    expect(searchContacts(book, 'JOAO').map(x => x.id)).toEqual(['1'])
    expect(searchContacts(book, 'jo').map(x => x.id)).toEqual(['1', '2'])
    expect(searchContacts(book, 'x.org').map(x => x.id)).toEqual(['3'])
    expect(searchContacts(book, 'zz')).toEqual([])
    // The accent is only in the name, so the address cannot be what matched.
    expect(searchContacts([c('4', 'André', 'dede@y.org')], 'ANDRE').map(x => x.id)).toEqual(['4'])
  })

  it('shows a contact once, even read twice', () => {
    expect(searchContacts([...book, book[0]], 'jo').map(x => x.id)).toEqual(['1', '2'])
    expect(searchContacts([...book, book[0]], '').map(x => x.id)).toEqual(['1', '2', '3'])
  })
})

const sent = (lnAddress: string, timestamp: number, status: HistoryItem['status'] = 'complete'): HistoryItem =>
  ({ id: `${lnAddress}${timestamp}`, direction: 'sent', status, timestamp, lnAddress }) as unknown as HistoryItem

describe('the recent order (I8)', () => {
  it('puts the last person paid first, and those never paid after, by name', () => {
    const paid = lastPaidByAddress([
      sent('Bia@x.org', 300),
      sent('ana@example.com', 200),
      sent('carla@example.com', 400, 'failed'),
      { ...sent('dora@example.com', 500), direction: 'received' } as HistoryItem,
      sent('ana@example.com', 100),
    ])
    const book = [c('a', 'Ana', 'ana@example.com'), c('b', 'Bia', 'bia@x.org'), c('d', 'Dora', 'dora@example.com'), c('c', 'Carla', 'carla@example.com')]
    expect(byRecent(book, paid, 'pt-BR').map(x => x.name)).toEqual(['Bia', 'Ana', 'Carla', 'Dora'])
  })

  it('counts a payment to any address the contact has', () => {
    const paid = lastPaidByAddress([{ ...sent('', 900), lnAddress: undefined, destination: 'spark1abc' } as HistoryItem])
    const book = [c('a', 'Ana'), c('z', 'Zé')]
    expect(byRecent(book, paid, 'pt-BR', x => (x.id === 'z' ? [x.address, 'spark1abc'] : [x.address])).map(x => x.name)).toEqual(['Zé', 'Ana'])
  })
})

describe('a letter with nobody', () => {
  it('leads to the nearest letter that has somebody, the later on a tie', () => {
    const bar = ['A', 'B', 'C', 'D', 'E']
    expect(nearestSection(bar, new Set(['A', 'E']), 1)).toBe('A')
    expect(nearestSection(bar, new Set(['A', 'E']), 2)).toBe('E')
    expect(nearestSection(bar, new Set(['C']), 2)).toBe('C')
    expect(nearestSection(bar, new Set(), 2)).toBeNull()
  })
})
