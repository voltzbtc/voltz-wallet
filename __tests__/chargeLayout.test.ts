import {
  amountStart,
  chargeLayout,
  codeIn,
  codeLeast,
  LEAST_CODE_MARGIN,
  halvesGap,
  overCharge,
  paidLayout,
  stepStart,
  toldLines,
  type ChargeHalves,
  type ChargeLast,
  type ChargeLeast,
  type ChargeRoom,
  type ChargeWide,
  WIDE_MARGIN,
} from '../src/hooks/useChargeLayout'
import { confirm, line, selector } from '../src/hooks/useAmountLayout'
import { windowLayout } from '../src/hooks/useWindowLayout'
import { textSizes } from '../src/textSize'
import { font, space, textScale, touch } from '../src/theme'
import { tableAt } from './support/textSizeTables'

type Given = Record<'width' | 'height', number> & Partial<Record<'top' | 'bottom' | 'side' | 'text', number>>
const roomOf = ({ width, height, top = 24, bottom = 48, side = 0, text = 1 }: Given): ChargeRoom => ({
  page: windowLayout({ width, height }, { left: 0, right: side }, false),
  top,
  bottom,
  sizes: textSizes(text, null),
  // What useSideBySide answers for a column.
  large: Math.min(width - side, 600) / text < textScale.sideBySideFrom,
})
const at = (given: Given) => chargeLayout(roomOf(given))
const halvesAt = (given: Given, form: ChargeHalves['form'] = 'halves'): ChargeHalves => {
  const found = at(given)
  expect(found?.form).toBe(form)
  return found as ChargeHalves
}
const wideAt = (given: Given): ChargeWide => {
  const found = at(given)
  expect(found?.form).toBe('wide')
  return found as ChargeWide
}

// The least an invoice draws with, in capitals, so the hardest case for the white round it.
const MODULES = 53

describe('which form stands', () => {
  test.each([
    ['a counter’s terminal', { width: 360, height: 720 }],
    ['a phone standing up', { width: 390, height: 844, top: 47, bottom: 34 }],
    ['a phone standing up on Android', { width: 411, height: 914 }],
    ['the tallest iPhone here', { width: 402, height: 874, top: 59, bottom: 34 }],
    ['a tablet', { width: 834, height: 1194, bottom: 20 }],
    ['one point narrower than two columns', { width: 839, height: 560, top: 0, bottom: 0 }],
    ['one point lower than them', { width: 840, height: 559, top: 0, bottom: 0 }],
    ['a tablet lying down at the least text size past them', { width: 1194, height: 834, bottom: 20, text: 1.37 }],
    ['the shortest column that holds', { width: 360, height: 524 + 72 }],
    ['a phone at twice the text size', { width: 411, height: 914, text: 2 }],
    ['a terminal at twice the text size', { width: 360, height: 720, text: 2 }],
    ['the largest text of an iPhone', { width: 375, height: 667, top: 20, bottom: 0, text: 3.571 }],
  ] satisfies [string, Given][])('%s keeps the screen’s own', (_, given) => {
    expect(at(given)).toBeNull()
  })

  test.each([
    ['a phone lying down', { width: 891, height: 411 }],
    ['the same at twice the text size', { width: 891, height: 411, text: 2 }],
    ['a terminal lying down', { width: 720, height: 360 }],
    ['its bar at the side', { width: 800, height: 360, bottom: 0, side: 48 }],
    ['a closed foldable lying down', { width: 678, height: 466, top: 0, bottom: 34, side: 84 }],
    ['the narrowest pair', { width: 432, height: 480 }],
  ] satisfies [string, Given][])('%s stands in two halves', (_, given) => {
    expect(at(given)?.form).toBe('halves')
  })

  test.each([
    ['one point short of the column', { width: 360, height: 523 + 72 }],
    ['one point short of a pair', { width: 431, height: 480 }],
    ['a small window', { width: 320, height: 480 }],
    ['the same at twice the text size', { width: 320, height: 480, text: 2 }],
  ] satisfies [string, Given][])('%s holds the figure over a scroll', (_, given) => {
    expect(at(given)?.form).toBe('least')
  })

  test.each([
    ['half a phone of 360 by 780', { width: 360, height: 385, bottom: 0 }],
    ['half one of 360 by 640', { width: 360, height: 315, bottom: 0 }],
    ['the lower half of one of 360 by 800', { width: 360, height: 395, top: 0 }],
    ['one point short of the figure over a scroll', { width: 360, height: 363 + 72 }],
    ['the least height', { width: 360, height: 264 + 72 }],
    ['the least width', { width: 344, height: 385, bottom: 0 }],
    ['a phone lying down beside another app', { width: 422, height: 360, bottom: 24 }],
    ['a window too low for the halves of a phone lying down', { width: 800, height: 347 }],
    ['the same at twice the text size', { width: 800, height: 360, text: 2 }],
  ] satisfies [string, Given][])('%s stands in two narrow halves', (_, given) => {
    expect(at(given)?.form).toBe('narrow')
  })

  test.each([
    ['one point lower than the narrow halves', { width: 360, height: 263 + 72 }],
    ['one point narrower than them', { width: 343, height: 385, bottom: 0 }],
    ['a split screen lying down', { width: 480, height: 320 }],
    ['a strip', { width: 320, height: 300 }],
    ['the least window Android gives', { width: 220, height: 220 }],
  ] satisfies [string, Given][])('%s holds the figure and its line, and scrolls the rest', (_, given) => {
    expect(at(given)?.form).toBe('last')
  })
})

describe('two columns', () => {
  // The windows and the measures they were drawn with. The air is over the figure and its line, which take 76
  // of the height the keys leave.
  test.each([
    ['an open iPhone lying down', { width: 951, height: 669, top: 0, bottom: 34, side: 84 }, 435, 543, 139, 347],
    ['a tablet of 1024', { width: 1024, height: 768, bottom: 20 }, 500, 600, 196, 412],
    ['one of 1194', { width: 1194, height: 834, bottom: 20 }, 500, 600, 196, 412],
    ['one of 1280', { width: 1280, height: 800, bottom: 24 }, 500, 600, 196, 412],
    ['one of 1366', { width: 1366, height: 1024, bottom: 20 }, 500, 600, 196, 412],
    ['an open foldable', { width: 841, height: 673, bottom: 24 }, 409, 533, 129, 321],
    ['the same with its bars out of the window', { width: 841, height: 589, top: 0, bottom: 0 }, 409, 497, 93, 321],
  ] satisfies [string, Given, number, number, number, number][])(
    '%s has the columns and the code it was drawn with',
    (_, given, end, height, figureArea, code) => {
      const wide = wideAt(given)
      expect(wide).toMatchObject({
        height,
        start: 360,
        end: { width: end, height, start: 360 },
        paper: end,
        under: given.bottom,
        figure: 48,
        keyHeight: 56,
        switchScrolls: false,
      })
      expect(2 * wide.air + 76).toBe(figureArea)
      // Under the figure's area, 16, the switch, 16, the keys, 24 and Charge.
      expect(wide.height - wide.air - wide.figure - wide.said).toBe(388)
      expect(wide.plate - 2 * WIDE_MARGIN).toBe(code)
      expect(WIDE_MARGIN).toBeGreaterThanOrEqual((4 * code) / MODULES)
      const { usable } = roomOf(given).page
      expect(wide.before).toBe((usable - 360 - 24 - end) / 2)
    },
  )

  test('an inset at a side moves the widths and never the form', () => {
    const least = { width: 840, height: 560, top: 0, bottom: 0 }
    expect(wideAt(least).end.width).toBe(408)
    expect(wideAt({ ...least, side: 84 }).end.width).toBe(324)
  })

  // Between the bars.
  test.each([
    [572, 56, false, 48],
    [571, 55.75, false, 48],
    [524, 44, false, 48],
    [523, 44, true, 48],
  ])('at %i the keys are %d, and the switch scrolls: %s', (between, keyHeight, switchScrolls, figure) => {
    const wide = wideAt({ width: 1024, height: between + 72 })
    expect(wide).toMatchObject({ keyHeight, switchScrolls, figure, air: 0, said: 44 })
  })

  test('the figure gives what a scroll of 44 needs, and past its 48 the window stands in halves', () => {
    const low = { width: 840, height: 560, text: 1.36 }
    const { height, figure, switchScrolls } = wideAt(low)
    expect(switchScrolls).toBe(true)
    expect(figure).toBeGreaterThanOrEqual(font.leading.display)
    expect(figure).toBeLessThan(font.leading.display * 1.36)
    expect(height - figure - space.lg - 200 - space.xl - confirm(textSizes(1.36, null))).toBeCloseTo(touch.min)
    expect(at({ width: 840, height: 560, top: 60, bottom: 48 })?.form).toBe('halves')
  })

  test('the figure has one place in every step, whatever is said and pressed there', () => {
    const wide = wideAt({ width: 951, height: 669, top: 0, bottom: 34, side: 84 })
    for (const [words, buttons] of [[0, 1], [24, 3], [400, 2]] as const) {
      expect(stepStart(wide, words, buttons)).toEqual({ air: 31.5, figure: 48, headerHeld: false, joined: false })
    }
  })
})

describe('two halves', () => {
  test('at 891 by 411 each part has the measure it was drawn with', () => {
    const half = halvesAt({ width: 891, height: 411 })
    expect(half).toMatchObject({
      height: 327,
      before: 195.5,
      start: 238,
      keys: 238,
      keyHeight: 56,
      header: 44,
      stacked: false,
      end: { width: 327, height: 327, start: 238 },
      paper: 327,
    })
    // The figure stands in the middle of what is left, lower on the amount than after it.
    expect(amountStart(half)).toEqual({ air: 77.5, figure: 48, headerHeld: true, joined: false })
    expect(stepStart(half, 112, 1)).toEqual({ air: 13.5, figure: 48, headerHeld: true, joined: false })
    expect(stepStart(half, 24, 3)).toEqual({ air: 13.5, figure: 48, headerHeld: true, joined: false })
  })

  test('a row of keys has what the height leaves, and 44 at the least', () => {
    expect(halvesAt({ width: 800, height: 360, bottom: 24 }).keyHeight).toBe(53)
    expect(halvesAt({ width: 720, height: 360 }).keyHeight).toBe(47)
    expect(halvesAt({ width: 720, height: 348 }).keyHeight).toBe(44)
    expect(at({ width: 720, height: 347 })?.form).toBe('narrow')
  })

  test.each([
    [{ width: 891, height: 411 }, 279, 24],
    [{ width: 800, height: 360, bottom: 0, side: 48 }, 276, 24],
    [{ width: 800, height: 360, bottom: 24 }, 252, 24],
    [{ width: 720, height: 360 }, 228, 24],
    [{ width: 678, height: 466, top: 0, bottom: 34, side: 84 }, 213, 24],
    [{ width: 678, height: 466, top: 84, bottom: 34 }, 255, 24],
    [{ width: 640, height: 360, bottom: 0, side: 48 }, 212, 24],
    [{ width: 480, height: 411 }, 180, 16],
    [{ width: 432, height: 411 }, 180, 16],
  ])('in %j the code is %i with %i of white round it', (given, size, margin) => {
    const { end } = halvesAt(given)
    expect(codeIn(Math.min(end.width, end.height), MODULES)).toEqual({ size, margin })
  })

  test('a code of more modules keeps its white', () => {
    expect(codeIn(327, 57)).toEqual({ size: 279, margin: 24 })
    expect(codeIn(327, 101)).toEqual({ size: 303, margin: 12 })
  })

  test('where a code needs more than the room, the start half gives it, and a receipt takes nothing', () => {
    const half = halvesAt({ width: 432, height: 411 })
    expect(half.start).toBe(200)
    expect(half.end).toEqual({ width: 212, height: 327, start: 148 })
    expect(half.paper).toBe(160)
  })

  test('no filled box touches the top of a window with no bar there', () => {
    expect(halvesAt({ width: 678, height: 466, top: 0, bottom: 34, side: 84 })).toMatchObject({
      height: 420,
      end: { height: 408 },
    })
  })

  test('the controls before the last join the words first, then the header, then the figure shrinks', () => {
    // Print and Send leave the words nothing between bars of 24 and 48.
    const low = halvesAt({ width: 800, height: 360 })
    expect(stepStart(low, 24, 3)).toEqual({ air: 0, figure: 48, headerHeld: true, joined: true })
    expect(stepStart(low, 24, 1).joined).toBe(false)
    const doubled = halvesAt({ width: 800, height: 360, bottom: 24, text: 2 })
    expect(stepStart(doubled, 44, 3)).toEqual({ air: 0, figure: 96, headerHeld: false, joined: true })
    // Short by a few points of a place of 44 even so, which the figure gives and never past its 48.
    const least = halvesAt({ width: 700, height: 420, text: 3.4 })
    const { figure, headerHeld } = stepStart(least, 400, 2)
    expect(headerHeld).toBe(false)
    expect(figure).toBeGreaterThanOrEqual(font.leading.display)
  })
})

describe('two narrow halves', () => {
  // Between the bars 361 and 291, as half a phone of 360 by 780 and of 360 by 640 leaves them.
  test('at 360 by 385 each part has the measure it was drawn with', () => {
    const half = halvesAt({ width: 360, height: 385, bottom: 0 }, 'narrow')
    expect(half).toMatchObject({
      height: 353,
      before: 16,
      start: 156,
      keys: 156,
      keyHeight: 56,
      header: 88,
      stacked: true,
      end: { width: 212, height: 353, start: 100 },
    })
    expect([halvesGap(half), overCharge(half)]).toEqual([16, 8])
    expect(amountStart(half)).toEqual({ air: 68.5, figure: 48, headerHeld: true, joined: false })
    expect(codeIn(half.end.width, MODULES)).toEqual({ size: 180, margin: 16 })
  })

  test('at 360 by 315 a row of keys has 47.75, and at the least height 40', () => {
    expect(halvesAt({ width: 360, height: 315, bottom: 0 }, 'narrow').keyHeight).toBe(47.75)
    expect(halvesAt({ width: 360, height: 264 + 72 }, 'narrow').keyHeight).toBe(40)
  })

  test('the figure stands in the middle, and higher only by what three lines of a refusal need', () => {
    const under = (given: Given) => {
      const half = halvesAt(given, 'narrow')
      const start = amountStart(half)
      return { ...start, lines: toldLines(half, start) }
    }
    expect(under({ width: 360, height: 385, bottom: 0 })).toMatchObject({ air: 68.5, lines: 4 })
    expect(under({ width: 360, height: 315, bottom: 0 })).toMatchObject({ air: 27, lines: 3 })
    expect(under({ width: 360, height: 264 + 72 })).toMatchObject({ air: 0, lines: 3, headerHeld: true })
    // Larger, the header gives them the height, and last the figure.
    expect(under({ width: 360, height: 265 + 72, text: 1.3 })).toMatchObject({ figure: 48 * 1.3, headerHeld: false })
    const doubled = under({ width: 360, height: 279 + 72, text: 2 })
    expect(doubled).toMatchObject({ headerHeld: false, lines: 3 })
    expect(doubled.figure).toBeLessThan(96)
    expect(doubled.figure).toBeGreaterThan(font.leading.display)
  })

  test('after the amount the figure has one point, over a code with one button or two', () => {
    const half = halvesAt({ width: 360, height: 385, bottom: 0 }, 'narrow')
    expect(stepStart(half, 84, 1)).toEqual({ air: 34.5, figure: 48, headerHeld: true, joined: false })
    expect(stepStart(half, 84, 2)).toEqual({ air: 34.5, figure: 48, headerHeld: true, joined: false })
    // At the lowest one of two buttons scrolls, and the last is over the bottom edge.
    const low = halvesAt({ width: 360, height: 264 + 72 }, 'narrow')
    expect(stepStart(low, 84, 1)).toEqual({ air: 0, figure: 48, headerHeld: true, joined: false })
    expect(stepStart(low, 84, 2)).toEqual({ air: 0, figure: 48, headerHeld: true, joined: true })
  })
})

describe('the least', () => {
  test('at 320 by 480 the figure is whole over a scroll of 44', () => {
    const { sizes, ...least } = at({ width: 320, height: 480 }) as ChargeLeast
    expect({ ...least, text: sizes.growth(font.size.sm) }).toEqual({
      form: 'least',
      text: 1,
      height: 400,
      header: 44,
      figure: 48,
      air: 0,
      headerHeld: true,
      under: 56,
    })
  })

  test('at twice the text size its header scrolls and its figure gives what a scroll of 44 needs', () => {
    const least = at({ width: 320, height: 480, text: 2 }) as ChargeLeast
    expect(least).toMatchObject({ form: 'least', headerHeld: false, air: 0 })
    expect(least.figure).toBeCloseTo(77.6)
  })

  test('with height to spare the figure stands in the middle of it', () => {
    expect((at({ width: 360, height: 590 }) as ChargeLeast).air).toBe(37)
  })
})

describe('the last', () => {
  test('at 320 by 315 the figure and its line are over a scroll that has the rest', () => {
    expect(at({ width: 320, height: 315, bottom: 0 })).toEqual({ form: 'last', figure: 48, line: 20, margin: 24, under: 0 })
  })

  test('the figure grows with the text while what scrolls keeps 44, then the line gives way', () => {
    const doubled = (height: number) => at({ width: 320, height, top: 0, bottom: 0, text: 2 }) as ChargeLast
    expect(doubled(300)).toMatchObject({ figure: 96, line: 40 })
    expect(doubled(220)).toMatchObject({ figure: 96, line: 40 })
    const low = (bars: number) => at({ width: 320, height: 220, top: bars, bottom: 0, text: 2 }) as ChargeLast
    expect(low(60)).toMatchObject({ figure: 72, line: 40 })
    expect(low(90)).toMatchObject({ figure: 48, line: 34 })
  })

  test('three keys keep 44 across in the narrowest window, its bar at the side included', () => {
    for (const [side, margin] of [[0, 24], [24, 24], [48, 12]] as const) {
      const last = at({ width: 220, height: 220, side }) as ChargeLast
      expect(last.margin).toBe(margin)
      expect((220 - side - 2 * last.margin - 2 * space.sm) / 3).toBeGreaterThanOrEqual(touch.min)
    }
  })
})

describe('Paid in a low window', () => {
  const paidAt = (given: Given) => paidLayout(roomOf(given), at(given))

  test.each([
    ['two halves', { width: 891, height: 411 }],
    ['two columns', { width: 951, height: 669, top: 0, bottom: 34, side: 84 }],
    ['a terminal', { width: 360, height: 720 }],
    ['the same at twice the text size', { width: 360, height: 720, text: 2 }],
    ['the shortest column that holds', { width: 360, height: 524 + 72 }],
    ['the largest text of an iPhone', { width: 375, height: 667, top: 20, bottom: 0, text: 3.571 }],
  ] satisfies [string, Given][])('%s keeps the Paid it has', (_, given) => {
    expect(paidAt(given)).toBeNull()
  })

  test('all of it is in sight from 356 between the bars, with the header over it', () => {
    const whole = { figure: 48, word: 40, whole: true, nextHeld: true, margin: 24, under: 0 }
    expect(paidAt({ width: 360, height: 356, top: 0, bottom: 0 })).toEqual(whole)
    expect(paidAt({ width: 412, height: 452, bottom: 0 })).toEqual(whole)
    expect(paidAt({ width: 360, height: 355, top: 0, bottom: 0 })).toEqual({ ...whole, whole: false })
  })

  test('New charge is held while 44 is left over it, and scrolls under that', () => {
    const next = (height: number) => paidAt({ width: 320, height, top: 0, bottom: 0 })
    expect(next(4 + 48 + 40 + 44 + 68)).toMatchObject({ figure: 48, word: 40, nextHeld: true })
    expect(paidAt({ width: 320, height: 227, bottom: 0 })).toMatchObject({ figure: 48, word: 40, nextHeld: false })
  })

  test('the word grows before the figure, which waits for what is told of the paper', () => {
    const doubled = (height: number) => paidAt({ width: 320, height, top: 0, bottom: 0, text: 2 })!
    const word = 24 * 2 * 1.2
    expect(doubled(300).word).toBeCloseTo(word)
    expect(doubled(300).figure).toBe(48)
    const figure = 72
    const told = 8 + 32 + 4 * 40
    expect(doubled(4 + figure + word + told + 8 + (28 + 32 * 1.2) + 8)).toMatchObject({ whole: false, nextHeld: true })
    expect(doubled(4 + figure + word + told + 8 + (28 + 32 * 1.2) + 8).figure).toBeCloseTo(figure)
  })

  test('the column gives it way only where the word takes three lines over the figure', () => {
    const narrow = { width: 249, top: 0, bottom: 0, text: 2 }
    expect(at({ ...narrow, height: 560 })).toBeNull()
    expect(paidAt({ ...narrow, height: 560 })).toMatchObject({ figure: 96, word: 24 * 2 * 1.2, nextHeld: true })
    expect(paidAt({ ...narrow, height: 610 })).toBeNull()
    expect(paidAt({ ...narrow, width: 250, height: 560 })).toBeNull()
  })
})

// The space the two halves keep at their sides and between them, over Charge, under it, and over the keys.
const SPACES = {
  halves: { gap: space.xl, charge: space.md, under: space.md, keys: 0, row: touch.min },
  narrow: { gap: space.lg, charge: space.sm, under: space.sm, keys: space.sm, row: 40 },
}

// Every window from 320 by 300 to 1000 by 700, with the bars a phone draws and its text from 1 to 3.5.
test('in every window a form keeps its keys, its figure, its code and its last button', () => {
  const bars = [
    { top: 24, bottom: 48 },
    { top: 24, bottom: 24 },
    { top: 24, bottom: 0, side: 48 },
    { top: 0, bottom: 34, side: 84 },
    { top: 59, bottom: 34 },
    { top: 0, bottom: 0 },
  ]
  const counts = { own: 0, wide: 0, halves: 0, least: 0, narrow: 0, last: 0 }
  for (const bar of bars) {
    for (const text of [1, 1.15, 1.3, 1.6, 2, 3.5]) {
      for (let width = 320; width <= 1000; width += 17) {
        for (let height = 300; height <= 700; height += 7) {
          const given = { width, height, text, ...bar }
          const found = at(given)
          counts[found?.form ?? 'own'] += 1
          if (found === null) {
            continue
          }
          const { page: { usable }, sizes } = roomOf(given)
          const between = height - bar.top - bar.bottom
          const button = confirm(sizes)
          if (found.form === 'wide') {
            const { height: tall, air, figure, said, keyHeight, switchScrolls, plate, end } = found
            const block = (switchScrolls ? 0 : selector(sizes) + space.lg) + 4 * keyHeight + 3 * space.sm + space.xl + button
            const typing = tall - air - figure - space.lg - block
            const paid = tall - air - figure - space.md - 3 * button - 2 * space.md
            const code = plate - 2 * WIDE_MARGIN
            const broken = {
              under: width < 840 || height < 560,
              wide: found.before + 360 + space.xl + end.width > usable - space.xl + 1e-6 || found.before < space.xl,
              tall: tall > between - touch.min - 2 * space.xl + 1e-6 || tall > 600,
              keys: keyHeight < touch.min,
              figure: figure < font.leading.display,
              line: typing < Math.min(touch.min, space.sm + line(sizes)) - 1e-6 || (switchScrolls && typing < touch.min - 1e-6),
              said: said < space.sm + line(sizes) + space.lg,
              paid: paid < touch.min,
              code: code < 180 || plate > Math.min(end.width, tall) - 2 * space.md || WIDE_MARGIN < (4 * code) / MODULES,
            }
            if (Object.values(broken).some(Boolean)) {
              throw new Error(`wide ${JSON.stringify({ given, found, broken })}`)
            }
            continue
          }
          if (found.form === 'least') {
            const held = (found.headerHeld ? touch.min : 0) + found.air + found.figure
            const scroll = between - held - space.xs - 200 - space.sm - button - space.sm
            if (scroll < touch.min - 1e-6 || found.figure < font.leading.display) {
              throw new Error(`least ${JSON.stringify({ given, found, scroll })}`)
            }
            // The code is whole over its last button, whatever else gives way to it.
            for (const buttons of [1, 2]) {
              const half = codeLeast(found, buttons)
              const others = half.joined ? 0 : (buttons - 1) * (button + space.sm)
              const place =
                between - space.sm - (half.headerHeld ? found.header : 0) - half.figure - space.md - others - button
              if (
                place < space.sm + 180 + 2 * LEAST_CODE_MARGIN - 1e-6 ||
                LEAST_CODE_MARGIN < (4 * 180) / MODULES ||
                half.figure < font.leading.display
              ) {
                throw new Error(`least code ${JSON.stringify({ given, found, buttons, half, place })}`)
              }
            }
            continue
          }
          if (found.form === 'last') {
            const scroll = between - space.xs - found.figure - found.line
            if (found.figure < font.leading.display || scroll < touch.min - 1e-6) {
              throw new Error(`last ${JSON.stringify({ given, found, scroll })}`)
            }
            continue
          }
          const { end, before, start, keys, keyHeight, height: tall } = found
          const { gap: apart, ...over } = SPACES[found.form]
          // What is pressed of a row keeps 44, out of the space between two.
          const rows = 4 * Math.max(touch.min, keyHeight) + 3 * (space.sm - Math.max(0, touch.min - keyHeight))
          const counted = found.form === 'narrow' ? [1, 2] : [1, 2, 3]
          const code = codeIn(Math.min(end.width, end.height), MODULES)
          const wrong = {
            // Both halves inside the gutters, and the filled one off the top of the glass.
            wide: before < apart || end.start < 84 || before + end.start + apart + end.width > usable - apart + 1e-6,
            keysWide: before + start + apart + keys > usable - apart + 1e-6 || (keys - 2 * space.sm) / 3 < touch.min,
            tall: tall > between || bar.top + between - over.under - end.height < space.md - 1e-6,
            keysTall: over.keys + rows + over.charge + button > tall + 1e-6 || keyHeight < over.row,
            code: code.size < 180 || code.margin < (4 * code.size) / MODULES,
          }
          const steps = [
            [amountStart(found), space.xs + line(sizes), 1, selector(sizes), space.sm] as const,
            ...counted.flatMap(count =>
              [0, space.xs + line(sizes), 400].map(
                words => [stepStart(found, words, count), words, count, button, space.md] as const,
              ),
            ),
          ]
          const starts = steps.map(([half, words, count, control, gap]) => {
            const held = half.joined ? 1 : count
            const place =
              tall - (half.headerHeld ? found.header : 0) - half.air - half.figure - gap -
              held * control - (held - 1) * space.sm
            return half.figure < font.leading.display || (place < touch.min - 1e-6 && place < words - 1e-6)
          })
          const points = new Set(steps.slice(1).filter(([half]) => half.headerHeld).map(([half]) => half.air))
          if (Object.values(wrong).some(Boolean) || starts.some(Boolean) || points.size > 1) {
            throw new Error(`halves ${JSON.stringify({ given, found, wrong, starts, points: [...points] })}`)
          }
        }
      }
    }
  }
  expect(Object.values(counts).reduce((sum, count) => sum + count)).toBe(6 * 6 * 41 * 58)
  expect(Math.min(...Object.values(counts))).toBeGreaterThan(1000)
})

// Half a phone's screen and less, from the least window Android gives, where the screen's own column never holds.
test('in every low window the figure has its box in sight wherever Charge is', () => {
  const texts = ([1, 1.15, 1.3, 1.5, 1.8, 2] as const).flatMap(text => [
    textSizes(text, null),
    ...(text === 1 ? [] : [textSizes(text, tableAt(text))]),
  ])
  const counts: Record<string, number> = {}
  for (const [top, bottom, side] of [[0, 0, 0], [24, 0, 0], [24, 48, 0], [0, 48, 0], [59, 34, 0], [59, 48, 0], [24, 0, 48]] as const) {
    for (const sizes of texts) {
      for (let width = 220; width <= 640; width += 7) {
        for (let height = 220; height <= 420; height += 5) {
          const given = { ...roomOf({ width, height, top, bottom, side }), sizes }
          const { usable } = given.page
          const found = chargeLayout({ ...given, large: usable / sizes.growth(font.size.base) < textScale.sideBySideFrom })
          const where = JSON.stringify({ width, height, top, bottom, side, text: sizes.growth(1), found })
          if (found === null || found.form === 'wide') {
            throw new Error(`no form ${where}`)
          }
          counts[found.form] = (counts[found.form] ?? 0) + 1
          const between = height - top - bottom
          const button = confirm(sizes)
          // What is over the figure, its box, and what it leaves: Charge over the bottom edge where it is held, and a
          // touch target of the scroll where Charge is in it.
          let [over, figure, under] = [0, 0, 0]
          if (found.form === 'last') {
            over = space.xs
            figure = found.figure
            // Bars of 107 in the least window leave 41, with the line at its default size.
            under = found.line + (between < 116 ? 41 : touch.min)
          } else if (found.form === 'least') {
            over = (found.headerHeld ? found.header : 0) + found.air
            figure = found.figure
            under = touch.min + space.xs + 200 + space.sm + button + space.sm
          } else {
            const half = amountStart(found)
            over = (half.headerHeld ? found.header : 0) + half.air
            figure = half.figure
            const { keys, charge } = SPACES[found.form]
            const rows = found.form === 'narrow' ? 188 : 200
            under = space.sm + selector(sizes)
            // Its keys stand beside it, over Charge.
            if (keys + rows + charge + button > found.height + 1e-6) {
              throw new Error(`keys ${where}`)
            }
          }
          if (figure < font.leading.display || over + figure + under > between + 1e-6) {
            throw new Error(`figure ${where}`)
          }
          const across = found.form === 'halves' || found.form === 'narrow' ? found.keys : usable - 2 * (found.form === 'last' ? found.margin : space.xl)
          if (found.form !== 'least' && (across - 2 * space.sm) / 3 < touch.min - 1e-6) {
            throw new Error(`across ${where}`)
          }
        }
      }
    }
  }
  expect(Object.keys(counts).sort()).toEqual(['halves', 'last', 'least', 'narrow'])
  expect(Math.min(...Object.values(counts))).toBeGreaterThan(1000)
})

// The lines of the longest word for Paid, measured at 24 with the system's bold: two words side by side are 101.
const wordLines = (width: number, growth: number): number => (width < 101 * growth ? 3 : width < 156 * growth ? 2 : 1)

test('Paid opens with its word and its figure whole in every window', () => {
  const texts = ([1, 1.15, 1.3, 1.5, 1.8, 2] as const).flatMap(text => [
    textSizes(text, null),
    ...(text === 1 ? [] : [textSizes(text, tableAt(text))]),
  ])
  const counts = { low: 0, own: 0, taken: 0 }
  for (const [top, bottom, side] of [[0, 0, 0], [24, 0, 0], [24, 48, 0], [0, 48, 0], [59, 34, 0], [59, 48, 0], [24, 0, 48]] as const) {
    for (const sizes of texts) {
      for (let width = 220; width <= 900; width += 15) {
        for (let height = 220; height <= 900; height += 7) {
          const { page } = roomOf({ width, height, top, bottom, side })
          const large = Math.min(page.usable, 600) / sizes.growth(font.size.base) < textScale.sideBySideFrom
          const room = { page, top, bottom, sizes, large }
          const form = chargeLayout(room)
          const paid = paidLayout(room, form)
          const between = height - top - bottom
          const word = sizes.drawn(font.size.xxl) * 1.2
          const where = JSON.stringify({ width, height, top, bottom, side, text: sizes.growth(1), form: form?.form, paid })
          if (paid !== null) {
            counts.low += 1
            counts.taken += Number(form === null)
            const next = paid.nextHeld ? space.sm + confirm(sizes) + space.sm : 0
            const left = between - space.xs - paid.figure - paid.word - next
            if (paid.figure < font.leading.display || paid.word < 40 || left < (between < 136 ? 21 : touch.min) - 1e-6) {
              throw new Error(`low ${where}`)
            }
          } else if (form === null) {
            // The screen's own: a scroll between the header and its footer, at its top at the largest text sizes, and
            // else no lower than the word.
            counts.own += 1
            const header = Math.max(touch.min, line(sizes)) + (large ? sizes.drawn(font.size.lg) * 1.2 : 0)
            const footer = 2 * space.xl + (large ? 1 : 3) * confirm(sizes) + (large ? 0 : 2 * space.md)
            const over = large ? space.xl + 96 + space.sm : space.sm
            const lines = wordLines(Math.min(page.usable - 2 * space.xl, 500), sizes.growth(font.size.xxl))
            const figure = sizes.line(font.size.display, font.leading.display)
            if (over + lines * word + space.sm + figure > between - header - footer + 1e-6) {
              throw new Error(`own ${where}`)
            }
          }
        }
      }
    }
  }
  expect(Math.min(...Object.values(counts))).toBeGreaterThan(100)
})
