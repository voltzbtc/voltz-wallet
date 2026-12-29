import { AMOUNT_KEYPAD, keypadHeight } from '../src/components/AmountKeypad'
import { sheetFrame, sheetRoom } from '../src/components/Sheet'
import { amountLayout, availablePads, largeShares, narrowHalf, type AmountLines } from '../src/hooks/useAmountLayout'
import { textSizes } from '../src/textSize'
import { layout, space, textScale } from '../src/theme'

// Which form the amount sheet takes in a window. amountSheetSmall.test.tsx adds up what each one draws.

type Window = Record<'width' | 'height' | 'top' | 'bottom', number> & Partial<Record<'side' | 'text', number>>

// Send to a lightning address that takes a note, the most a sheet ever says.
const FULL: AmountLines = { units: true, kinds: false, limits: true, available: true, useAll: true, note: true }
const NONE: AmountLines = { units: false, kinds: false, limits: false, available: false, useAll: false, note: false }

function layoutOf({ width, height, top, bottom, side = 0, text = 1 }: Window, lines = FULL) {
  const usable = width - side
  const large = Math.min(usable, layout.column) / text < textScale.sideBySideFrom
  return amountLayout({ height, top, bottom, usable, sizes: textSizes(text, null), large, lines })
}
const formOf = (window: Window, lines = FULL) => layoutOf(window, lines)?.form ?? 'own'

test.each<[string, Window, string]>([
  ['a phone', { width: 390, height: 844, top: 47, bottom: 34 }, 'own'],
  ['an Android phone', { width: 411, height: 914, top: 24, bottom: 48 }, 'own'],
  ['another phone', { width: 402, height: 874, top: 59, bottom: 34 }, 'own'],
  ['a tablet', { width: 834, height: 1194, top: 24, bottom: 20 }, 'own'],
  ['an open Duo', { width: 669, height: 951, top: 82, bottom: 34 }, 'own'],
  ['an Android phone 720 high', { width: 360, height: 720, top: 24, bottom: 48 }, 'close'],
  ['an iPhone SE', { width: 375, height: 667, top: 20, bottom: 0 }, 'close'],
  ['a closed Duo', { width: 466, height: 678, top: 0, bottom: 34, side: 84 }, 'close'],
  ['a tablet lying down', { width: 1280, height: 800, top: 24, bottom: 56 }, 'close'],
  ['an Android phone lying down', { width: 891, height: 411, top: 24, bottom: 48 }, 'halves'],
  ['a small one with its bar at the side', { width: 640, height: 360, top: 24, bottom: 0, side: 48 }, 'halves'],
  ['a closed Duo lying down', { width: 678, height: 466, top: 0, bottom: 34, side: 84 }, 'halves'],
  ['a small Android phone', { width: 360, height: 640, top: 24, bottom: 48 }, 'least'],
  ['half a window', { width: 320, height: 480, top: 24, bottom: 48 }, 'least'],
  ['half a window, text at 200%', { width: 320, height: 480, top: 24, bottom: 48, text: 2 }, 'least'],
  ['half a phone', { width: 360, height: 385, top: 24, bottom: 0 }, 'narrow'],
  ['the lower half of one, its bar at the bottom', { width: 360, height: 395, top: 0, bottom: 48 }, 'narrow'],
  ['half a phone, text at 200%', { width: 360, height: 385, top: 24, bottom: 0, text: 2 }, 'narrow'],
  ['a small phone lying down, its bar at the bottom', { width: 640, height: 360, top: 24, bottom: 48 }, 'narrow'],
])('%s', (_name, window, form) => {
  expect(formOf(window)).toBe(form)
})

test('each form gives way to the next at the height it stops fitting, and never before', () => {
  const at = (width: number, height: number) => formOf({ width, height, top: 24, bottom: 34 })
  // 654 is all of the sheet's own form, 568 the close one and 388 the least, over 24 and 34 of insets.
  expect([840, 839].map(height => at(390, height))).toEqual(['own', 'close'])
  expect([694, 693].map(height => at(390, height))).toEqual(['close', 'least'])
  expect([446, 445].map(height => at(390, height))).toEqual(['least', 'narrow'])
  expect([694, 693].map(height => at(432, height))).toEqual(['close', 'halves'])
  expect([358, 357].map(height => at(432, height))).toEqual(['halves', 'narrow'])
  // 280 is the least the narrow halves stand in, and 344 the width three keys and the figure do.
  expect([338, 337].map(height => at(432, height))).toEqual(['narrow', 'own'])
  expect([344, 343].map(width => at(width, 400))).toEqual(['narrow', 'own'])
  // Under 432 there is no room for two halves.
  expect([432, 431].map(width => at(width, 600))).toEqual(['halves', 'least'])
})

test('a phone and a tablet keep the own form whatever the sheet may say', () => {
  const windows: Window[] = [
    { width: 390, height: 844, top: 47, bottom: 34 },
    { width: 411, height: 914, top: 24, bottom: 48 },
    { width: 402, height: 874, top: 59, bottom: 34 },
    { width: 834, height: 1194, top: 24, bottom: 20 },
  ]
  const names = ['units', 'limits', 'available', 'useAll', 'note'] as const
  const sets = names.reduce<AmountLines[]>((all, name) => all.flatMap(lines => [lines, { ...lines, [name]: true }]), [NONE])
  expect(sets).toHaveLength(32)
  sets.forEach(lines => windows.forEach(window => expect(layoutOf(window, lines)).toBeNull()))
})

test('the least form keeps the title over the figure while the scroll keeps a target under it', () => {
  const at = (height: number, text = 1) => layoutOf({ width: 320, height, top: 24, bottom: 48, text })!
  expect(at(640)).toMatchObject({ form: 'least', titleHeld: true, figure: 48 })
  expect([492, 491].map(height => at(height).titleHeld)).toEqual([true, false])
  // At twice the text the figure takes what a scroll of 44 leaves it.
  expect(at(480, 2).figure).toBeCloseTo(53.6, 5)
})

test('two halves share what the window gives, and the one with the keys is no wider than the other', () => {
  const lying = layoutOf({ width: 891, height: 411, top: 24, bottom: 48 })!
  expect(lying.halves!.height).toBeCloseTo(285.9, 5)
  expect(lying.keyHeight).toBeCloseTo(49.475, 5)
  expect(lying.halves!.keys).toBe(238)
  // At the least width the asked half keeps its 200 and the keys the rest.
  expect(layoutOf({ width: 432, height: 500, top: 24, bottom: 34 })!.halves!.keys).toBe(160)
})

test('the narrow halves take the whole window, their keys standing on Confirm at any height', () => {
  const at = (height: number, width = 360) => layoutOf({ width, height, top: 24, bottom: 0 })!
  // The halves pass the sheet's margin of 24 by 8, to 16.
  expect(at(385)).toMatchObject({ keyHeight: 56, titleHeld: true, riseTo: 361, halves: { keys: 156 }, narrow: { reach: 8 } })
  expect([385, 372, 316, 310, 304].map(height => at(height).keyHeight)).toEqual([56, 56, 44, 42, 40])
  for (const height of [385, 372, 316, 310, 304]) {
    const { halves, narrow, keyHeight, gaps } = at(height)
    expect(halves!.height).toBe(height - 24 - 24 - 8)
    expect(narrow!.overKeys + keypadHeight(keyHeight) + gaps.confirm + 52).toBeCloseTo(halves!.height, 9)
    expect(narrow!.overKeys).toBeGreaterThanOrEqual(0)
  }
  // Where the sheet's content is already the step's, the halves stop at it too.
  expect(at(310, 700)).toMatchObject({ halves: { keys: 242 }, narrow: { reach: 0 } })
})

test('the line of what is available is a target of 44 where its link may come, at the place its text keeps', () => {
  for (const limits of [true, false]) {
    const linked = availablePads({ limits, useAll: true })
    const plain = availablePads({ limits, useAll: false })
    expect(linked.over + 20 + linked.under).toBe(44)
    expect(linked.margin + linked.over).toBe(plain.margin)
  }
})

// Every window from a split one to a tablet, at every text size the systems offer.
test('in every window no key goes under 44, the figure holds its size and nothing passes the window', () => {
  const texts = [0.82, 1, 1.12, 1.3, 1.5, 1.8, 2, 2.35, 3.12, 3.571]
  const insets = [
    { top: 24, bottom: 48 },
    { top: 24, bottom: 0, side: 48 },
    { top: 47, bottom: 34 },
    { top: 0, bottom: 34, side: 84 },
  ]
  const lineSets: AmountLines[] = [
    FULL,
    { ...FULL, kinds: true },
    { ...FULL, note: false },
    { ...NONE, units: true },
    { ...NONE, available: true },
    NONE,
  ]
  let held = 0
  for (const inset of insets) {
    for (let width = 320; width <= 1300; width += 56) {
      for (let height = 300; height <= 1300; height += 29) {
        for (const text of texts) {
          for (const lines of lineSets) {
            const window = { width, height, ...inset, text }
            const drawn = layoutOf(window, lines)
            const size = Math.max(1, text)
            const button = Math.max(52, 28 + 19.2 * size)
            const usable = width - (inset.side ?? 0)
            const between = height - inset.top - inset.bottom
            const large = Math.min(usable, layout.column) / text < textScale.sideBySideFrom
            if (!drawn) {
              // The figure is held over the scroll from here up, by one of the forms or by the large text's own.
              const least = usable >= 344 ? 280 + button - 52 : 388 + button - 52
              const fits = large && largeShares({ height }, textSizes(text, null), inset.bottom).left >= 44
              if (between >= least && !fits) {
                expect({ window, large }).toEqual({ window, large: false })
                expect(sheetRoom(height, inset.bottom)).toBeGreaterThan(AMOUNT_KEYPAD.floor + button + 200)
              }
              continue
            }
            held += 1
            const { form, gaps, keyHeight, figure, halves, narrow, riseTo } = drawn
            const ok =
              keyHeight >= (narrow ? 40 : 44) &&
              keyHeight <= 56 &&
              figure >= 48 &&
              figure <= 48 * Math.min(size, 2) + 1e-6 &&
              riseTo === height - inset.top
            const frame = sheetFrame(inset.bottom, form === 'close' ? undefined : gaps.under)
            const keys = keypadHeight(keyHeight) + gaps.confirm + button
            const fits = halves
              ? halves.height + frame <= riseTo + 1e-6 &&
                keys <= halves.height + 1e-6 &&
                (narrow
                  ? halves.keys >= 3 * 44 + 2 * space.sm &&
                    2 * halves.keys + 16 <= usable - 32 &&
                    // The title, the figure and a target of what scrolls under them.
                    18 * 1.2 * Math.min(size, 2.5) + gaps.figure + figure + 44 <= halves.height
                  : halves.keys >= 3 * 48 + 2 * space.sm && Math.min(usable - 48, 500) - 24 - halves.keys >= 200)
              : figure + gaps.keys + keys + 44 + frame <= riseTo + 1e-6
            if (!ok || !fits) {
              throw new Error(JSON.stringify({ window, lines, drawn }))
            }
          }
        }
      }
    }
  }
  expect(held).toBeGreaterThan(10_000)
})

test('a narrow window splits in two even halves that keep three keys of 44', () => {
  expect(narrowHalf(360)).toBe(156)
  expect(narrowHalf(344)).toBe(148)
  expect(narrowHalf(343.9)).toBeNull()
  expect(narrowHalf(320)).toBeNull()
  // Past the width of a step the halves stop growing.
  expect(narrowHalf(2000)).toBe((layout.step - space.lg) / 2)
})
