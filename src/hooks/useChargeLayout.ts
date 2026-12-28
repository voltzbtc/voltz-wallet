import { useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AMOUNT_KEYPAD, keypadHeight, keypadRowIn } from '../components/AmountKeypad'
import { RECEIVE_QR_SIZE } from '../components/receiveStyles'
import { font, layout, rhythm, space, textScale, touch } from '../theme'
import { ASKED_LEAST, PAIR_LEAST, confirm, line, selector } from './useAmountLayout'
import { useSideBySide } from './useSideBySide'
import { paneContent, panes, useWindowLayout, type Panes, type WindowLayout } from './useWindowLayout'

// How charge mode stands in the window it gets. Only the window, its insets and the text size decide, so
// nothing typed, read, refused or paid changes the form, and one that turns finds the same sale in another.
//
// Every height is worked out from the tokens the screen is drawn with, before any text is laid out. What an
// estimate misses falls on what scrolls, never on the figure, a key or the last button of a step.

// The text size from which the header of a half stands in two rows, where a title and Exit no longer share
// the width of one.
const STACKED_FROM = 1.2
// The most buttons a step stands under its figure, Paid's: Print, Send and New charge.
const MOST_BUTTONS = 3
// The white round a code, in its own modules, that a reader needs to find it (ISO/IEC 18004).
const QUIET = 4
const MARGINS = [space.md, space.lg, space.xl, space.xxl]
// The tallest two columns stand. Past it the figure would go up from its keys with the window, and the hand's
// way between them is one on every tablet.
const COLUMNS_TALLEST = layout.column

// The two sides of a step, the merchant's at the start and the counter's at the end.
type Sides = {
  // The text size every height was worked out for.
  text: number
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
export type ChargeHalves = Sides & {
  form: 'halves'
  // The header of the start half, its title and Exit in one row or in two.
  header: number
  stacked: boolean
  // The end half on the amount: its width, and the height of a row of keys.
  keys: number
  keyHeight: number
}

export type ChargeLeast = {
  form: 'least'
  // The text size every height was worked out for, the room between the bars less the space under Charge, and
  // the header at the top of it.
  text: number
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

// `null` is the screen's own form: one column whose keys give up height first, with the figure in what the
// switch, the keys and Charge leave. A window where no form holds keeps it too.
export type ChargeLayout = ChargeWide | ChargeHalves | ChargeLeast | null

export type ChargeRoom = {
  page: WindowLayout
  // The insets of the window over and under the screen.
  top: number
  bottom: number
  fontScale: number
  // Too large for a label and its figure side by side (useSideBySide).
  large: boolean
}

const figureBox = (text: number) => font.leading.display * Math.min(text, textScale.aboveKeypadMax)

// Exit under the title, or beside it. A receipt's way back makes a touch target of the title's row, and the
// room for it is kept in every step, so the figure stands at one point.
function headerHeight(text: number, stacked: boolean): number {
  const exit = Math.max(touch.min, line(text))
  const titled = font.size.lg * font.naturalLine * Math.min(text, textScale.aboveKeypadMax)
  return stacked ? Math.max(touch.min, titled) + exit : Math.max(exit, titled)
}

// The screen's own header, with no way back over its keys.
function ownHeader(text: number, large: boolean): number {
  const exit = Math.max(touch.min, line(text))
  const titled = font.size.lg * font.naturalLine * Math.min(text, textScale.aboveKeypadMax)
  return large ? titled + exit : Math.max(exit, titled)
}

// Whether the screen's own column holds what it draws. At the largest text sizes its keys are at their floor
// and its switch may scroll, so it holds while a touch target is in sight past the figure.
function columnHolds(area: number, text: number, large: boolean): boolean {
  const figure = large ? figureBox(text) : font.leading.display * text
  return large
    ? area - figure >= touch.min
    : area >= rhythm.headerToContent + figure + space.sm + line(text) + space.lg + selector(text)
}

export function chargeLayout(room: ChargeRoom): ChargeLayout {
  const { page, top, bottom, large } = room
  const { height, usable } = page
  // A text size under the default draws less than this holds for it.
  const text = Math.max(1, room.fontScale)
  const button = confirm(text)
  const between = height - top - bottom

  // The window History stands its list and its detail in, by the same answer.
  const split = panes(page, room.fontScale)
  const columns = split && wide(room, split, between - ownHeader(text, large), text)
  if (columns) {
    return columns
  }

  const footer = 2 * space.xl + button
  if (columnHolds(between - ownHeader(text, large) - space.lg - AMOUNT_KEYPAD.floor - footer, text, large)) {
    return null
  }

  const content = Math.min(usable - 2 * space.xl, layout.step)
  const tall = between - space.md
  if (content >= PAIR_LEAST && tall >= AMOUNT_KEYPAD.floor + space.md + button) {
    return halves(room, content, tall, text)
  }

  // The figure over a scroll, and the keys at their floor over Charge.
  const left = between - space.xs - AMOUNT_KEYPAD.floor - space.sm - button - space.sm
  const header = ownHeader(text, large)
  const figure = figureBox(text)
  const headerHeld = left - header - figure >= touch.min
  if (!headerHeld && left < font.leading.display + touch.min) {
    return null
  }
  const words = space.xs + line(text) + space.sm + selector(text)
  return {
    form: 'least',
    text,
    height: between - space.sm,
    header,
    figure: headerHeld ? figure : Math.min(figure, Math.max(font.leading.display, left - touch.min)),
    air: headerHeld ? Math.max(0, (left - header - figure - words) / 2) : 0,
    headerHeld,
    under: space.sm + bottom,
  }
}

// The figure's line is one space under it, the switch and the keys follow it as in one column, and the figure
// and its line stand in the middle of what those and Charge leave. The keys give up height first. Past their
// floor the switch joins the line in what scrolls, and last the figure shrinks to leave that a touch target.
function wide({ page, bottom }: ChargeRoom, split: Panes, stage: number, text: number): ChargeWide | null {
  const height = Math.min(COLUMNS_TALLEST, stage - 2 * rhythm.headerToContent)
  const box = figureBox(text)
  const told = space.sm + line(text)
  const charge = space.xl + confirm(text)
  const keys = height - box - told - space.lg - selector(text) - space.lg - charge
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
    text,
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

function halves({ page, top }: ChargeRoom, content: number, height: number, text: number): ChargeHalves {
  const { usable } = page
  const stacked = text > STACKED_FROM
  const start = Math.max(ASKED_LEAST, (content - space.xl) / 2)
  const before = (usable - content) / 2
  // From the end half's leading edge to the gutter at the window's end.
  const room = usable - space.xl - before - start - space.xl
  // A filled half never touches the top of a window with no bar there.
  const filled = height - Math.max(0, space.md - top)
  const width = Math.max(RECEIVE_QR_SIZE + 2 * space.lg, Math.min(filled, room))
  return {
    form: 'halves',
    text,
    height,
    before,
    start,
    header: headerHeight(text, stacked),
    stacked,
    keys: content - space.xl - start,
    keyHeight: keypadRowIn(height - space.md - confirm(text)),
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
  half: Pick<ChargeHalves, 'text' | 'height' | 'header'>,
  air: number,
  gap: number,
  { words, least = touch.min, controls }: StartOf,
): StartHalf {
  const figure = figureBox(half.text)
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

// On the amount the figure and its line stand in the middle of what the header and the switch leave.
export function amountStart(half: ChargeHalves): StartHalf {
  const words = space.xs + line(half.text)
  const control = selector(half.text)
  const spare = half.height - half.header - figureBox(half.text) - words - space.sm - control
  return shares(half, Math.max(0, spare / 2), space.sm, { words, controls: [control] })
}

// After it the figure stands at one point in every step, the middle of what the tallest leaves: Paid with its
// receipt's two buttons.
export function stepStart(half: ChargeHalves | ChargeWide, words: number, buttons: number): StartHalf {
  if (half.form === 'wide') {
    return heldIn(half)
  }
  const button = confirm(half.text)
  const under =
    space.xs + line(half.text) + space.md + MOST_BUTTONS * button + (MOST_BUTTONS - 1) * space.sm
  const spare = half.height - half.header - figureBox(half.text) - under
  return shares(half, Math.max(0, spare / 2), space.md, { words, controls: Array(buttons).fill(button) })
}

// The white round the least form's code. No card stands behind it there, and at the side it has in one column
// this is four modules of any invoice.
export const LEAST_CODE_MARGIN = space.lg

// The code under the least form's figure, at the size it has in one column and with no card behind it. It opens
// what scrolls and is whole there, so the rest gives way to it.
export function codeLeast(form: ChargeLeast, buttons: number): StartHalf {
  const code = space.sm + RECEIVE_QR_SIZE + 2 * LEAST_CODE_MARGIN
  const controls = Array(buttons).fill(confirm(form.text))
  return shares(form, 0, space.md, { words: code, least: code, controls })
}

// What a step says under its figure, for `stepStart`. What is told in a notice or while a code waits is counted
// at its least, since that alone is more than the touch target a place for words is held to.
export function saidHeight(
  half: Pick<Sides, 'text'>,
  { money, waiting = false, notice = false }: { money: boolean; waiting?: boolean; notice?: boolean },
): number {
  const said = line(half.text)
  return (
    (money ? space.xs + said : 0) +
    (waiting ? space.md + said + space.sm + said : 0) +
    (notice ? space.xs + 2 * space.lg + said : 0)
  )
}

export function useChargeLayout(): ChargeLayout {
  const page = useWindowLayout()
  const { fontScale } = useWindowDimensions()
  const { top, bottom } = useSafeAreaInsets()
  return chargeLayout({ page, top, bottom, fontScale, large: !useSideBySide() })
}
