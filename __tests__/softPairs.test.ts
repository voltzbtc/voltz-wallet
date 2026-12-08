import { palettes } from '../src/theme'

// The suite reads the dark palette, which every install opens in.
const colors = palettes.dark

// The two soft fills sit behind a warning and an error, and each is the same design idea: a colour
// at low strength over the ground. Equal alpha is not equal appearance, since hues differ in how
// dark they read at the same strength, so this compares what the eye gets, which is the composited
// luminance.
const channel = (c: number): number => {
  const v = c / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

type Rgb = [number, number, number]
const hex = (value: string): Rgb => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)) as Rgb
function fill(rgba: string, under: Rgb): Rgb {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number) as [number, number, number, number]
  return [r, g, b].map((c, i) => c * a + under[i]! * (1 - a)) as Rgb
}
const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

// With no outline the fill is all a warning or an error has. These are the figures that say it holds
// the state: it stands off the ground, off a sheet, off the card it may sit on and off a neutral card
// beside it, and what is written on it stays readable. A device can still overrule them, since the
// fill is translucent and a phone's panel is not this arithmetic. Both themes, since a light ground
// under the same idea needs its own strengths.
// How far a soft fill stands off what it sits on. White masks a tint more than black does, so the light
// palette's floor is its own: on a card, where they stand least, its fills measure 1.29.
const STANDS_OFF = { dark: 1.3, light: 1.25 }

describe.each(Object.entries(palettes))('the %s palette', (theme, colors) => {
  const standsOff = STANDS_OFF[theme as keyof typeof STANDS_OFF]
  describe.each([
    ['warning', colors.primarySoft],
    ['danger', colors.dangerSoft],
  ])('the %s fill', (_name, soft) => {
    const ground = hex(colors.background)
    const card = hex(colors.surface)
    const sheet = hex(colors.sheet)

    it('reads against what it sits on', () => {
      expect(contrast(fill(soft, ground), ground)).toBeGreaterThan(standsOff)
      expect(contrast(fill(soft, sheet), sheet)).toBeGreaterThan(standsOff)
      expect(contrast(fill(soft, card), card)).toBeGreaterThan(standsOff)
    })

    it('does not pass for a neutral card beside it', () => {
      expect(contrast(fill(soft, ground), card)).toBeGreaterThan(1.09)
    })

    it('keeps the text on it readable', () => {
      for (const under of [ground, sheet, card]) {
        expect(contrast(hex(colors.text), fill(soft, under))).toBeGreaterThan(4.5)
        expect(contrast(hex(colors.textSecondary), fill(soft, under))).toBeGreaterThan(4.4)
      }
    })
  })

  // An error box is drawn on a page or a sheet. On a card its red caption would fall to about 4:1.
  it('keeps red text readable on the error fill, on a page and on a sheet', () => {
    for (const under of [hex(colors.background), hex(colors.sheet)]) {
      expect(contrast(hex(colors.danger), fill(colors.dangerSoft, under))).toBeGreaterThan(4.5)
    }
  })

  // How far each soft fill stands off the ground, which is what the eye compares between the two.
  it('paints the ground with the same strength behind a warning and an error', () => {
    const ground = hex(colors.background)
    const soft = [colors.primarySoft, colors.dangerSoft].map(c => contrast(fill(c, ground), ground) - 1)
    const spread = Math.max(...soft) - Math.min(...soft)
    // Within a fifth of the dimmer one, which the two sit inside.
    expect(spread).toBeLessThan(Math.min(...soft) * 0.2)
  })
})

// The dark palette's focused field. The light one's caret is held at the 3:1 a mark needs in
// themePalettes.test.tsx.
it('steps a focused field by a visible amount, and the caret stays readable on it', () => {
  const rest = hex(colors.surfaceVariant)
  const focus = hex(colors.surfaceRaised)
  expect(contrast(focus, rest)).toBeGreaterThan(1.15)
  expect(contrast(hex(colors.primary), focus)).toBeGreaterThan(4.5)
  expect(contrast(hex(colors.dollar), focus)).toBeGreaterThan(1.5)
})
