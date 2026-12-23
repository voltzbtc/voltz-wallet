import React from 'react'
import { Platform } from 'react-native'
import { Text as SvgText, TSpan } from 'react-native-svg'
import { font } from '../theme'
import { opensRTL } from '../i18n/direction'

const LTR_MARK = '\u200E'
const RTL_MARK = '\u200F'

// Latin, Greek and Cyrillic letters, digits, punctuation, currency signs, kana, Han and Hangul, each one
// drawn the same whatever stands beside it. Everything else, combining marks and emoji included, may
// join, reorder or stack with its neighbours.
const APART =
  '\\u0020-\\u007E\\u00A0-\\u00AC\\u00AE-\\u024F\\u0370-\\u0482\\u048A-\\u052F\\u0E3F\\u1E00-\\u1FFF\\u2010-\\u2027' +
  '\\u202F-\\u205E\\u20A0-\\u20CF\\u2100-\\u214F\\u3000-\\u3029\\u3030-\\u3098\\u309B-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF' +
  '\\uAC00-\\uD7A3\\uFF01-\\uFFE6'
// Hebrew letters stand apart too, and Android's letter by letter path puts them, and what a direction mark
// holds, in the right order. iOS draws a line that carries a mark twice there.
const LETTER_BY_LETTER = {
  android: new RegExp(`^[${APART}\\u05BE\\u05C0\\u05C3\\u05D0-\\u05F4\\u200E\\u200F\\u2066-\\u2069]*$`),
  ios: new RegExp(`^[${APART}]*$`),
}

type Props = {
  // The edge the line is held at, or its middle, and its baseline, in the units of the drawing.
  x: number
  y: number
  anchor: 'left' | 'middle' | 'right'
  size: number
  weight?: '400' | '500' | '600' | '700'
  mono?: boolean
  fill: string
  // The direction the line reads in, where it is not that of its own first letter. What the app says
  // reads in its language's direction even where it opens with a Latin word, as `QR` or `sats` do, and
  // each line of a name wrapped in two reads in the name's.
  rtl?: boolean
  testID?: string
  children: string
}

// The one way a shared card draws a line of text. react-native-svg places each letter of a text by
// itself, which leaves Arabic unjoined, Indic conjuncts open and Thai marks off their letters. A TSpan
// with an `inlineSize` hands the line whole to the platform's own text layout instead. Only a line that
// needs it goes there, since Android thickens bold Latin on that path (docs/receipt.md, How a line is
// drawn).
export function DrawnText({
  x,
  y,
  anchor,
  size,
  weight,
  mono,
  fill,
  rtl: given,
  testID,
  children,
}: Props): React.JSX.Element {
  const rtl = given ?? opensRTL(children)
  const type = { y, fontSize: size, fontWeight: weight, fontFamily: mono ? font.mono : undefined, fill, testID }
  // The mark sets the line's direction, so no other one is read from its first letter.
  const marked = `${rtl ? RTL_MARK : LTR_MARK}${children}`
  const line = rtl === opensRTL(children) ? children : marked
  if (LETTER_BY_LETTER[Platform.OS === 'ios' ? 'ios' : 'android'].test(line)) {
    return (
      <SvgText {...type} x={x} textAnchor={SIDE[anchor]}>
        {line}
      </SvgText>
    )
  }
  // Two ems a character, more than any line measures, since the platform breaks one that is wider.
  const room = Math.ceil(size * 2 * (Array.from(children).length + 1))
  const from = { left: x, middle: x - room / 2, right: x - room }
  // Inside an `inlineSize`, `start` is the side the line's own direction begins on for Android, and
  // always the left for iOS.
  const side = rtl && Platform.OS === 'android' ? OTHER_SIDE[anchor] : SIDE[anchor]
  return (
    <SvgText {...type} x={from[anchor]} textAnchor={side}>
      <TSpan inlineSize={room}>{marked}</TSpan>
    </SvgText>
  )
}

const SIDE = { left: 'start', middle: 'middle', right: 'end' } as const
const OTHER_SIDE = { left: 'end', middle: 'middle', right: 'start' } as const
