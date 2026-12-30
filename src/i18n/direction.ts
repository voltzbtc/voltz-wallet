import { I18nManager, Platform, type TextStyle } from 'react-native'

// The light half of the direction rules, imported by every text that sets its leading edge. The
// restart that changes direction lives in directionRestart.ts, so these importers do not load the
// SDK, the settings file or the restart module with it.

// iOS aligns text that has no textAlign by the app bundle's localization rather than by the layout
// direction, so under a forced RTL layout such a label sits on the left, and with an RTL .lproj in the
// bundle a phone set to that language draws an LTR layout's labels on the right. An explicit
// alignment follows the layout instead. Fabric's iOS paragraph swaps left and right under an RTL
// layout, so 'left' is the leading edge in both directions. Android already aligns by the layout.
const LEADING_TEXT: TextStyle = { textAlign: 'left' }

export function leadingText(): TextStyle | undefined {
  return Platform.OS === 'ios' ? LEADING_TEXT : undefined
}

// A TextInput's text attributes carry no layout direction, so iOS swaps nothing there and the leading
// edge under RTL is 'right', for the value and the placeholder alike.
const LEADING_INPUT_LTR: TextStyle = { textAlign: 'left' }
const LEADING_INPUT_RTL: TextStyle = { textAlign: 'right' }

export function leadingInput(): TextStyle | undefined {
  if (Platform.OS !== 'ios') {
    return undefined
  }
  return I18nManager.isRTL ? LEADING_INPUT_RTL : LEADING_INPUT_LTR
}

const RTL_MARK = '\u200F'
const LTR_MARK = '\u200E'
const LTR_ISOLATE = '\u2066'
const RTL_ISOLATE = '\u2067'
const FIRST_STRONG_ISOLATE = '\u2068'
const POP_ISOLATE = '\u2069'
const ISOLATE = /[\u2066-\u2069]/
const LETTER = /[A-Za-z\u00C0-\u024F\u0370-\u052F]/
const OTHER_THAN_LETTER = /[^A-Za-z\u00C0-\u024F\u0370-\u052F]/
const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/
const SIGN_OR_PERCENT = /^[+\-\u2212]|%$/

// What of a run with no space in it the bidi algorithm would take apart in a right-to-left paragraph.
// `R$` splits, since the sign has no direction of its own, and reads `$R`. A sign or a percent is
// neutral beside digits and lands on the far side of them, so `-5.61%` reads `5.61%-`. Bare digits
// and a plain word hold together, and stay out so what reads in order is left alone.
function fallsApart(run: string): boolean {
  return DIGIT.test(run) ? SIGN_OR_PERCENT.test(run) || LETTER.test(run) : LETTER.test(run) && OTHER_THAN_LETTER.test(run)
}

// A figure's money symbols and signed numbers, each held left to right where it stands, so the
// amount keeps the side CLDR gives it in the language and only its pieces stop turning around. An
// isolate rather than the marks CLDR writes around the digits: a left-to-right mark before a minus
// leaves the minus between a strong letter and a number, which the algorithm still resolves to the
// paragraph's direction. Spaces and the marks themselves end a run, except the no-break space that
// groups digits, which stays inside the figure. A run already held is left as it is, so a figure
// that i18next placed and Figure then draws is held once.
export function holdDirection(text: string): string {
  return text.replace(/(?:[^\s\u200E\u200F]|\u00A0(?=[0-9\u0660-\u0669\u06F0-\u06F9]))+/g, run =>
    fallsApart(run) && !ISOLATE.test(run) ? `${LTR_ISOLATE}${run}${POP_ISOLATE}` : run,
  )
}

// A name the person typed, or the short address that stands in for one, held apart from the sentence
// around it. Its script is not known here, so it takes the direction of its own first strong letter
// (UAX #9, first strong isolate). Loose in a right-to-left sentence, a Latin name that opens with a digit
// or ends in a mark comes apart, so `2 Irmaos` reads `Irmaos 2`. Only for what is drawn: the value that
// is copied, shared, saved or put in a field is the name itself, since the marks are invisible and would
// stay in the paste. A name that `t` places in a line is held there (holdNamesInLine), so this is for one
// drawn outside a line, or put in a list that is a value of one.
export function holdName(name: string): string {
  return I18nManager.isRTL ? holdWhole(name) : name
}

const holdWhole = (name: string): string => `${FIRST_STRONG_ISOLATE}${name}${POP_ISOLATE}`

// The placeholders that carry money in every locale, held where i18next fills them in, so a figure
// placed inside a translated sentence keeps its pieces in a right-to-left paragraph without each call
// site remembering to. By name rather than for every value: a DNS value, a key or a payment reference
// also leaves through Share and mail, where an invisible isolate would break a paste. A value already
// held by its caller is left as it is.
const MONEY_PLACEHOLDERS: ReadonlySet<string> = new Set([
  'amount',
  'price',
  'min',
  'max',
  'fee',
  'sats',
  'change',
  'fiat',
  'limit',
  'limitNow',
  'sent',
])

export function holdMoneyPlaceholder(value: unknown, placeholder: string | undefined, rtl: boolean): unknown {
  if (!rtl || typeof value !== 'string' || placeholder === undefined || !MONEY_PLACEHOLDERS.has(placeholder)) {
    return value
  }
  return ISOLATE.test(value) ? value : holdDirection(value)
}

const ISOLATED = /[\u2066-\u2068][^\u2069]*\u2069?/g
const STRONG = /[\p{L}\u200E\u200F\u061C]/u
// The Hebrew and Arabic blocks, their presentation forms, the scripts above the basic plane that run the
// same way, and the two marks that stand for a right-to-left letter.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u200F\u061C\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u

// Whether a text reads right to left by its own first strong letter, what an isolate holds left out
// (UAX #9, rules P2 and P3). A text with no such letter, a bare figure, reads left to right.
export function opensRTL(text: string): boolean {
  const first = STRONG.exec(text.replace(ISOLATED, ''))
  return first !== null && RTL_LETTER.test(first[0])
}

// A letter of a script that runs right to left, which a mark, a comma or a digit of that script is not.
const hasRTLLetter = (text: string): boolean =>
  Array.from(text).some(char => /\p{L}/u.test(char) && RTL_LETTER.test(char))

// A resolved line of a right-to-left language, opened by a right-to-left mark where it would be laid out
// the other way. Android and iOS both take a paragraph's direction from its first strong letter (UAX #9,
// rules P2 and P3), so a sentence that opens with a Latin word or value, `Voltz ...` or `{{domain}} ...`,
// has its pieces and its lines in the wrong order.
//
// Whether the line is a sentence of the language is read from its template. A value can bring letters and
// marks of its own, a name, a riyal's symbol or the mark CLDR opens an amount with, and `1 BTC = {{price}}`
// stays as it is with any of them.
export function openLineRTL(line: string, template: string): string {
  return opensRTL(line) || !isSentence(template) ? line : RTL_MARK + line
}

const isSentence = (template: string): boolean => hasRTLLetter(template.replace(ISOLATED, ''))

// A currency sign set against its digits, which fallsApart leaves loose since it has no letter. In a
// left-to-right line it reads as written. After an Arabic letter the digits become Arabic numbers (UAX #9,
// rule W2), the sign no longer goes with them, and `€12.50` reads `12.50€`.
const BARE_SIGN_AMOUNT = /^\p{Sc}[0-9.,]+$/u

// A letter of any script that runs left to right, Han and Armenian among them, since a symbol can be `元`.
const hasLTRLetter = (text: string): boolean =>
  Array.from(text).some(char => /\p{L}/u.test(char) && !RTL_LETTER.test(char))

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A resolved line of a right-to-left language, with each amount of a currency held whole where the line
// would take it apart, so its symbol keeps the side it has on a line of its own. An amount that reads right
// to left by itself, by the mark CLDR opens it with (ar and he) or by an Arabic symbol (the riyal in ur),
// turns around in a line that runs left to right, as one that opens with `1 BTC` does, and one whose symbol
// is a loose word (`CHF`) parts from it beside other Latin text. It is held in its own direction (UAX #9,
// isolates). A sign that itself runs right to left (`؋`) keeps its digits and stays loose, since it may be
// all that says which way the line runs.
//
// Over the whole line and not where the placeholder is filled in, which sees a value and never the line
// it lands in. An isolate hides the mark from the paragraph (rules P2 and P3), so a line whose only strong
// character is that mark, `≈ {{amount}}`, would turn around, and a line that already reads right is also
// text that gets shared, which stays as it is. It reads the line's direction, so it comes after openLineRTL.
export function holdAmountsInLine(line: string, values: Readonly<Record<string, unknown>>): string {
  const runsRTL = opensRTL(line)
  const hasRTL = RTL_LETTER.test(line.replace(ISOLATED, ''))
  const parted = new Set<string>()
  for (const name of MONEY_PLACEHOLDERS) {
    const placed = holdMoneyPlaceholder(values[name], name, true)
    if (typeof placed !== 'string') {
      continue
    }
    if (
      opensRTL(placed)
        ? !runsRTL || hasLTRLetter(placed.replace(ISOLATED, ''))
        : hasRTL && BARE_SIGN_AMOUNT.test(placed) && !RTL_LETTER.test(placed)
    ) {
      parted.add(placed)
    }
  }
  if (parted.size === 0) {
    return line
  }
  // Longest first and in one pass, since `¥1` is also the start of `¥12`.
  const amounts = [...parted].sort((a, b) => b.length - a.length).map(escapeRe)
  return line.replace(new RegExp(amounts.join('|'), 'g'), amount => {
    if (!opensRTL(amount)) {
      return `${LTR_ISOLATE}${amount}${POP_ISOLATE}`
    }
    // The mark stays outside too where it may be what makes the line run right to left.
    return `${runsRTL ? RTL_MARK : ''}${RTL_ISOLATE}${amount}${POP_ISOLATE}`
  })
}

// The placeholders that carry a name, an address, a domain or a host in every locale, and a wallet's short id,
// which stands in for its name. By name, as the money ones are: a key, a payment reference or a DNS value is not
// one, and neither is a phrase or a figure that carries a name of its own.
const NAME_PLACEHOLDERS: ReadonlySet<string> = new Set([
  'name',
  'wallet',
  'last',
  'id',
  'fingerprint',
  'subject',
  'provider',
  'address',
  'support',
  'domain',
  'host',
  'suggestion',
  'target',
])

const BARE_NUMBER = /^[0-9]*$/
const OPENS_WITH_LETTER = /^\p{L}/u
const CLOSES_WITH_LETTER_OR_DIGIT = /[\p{L}0-9]\p{M}*$/u
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u
const DIRECTION_CONTROL = /[\u200E\u200F\u061C\u202A-\u202E]/
const OPENS_ISOLATE = /[\u2066-\u2068]$/

// Whether a name reads in its own order whatever stands beside it. A bare number does, and so does a name whose
// letters all run one way, when it opens with a letter and closes with one or with a digit, since what stands
// between them takes their direction (UAX #9, rules W7 and N1). A digit or a mark at an end takes the line's, so
// `21@usevoltz.app` reads `usevoltz.app@21` and `Ana!` reads `!Ana` in a line that runs from the right.
function readsWhole(name: string): boolean {
  if (BARE_NUMBER.test(name)) {
    return true
  }
  const oneWay = !DIRECTION_CONTROL.test(name) && !(RTL_LETTER.test(name) && hasLTRLetter(name))
  return oneWay && OPENS_WITH_LETTER.test(name) && CLOSES_WITH_LETTER_OR_DIGIT.test(name)
}

// Whether the end of a name that reads left to right, in a line that does too, joins what follows it. What stands
// after its last left-to-right letter does when it runs the other way and so does the next word, or that one is a
// number. A control the name carries acts on the rest of the line.
function joinsWhatFollows(name: string, after: string): boolean {
  let end = ''
  for (const char of name) {
    end = hasLTRLetter(char) ? '' : end + char
  }
  const next = LETTER_OR_DIGIT.exec(after)
  return DIRECTION_CONTROL.test(name) || (RTL_LETTER.test(end) && next !== null && !hasLTRLetter(next[0]))
}

// A resolved line of a right-to-left language, with each name, address, domain or host held as holdName holds it
// where the line would take it apart. Only there, so a line whose names read whole carries no unseen character.
//
// The line is read against its template, which says where each value stands, since a name as short as `.` is also
// found in the words around it. A value that its caller or the template already holds is left as it is. An isolate
// hides the name from the paragraph (rules P2 and P3), so a line whose side came from the name alone is opened by a
// mark of that side.
export function holdNamesInLine(line: string, template: string, values: Readonly<Record<string, unknown>>): string {
  const runsRTL = opensRTL(line) || isSentence(template)
  let read = ''
  let held = ''
  let from = 0
  for (const match of template.matchAll(/\{\{(\w+)\}\}/g)) {
    const placeholder = match[1]!
    const before = template.slice(from, match.index)
    const value = holdMoneyPlaceholder(values[placeholder], placeholder, true)
    const placed = value === undefined ? match[0] : String(value)
    read += before + placed
    held += before
    const isName = NAME_PLACEHOLDERS.has(placeholder) && typeof value === 'string'
    const parts =
      isName &&
      !ISOLATE.test(placed) &&
      !OPENS_ISOLATE.test(held) &&
      (runsRTL || opensRTL(placed) ? !readsWhole(placed) : joinsWhatFollows(placed, line.slice(read.length)))
    held += parts ? holdWhole(placed) : placed
    from = match.index + match[0].length
  }
  const rest = template.slice(from)
  if (read + rest !== line) {
    return line
  }
  held += rest
  return opensRTL(held) === runsRTL ? held : (runsRTL ? RTL_MARK : LTR_MARK) + held
}

const ISOLATES = /[\u2066-\u2069]/g

// A figure held for the screen, as it was written, for a text that leaves the app as data. The marks CLDR writes
// in it are its own and stay.
export function withoutIsolates(figure: string): string {
  return figure.replace(ISOLATES, '')
}

type Translate = (key: string, values?: Record<string, unknown>) => string

// The option of a call of `t` whose line leaves the app as data.
export const LEAVES_AS_DATA = 'leavesAsData'

// `t` for a line that leaves the app, through Share, mail, the clipboard, a file or a field, and is drawn as well.
// It places the values as they are and opens no line, since an unseen character stays in what is pasted. A line
// that only leaves is on the list in index.ts instead, whichever `t` says it.
export function asData(t: Translate): Translate {
  return (key, values) => t(key, { ...values, [LEAVES_AS_DATA]: true })
}

// A figure on a line of its own, with its symbol and its sign held where the line reads right to left.
// One that reads left to right is in order as it stands.
export function holdFigure(figure: string): string {
  return opensRTL(figure) ? holdDirection(figure) : figure
}

// Groups of digits, one in parentheses as an area code is, with what a phone or a tax number puts between them.
const GROUPS = /\+?(?:\(\+?\d+\)|\d+)(?:[\s./-]*(?:\(\d+\)|\d+))*/g
const OPENS_A_PHONE = /^[+(0]/
const ONE_GROUP = /^\d+$/

// Where a phone opens inside a run of groups, after a space or a slash: at a country code, an area code in
// parentheses or a zero. Three zeros open the branch of a tax number. A zero after a slash can be a month, so there
// a group as long as a phone's has to follow it.
const PHONE_AFTER = /[\s/](?=\+\d|\(\+?\d)|\s(?=0(?!00)\d)|\/(?=0(?!00)\d+\s\d{3})/
const WITHOUT_SPACE = /\d+(?:[./-]\d+)+/g

const holdLTR = (text: string): string => `${LTR_ISOLATE}${text}${POP_ISOLATE}`

// A right-to-left line the person typed, with each number written in groups held left to right. The algorithm lays
// the groups out from the last to the first, so `03 123 4567` reads `4567 123 03`, which is no phone or another
// one. A run of groups that opens as a phone does, or has no space, is held whole. Any other can be a house number
// before a phone, so it is held from where the phone opens to its end, and what stands before is left in the
// line's own order. Arabic-Indic digits stay as typed, since their groups run right to left inside an isolate too.
// Only for what is drawn, as holdName.
export function holdNumbers(line: string): string {
  return line.replace(GROUPS, run => {
    if (ONE_GROUP.test(run)) {
      return run
    }
    if (OPENS_A_PHONE.test(run) || !/\s/.test(run)) {
      return holdLTR(run)
    }
    const at = run.search(PHONE_AFTER)
    const before = (at < 0 ? run : run.slice(0, at + 1)).replace(WITHOUT_SPACE, holdLTR)
    return at < 0 ? before : before + holdLTR(run.slice(at + 1))
  })
}

// One phone, which ends where the next one begins. The groups of a phone that opens with another digit cannot be
// told from a house number before a phone.
const EACH_PHONE =
  /(^|\D)((?:\+\d{1,3}[\s.-]?(?:\(\d+\)[\s.-]?)?|\(\+?\d+\)[\s.-]?|0(?!00))\d+(?:[\s.-]\d+)*)/g

// A line the person typed with the spaces inside each phone made unbreakable, for what is wrapped before it is
// drawn.
export function joinPhones(line: string): string {
  return line.replace(EACH_PHONE, (_, before: string, phone: string) => before + phone.replace(/\s/g, '\u00A0'))
}
