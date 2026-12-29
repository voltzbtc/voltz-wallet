import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
// The one module that draws React Native's Text and TextInput directly; every other text and field
// goes through this one.
// eslint-disable-next-line no-restricted-imports
import { Platform, StyleSheet, Text as NativeText, TextInput as NativeTextInput, useWindowDimensions } from 'react-native'
import type { NativeSyntheticEvent, StyleProp, TextLayoutEventData, TextStyle } from 'react-native'
import { readDrawnSizes, textSizes, type TextSizes } from '../textSize'

const FontScaleContext = createContext(1)
const TextSizesContext = createContext<TextSizes | null>(null)
const DEFAULT_SIZES = textSizes(1, null)
const FitRoundContext = createContext(0)

// How long after a window changes width every view has its new one. The window, a Modal's own window and
// the styles worked out from the width arrive in separate passes, and in between a text can be laid out
// in a strip narrower than the one it left or the one it is going to.
const RESIZE_SETTLES_MS = 500

// The system text size, read once at the root and handed down, so a size chosen in the settings
// while the app is open reaches every text without one listener per text.
export function FontScaleProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { fontScale, width } = useWindowDimensions()
  const [round, setRound] = useState({ width, count: 0 })
  if (round.width !== width) {
    setRound({ width, count: round.count + 1 })
  }
  // Asked again at each scale, and Android answers for the one it already draws with (NativeVoltzTextSize).
  const sizes = useMemo(() => textSizes(fontScale, readDrawnSizes()), [fontScale])
  const resized = round.count > 0
  useEffect(() => {
    if (!resized) {
      return
    }
    const settled = setTimeout(() => setRound(now => ({ ...now, count: now.count + 1 })), RESIZE_SETTLES_MS)
    return () => clearTimeout(settled)
  }, [width, resized])
  return (
    <FontScaleContext.Provider value={fontScale}>
      <TextSizesContext.Provider value={sizes}>
        <FitRoundContext.Provider value={round.count}>{children}</FitRoundContext.Provider>
      </TextSizesContext.Provider>
    </FontScaleContext.Provider>
  )
}

export function useFontScale(): number {
  return useContext(FontScaleContext)
}

// The sizes Text itself draws by, with no listener for each text. Outside the provider that is the default
// size, so a piece that holds room for the texts in it reads this one and agrees with them there too.
export function useProvidedSizes(): TextSizes {
  return useContext(TextSizesContext) ?? DEFAULT_SIZES
}

// How large each size is drawn at the system text size. A room held for a text is worked out from this and
// never from the scale, since from Android 14 no one multiplier gives it. Outside the provider it answers for
// the window's own text size, as a layout worked out from the window needs.
export function useTextSizes(): TextSizes {
  const provided = useContext(TextSizesContext)
  const { fontScale } = useWindowDimensions()
  return useMemo(() => provided ?? textSizes(fontScale, readDrawnSizes()), [provided, fontScale])
}

// Counts the times a text that came down in size to fit has to start over: when the window changes width,
// and once more when that has settled. What such a text finds only goes down, so without this a word broken
// for an instant during a fold would keep its label small until the screen is opened again.
export function useFitRound(): number {
  return useContext(FitRoundContext)
}

type TextProps = React.ComponentPropsWithRef<typeof NativeText> & {
  // A label that never breaks inside a word. It wraps at spaces like any text, and a word wider than
  // a whole line on its own makes the label scale itself down until that word fits, never below the
  // default size unless leastScale allows it. For words people read, never for an address or a hash,
  // which can only fit by breaking.
  wholeWords?: boolean
  // How far under the default size, as a share of it, a wholeWords label may go for a word that is
  // wider than the line at the default size too. 1 unless given.
  leastScale?: number
  // For a wholeWords text of sentence length. A script written without spaces has no word the lines
  // can be checked against, so read as one word a whole title would shrink to a single line. With
  // this set it wraps where the system breaks it and keeps its size. Korean has spaces and keeps its
  // words on iOS.
  unspacedWraps?: boolean
  // For wholeWords labels that share one size, such as the segments of a control. Each names the
  // multiplier it had to come down to through onFit, and fitAt draws it no larger than that.
  onFit?: (multiplier: number) => void
  fitAt?: number
  // The size this text's leading is paired with, for one that takes a larger size's: a paragraph whose
  // tallest run is larger than its own type, or a caption on the line of what stands across from it. Its own
  // size unless given.
  leadingOf?: number
}

// React Native's default text size, for a style that names none.
const DEFAULT_SIZE = 14

// The leading to ask for so that it keeps its ratio to the type once drawn. Android's larger text sizes grow
// type and leading each by its own place in the table, which draws lines closer the larger the text, from 1.5
// to 1.29 for body text at 200%. Android's TextView works its line out again for this
// (TextView.setLineHeight) and React Native does not. A cap holds both on iOS. On Android it holds the type
// alone (TextAttributeProps.kt), so there the leading is asked for as one the system grows in full.
function leadingFor(lineHeight: number, size: number, sizes: TextSizes, cap?: number | null, shrink = 1): number {
  return sizes.asking(lineHeight * sizes.growth(size, cap) * shrink, Platform.OS === 'android' ? undefined : cap)
}

// Whether React Native draws a leading in proportion to its type by itself.
function keepsLeading(sizes: TextSizes, cap: number | null | undefined): boolean {
  const capped = sizes.growth(DEFAULT_SIZE, cap) < sizes.growth(DEFAULT_SIZE)
  return sizes.even && !(capped && Platform.OS === 'android')
}

function withHeldLeading(
  style: StyleProp<TextStyle>,
  leadingOf: number | undefined,
  sizes: TextSizes,
  cap: number | null | undefined,
): StyleProp<TextStyle> {
  if (keepsLeading(sizes, cap)) {
    return style
  }
  const { fontSize = DEFAULT_SIZE, lineHeight } = StyleSheet.flatten(style) ?? {}
  return lineHeight == null ? style : [style, { lineHeight: leadingFor(lineHeight, leadingOf ?? fontSize, sizes, cap) }]
}

// React Native's Text, mounted afresh at each system text size. The native side measures every text
// again when the size changes, but the next commit React makes carries the measurements it holds for
// every text it did not render again, so the old boxes come back around glyphs drawn at the new size
// and the text is cut until the app is reopened. Keyed by the font scale, a text is a new one at each
// size and is measured at the size it draws.
export function Text({
  wholeWords = false,
  leastScale = 1,
  unspacedWraps = false,
  onFit,
  fitAt,
  leadingOf,
  ...props
}: TextProps): React.JSX.Element {
  const fontScale = useFontScale()
  const sizes = useProvidedSizes()
  return wholeWords ? (
    <WholeWordsText
      key={fontScale}
      sizes={sizes}
      leadingOf={leadingOf}
      leastScale={leastScale}
      unspacedWraps={unspacedWraps}
      onFit={onFit}
      fitAt={fitAt}
      {...props}
    />
  ) : (
    <NativeText
      key={fontScale}
      {...props}
      style={withHeldLeading(props.style, leadingOf, sizes, props.maxFontSizeMultiplier)}
    />
  )
}

// What a ref to a field holds.
export type TextInputRef = React.ComponentRef<typeof NativeTextInput>

// The same for a field, which measures its text as a Text does. Remounting a field drops its focus,
// so a size change made while typing closes the keyboard; the value is the caller's state and stays.
export function TextInput(
  props: React.ComponentPropsWithRef<typeof NativeTextInput>,
): React.JSX.Element {
  const fontScale = useFontScale()
  return <NativeTextInput key={fontScale} {...props} />
}

// Characters a line may end on without breaking a word: a space, or the hyphen, dash, slash or
// ellipsis that a line break may follow.
const BREAKABLE = /[\s\u00AD\u2010-\u2014\u2026/-]/

// The same with the scripts whose lines the system breaks between any two characters or at its own
// dictionary's words: Thai, kana, Han and Hangul, with their full-width marks.
const BREAKABLE_OR_UNSPACED =
  /[\s\u00AD\u2010-\u2014\u2026/\u0E00-\u0E7F\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF-]/

const HANGUL = /[\uAC00-\uD7AF]/

// Whether a line may end between these two characters without breaking a word. Korean is written with
// spaces, so where the system can keep its words two syllables in a row are one word; a number or a
// Latin word still parts from the syllable after it, as the system parts them at any size.
function mayEndBetween(before: string, after: string, unspacedWraps: boolean, hangulWords: boolean): boolean {
  if (hangulWords && HANGUL.test(before) && HANGUL.test(after)) {
    return false
  }
  const breakable = unspacedWraps ? BREAKABLE_OR_UNSPACED : BREAKABLE
  return breakable.test(before) || breakable.test(after)
}

// The first word broken across a line and how much of it fits on that line, as a share of the word, or
// null when every line ends between words. A word is pushed whole to a new line before it is broken,
// so the part that fits is the whole width of a line, and the share is how far the type has to shrink.
// Lines that do not add up to the text are not read, since their ends would not be where the text
// breaks.
export function brokenWord(
  text: string,
  lines: readonly string[],
  unspacedWraps = false,
  hangulWords = false,
): { word: string; share: number } | null {
  const joined = lines.join('')
  if (joined !== text) {
    return null
  }
  const mayEnd = (index: number) =>
    mayEndBetween(joined[index - 1] ?? ' ', joined[index] ?? ' ', unspacedWraps, hangulWords)
  let at = 0
  for (let i = 0; i < lines.length - 1; i += 1) {
    at += lines[i].length
    if (mayEnd(at)) {
      continue
    }
    let start = at
    while (start > 0 && !mayEnd(start)) start -= 1
    let end = at
    while (end < joined.length && !mayEnd(end)) end += 1
    return { word: joined.slice(start, end), share: (at - start) / (end - start) }
  }
  return null
}

// A little under the share, since letters are not all one width and the part that fit is not quite a
// full line.
const SHRINK_MARGIN = 0.95

function WholeWordsText({
  sizes,
  leadingOf,
  leastScale,
  unspacedWraps,
  onFit,
  fitAt,
  maxFontSizeMultiplier,
  onTextLayout,
  style,
  ...props
}: React.ComponentPropsWithRef<typeof NativeText> & {
  sizes: TextSizes
  leadingOf: number | undefined
  leastScale: number
  unspacedWraps: boolean
  onFit: ((multiplier: number) => void) | undefined
  fitAt: number | undefined
}): React.JSX.Element {
  const flat = StyleSheet.flatten(style) ?? {}
  const written = plainText(props.children)
  // The lines come back in the case they are drawn in.
  const text = flat.textTransform === 'uppercase' ? (written?.toUpperCase() ?? null) : written
  // The multiplier the system text size gives the label, and the one it draws at. The second stops at
  // the default size, and goes under it only for a caller that allows it.
  const size = flat.fontSize ?? DEFAULT_SIZE
  const own = sizes.growth(size, maxFontSizeMultiplier)
  // The multiplier the label came down to, kept with the word that asked for it and the size it was
  // measured for. Words that still hold that word keep it, since it is as wide as before. Without it,
  // or at another size, the label starts over from the full size. Set during render, so React draws
  // again before the commit and no frame shows the new words at the old size.
  //
  // A fit round starts over a label that came down, on a new mount, so that a layout still on its way for the
  // old width never counts for the new one. Every other label stays as it is, since a text mounted again
  // takes a screen reader's focus with it.
  const round = useFitRound()
  const [fit, setFit] = useState<{
    word: string | null
    size: number
    own: number
    drawn: number
    // The round it came down in.
    round: number
    mount: number
  }>({ word: null, size, own, drawn: own, round, mount: 0 })
  const resized = fit.word !== null && fit.round !== round
  if (resized || (fit.word !== null && !text?.includes(fit.word)) || fit.size !== size || fit.own !== own) {
    setFit({ word: null, size, own, drawn: own, round, mount: resized ? fit.mount + 1 : fit.mount })
  }
  const drawn = Math.min(fit.drawn, fitAt ?? fit.drawn)
  function measured(event: NativeSyntheticEvent<TextLayoutEventData>) {
    onTextLayout?.(event)
    const broken =
      text === null
        ? null
        : brokenWord(
            text,
            event.nativeEvent.lines.map(line => line.text),
            unspacedWraps,
            // Only iOS can be told to keep Korean words whole. Android breaks them between any two
            // syllables at every size, so shrinking there would never reach a size that keeps them.
            Platform.OS === 'ios',
          )
    // The share overshoots when few letters fit, so the default size is always tried before one
    // under it.
    const least = drawn > 1 ? 1 : leastScale
    if (broken !== null && drawn > least) {
      const next = Math.max(least, drawn * broken.share * SHRINK_MARGIN)
      setFit({ word: broken.word, size, own, drawn: next, round, mount: fit.mount })
      onFit?.(next)
    }
  }
  // Shrunk by its size rather than by maxFontSizeMultiplier. The text measure cache tells layouts
  // apart by size and multiplier but not by that cap (TextMeasureCache.h), so a cap alone draws the
  // smaller glyphs in the box measured for the larger ones.
  const smaller = (drawn < own || !keepsLeading(sizes, maxFontSizeMultiplier)) && {
    fontSize: drawn < own ? sizes.asking(size * drawn, maxFontSizeMultiplier) : size,
    ...(flat.lineHeight != null && {
      lineHeight: leadingFor(flat.lineHeight, leadingOf ?? size, sizes, maxFontSizeMultiplier, drawn / own),
    }),
  }
  return (
    <NativeText
      // Another label can lower fitAt while the layout of this one is still on its way. Mounted afresh
      // at each, a layout never reaches a handler that takes it for one of a different size.
      key={`${fit.mount}/${fitAt}`}
      // iOS breaks Korean between any two syllables unless told to keep its words.
      lineBreakStrategyIOS="hangul-word"
      {...props}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      style={[style, smaller]}
      onTextLayout={measured}
    />
  )
}

// The text of a label written as strings and numbers, or null when it holds a nested run.
function plainText(children: React.ReactNode): string | null {
  const parts = Array.isArray(children) ? children : [children]
  return parts.every(part => typeof part === 'string' || typeof part === 'number')
    ? parts.join('')
    : null
}
