import { lettersOf } from '../src/i18n/letters'

it.each<[string, string, string[]]>([
  ['nothing', '', []],
  ['plain letters', 'Ação', ['A', 'ç', 'ã', 'o']],
  ['letters whose accent is a code point of its own', 'Ac\u0327a\u0303o', ['A', 'c\u0327', 'a\u0303', 'o']],
  ['a letter outside the first plane', '𠮷a', ['𠮷', 'a']],
  ['Thai, with vowels over, under and before', 'เมนูที่', ['เม', 'นู', 'ที่']],
  ['Hindi', 'पता नहीं', ['प', 'ता', ' ', 'न', 'हीं']],
  ['an emoji joined to another', '👨\u200D👩x', ['👨\u200D👩', 'x']],
])('%s', (_name, text, letters) => {
  expect(lettersOf(text)).toEqual(letters)
  expect(lettersOf(text).join('')).toBe(text)
})
