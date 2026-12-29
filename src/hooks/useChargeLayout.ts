import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AMOUNT_KEYPAD, keypadHeight, keypadRowIn, LOW_KEYPAD, lowKeypadRowIn } from '../components/AmountKeypad'
import { RECEIVE_QR_SIZE } from '../components/receiveStyles'
import { useTextSizes } from '../components/Text'
import { atLeastDefault, type TextSizes } from '../textSize'
import { font, layout, rhythm, space, textScale, touch } from '../theme'
import {
  ASKED_LEAST,
  confirm,
  figureBox,
  line,
  NARROW_GAP,
  narrowHalf,
  PAIR_LEAST,
  selector,
} from './useAmountLayout'
import { useSideBySide } from './useSideBySide'
import { paneContent, panes, useWindowLayout, type Panes, type WindowLayout } from './useWindowLayout'

// How charge mode stands in the window it gets. Only the window, its insets and the text size decide, so
// nothing typed, read, refused or paid changes the form, and one that turns finds the same sale in another.
//
// Every height is worked out from the tokens the screen is drawn with, before any text is laid out. What an
// estimate misses falls on what scrolls, never on the figure, a key or the last button of a step.

// The growth of body text from which the header of a half stands in two rows, where a title and Exit no
// longer share the width of one.
const STACKED_FROM = 1.2
// How two halves stand apart. `gap` is the margin at each side and the space between them, `keys` is over the
// keypad, `charge` over Charge, and `under` over the window's inset. `buttons` is the most a step stands under its
// figure: Print, Send and New charge, and two in the narrow halves, which leave Paid to one column.
const HALVES = {
  halves: { gap: space.xl, keys: 0, charge: space.md, under: space.md, buttons: 3 },
  narrow: { gap: NARROW_GAP, keys: space.sm, charge: space.sm, under: space.sm, buttons: 2 },
} as const
// The lines the longest refusal takes in the narrowest half at the default text size.
const REFUSED_LINES = 3
// The white round a code, in its own modules, that a reader needs to find it (ISO/IEC 18004).
const QUIET = 4
const MARGINS = [space.md, space.lg, space.xl, space.xxl]
// The tallest two columns stand. Past it the figure would go up from its keys with the window, and the hand's
// way between them is one on every tablet.
const COLUMNS_TALLEST = layout.column

// The two sides of a step, the merchant's at the start and the counter's at the end.
type Sides = {
  // The text sizes every height was worked out for.
  sizes: TextSizes
  // Of both sides, and what is left of the window's start before them.
  height: number
  before: number
  // The start side on the amount.
  start: number
  // The end side after the amount, and the start side beside it.
  end: { width: number; height: number; start: number }
  // The width a receipt has there.
  paper: number
}

export type ChargeWide = Sides & {
  form: 'wide'
  // Under both columns, the window's inset there.
  under: number
  // The box of the figure and the air over it, the same in every step.
  figure: number
  air: number
  // From the foot of the figure to the top of the unit switch, where a later step starts to speak.
  said: number
  keyHeight: number
  // Whether the unit switch scrolls with the line under the figure.
  switchScrolls: boolean
  // The side of the white square the code stands on, its margin included.
  plate: number
}

// Its end half grows from the edge the keys have, and a receipt takes nothing from the start half.
//
// `narrow` is the same two halves with closer measures, for a window too low for its keys over Charge under a
// figure. It has the amount and the code, and Paid and the receipt have a column there.
export type ChargeHalves = Sides & {
  form: keyof typeof HALVES
  // The header of the start half, its title and Exit in one row or in two.
  header: number
  stacked: boolean
  // The end half on the amount: its width, and the height of a row of keys.
  keys: number
  keyHeight: number
}

export type ChargeLeast = {
  form: 'least'
  // The text sizes every height was worked out for, the room between the bars less the space under Charge, and
  // the header at the top of it.
  sizes: TextSizes
  height: number
  header: number
  // The box of the figure, which sets how far its type grows, and the air over it.
  figure: number
  air: number
  // Whether the header stands over the figure or ends what scrolls.
  headerHeld: boolean
  // Under Charge, the window's inset in it.
  under: number
}

// Only the figure and one line under it are held. All the rest scrolls, Charge included, so it is never in sight
// without the figure over it.
export type ChargeLast = {
  form: 'last'
  // The box of the figure and of the line. What scrolls keeps a touch target before either grows past its default
  // text size.
  figure: number
  line: number
  // At each side, closer in the narrowest window, whose three keys keep the touch floor across.
  margin: number
  // The window's inset under what scrolls.
  under: number
}

// `null` is the screen's own form: one column whose keys give up height first, with the figure in what the
// switch, the keys and Charge leave.
export type ChargeLayout = ChargeWide | ChargeHalves | ChargeLeast | ChargeLast | null

export type ChargeRoom = {
  page: WindowLayout
  // The insets of the window over and under the screen.
  top: number
  bottom: number
  sizes: TextSizes
  // Too large for a label and its figure side by side (useSideBySide).
  large: boolean
}

const titleLine = (sizes: TextSizes) => sizes.drawn(font.size.lg, textScale.aboveKeypadMax) * font.naturalLine

// Exit under the title, or beside it. A receipt's way back makes a touch target of the title's row, and the
// room for it is kept in every step, so the figure stands at one point.
function headerHeight(sizes: TextSizes, stacked: boolean): number {
  const exit = Math.max(touch.min, line(sizes))
  const titled = titleLine(sizes)
  return stacked ? Math.max(touch.min, titled) + exit : Math.max(exit, titled)
}

// The screen's own header, with no way back over its keys.
function ownHeader(sizes: TextSizes, large: boolean): number {
  const exit = Math.max(touch.min, line(sizes))
  const titled = titleLine(sizes)
  return large ? titled + exit : Math.max(exit, titled)
}

// Whether the screen's own column holds what it draws. At the largest text sizes its keys are at their floor
// and its switch may scroll, so it holds while a touch target is in sight past the figure.
function columnHolds(area: number, sizes: TextSizes, large: boolean): boolean {
  const figure = large ? figureBox(sizes) : sizes.line(font.size.display, font.leading.display)
  return large
    ? area - figure >= touch.min
    : area >= rhythm.headerToContent + figure + space.sm + line(sizes) + space.lg + selector(sizes)
}

export function chargeLayout(room: ChargeRoom): ChargeLayout {
  const { page, top, bottom, large } = room
  const { height, usable } = page
  // A text size under the default draws less than this holds for it.
  const sizes = atLeastDefault(room.sizes)
  const button = confirm(sizes)
  const between = height - top - bottom

  // The window History stands its list and its detail in, by the same answer.
  const split = panes(page, room.sizes)
  const columns = split && wide(room, split, between - ownHeader(sizes, large), sizes)
  if (columns) {
    return columns
  }

  const footer = 2 * space.xl + button
  if (columnHolds(between - ownHeader(sizes, large) - space.lg - AMOUNT_KEYPAD.floor - footer, sizes, large)) {
    return null
  }

  const content = Math.min(usable - 2 * space.xl, layout.step)
  if (content >= PAIR_LEAST && between >= AMOUNT_KEYPAD.floor + space.md + button + space.md) {
    return halves(room, 'halves', Math.max(ASKED_LEAST, (content - space.xl) / 2), sizes)
  }

  // The figure over a scroll, and the keys at their floor over Charge.
  const left = between - space.xs - AMOUNT_KEYPAD.floor - space.sm - button - space.sm
  const header = ownHeader(sizes, large)
  const figure = figureBox(sizes)
  const headerHeld = left - header - figure >= touch.min
  if (!headerHeld && left < font.leading.display + touch.min) {
    const half = narrowHalf(usable)
    return half !== null && between >= space.sm + LOW_KEYPAD + space.sm + button + space.sm
      ? halves(room, 'narrow', half, sizes)
      : figureAlone(room, between, sizes)
  }
  const words = space.xs + line(sizes) + space.sm + selector(sizes)
  return {
    form: 'least',
    sizes,
    height: between - space.sm,
    header,
    figure: headerHeld ? figure : Math.min(figure, Math.max(font.leading.display, left - touch.min)),
    air: headerHeld ? Math.max(0, (left - header - figure - words) / 2) : 0,
    headerHeld,
    under: space.sm + bottom,
  }
}

function figureAlone({ page, bottom }: ChargeRoom, between: number, sizes: TextSizes): ChargeLast {
  const left = between - space.xs - touch.min
  const told = Math.max(font.leading.sm, Math.min(line(sizes), left - font.leading.display))
  return {
    form: 'last',
    figure: Math.max(font.leading.display, Math.min(figureBox(sizes), left - told)),
    line: told,
    margin: columnMargin(page.usable),
    under: bottom,
  }
}

// Paid where a window is low: the figure and the row of its word are held, New charge is held under what scrolls,
// and the rest gives way to them.
export type ChargePaid = {
  // The boxes of the figure and of the row of the mark and the word.
  figure: number
  word: number
  // Whether all of it is in sight, with the header over it. The header ends what scrolls otherwise.
  whole: boolean
  // Whether New charge is held. It opens what scrolls where nothing would be left of that.
  nextHeld: boolean
  margin: number
  under: number
}

const PAID_MARK = 40

// `null` is Paid as it is in two sides and in the screen's own column. The window, its insets and the text size
// alone decide, as in every form, so the height of Print and Send is counted whether the phone offers them or not.
export function paidLayout(room: ChargeRoom, form: ChargeLayout): ChargePaid | null {
  const { page, top, bottom, large } = room
  const sizes = atLeastDefault(room.sizes)
  const between = page.height - top - bottom
  if (form === null ? ownPaidHolds(room, between, sizes) : form.form === 'wide' || form.form === 'halves') {
    return null
  }
  const button = confirm(sizes)
  const next = space.sm + button + space.sm
  const box = figureBox(sizes)
  const word = Math.max(PAID_MARK, paidWord(sizes))
  const drawn = { margin: columnMargin(page.usable), under: bottom }
  const received = space.sm + (large ? 2 * line(sizes) + space.xs : line(sizes))
  const actions = space.md + button + space.sm + button
  if (between >= ownHeader(sizes, large) + space.xs + box + word + received + actions + next) {
    return { figure: box, word, whole: true, nextHeld: true, ...drawn }
  }
  const all = between - space.xs
  const nextHeld = all - font.leading.display - PAID_MARK - next >= touch.min
  const left = nextHeld ? all - next : all
  const row = Math.max(PAID_MARK, Math.min(word, left - font.leading.display - touch.min))
  // The figure is past its least only where what is told of the paper is whole under it too.
  const told = space.sm + 2 * space.lg + TOLD_LINES * line(sizes)
  const figure = Math.max(font.leading.display, Math.min(box, left - row - told))
  return { figure, word: row, whole: false, nextHeld, ...drawn }
}

const paidWord = (sizes: TextSizes): number => sizes.drawn(font.size.xxl) * font.naturalLine
// The lines of the longest answer about the paper, from 320 wide.
const TOLD_LINES = 4
// The narrowest the word stands in two lines, at the default text size.
const WORD_TWO_LINES = 101

// Whether the screen's own Paid opens with its figure whole. At the largest text sizes its scroll stays at the top,
// with the mark and the word over the figure, and in the narrowest windows the word takes three lines. Text past
// twice its size, which only an iPhone reaches, keeps the column.
function ownPaidHolds({ page, large }: ChargeRoom, between: number, sizes: TextSizes): boolean {
  const width = Math.min(page.usable - 2 * space.xl, layout.step)
  const growth = sizes.growth(font.size.xxl)
  if (!large || growth > textScale.aboveKeypadMax || width >= WORD_TWO_LINES * growth) {
    return true
  }
  const room = between - ownHeader(sizes, large) - 2 * space.xl - confirm(sizes)
  return room >= rhythm.headerToContent + 96 + space.sm + 3 * paidWord(sizes) + rhythm.titleToSubtitle + figureBox(sizes)
}

const KEYS_ACROSS = 3 * touch.min + 2 * space.sm
const columnMargin = (usable: number): number => Math.min(space.xl, Math.max(0, (usable - KEYS_ACROSS) / 2))

// The figure's line is one space under it, the switch and the keys follow it as in one column, and the figure
// and its line stand in the middle of what those and Charge leave. The keys give up height first. Past their
// floor the switch joins the line in what scrolls, and last the figure shrinks to leave that a touch target.
function wide({ page, bottom }: ChargeRoom, split: Panes, stage: number, sizes: TextSizes): ChargeWide | null {
  const height = Math.min(COLUMNS_TALLEST, stage - 2 * rhythm.headerToContent)
  const box = figureBox(sizes)
  const told = space.sm + line(sizes)
  const charge = space.xl + confirm(sizes)
  const keys = height - box - told - space.lg - selector(sizes) - space.lg - charge
  const keyHeight = keypadRowIn(keys)
  const switchScrolls = keys < AMOUNT_KEYPAD.floor
  const left = height - space.lg - AMOUNT_KEYPAD.floor - charge
  if (switchScrolls && left < font.leading.display + touch.min) {
    return null
  }
  const air = Math.max(0, keys - keypadHeight(keyHeight)) / 2
  const end = paneContent(split.detail)
  return {
    form: 'wide',
    sizes,
    height,
    before: split.list.content.paddingStart - page.inset.start,
    start: layout.list,
    end: { width: end, height, start: layout.list },
    paper: end,
    under: bottom,
    figure: switchScrolls ? Math.min(box, left - touch.min) : box,
    air,
    said: told + air + space.lg,
    keyHeight,
    switchScrolls,
    plate: Math.min(end, height) - 2 * space.md,
  }
}

function halves(
  { page, top, bottom }: ChargeRoom,
  form: keyof typeof HALVES,
  start: number,
  sizes: TextSizes,
): ChargeHalves {
  const { usable } = page
  const { gap, keys, charge, under } = HALVES[form]
  const content = Math.min(usable - 2 * gap, layout.step)
  const height = page.height - top - bottom - under
  const stacked = form === 'narrow' || sizes.growth(font.size.base) > STACKED_FROM
  const before = (usable - content) / 2
  // From the end half's leading edge to the gutter at the window's end.
  const room = usable - gap - before - start - gap
  // A filled half never touches the top of a window with no bar there.
  const filled = height - Math.max(0, space.md - top)
  const width = Math.max(RECEIVE_QR_SIZE + 2 * space.lg, Math.min(filled, room))
  const rows = height - keys - charge - confirm(sizes)
  return {
    form,
    sizes,
    height,
    before,
    start,
    header: headerHeight(sizes, stacked),
    stacked,
    keys: content - gap - start,
    keyHeight: form === 'narrow' ? lowKeypadRowIn(rows) : keypadRowIn(rows),
    end: { width, height: filled, start: start - Math.max(0, width - room) },
    paper: Math.min(filled, room),
  }
}

// The white of a code in two columns, whose side is what its plate leaves. A code read from across a counter
// has 53 modules or more, and keeps four of them in this to a side of 424.
export const WIDE_MARGIN = space.xxl

// The largest code a half holds, with the least of the spacing tokens that leaves its quiet zone. The count
// of its modules is the code's own, since a longer invoice draws more of them, each smaller.
export function codeIn(plate: number, modules: number): { size: number; margin: number } {
  for (const margin of MARGINS) {
    const size = Math.floor(plate - 2 * margin)
    if (margin >= (QUIET * size) / modules) {
      return { size, margin }
    }
  }
  const margin = space.xxl
  return { size: Math.floor(plate - 2 * margin), margin }
}

// How a held figure shares its height with the rest in one step, from the height of the words under its figure and of
// the controls at its bottom, the last of them always in sight there.
export type StartHalf = {
  air: number
  figure: number
  headerHeld: boolean
  // Whether the controls before the last follow the words in what scrolls.
  joined: boolean
}

type StartOf = {
  words: number
  // The least of them that has to be in sight.
  least?: number
  // The height of each control at the bottom.
  controls: number[]
}

function shares(
  half: Pick<ChargeHalves, 'sizes' | 'height' | 'header'>,
  air: number,
  gap: number,
  { words, least = touch.min, controls }: StartOf,
): StartHalf {
  const figure = figureBox(half.sizes)
  const last = controls[controls.length - 1] ?? 0
  const others = controls.slice(0, -1).reduce((sum, control) => sum + control + space.sm, 0)
  const all = half.height - half.header - air - figure - gap - last
  let place = all - others
  let needs = words
  const short = () => place < needs && place < least
  const joined = others > 0 && short()
  if (joined) {
    place = all
    needs = words + space.md + others - space.sm
  }
  const headerHeld = !short()
  if (!headerHeld) {
    place += half.header
    needs += half.header
  }
  return {
    air,
    figure: short() ? Math.max(font.leading.display, figure - (least - place)) : figure,
    headerHeld,
    joined,
  }
}

// In two columns nothing under the figure takes from it, and the header stands over both.
const heldIn = ({ air, figure }: ChargeWide): StartHalf => ({ air, figure, headerHeld: false, joined: false })

// The space between two halves, and between their keys and Charge.
export const halvesGap = ({ form }: Pick<ChargeHalves, 'form'>): number => HALVES[form].gap
export const overCharge = ({ form }: Pick<ChargeHalves, 'form'>): number => HALVES[form].charge

// On the amount the figure and its line stand in the middle of what the header and the switch leave. A narrow
// half stands them higher where the lines of a refusal need it, since a sentence wraps there.
export function amountStart(half: ChargeHalves): StartHalf {
  const told = space.xs + line(half.sizes)
  const control = selector(half.sizes)
  const spare = half.height - half.header - figureBox(half.sizes) - told - space.sm - control
  if (half.form === 'halves') {
    return shares(half, Math.max(0, spare / 2), space.sm, { words: told, controls: [control] })
  }
  const refused = space.xs + REFUSED_LINES * line(half.sizes)
  const air = Math.max(0, Math.min(spare / 2, spare - refused + told))
  return shares(half, air, space.sm, { words: refused, least: refused, controls: [control] })
}

// The lines a sentence may take under the figure of a narrow half and be whole there with no scroll.
export function toldLines(half: ChargeHalves, { air, figure, headerHeld }: StartHalf): number {
  const held = (headerHeld ? half.header : 0) + air + figure + space.sm + selector(half.sizes)
  return Math.max(1, Math.floor((half.height - held - space.xs) / line(half.sizes)))
}

// After it the figure stands at one point in every step, the middle of what the tallest leaves: Paid with its
// receipt's two buttons, and in a narrow half a code with two.
export function stepStart(half: ChargeHalves | ChargeWide, words: number, buttons: number): StartHalf {
  if (half.form === 'wide') {
    return heldIn(half)
  }
  const button = confirm(half.sizes)
  const most = HALVES[half.form].buttons
  const under = space.xs + line(half.sizes) + space.md + most * button + (most - 1) * space.sm
  const spare = half.height - half.header - figureBox(half.sizes) - under
  return shares(half, Math.max(0, spare / 2), space.md, { words, controls: Array(buttons).fill(button) })
}

// The white round the least form's code. No card stands behind it there, and at the side it has in one column
// this is four modules of any invoice.
export const LEAST_CODE_MARGIN = space.lg

// The code under the least form's figure, at the size it has in one column and with no card behind it. It opens
// what scrolls and is whole there, so the rest gives way to it.
export function codeLeast(form: ChargeLeast, buttons: number): StartHalf {
  const code = space.sm + RECEIVE_QR_SIZE + 2 * LEAST_CODE_MARGIN
  const controls = Array(buttons).fill(confirm(form.sizes))
  return shares(form, 0, space.md, { words: code, least: code, controls })
}

// What a step says under its figure, for `stepStart`. What is told in a notice or while a code waits is counted
// at its least, since that alone is more than the touch target a place for words is held to.
export function saidHeight(
  half: Pick<Sides, 'sizes'>,
  { money, waiting = false, notice = false }: { money: boolean; waiting?: boolean; notice?: boolean },
): number {
  const said = line(half.sizes)
  return (
    (money ? space.xs + said : 0) +
    (waiting ? space.md + said + space.sm + said : 0) +
    (notice ? space.xs + 2 * space.lg + said : 0)
  )
}

export function useChargeLayout(): { form: ChargeLayout; paid: ChargePaid | null } {
  const page = useWindowLayout()
  const sizes = useTextSizes()
  const { top, bottom } = useSafeAreaInsets()
  const room = { page, top, bottom, sizes, large: !useSideBySide() }
  const form = chargeLayout(room)
  return { form, paid: paidLayout(room, form) }
}
