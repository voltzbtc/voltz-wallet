import { useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AMOUNT_KEYPAD, keypadHeight, keypadRowIn } from '../components/AmountKeypad'
import { sheetFrame, sheetRoom } from '../components/Sheet'
import { font, layout, space, textScale, touch } from '../theme'
import { useWindowLayout } from './useWindowLayout'

// How the amount sheet stands in the window it gets. Android's own timer and lock screen put what is
// typed or asked at the start and the keys at the end on a window lying down, and this does the same by
// the room rather than by the device. Only the window, its insets, the text size and the lines the sheet
// may ever say decide. What happens in it (a digit, a rate, a balance, a refusal) moves no key.
//
// Every height is worked out from the tokens the sheet is drawn with, before any text is laid out. What
// an estimate misses falls on what scrolls, never on the figure, a key or Confirm.

// The space between the keypad and the error line in the sheet's own form. With the sheet's gap it
// brings the space above Confirm to space.xl.
export const UNDER_KEYPAD = space.sm
// The line of a figure and its unit in one paragraph where no line height holds it, which Android draws
// taller than the 48 of `font.leading.display`.
const UNHELD_LINE = 54
// The least the asked half takes, the PIN's own, and the three keys of a row at the width of a selector.
export const ASKED_LEAST = 200
export const PAIR_LEAST = ASKED_LEAST + space.xl + 3 * touch.selector + 2 * space.sm

// The lines the sheet may say while it is open, counted from the start so that a late one moves nothing.
export type AmountLines = {
  // The unit switch, and the choice between what is charged and what is received.
  units: boolean
  kinds: boolean
  limits: boolean
  available: boolean
  // The link beside what is available, a target taller than its line.
  useAll: boolean
  note: boolean
}

type Gaps = {
  // Over each of these, and `confirm` over the button.
  figure: number
  conversion: number
  units: number
  keys: number
  confirm: number
  // Under the last thing the sheet holds, over the window's inset.
  under: number
}

const GAPS = {
  close: {
    figure: space.md,
    conversion: space.xs,
    units: space.md,
    keys: space.lg,
    confirm: space.xl,
    under: space.xl,
  },
  halves: { figure: space.sm, conversion: space.xs, units: space.sm, keys: 0, confirm: space.md, under: space.md },
  least: {
    figure: space.sm,
    conversion: space.xs,
    units: space.sm,
    keys: space.xs,
    confirm: space.sm,
    under: space.sm,
  },
} as const satisfies Record<string, Gaps>

// The figure stands over what scrolls in each of these. `close` closes the gaps of the column, `halves`
// stands the keys and Confirm beside the rest, and `least` leaves all but the figure to the scroll.
export type HeldAmount = {
  form: keyof typeof GAPS
  gaps: Gaps
  keyHeight: number
  // The box of the figure, which sets how far its type grows.
  figure: number
  // Whether the title stands over the figure or starts what scrolls.
  titleHeld: boolean
  // The tallest the panel may stand, in points.
  riseTo: number
  // Of the two halves: the height they share and the width of the one with the keys.
  halves: { height: number; keys: number } | null
}

// `null` is the sheet's own form: a column at 90% of the window whose keys give up height first, and
// where the text is large its figure held over the scroll by largeShares.
export type AmountLayout = HeldAmount | null

export type AmountRoom = {
  height: number
  // The insets of the window over and under the sheet.
  top: number
  bottom: number
  // The window less its side insets.
  usable: number
  fontScale: number
  // Too large for a label and its figure side by side (useSideBySide).
  large: boolean
  lines: AmountLines
}

const title = (text: number) => Math.max(font.leading.lg, font.size.lg * font.naturalLine * text)
// Shared with the charge screen (useChargeLayout.ts), which stands the same pieces in the same windows.
export const line = (text: number) => font.leading.sm * text
export const selector = (text: number) =>
  Math.max(touch.selector, 2 * (space.xs + space.sm) + font.size.sm * font.naturalLine * text)
const field = (text: number) => Math.max(touch.selector, font.size.base * font.naturalLine * text)
export const confirm = (text: number) =>
  Math.max(touch.action, 2 * touch.actionPad + font.size.base * font.naturalLine * text)

// The line of what is available in a held form. Its link is a target of 44 drawn as one line of text, and
// the padding that makes it so takes the place of the gaps on both sides, so nothing pressed is under it.
export function availablePads({ limits, useAll }: Pick<AmountLines, 'limits' | 'useAll'>): {
  margin: number
  over: number
  under: number
} {
  if (!useAll) {
    return { margin: limits ? space.xs : space.md, over: 0, under: 0 }
  }
  return limits
    ? { margin: space.xs - space.lg, over: space.lg, under: space.sm }
    : { margin: 0, over: space.md, under: space.md }
}

// What stands under the figure in a held form.
function wordsHeight(lines: AmountLines, text: number, gaps: Gaps): number {
  const pads = availablePads(lines)
  const linked = lines.available && lines.useAll
  return (
    gaps.conversion +
    line(text) +
    (lines.kinds ? gaps.units + selector(text) : 0) +
    (lines.units ? gaps.units + selector(text) : 0) +
    (lines.limits ? space.sm + line(text) : 0) +
    (lines.available ? pads.margin + pads.over + line(text) + pads.under : 0) +
    (lines.note ? (linked ? 0 : space.sm) + field(text) : 0)
  )
}

// All of the sheet's own form but its keys, with the lines it leaves empty for a conversion, the limits
// and an error.
function columnHeight(lines: AmountLines, text: number): number {
  const link = Math.max(touch.min, line(text))
  return (
    title(text) +
    (lines.kinds ? space.lg + selector(text) : 0) +
    space.lg +
    UNHELD_LINE * text +
    space.sm +
    line(text) +
    (lines.units ? space.lg + selector(text) : 0) +
    space.md +
    line(text) +
    (lines.available ? space.sm + (lines.useAll ? link : line(text)) : 0) +
    (lines.note ? space.sm + field(text) : 0) +
    space.lg +
    UNDER_KEYPAD +
    space.lg +
    line(text) +
    space.lg +
    confirm(text)
  )
}

// How the sheet shares its height where the text is too large for a label and its figure side by side.
// The figure and the keypad keep one height, so the share depends on the window and the text size and
// on nothing typed, refused or loaded, and no key moves. What the estimates miss falls on the scroll.
export function largeShares(window: { height: number; fontScale: number }, bottomInset: number) {
  const { height, fontScale } = window
  const figure = font.leading.display * Math.min(fontScale, textScale.aboveKeypadMax)
  const titled = font.size.lg * font.naturalLine * Math.min(fontScale, textScale.sheetTitleMax) + space.lg
  const keypad = space.lg + AMOUNT_KEYPAD.floor + UNDER_KEYPAD + space.lg
  const left = sheetRoom(height, bottomInset) - figure - keypad - confirm(fontScale)
  // On a window too short for both, the title scrolls, since a scroll of no height hides the unit
  // toggle for good.
  const pinsTitle = left - titled >= space.xl
  const spare = left - (pinsTitle ? titled : 0) - touch.min
  return {
    figure,
    pinsTitle,
    // What the figure, the keys and Confirm leave the title and the scroll.
    left,
    // The room over Confirm that an error stands in, the empty line and the gap the sheet keeps at
    // other sizes, given up before the scroll goes under a touch target.
    overConfirm: Math.min(Math.max(spare, 0), font.leading.sm * fontScale + space.lg),
  }
}

export function amountLayout(room: AmountRoom): AmountLayout {
  const { height, top, bottom, usable, large, lines } = room
  // A text size under the default draws less than this holds for it.
  const text = Math.max(1, room.fontScale)
  const button = confirm(text)
  const riseTo = height - top

  const own = large
    ? largeShares(room, bottom).left >= touch.min
    : columnHeight(lines, text) + AMOUNT_KEYPAD.floor <= sheetRoom(height, bottom)
  if (own) {
    return null
  }

  const heading = large ? title(Math.min(text, textScale.sheetTitleMax)) : title(text)
  const figure = font.leading.display * Math.min(text, textScale.aboveKeypadMax)
  const asked = (gaps: Gaps) => heading + gaps.figure + figure + wordsHeight(lines, text, gaps)

  if (!large) {
    const gaps = GAPS.close
    const rest = asked(gaps) + gaps.keys + gaps.confirm + button
    const least = rest + AMOUNT_KEYPAD.floor
    const whole = riseTo - sheetFrame(bottom)
    if (least <= whole) {
      const taken = Math.max(least, Math.min(sheetRoom(height, bottom), whole))
      const keyHeight = keypadRowIn(taken - rest)
      return { form: 'close', gaps, keyHeight, figure, titleHeld: true, riseTo, halves: null }
    }
  }

  const content = Math.min(usable - 2 * space.xl, layout.step)
  if (content >= PAIR_LEAST) {
    const gaps = GAPS.halves
    const share = sheetRoom(height, bottom, gaps.under)
    const whole = riseTo - sheetFrame(bottom, gaps.under)
    const keysLeast = AMOUNT_KEYPAD.floor + gaps.confirm + button
    if (keysLeast <= whole) {
      const start = asked(gaps)
      const least = Math.max(keysLeast, start)
      // Past 90% only by what brings everything into sight, or else by what the keys need.
      const taken = least > share && least <= whole ? least : Math.max(keysLeast, Math.min(share, whole))
      const keyHeight = keypadRowIn(taken - gaps.confirm - button)
      return {
        form: 'halves',
        gaps,
        keyHeight,
        figure,
        titleHeld: true,
        riseTo,
        halves: {
          height: Math.min(taken, Math.max(keypadHeight(keyHeight) + gaps.confirm + button, start)),
          keys: content - space.xl - Math.max(ASKED_LEAST, (content - space.xl) / 2),
        },
      }
    }
  }

  const gaps = GAPS.least
  const left =
    riseTo - sheetFrame(bottom, gaps.under) - gaps.keys - AMOUNT_KEYPAD.floor - gaps.confirm - button
  const titleHeld = left - heading - gaps.figure - figure >= touch.min
  if (!titleHeld && left < font.leading.display + touch.min) {
    return null
  }
  return {
    form: 'least',
    gaps,
    keyHeight: touch.min,
    figure: titleHeld ? figure : Math.min(figure, Math.max(font.leading.display, left - touch.min)),
    titleHeld,
    riseTo,
    halves: null,
  }
}

export function useAmountLayout(large: boolean, lines: AmountLines): AmountLayout {
  const { height, usable } = useWindowLayout()
  const { fontScale } = useWindowDimensions()
  const { top, bottom } = useSafeAreaInsets()
  return amountLayout({ height, top, bottom, usable, fontScale, large, lines })
}
