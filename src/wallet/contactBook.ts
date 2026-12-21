import { contactKey, foldedText } from './history'
import type { HistoryItem } from './payment'

/**
 * The contact list's order, search and index letters, kept out of the screen so each language's
 * grouping is tested directly. The letters follow CLDR's index characters for the app's language
 * (https://github.com/unicode-org/cldr-json), as UILocalizedIndexedCollation and ICU AlphabeticIndex do,
 * with anything outside them under `OTHER` at the end.
 */

export type ContactSort = 'name' | 'recent'

export const CONTACT_SORTS: readonly ContactSort[] = ['name', 'recent']

export const isContactSort = (value: unknown): value is ContactSort => value === 'name' || value === 'recent'

// Below this a list fits a few screens and the bar would be more to aim at than to scroll.
export const LETTER_BAR_FROM = 20

export const OTHER = '#'

type Named = { id: string; name: string; address: string }

const LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

// CLDR ru, without Ё (filed under Е) and the hard and soft signs, which begin no name.
const RUSSIAN = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЫЭЮЯ'.split('')

// The fourteen plain initial consonants; a doubled one is filed under its plain one, as CLDR ko does.
const KOREAN = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
// The nineteen initials in Unicode's syllable order, each mapped to its index letter.
const KOREAN_INITIALS = ['ㄱ', 'ㄱ', 'ㄴ', 'ㄷ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅂ', 'ㅅ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
const KOREAN_JAMO: Record<string, string> = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' }

// The kana rows, each with the first hiragana of the next row as its upper bound.
const KANA_ROWS: ReadonlyArray<[string, number]> = [
  ['あ', 0x304b],
  ['か', 0x3055],
  ['さ', 0x305f],
  ['た', 0x306a],
  ['な', 0x306f],
  ['は', 0x307e],
  ['ま', 0x3083],
  ['や', 0x3089],
  ['ら', 0x308e],
  ['わ', 0x3094],
]

const ARABIC = 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'.split('')
const ARABIC_FOLD: Record<string, string> = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ى: 'ي', ئ: 'ي', ؤ: 'و', ة: 'ه' }

const URDU = 'ابپتٹثجچحخدڈذرڑزژسشصضطظعغفقکگلمنوہیے'.split('')
const URDU_FOLD: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ك: 'ک',
  ه: 'ہ',
  ھ: 'ہ',
  ي: 'ی',
  ى: 'ی',
  ئ: 'ی',
  ؤ: 'و',
}

const HEBREW = 'אבגדהוזחטיכלמנסעפצקרשת'.split('')
const HEBREW_FINALS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' }

// Latin letters with no decomposition of their own, which NFD would leave outside A to Z.
const LATIN_FOLD: Record<string, string> = { Ł: 'L', Ø: 'O', Đ: 'D', Ð: 'D', Æ: 'A', Œ: 'O', Þ: 'T' }

// The first character in pinyin order of each letter's syllables, the boundaries a pinyin collation
// files a Han character between. I, U and V begin no syllable.
const PINYIN_BOUNDS: ReadonlyArray<[string, string]> = [
  ['A', '阿'],
  ['B', '八'],
  ['C', '嚓'],
  ['D', '哒'],
  ['E', '妸'],
  ['F', '发'],
  ['G', '旮'],
  ['H', '哈'],
  ['J', '丌'],
  ['K', '咔'],
  ['L', '垃'],
  ['M', '妈'],
  ['N', '拏'],
  ['O', '噢'],
  ['P', '妑'],
  ['Q', '七'],
  ['R', '呥'],
  ['S', '仨'],
  ['T', '他'],
  ['W', '屲'],
  ['X', '夕'],
  ['Y', '丫'],
  ['Z', '帀'],
]

const isHan = (char: string): boolean => /\p{Script=Han}/u.test(char)

function latinLetter(char: string): string {
  const upper = char.toUpperCase()
  const base = LATIN_FOLD[upper] ?? upper.normalize('NFD').charAt(0)
  return LATIN.includes(base) ? base : OTHER
}

// A collator that files Han by pinyin, or null when the engine has none that does. Checked on the
// boundaries themselves and on two common surnames, since an engine that falls back to code point
// order would file every name under a wrong letter rather than fail.
let pinyin: Intl.Collator | null | undefined
function pinyinCollator(): Intl.Collator | null {
  if (pinyin !== undefined) {
    return pinyin
  }
  pinyin = null
  try {
    if (typeof Intl === 'undefined' || typeof Intl.Collator !== 'function') {
      return pinyin
    }
    const collator = new Intl.Collator('zh-Hans-u-co-pinyin')
    const ordered = PINYIN_BOUNDS.every(([, bound], i) => i === 0 || collator.compare(PINYIN_BOUNDS[i - 1][1], bound) < 0)
    // 李 (lǐ) sits between L and M, 张 (zhāng) after Z.
    const sane = ordered && collator.compare('垃', '李') < 0 && collator.compare('李', '妈') < 0 && collator.compare('帀', '张') < 0
    pinyin = sane ? collator : null
  } catch {
    pinyin = null
  }
  return pinyin
}

function pinyinLetter(char: string, collator: Intl.Collator): string {
  if (!isHan(char)) {
    return latinLetter(char)
  }
  let letter = OTHER
  for (const [name, bound] of PINYIN_BOUNDS) {
    if (collator.compare(bound, char) <= 0) {
      letter = name
    } else {
      break
    }
  }
  return letter
}

function kanaLetter(char: string): string {
  let code = char.normalize('NFD').codePointAt(0) ?? 0
  // Katakana to hiragana, the same rows 0x60 apart.
  if (code >= 0x30a1 && code <= 0x30f6) {
    code -= 0x60
  }
  if (code === 0x3094) {
    return 'あ'
  }
  if (code < 0x3041 || code > 0x3096) {
    return OTHER
  }
  return KANA_ROWS.find(([, below]) => code < below)?.[0] ?? OTHER
}

function koreanLetter(char: string): string {
  const code = char.codePointAt(0) ?? 0
  if (code >= 0xac00 && code <= 0xd7a3) {
    return KOREAN_INITIALS[Math.floor((code - 0xac00) / 588)]
  }
  const jamo = KOREAN_JAMO[char] ?? char
  return KOREAN.includes(jamo) ? jamo : OTHER
}

function folded(letters: readonly string[], fold: Record<string, string>) {
  return (char: string): string => {
    const base = fold[char] ?? char
    return letters.includes(base) ? base : OTHER
  }
}

export type ContactIndex = {
  // The letters of the bar in order, `OTHER` last, or null for a language that has no bar.
  letters: readonly string[] | null
  letterOf: (name: string) => string
}

const language = (lang: string): string => lang.toLowerCase().split(/[-_]/)[0]

/** The index for the app's language. Traditional Chinese, Hindi and Thai have none: search only. */
export function contactIndex(lang: string): ContactIndex {
  const tag = lang.toLowerCase()
  const first = (letter: (char: string) => string) => (name: string) => {
    const char = Array.from(name.trim())[0]
    return char === undefined ? OTHER : letter(char)
  }
  const withOther = (letters: readonly string[]) => [...letters, OTHER]
  switch (language(lang)) {
    case 'ru':
      return { letters: withOther(RUSSIAN), letterOf: first(c => folded(RUSSIAN, { Ё: 'Е' })(c.toUpperCase())) }
    case 'ko':
      return { letters: withOther(KOREAN), letterOf: first(koreanLetter) }
    case 'ja':
      return { letters: withOther(KANA_ROWS.map(([row]) => row)), letterOf: first(kanaLetter) }
    case 'ar':
      return { letters: withOther(ARABIC), letterOf: first(folded(ARABIC, ARABIC_FOLD)) }
    case 'ur':
      return { letters: withOther(URDU), letterOf: first(folded(URDU, URDU_FOLD)) }
    case 'he':
      return { letters: withOther(HEBREW), letterOf: first(folded(HEBREW, HEBREW_FINALS)) }
    case 'zh': {
      const collator = tag === 'zh-tw' || tag.includes('hant') ? null : pinyinCollator()
      return collator
        ? { letters: withOther(LATIN), letterOf: first(c => pinyinLetter(c, collator)) }
        : { letters: null, letterOf: () => OTHER }
    }
    case 'hi':
    case 'th':
      // CLDR lists over forty index characters for each, more than a bar can draw at a readable size.
      return { letters: null, letterOf: () => OTHER }
    default:
      return { letters: withOther(LATIN), letterOf: first(latinLetter) }
  }
}

function nameCollator(lang: string): (a: string, b: string) => number {
  try {
    const collator = new Intl.Collator(language(lang) === 'zh' && !lang.toLowerCase().includes('tw') ? 'zh-Hans-u-co-pinyin' : lang, {
      sensitivity: 'base',
      numeric: true,
    })
    return (a, b) => collator.compare(a, b)
  } catch {
    return (a, b) => a.localeCompare(b)
  }
}

/** Contacts whose name or address holds `typed`, ignoring case and accents, each once. */
export function searchContacts<C extends Named>(contacts: readonly C[], typed: string): C[] {
  const wanted = foldedText(typed.trim())
  const seen = new Set<string>()
  return contacts.filter(contact => {
    if (seen.has(contact.id)) {
      return false
    }
    seen.add(contact.id)
    return wanted.length === 0 || foldedText(contact.name).includes(wanted) || foldedText(contact.address).includes(wanted)
  })
}

/**
 * The newest time each address was paid, by `contactKey`, from a newest-first payment list. Only a send
 * that did not fail counts, to its lightning address or to the destination it named.
 */
export function lastPaidByAddress(items: readonly HistoryItem[]): Map<string, number> {
  const paid = new Map<string, number>()
  for (const item of items) {
    if (item.direction !== 'sent' || item.status === 'failed') {
      continue
    }
    for (const to of [item.lnAddress, item.destination]) {
      if (to) {
        const key = contactKey(to)
        paid.set(key, Math.max(paid.get(key) ?? 0, item.timestamp))
      }
    }
  }
  return paid
}

export type ContactSection<C> = { letter: string; contacts: C[] }

/** The contacts in the bar's order, grouped by letter, `OTHER` last, and by name inside each letter. */
export function byName<C extends Named>(contacts: readonly C[], lang: string): ContactSection<C>[] {
  const { letters, letterOf } = contactIndex(lang)
  const compare = nameCollator(lang)
  const order = letters ?? [OTHER]
  const groups = new Map<string, C[]>()
  for (const contact of contacts) {
    const letter = letters ? letterOf(contact.name) : OTHER
    groups.set(letter, [...(groups.get(letter) ?? []), contact])
  }
  return order
    .filter(letter => groups.has(letter))
    .map(letter => ({ letter, contacts: [...(groups.get(letter) ?? [])].sort((a, b) => compare(a.name, b.name)) }))
}

/**
 * The last person paid first, then those never paid by name. `addressesOf` gives every address a
 * contact can be paid at.
 */
export function byRecent<C extends Named>(
  contacts: readonly C[],
  paid: ReadonlyMap<string, number>,
  lang: string,
  addressesOf: (contact: C) => readonly string[] = c => [c.address],
): C[] {
  const compare = nameCollator(lang)
  const last = new Map(
    contacts.map(c => [c.id, Math.max(0, ...addressesOf(c).map(address => paid.get(contactKey(address)) ?? 0))]),
  )
  return [...contacts].sort((a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0) || compare(a.name, b.name))
}

/** The section a letter of the bar leads to: its own, or the nearest one with somebody, the later on a tie. */
export function nearestSection(letters: readonly string[], present: ReadonlySet<string>, at: number): string | null {
  for (let step = 0; step < letters.length; step++) {
    for (const index of [at + step, at - step]) {
      const letter = letters[index]
      if (letter !== undefined && present.has(letter)) {
        return letter
      }
    }
  }
  return null
}
