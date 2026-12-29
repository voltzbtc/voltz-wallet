// A letter with the marks that sit on it, an emoji with what it is joined to, and a Thai or Lao consonant
// with the vowels written before and after it. Text cut or broken inside one leaves a loose piece on each
// side. Written as a pattern because Hermes has no `Intl.Segmenter`, and with `[^]` for any character because
// Babel rewrites `[\s\S]` under the u flag into one that takes half of a surrogate pair.
const LETTER = /[\u0E40-\u0E44\u0EC0-\u0EC4]?[^][\p{M}\u0E30-\u0E33\u0E45\u0EB0-\u0EB3]*(?:\u200D[^]\p{M}*)*/gu

/** The text in the pieces a reader takes for one letter each, which joined give the text back. */
export function lettersOf(text: string): string[] {
  return text.match(LETTER) ?? []
}
