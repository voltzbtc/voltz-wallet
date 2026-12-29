import NativeVoltzTextSize from '../specs/NativeVoltzTextSize'

// How large the system draws a text size. iOS and Android before 14 multiply every size by one scale. From
// Android 14 small type grows more than large type, so 200% takes 14 to 26 and 40 to 47, and a room worked
// out with the multiplier is not the room the text takes. Nor is it a room that is always enough, since from
// 105% to 150% type of 14 grows more than the scale itself, to 22 at 150%.
export type TextSizes = {
  // Whether one multiplier says it all.
  even: boolean
  // How many times its size a text is drawn at. `cap` is the text's maxFontSizeMultiplier.
  growth(size: number, cap?: number | null): number
  // The points a text of this size is drawn at.
  drawn(size: number, cap?: number | null): number
  // The size a style asks for when the text has to be drawn at these points.
  asking(points: number, cap?: number | null): number
  // The height one line takes, for a text of this size on this leading, since a leading keeps its ratio to
  // its type (components/Text.tsx).
  line(size: number, leading: number, cap?: number | null): number
}

// As many sizes as the native side answers, from 1 up.
const ANSWERED = 100

// React Native ignores a cap under 1 (PixelUtil.toPixelFromSP).
const capOf = (cap: number | null | undefined): number => (cap != null && cap >= 1 ? cap : Infinity)

// `drawnAt` holds the points sizes 1 to 100 are drawn at, and null where one multiplier says it all.
export function textSizes(fontScale: number, drawnAt: readonly number[] | null): TextSizes {
  if (drawnAt === null) {
    const growth = (_: number, cap?: number | null): number => Math.min(fontScale, capOf(cap))
    return {
      even: true,
      growth,
      drawn: (size, cap) => size * growth(size, cap),
      asking: (points, cap) => points / growth(points, cap),
      line: (size, leading, cap) => leading * growth(size, cap),
    }
  }
  const last = drawnAt[ANSWERED - 1]!
  const at = (size: number): number => {
    if (size >= ANSWERED) {
      return (size * last) / ANSWERED
    }
    const under = Math.floor(size)
    const low = under === 0 ? 0 : drawnAt[under - 1]!
    return low + (drawnAt[under]! - low) * (size - under)
  }
  const sizeAt = (points: number): number => {
    if (points >= last) {
      return (points * ANSWERED) / last
    }
    const over = drawnAt.findIndex(drawn => drawn > points)
    const low = over === 0 ? 0 : drawnAt[over - 1]!
    return over + (points - low) / (drawnAt[over]! - low)
  }
  // The system's own size or the cap's, whichever is smaller, as React Native draws it.
  const drawn = (size: number, cap?: number | null): number => Math.min(at(size), size * capOf(cap))
  const growth = (size: number, cap?: number | null): number => drawn(size, cap) / size
  return {
    even: false,
    growth,
    drawn,
    asking: (points, cap) => Math.max(sizeAt(points), points / capOf(cap)),
    line: (size, leading, cap) => leading * growth(size, cap),
  }
}

// The sizes a room is worked out from where it never goes under the default text size's. Android has no table
// under that size, and none of its tables draws a size smaller than it is, so only a multiplier can.
export function atLeastDefault(sizes: TextSizes): TextSizes {
  return sizes.even && sizes.growth(1) < 1 ? textSizes(1, null) : sizes
}

// What the system answers for each size, or null when it answers nothing that can be used, and the
// multiplier stands. A table that multiplies every size alike is the multiplier.
export function readDrawnSizes(): readonly number[] | null {
  let answer: readonly number[] | undefined
  try {
    answer = NativeVoltzTextSize?.drawnSizes()
  } catch {
    return null
  }
  if (!Array.isArray(answer) || answer.length !== ANSWERED) {
    return null
  }
  const grows = answer.every((drawn, i) => Number.isFinite(drawn) && drawn > (i === 0 ? 0 : answer[i - 1]!))
  const bends = answer.some((drawn, i) => Math.abs(drawn / (i + 1) - answer[0]!) > EVEN_WITHIN)
  return grows && bends ? answer : null
}

// Room for the native side's single precision.
const EVEN_WITHIN = 0.001
