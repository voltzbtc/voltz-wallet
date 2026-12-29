import { smallerRefusal } from '../../src/hooks/useRefusalSize'
import { textSizes } from '../../src/textSize'
import { font } from '../../src/theme'

// How wide each kind of letter is drawn, in shares of the type's size. An average of each script, set so that no
// refusal comes out narrower than San Francisco draws it, the wider of the two systems' faces.
const WIDE: [RegExp, number][] = [
  [/[\u200B-\u200F\u2066-\u2069\u0300-\u036F\u0591-\u05C7\u064B-\u0652\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\u093C\u0941-\u094D]/, 0],
  [/[\s.,:;!()'|\-~،।]/, 0.32],
  [/[0-9]/, 0.68],
  [/[\u3000-\u30FF\u3400-\u9FFF\uFF00-\uFFEF\uAC00-\uD7AF]/, 1.05],
  [/[A-Z]/, 0.75],
  [/[\u0400-\u04FF]/, 0.65],
  [/./, 0.6],
]
const widthOf = (text: string, size: number) =>
  [...text].reduce((sum, letter) => sum + WIDE.find(([kind]) => kind.test(letter))![1] * size, 0)
// Lines as a paragraph breaks them: at spaces, and between any two letters of a script written without them.
function linesOf(text: string, size: number, room: number): number {
  const words = text.split(/(?<= )|(?<=[\u0E00-\u0E7F\u3000-\u30FF\u3400-\u9FFF\uFF00-\uFFEF])/u)
  let lines = 1
  let taken = 0
  for (const word of words) {
    const wide = widthOf(word.trimEnd(), size)
    if (taken > 0 && taken + wide > room) {
      lines += 1
      taken = 0
    }
    lines += Math.max(0, Math.ceil(wide / room) - 1)
    taken += widthOf(word, size)
  }
  return lines
}

// Draws a refusal as its place does, smaller each time it passes it, and answers the points it ends at. `over` is
// what stands over the text in what the place measures.
export function drawnWhole(
  text: string,
  [scale, table]: [scale: number, table: number[] | null],
  { width, height: place, over = 0 }: { width: number; height: number; over?: number },
): number {
  const sizes = textSizes(scale, table)
  for (let points = sizes.drawn(font.size.sm), round = 0; round < 8; round++) {
    const height = over + linesOf(text, points, width) * ((points * font.leading.sm) / font.size.sm)
    if (height <= place) {
      return points
    }
    points = smallerRefusal(points, place / height)
  }
  throw new Error(`never whole at ${scale}: ${text}`)
}
