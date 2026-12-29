import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AMOUNT_KEYPAD, LOW_KEYPAD, keypadHeight, keypadRowIn, lowKeypadRowIn } from '../components/AmountKeypad'
import { sheetFrame, sheetRoom } from '../components/Sheet'
import { useTextSizes } from '../components/Text'
import { atLeastDefault, type TextSizes } from '../textSize'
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

// Two even halves for half a phone's screen, where no column holds the figure over its keys and a side is too
// narrow for the halves above. The margins and the space between are closer, and a key keeps the touch floor
// across. The charge screen splits the same windows by it. `null` where a half has no room for three keys.
export const NARROW_GAP = space.lg
const NARROW_HALF = 3 * touch.min + 2 * space.sm
export function narrowHalf(usable: number): number | null {
  const half = (Math.min(usable - 2 * NARROW_GAP, layout.step) - NARROW_GAP) / 2
  return half >= NARROW_HALF ? half : null
}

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
  narrow: {
    figure: space.sm,
    conversion: space.xs,
    units: space.sm,
    keys: 0,
    confirm: space.sm,
    under: space.sm,
  },
  // `under` is under what scrolls, and holds the touch the close mark takes past its line.
  last: {
    figure: space.sm,
    conversion: space.xs,
    units: space.sm,
    keys: space.sm,
    confirm: space.sm,
    under: space.md,
  },
} as const satisfies Record<string, Gaps>

// The figure stands over what scrolls in each of these. `close` closes the gaps of the column, `halves`
// stands the keys and Confirm beside the rest, `least` leaves all but the figure to the scroll, and `narrow`
// is the two halves with closer margins and lower keys, for a window where no column fits. `last` holds the
// figure and one line under it, and the keys and Confirm scroll with the rest.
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
  // Of `narrow`: how far the halves pass the sheet's own margins on each side, and the space over the keys, which
  // stand on Confirm.
  narrow?: { reach: number; overKeys: number }
  // Of `last`: how far its content passes the same margins, and the height of the one line under the figure.
  last?: { reach: number; line: number }
}

// `null` is the sheet's own form, in every window that holds it and in no other: a column at 90% of the window
// whose keys give up height first, and where the text is large its figure held over the scroll by largeShares.
export type AmountLayout = HeldAmount | null

export type AmountRoom = {
  height: number
  // The insets of the window over and under the sheet.
  top: number
  bottom: number
  // The window less its side insets.
  usable: number
  sizes: TextSizes
  // Too large for a label and its figure side by side (useSideBySide).
  large: boolean
  lines: AmountLines
}

const title = (sizes: TextSizes, cap?: number) =>
  Math.max(font.leading.lg, sizes.drawn(font.size.lg, cap) * font.naturalLine)
const field = (sizes: TextSizes) => Math.max(touch.selector, sizes.drawn(font.size.base) * font.naturalLine)
// Shared with the charge screen (useChargeLayout.ts), which stands the same pieces in the same windows.
export const line = (sizes: TextSizes) => sizes.line(font.size.sm, font.leading.sm)
export const selector = (sizes: TextSizes) =>
  Math.max(touch.selector, 2 * (space.xs + space.sm) + sizes.drawn(font.size.sm) * font.naturalLine)
export const confirm = (sizes: TextSizes) =>
  Math.max(touch.action, 2 * touch.actionPad + sizes.drawn(font.size.base) * font.naturalLine)
// The typed figure over its keys, its unit on the same line.
export const figureBox = (sizes: TextSizes) =>
  sizes.line(font.size.display, font.leading.display, textScale.aboveKeypadMax)

// The multiplier the figure and its unit stop at in the box held for them. A box that holds the figure's whole
// line stops them where the unit does, which from Android 14 grows more than the figure beside it, and a lower
// one takes from both alike.
export function figureCap(box: number, sizes: TextSizes): number {
  const atLeast = atLeastDefault(sizes)
  return box < figureBox(atLeast)
    ? box / font.leading.display
    : atLeast.growth(font.size.lg, textScale.aboveKeypadMax)
}

// What a refusal is drawn in, and the multiplier it stops at.
export type RefusalType = { role: 'caption' | 'micro'; cap?: number }
export const REFUSAL_TYPE: RefusalType = { role: 'caption' }

// The next one down for a refusal that passes its place, `share` being the place over the text's height. Wrapped to
// one width, a text takes a height that goes with the square of its size, and a last line seldom full a little more.
// It ends at `micro` at the default text size.
const LAST_LINE = 0.95
export function smallerRefusal({ role, cap }: RefusalType, sizes: TextSizes, share: number): RefusalType {
  const drawn = sizes.drawn(role === 'caption' ? font.size.sm : font.size.xs, cap)
  const points = drawn * Math.sqrt(share) * LAST_LINE
  return points >= font.size.sm
    ? { role: 'caption', cap: points / font.size.sm }
    : { role: 'micro', cap: Math.max(1, points / font.size.xs) }
}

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
function wordsHeight(lines: AmountLines, sizes: TextSizes, gaps: Gaps): number {
  const pads = availablePads(lines)
  const linked = lines.available && lines.useAll
  return (
    gaps.conversion +
    line(sizes) +
    (lines.kinds ? gaps.units + selector(sizes) : 0) +
    (lines.units ? gaps.units + selector(sizes) : 0) +
    (lines.limits ? space.sm + line(sizes) : 0) +
    (lines.available ? pads.margin + pads.over + line(sizes) + pads.under : 0) +
    (lines.note ? (linked ? 0 : space.sm) + field(sizes) : 0)
  )
}

// All of the sheet's own form but its keys, with the lines it leaves empty for a conversion, the limits
// and an error.
function columnHeight(lines: AmountLines, sizes: TextSizes): number {
  const link = Math.max(touch.min, line(sizes))
  return (
    title(sizes) +
    (lines.kinds ? space.lg + selector(sizes) : 0) +
    space.lg +
    sizes.line(font.size.display, UNHELD_LINE) +
    space.sm +
    line(sizes) +
    (lines.units ? space.lg + selector(sizes) : 0) +
    space.md +
    line(sizes) +
    (lines.available ? space.sm + (lines.useAll ? link : line(sizes)) : 0) +
    (lines.note ? space.sm + field(sizes) : 0) +
    space.lg +
    UNDER_KEYPAD +
    space.lg +
    line(sizes) +
    space.lg +
    confirm(sizes)
  )
}

// How the sheet shares its height where the text is too large for a label and its figure side by side.
// The figure and the keypad keep one height, so the share depends on the window and the text size and
// on nothing typed, refused or loaded, and no key moves. What the estimates miss falls on the scroll.
export function largeShares({ height }: { height: number }, sizes: TextSizes, bottomInset: number) {
  const figure = figureBox(sizes)
  const titled = sizes.drawn(font.size.lg, textScale.sheetTitleMax) * font.naturalLine + space.lg
  const keypad = space.lg + AMOUNT_KEYPAD.floor + UNDER_KEYPAD + space.lg
  const left = sheetRoom(height, bottomInset) - figure - keypad - confirm(sizes)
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
    overConfirm: Math.min(Math.max(spare, 0), line(sizes) + space.lg),
  }
}

// The figure beside the keys where it has no room over them. The panel takes all the window leaves, and the half
// that asks has room for the title, the figure and a target of what scrolls at any text size.
function narrowLayout(
  { height, top, bottom, usable }: AmountRoom,
  figure: number,
  button: number,
): HeldAmount | null {
  const gaps = GAPS.narrow
  const riseTo = height - top
  const half = narrowHalf(usable)
  const whole = riseTo - sheetFrame(bottom, gaps.under)
  const keys = whole - gaps.confirm - button
  if (half === null || keys < LOW_KEYPAD) {
    return null
  }
  const keyHeight = lowKeypadRowIn(keys)
  return {
    form: 'narrow',
    gaps,
    keyHeight,
    figure,
    titleHeld: true,
    riseTo,
    halves: { height: whole, keys: half },
    narrow: {
      reach: (2 * half + NARROW_GAP - Math.min(usable - 2 * space.xl, layout.step)) / 2,
      overKeys: keys - keypadHeight(keyHeight),
    },
  }
}

// For a window that holds neither a column nor two halves. The figure is held and Confirm is not, so nothing is
// confirmed blind. Down to 220 by 220, the least window Android gives, the figure keeps its 48 and what scrolls a
// target. Insets at both ends of a window that low leave less, which takes the line's text size first.
function lastLayout({ height, top, bottom, usable }: AmountRoom, sizes: TextSizes): HeldAmount {
  const gaps = GAPS.last
  const riseTo = height - top
  const room = riseTo - sheetFrame(bottom, 0) - gaps.conversion - touch.min
  const lineHeight = Math.max(font.leading.sm, Math.min(line(sizes), room - font.leading.display))
  return {
    form: 'last',
    gaps,
    keyHeight: touch.min,
    figure: Math.max(font.leading.display, Math.min(figureBox(sizes), room - lineHeight)),
    titleHeld: false,
    riseTo,
    halves: null,
    // Three keys of 44 across, in a window that a side inset leaves less than that between the margins.
    last: { reach: Math.max(0, (Math.min(NARROW_HALF, usable) - (usable - 2 * space.xl)) / 2), line: lineHeight },
  }
}

export function amountLayout(room: AmountRoom): AmountLayout {
  const { height, top, bottom, usable, large, lines } = room
  // A text size under the default draws less than this holds for it.
  const sizes = atLeastDefault(room.sizes)
  const button = confirm(sizes)
  const riseTo = height - top

  const own = large
    ? largeShares(room, room.sizes, bottom).left >= touch.min
    : columnHeight(lines, sizes) + AMOUNT_KEYPAD.floor <= sheetRoom(height, bottom)
  if (own) {
    return null
  }

  const heading = title(sizes, large ? textScale.sheetTitleMax : undefined)
  const figure = figureBox(sizes)
  const asked = (gaps: Gaps) => heading + gaps.figure + figure + wordsHeight(lines, sizes, gaps)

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
    return narrowLayout(room, figure, button) ?? lastLayout(room, sizes)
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
  const sizes = useTextSizes()
  const { top, bottom } = useSafeAreaInsets()
  return amountLayout({ height, top, bottom, usable, sizes, large, lines })
}
