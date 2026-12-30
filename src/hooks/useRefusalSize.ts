import { useState } from 'react'
import type { TextStyle } from 'react-native'
import { useProvidedSizes } from '../components/Text'
import { font } from '../theme'

// How small a refusal is drawn before it is left to its scroll, and the size it takes after one that passed its
// place. `share` is the place over the height it had. Wrapped to one width, a text takes a height that goes with
// the square of its size, and a last line seldom full a little more.
const LAST_LINE = 0.95
export const LEAST_REFUSAL = font.size.xs
export function smallerRefusal(points: number, share: number): number {
  return Math.min(points, Math.max(LEAST_REFUSAL, points * Math.sqrt(share) * LAST_LINE))
}

// How far a text may pass its place and count as whole. Both are laid on whole pixels, so at a density of 2.625 a
// place of 44 can be told as 43.81, and a text that fits it would come down for the difference.
const PIXEL_SLACK = 0.5

// The size of a refusal that has to be whole in its place, since it says why the button is off or what the last
// press came to. `place` names what a size holds for, and another place, or the same one grown taller, starts
// from the full size. Null is a refusal that keeps its size. Shrunk to a number of lines instead, a text can fall
// to the platform's floor (Amount.tsx).
export function useRefusalSize(place: string | number | null): {
  style: Pick<TextStyle, 'fontSize' | 'lineHeight'> | false
  // Told of the height of the place and of the text in it. True while another size is on its way, and then the
  // height just told says nothing of the text that comes.
  shrinks: (box: number, content: number) => boolean
} {
  const sizes = useProvidedSizes()
  const [smaller, setSmaller] = useState<{ place: string | number; points: number; box: number } | null>(null)
  const full = sizes.drawn(font.size.sm)
  const found = smaller !== null && smaller.place === place ? smaller : null
  const points = found === null ? full : Math.min(full, found.points)
  // By its size and never by maxFontSizeMultiplier, which the text measure cache does not tell apart
  // (TextMeasureCache.h): iOS would answer with the height of the larger text, and the text would stop there.
  const share = sizes.asking(points) / font.size.sm
  return {
    style: points < full && { fontSize: font.size.sm * share, lineHeight: font.leading.sm * share },
    shrinks: (box, content) => {
      if (place === null || box <= 0) {
        return false
      }
      // The two heights come one at a time, so a size can answer to a place that is about to grow.
      if (found !== null && box > found.box && points < full) {
        setSmaller(null)
        return true
      }
      if (content <= box + PIXEL_SLACK || points <= LEAST_REFUSAL) {
        return false
      }
      setSmaller({ place, points: smallerRefusal(points, box / content), box })
      return true
    },
  }
}
