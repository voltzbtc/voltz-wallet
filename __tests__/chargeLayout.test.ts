import {
  amountStart,
  chargeLayout,
  codeIn,
  codeLeast,
  stepStart,
  type ChargeHalves,
  type ChargeLeast,
  type ChargeRoom,
} from '../src/hooks/useChargeLayout'
import { confirm, line, selector } from '../src/hooks/useAmountLayout'
import { font, space, textScale, touch } from '../src/theme'

type Given = Record<'width' | 'height', number> & Partial<Record<'top' | 'bottom' | 'side' | 'text', number>>
const roomOf = ({ width, height, top = 24, bottom = 48, side = 0, text = 1 }: Given): ChargeRoom => ({
  height,
  top,
  bottom,
  usable: width - side,
  fontScale: text,
  // What useSideBySide answers for a column.
  large: Math.min(width - side, 600) / text < textScale.sideBySideFrom,
})
const at = (given: Given) => chargeLayout(roomOf(given))
const halvesAt = (given: Given): ChargeHalves => {
  const found = at(given)
  expect(found?.form).toBe('halves')
  return found as ChargeHalves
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
    ['a tablet lying down', { width: 1194, height: 834, bottom: 20 }],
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
    ['too low for keys over Charge, at twice the text size', { width: 800, height: 360, text: 2 }],
    ['a split screen lying down', { width: 480, height: 320 }],
    ['a strip', { width: 320, height: 300 }],
  ] satisfies [string, Given][])('%s has room for no other, and keeps the screen’s own', (_, given) => {
    expect(at(given)).toBeNull()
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
    expect(at({ width: 720, height: 347 })).toBeNull()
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

describe('the least', () => {
  test('at 320 by 480 the figure is whole over a scroll of 44', () => {
    expect(at({ width: 320, height: 480 })).toEqual({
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
  const counts = { own: 0, halves: 0, least: 0 }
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
          const { usable } = roomOf(given)
          const between = height - bar.top - bar.bottom
          const button = confirm(text)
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
              if (place < space.sm + 180 + 2 * space.md - 1e-6 || half.figure < font.leading.display) {
                throw new Error(`least code ${JSON.stringify({ given, found, buttons, half, place })}`)
              }
            }
            continue
          }
          const { end, before, start, keys, keyHeight, height: tall } = found
          const code = codeIn(Math.min(end.width, end.height), MODULES)
          const wrong = {
            // Both halves inside the gutters, and the filled one off the top of the glass.
            wide: before + end.start + space.xl + end.width > usable - space.xl + 1e-6,
            keysWide: before + start + space.xl + keys > usable - space.xl + 1e-6 || (keys - 2 * space.sm) / 3 < touch.min,
            tall: tall > between || bar.top + between - space.md - end.height < space.md - 1e-6,
            keysTall: 4 * keyHeight + 3 * space.sm + space.md + button > tall + 1e-6 || keyHeight < touch.min,
            code: code.size < 180 || code.margin < (4 * code.size) / MODULES,
          }
          const steps = [
            [amountStart(found), space.xs + line(text), 1, selector(text), space.sm] as const,
            ...[1, 2, 3].flatMap(count =>
              [0, space.xs + line(text), 400].map(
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
  expect(counts.own + counts.halves + counts.least).toBe(6 * 6 * 41 * 58)
  expect(Math.min(...Object.values(counts))).toBeGreaterThan(1000)
})
