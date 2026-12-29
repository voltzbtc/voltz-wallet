import React, { useCallback, useEffect, useRef, useState } from 'react'
import { I18nManager, Keyboard, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useProvidedSizes } from './Text'
import { useTranslation } from 'react-i18next'
import { entryText, pressAmountKey, stripZeros, type KeypadKey } from '../wallet/amountEntry'
import { withUnit, formatSats, formatBtcTrim, groupDigits, parseConvertAmount } from '../wallet/amount'
import { formatSmallFiat } from '../wallet/assets'
import { formatBaseUnitsExact, roundBaseUnits, toBaseUnitsExact } from '../wallet/sparkConvert'
import {
  satsToFiat,
  fiatToSats,
  formatFiat,
  fiatAffixes,
  fiatSymbol,
  fiatFractionSize,
  decimalMark,
  localizeAmount,
  type FiatCurrency,
} from '../wallet/fiat'
import { TabIcon } from './TabIcon'
import { AmountKeypad } from './AmountKeypad'
import { EntryFigure } from './EntryFigure'
import { GradientButton } from './GradientButton'
import { SegmentedControl } from './SegmentedControl'
import { font, space, textScale } from '../theme'
import { Field } from './Field'
import { SHEET_HANDLE, Sheet, sheetFrame } from './Sheet'
import { holdDirection } from '../i18n/direction'
import { Txt } from './Txt'
import { Figure } from './Amount'
import { Row } from './Row'
import { Touch } from './Touch'
import { useAnnounced } from '../hooks/useAnnounced'
import {
  type AmountLines,
  NARROW_GAP,
  LEAST_REFUSAL,
  UNDER_KEYPAD,
  availablePads,
  figureCap,
  largeShares,
  smallerRefusal,
  useAmountLayout,
} from '../hooks/useAmountLayout'
import { useSideBySide } from '../hooks/useSideBySide'
import { useColors } from '../hooks/useTheme'
import { sheetSides, useWindowLayout } from '../hooks/useWindowLayout'

export type Denom = 'sats' | 'btc' | 'fiat'

// On a swap rail the number means either what the payer pays or what the wallet nets after the fee.
export type AmountKind = 'charge' | 'receive'

// A token's bounds and what can be spent of it, in its base units, which a double cannot carry at 18
// places. Its places also cap the keypad unless `maxDecimals` says otherwise.
export type TokenBounds = { decimals: number; min?: bigint; max?: bigint; available?: bigint }

// Both ends as drawn, either one absent.
type Bounds = { min?: string; max?: string }

type Props = {
  visible: boolean
  unit: string
  allowDecimal: boolean
  // Places the asset can hold. Digits past them are not taken, rather than refused later.
  maxDecimals?: number
  // In the unit `parse` returns, for sats and dollars. A token's bounds go in `tokenBounds`.
  min?: number
  max?: number
  // What can be spent, in the unit of `min` and `max`. Unset draws no line and locks nothing, so a
  // caller passes it only for a figure it can stand behind.
  available?: number
  // What can be spent, as a sentence's figure that locks nothing, for a balance only the review can
  // weigh. Beside `available` it is ignored.
  availableNote?: string
  // Offers spending all of it, which the caller prepares itself so a token skips the sheet's unit.
  onUseAll?: (comment?: string) => void
  // The lines that may still come while the sheet is open, such as a balance being read. A short window
  // stands the sheet by every line it may ever say, so one the caller leaves out moves the keys when it
  // lands. A line that is already there needs no word here.
  mayCome?: { limits?: boolean; available?: boolean; useAll?: boolean }
  initial: string
  /** Parses the entry to the base unit, or null when invalid. */
  parse: (raw: string) => number | null
  /** Dollars typed as dollars, with no rate behind them: min, max and onConfirm are in dollars. */
  dollars?: boolean
  /** Bitcoin only. min/max/onConfirm stay in sats whichever unit is toggled. */
  satsBtcToggle?: boolean
  /** Bitcoin only. Paired with a currency, adds a fiat unit to the toggle. */
  fiatRate?: number
  fiatCurrency?: FiatCurrency
  /** The unit the sheet opens in, read on opening only. Fiat with no rate opens in sats. */
  initialDenom?: Denom
  chargeReceiveToggle?: boolean
  mode?: AmountKind
  /** Chars allowed in the optional LUD-12 note. Unset hides the field. */
  commentMax?: number
  /** Who the amount goes to, in place of the generic title, so it is never typed blind. */
  title?: string
  onClose: () => void
} & Confirm

// A token's figure reaches its caller in base units, exactly as typed. A double carries about 15
// significant digits and prints a small figure as "1e-7", so read back as text it would quote another
// amount than the one typed, at 18 places. Sats, BTC and money keep the double, which holds them.
type Confirm =
  | {
      tokenBounds?: undefined
      /** An undefined value clears the amount. */
      onConfirm: (
        value: number | undefined,
        denom?: Denom,
        mode?: AmountKind,
        comment?: string,
      ) => void | Promise<void>
    }
  | {
      // Compared with the typed figure and drawn on integers alone, so neither end crosses its bound.
      // The bounds and the balance in a double are refused, so no token figure is weighed as one.
      tokenBounds: TokenBounds
      min?: undefined
      max?: undefined
      available?: undefined
      /** The typed amount in the token's base units. An undefined value clears the amount. */
      onConfirm: (base: bigint | undefined) => void | Promise<void>
    }

const SATS_PER_BTC = 100_000_000
// The close mark, drawn beside the subheading title.
const CLOSE_ICON = 22
// iOS reads the first and Android the second.
const UNSAID = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const
// The scroll's weight when the sheet is short, against the keypad's 1. Yoga takes a shortfall from
// each child in proportion to flexShrink times basis, and the scroll's basis is all of its content,
// so at an equal weight it gives up more than the keypad and cuts the note at its end while the key
// rows still have room. At this weight its share stays far under a pixel until the keypad reaches its
// floor, where Yoga holds the keypad and hands the rest to the scroll. It is never 0, since past the
// floor only the scroll can give way, and without it Confirm leaves a short screen.
const SCROLL_SHRINK = 1e-4

// iOS draws a scroll's indicator only while it moves, so content cut at the box's edge looks whole. This
// flashes it once each time the content starts to pass the box, and once the sheet is up, since a
// flash during the slide is spent before anybody can see it. Android keeps its bar drawn.
function useOverflowFlash(up: boolean) {
  const scroll = useRef<ScrollView>(null)
  const sizes = useRef({ box: 0, content: 0 })
  const flashed = useRef(false)
  const measured = useCallback(
    (next: Partial<{ box: number; content: number }>) => {
      sizes.current = { ...sizes.current, ...next }
      const { box, content } = sizes.current
      const passes = up && box > 0 && content > box
      if (passes && !flashed.current && Platform.OS === 'ios') {
        scroll.current?.flashScrollIndicators()
      }
      flashed.current = passes
    },
    [up],
  )
  useEffect(() => measured({}), [measured])
  return { scroll, measured }
}

// An error in Confirm's place. It fills the place and scrolls inside it, so however long it runs the
// place keeps its height. `centred` is for a place that is Confirm's box alone, where the line stands on
// the label it takes the place of. `half` is the width of Confirm's half of a narrow window, and null in any
// other. The place in that half takes the gaps around it too, and a text that passes it is drawn smaller until
// it is whole, since it says why Confirm is off. It scrolls only past the least size. Shrunk to fit instead, a
// text of several lines can fall to the platform's floor (Amount.tsx).
function ErrorOverConfirm({
  text,
  up,
  centred,
  half,
}: {
  text: string
  up: boolean
  centred: boolean
  half: number | null
}): React.JSX.Element {
  const { scroll, measured } = useOverflowFlash(up)
  const sizes = useProvidedSizes()
  const narrow = half !== null
  // The points the text came down to, good for the half they were found in and for no other window.
  const [smaller, setSmaller] = useState<{ half: number; points: number } | null>(null)
  const full = sizes.drawn(font.size.sm)
  const points = smaller?.half === half ? Math.min(full, smaller.points) : full
  const place = useRef({ box: 0, content: 0 })
  const placed = (next: Partial<{ box: number; content: number }>) => {
    place.current = { ...place.current, ...next }
    const { box, content } = place.current
    if (half !== null && box > 0 && content > box && points > LEAST_REFUSAL) {
      // The height of the text just replaced says nothing of the next one.
      place.current.content = 0
      setSmaller({ half, points: smallerRefusal(points, box / content) })
      return
    }
    measured(place.current)
  }
  // By its size and never by maxFontSizeMultiplier, which the text measure cache does not tell apart
  // (TextMeasureCache.h): iOS would answer with the height of the larger text, and the text would stop there.
  const share = sizes.asking(points) / font.size.sm
  const drawn = points < full && { fontSize: font.size.sm * share, lineHeight: font.leading.sm * share }
  return (
    <ScrollView
      ref={scroll}
      testID="amount-error"
      style={[
        styles.overConfirm,
        centred && styles.overConfirmCentred,
        narrow && styles.overConfirmNarrow,
      ]}
      contentContainerStyle={[
        styles.errorContent,
        centred && styles.errorContentCentred,
        narrow && styles.errorContentNarrow,
      ]}
      alwaysBounceVertical={false}
      persistentScrollbar
      onLayout={event => placed({ box: event.nativeEvent.layout.height })}
      onContentSizeChange={(_width, content) => placed({ content })}>
      <Txt role="caption" tone="danger" accessibilityRole="alert" style={[styles.error, drawn]}>
        {text}
      </Txt>
    </ScrollView>
  )
}

function cutToEightPlaces(value: number): string {
  const [whole, places] = value.toFixed(12).split('.')
  return stripZeros(`${whole}.${places.slice(0, 8)}`)
}

function parseBtc(raw: string): number | null {
  const trimmed = raw.trim().replace(',', '.')
  if (!/^\d*\.?\d+$/.test(trimmed)) {
    return null
  }
  const value = Number(trimmed)
  if (!(value > 0) || !Number.isFinite(value)) {
    return null
  }
  const sats = Math.round(value * SATS_PER_BTC)
  return sats > 0 ? sats : null
}

// The lines the form is worked out from while the sheet is open. One that goes keeps its count until the next
// opening, so a balance spent meanwhile moves no key, and neither do the lines a closing sheet loses on its
// way out.
function useCountedLines(visible: boolean, said: AmountLines): AmountLines {
  const counted = useRef(said)
  const open = useRef(false)
  if (visible) {
    const before = open.current ? counted.current : said
    counted.current = {
      units: said.units || before.units,
      kinds: said.kinds || before.kinds,
      limits: said.limits || before.limits,
      available: said.available || before.available,
      useAll: said.useAll || before.useAll,
      note: said.note || before.note,
    }
  }
  open.current = visible
  return counted.current
}

// A private keypad, so the OS keyboard never covers the value being typed.
//
// It is drawn on Sheet, which brings the safe-area bottom padding and, when the note field shows, the
// keyboard avoider. Everything above the keypad scrolls, and on a short window the key rows shrink to
// the touch floor before the scroll gives up any visible height, so Confirm stays on a 667pt screen under the
// sheet's cap even with the note and the unit toggle. An error stands beside Confirm, outside the
// scroll. While the OS keyboard is up for the note the keypad steps aside, since the keyboard covers
// its place and the note would otherwise have no room above it.
//
// Where the window cannot hold all of that, useAmountLayout gives it another form, in which the typed
// figure stands over what scrolls and a refusal takes Confirm's place. The views are the same ones in the
// same order in every form, the two halves included, whose keys are placed over the room the rest leaves
// them. A view around either half would mount the note's field again when the window turns, and drop its
// focus and its keyboard. In the lowest windows the keys and Confirm start what scrolls, and a refusal is said on
// the line under the figure, which is the one thing always in sight there.
export function AmountSheet(props: Props): React.JSX.Element {
  const colors = useColors()
  const {
    visible,
    unit,
    allowDecimal,
    min,
    max,
    tokenBounds,
    available,
    availableNote,
    onUseAll,
    mayCome,
    initial,
    parse,
    dollars,
    satsBtcToggle,
    fiatRate,
    fiatCurrency,
    initialDenom,
    chargeReceiveToggle,
    mode: initialMode,
    commentMax,
    title,
    onClose,
  } = props
  const maxDecimals = props.maxDecimals ?? tokenBounds?.decimals
  const { t } = useTranslation()
  const [entry, setEntry] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [denom, setDenom] = useState<Denom>('sats')
  const [mode, setMode] = useState<AmountKind>(initialMode ?? 'charge')
  const [comment, setComment] = useState('')
  const [typingNote, setTypingNote] = useState(false)
  const [shown, setShown] = useState(false)
  const sizes = useProvidedSizes()
  // A caption's line at the system text size. The text's leading grows with that size, so a place
  // held at the unscaled 20 would grow the sheet when its line comes, by 2pt at 110%.
  const captionLine = sizes.line(font.size.sm, font.leading.sm)
  const large = !useSideBySide()
  const bottomInset = useSafeAreaInsets().bottom
  const shares = largeShares(useWindowDimensions(), sizes, bottomInset)
  const showComment = commentMax !== undefined && commentMax > 0
  const said = {
    units: Boolean(satsBtcToggle),
    kinds: Boolean(chargeReceiveToggle),
    limits: [min, max, tokenBounds?.min, tokenBounds?.max].some(end => end !== undefined) || Boolean(mayCome?.limits),
    available:
      [available, availableNote, tokenBounds?.available].some(figure => figure !== undefined) ||
      Boolean(mayCome?.available),
    useAll: onUseAll !== undefined || Boolean(mayCome?.useAll),
    note: showComment,
  }
  const lines = useCountedLines(visible, said)
  const held = useAmountLayout(large, lines)
  const halves = held?.halves ?? null
  const sides = sheetSides(useWindowLayout())
  const endSide = sides?.padding.end ?? space.xl
  // The figure stands over the scroll, and a refusal takes Confirm's place.
  const pins = large || held !== null
  // The lowest windows, whose keys and Confirm are in the scroll. The note's keyboard takes the keys away, and then
  // Confirm and the rest stand as in every other form.
  const last = (!typingNote && held?.last) || null
  const { scroll, measured } = useOverflowFlash(pins && visible && shown)

  // A ref, so a rate that lands with the sheet open changes neither the unit nor what was typed.
  const opening = useRef({ initialDenom, fiatRate, fiatCurrency, parse })
  opening.current = { initialDenom, fiatRate, fiatCurrency, parse }

  useEffect(() => {
    if (visible) {
      const start = opening.current
      const inFiat =
        start.initialDenom === 'fiat' && start.fiatRate !== undefined && start.fiatRate > 0 && start.fiatCurrency
      const inBtc = start.initialDenom === 'btc'
      const sats = (inFiat || inBtc) && initial.length > 0 ? start.parse(initial) : null
      setEntry(
        // What comes in is in sats, the unit a caller keeps, and it reads in the unit the sheet opens in.
        (inFiat || inBtc) && initial.length > 0
          ? sats === null
            ? ''
            : inBtc
            ? formatBtcTrim(sats)
            : stripZeros(satsToFiat(sats, start.fiatRate as number).toFixed(fiatFractionSize(start.fiatCurrency as string)))
          : initial,
      )
      setError(null)
      setDenom(inFiat ? 'fiat' : start.initialDenom === 'btc' ? 'btc' : 'sats')
      setMode(initialMode ?? 'charge')
      setComment('')
    }
  }, [visible, initial, initialMode])

  useEffect(() => {
    if (!visible) {
      setShown(false)
    }
  }, [visible])

  // iOS announces the keyboard before it moves, Android only once it is up.
  useEffect(() => {
    if (!visible || !showComment) {
      setTypingNote(false)
      return
    }
    const ios = Platform.OS === 'ios'
    const up = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setTypingNote(true))
    const down = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setTypingNote(false))
    return () => {
      up.remove()
      down.remove()
    }
  }, [visible, showComment])

  // The note sits at the end of the scroll, so with the keyboard up the scroll rests on it.
  const keepNoteInView = () => {
    if (typingNote) {
      scroll.current?.scrollToEnd({ animated: false })
    }
  }

  // The keys start what scrolls in the lowest windows and nowhere else, so one that comes to it or leaves it starts
  // at its top. The note's keyboard rests it on the note instead.
  const keysScroll = last !== null
  const keysScrolled = useRef(keysScroll)
  useEffect(() => {
    if (keysScrolled.current !== keysScroll) {
      keysScrolled.current = keysScroll
      if (!typingNote) {
        scroll.current?.scrollTo({ y: 0, animated: false })
      }
    }
  }, [keysScroll, typingNote, scroll])

  const hasFiat =
    Boolean(satsBtcToggle) && fiatRate !== undefined && fiatRate > 0 && fiatCurrency !== undefined
  const rate = fiatRate ?? 0

  const toBase = (raw: string): number | null => {
    if (!satsBtcToggle) {
      return parse(raw)
    }
    if (denom === 'btc') {
      return parseBtc(raw)
    }
    if (denom === 'fiat') {
      const value = parseConvertAmount(raw)
      return value === null ? null : fiatToSats(value, rate)
    }
    return parse(raw)
  }

  // Fiat fraction size is not universally 2, since JPY has 0 and the dinars have 3.
  const fiatDecimals = fiatCurrency ? fiatFractionSize(fiatCurrency) : 2

  const satsToEntry = (sats: number, target: Denom): string => {
    if (target === 'btc') {
      return formatBtcTrim(sats)
    }
    if (target === 'fiat') {
      return stripZeros(satsToFiat(sats, rate).toFixed(fiatDecimals))
    }
    return String(sats)
  }

  // Sats are whole, so an entry that takes a decimal point is dollars or a token, whatever word it
  // goes by, and grouping it as sats would draw a rounded figure beside the exact one the SDK gets.
  const wholeSats = unit === 'sats' && !allowDecimal
  // Sats keep their own grouping, decided by the unit itself rather than by the word drawn for it.
  const satsEntry = satsBtcToggle ? denom === 'sats' : wholeSats
  // Money takes its symbol on the side the language writes it, with that language's spacing, so
  // English reads $12.50 and German 12,50 $. Sats, BTC and tokens keep their unit after the figure.
  const money = dollars
    ? fiatAffixes('USD')
    : satsBtcToggle && denom === 'fiat'
    ? fiatAffixes(fiatCurrency as FiatCurrency)
    : null
  const effUnit = satsBtcToggle ? (denom === 'btc' ? 'BTC' : t('common.sats')) : unit
  // A zero-decimal currency must not accept a decimal point, and sats never do.
  const effDecimal = satsBtcToggle
    ? denom === 'btc' || (denom === 'fiat' && fiatDecimals > 0)
    : allowDecimal

  // A minimum is drawn at or above itself and a maximum at or below, so the figure drawn, typed back,
  // is always in range; whatever the sheet draws without a side is a ceiling, such as the balance.
  const showValue = (base: number, bound: 'min' | 'max' = 'max'): string => {
    const atLeast = bound === 'min'
    if (dollars) {
      return formatSmallFiat(base, 'USD', { atLeast })
    }
    if (denom === 'btc') {
      return withUnit(localizeAmount(formatBtcTrim(base)), 'BTC')
    }
    if (denom === 'fiat') {
      const figure = formatSmallFiat(satsToFiat(base, rate), fiatCurrency as FiatCurrency, { atLeast })
      // Bound for a sentence, out of Figure's reach.
      return I18nManager.isRTL ? holdDirection(figure) : figure
    }
    // Counted, so a limit of one reads "1 sat" in the languages that inflect it, with the figure and
    // its word held together on a line.
    return t('receive.limitSats', { count: base, amount: formatSats(base) })
  }

  // Both ends of a range, each on its side. A range that sits inside one drawn step has no figure in
  // that unit that fits it, so both ends read the one figure under it rather than cross.
  const showRange = (low: number, high: number): { min: string; max: string } => {
    const floor = showValue(high)
    return showValue(low) === floor ? { min: floor, max: floor } : { min: showValue(low, 'min'), max: floor }
  }

  // A token reads in its own unit, grouped as sats are and with the language's decimal mark, at two
  // places, or as many more as a range inside one cent needs to hold a figure, so neither end is
  // ever drawn past its bound, at any number of places.
  const showTokenBounds = ({ decimals, min: low, max: high }: TokenBounds): Bounds => {
    const at = (places: number, base: bigint, direction: 'up' | 'down') =>
      roundBaseUnits(base, decimals, places, direction)
    const crosses = (places: number) =>
      low !== undefined && high !== undefined && at(places, low, 'up') > at(places, high, 'down')
    let places = 2
    while (places < decimals && crosses(places)) {
      places += 1
    }
    const figure = (base: bigint, direction: 'up' | 'down') => {
      const drawn = formatBaseUnitsExact(at(places, base, direction), decimals)
      const [whole, fraction] = drawn.split('.')
      return withUnit(`${groupDigits(whole)}${fraction ? `${decimalMark()}${fraction}` : ''}`, unit)
    }
    return {
      min: low === undefined ? undefined : figure(low, 'up'),
      max: high === undefined ? undefined : figure(high, 'down'),
    }
  }

  // What the hint and the error name as the ends, each drawn on its own side.
  const drawnBounds: Bounds = tokenBounds
    ? showTokenBounds(tokenBounds)
    : min !== undefined && max !== undefined
    ? showRange(min, max)
    : {
        min: min === undefined ? undefined : showValue(min, 'min'),
        max: max === undefined ? undefined : showValue(max),
      }

  // The ends as a sentence, which wraps between its words like any prose; its figures never part, since
  // they are grouped with a no-break space.
  const boundsHint =
    drawnBounds.min !== undefined && drawnBounds.max !== undefined
      ? t('receive.range', drawnBounds)
      : drawnBounds.min !== undefined
      ? t('receive.minHint', { min: drawnBounds.min })
      : drawnBounds.max !== undefined
      ? t('receive.maxHint', { max: drawnBounds.max })
      : null

  // The typed figure in the token's base units, exactly, or null for one the token cannot hold. The
  // keypad writes a first dot as "0.", so an entry never starts with one.
  const typedBaseUnits = (raw: string, decimals: number): bigint | null =>
    toBaseUnitsExact(raw.trim().replace(',', '.'), decimals)

  const typed = entry.trim().length > 0
  // A token is read in its base units alone, and never through `parse`.
  const entrySats = typed && !tokenBounds ? toBase(entry) : null
  const tokenEntry = typed && tokenBounds ? typedBaseUnits(entry, tokenBounds.decimals) : null
  const tokenAvailable = tokenBounds?.available
  // Compared in the base unit, whichever unit is typed.
  const overAvailable =
    tokenAvailable !== undefined
      ? tokenEntry !== null && tokenEntry > tokenAvailable
      : available !== undefined && entrySats !== null && entrySats > available
  const shownError = error ?? (overAvailable ? t('errors.insufficientFunds') : null)
  // The sheet stays mounted while closed, and a typed amount outlives the close, so a balance that
  // drops under it later would otherwise say an error nobody sees.
  useAnnounced(visible ? shownError : null)
  // showValue draws sats, BTC and money only, and would name a token's balance in sats, so a token
  // keeps its own unit here. Cut at eight places rather than rounded, so typing the figure drawn never
  // passes the balance.
  const availableText = (base: number): string =>
    !satsBtcToggle && !dollars && !wholeSats
      ? withUnit(localizeAmount(cutToEightPlaces(base)), unit)
      : showValue(base)
  // A token's balance, cut at eight places on integers for the same reason.
  const tokenAvailableText = (base: bigint, decimals: number): string =>
    withUnit(localizeAmount(formatBaseUnitsExact(roundBaseUnits(base, decimals, 8, 'down'), decimals)), unit)
  let conversion: string | null = null
  if (hasFiat && entrySats !== null && entrySats > 0) {
    conversion =
      denom === 'fiat'
        ? t('receive.approxSats', { amount: formatSats(entrySats) })
        : t('receive.approxFiat', {
            amount: formatFiat(satsToFiat(entrySats, rate), fiatCurrency as FiatCurrency),
          })
  }

  function pressKey(key: KeypadKey) {
    setError(null)
    setEntry(current => pressAmountKey(current, key, { places: maxDecimals ?? Infinity }))
  }

  function switchDenom(next: Denom) {
    if (next === denom) {
      return
    }
    setError(null)
    if (entry.length > 0) {
      const sats = toBase(entry)
      setEntry(sats === null ? '' : satsToEntry(sats, next))
    }
    setDenom(next)
  }

  // A bound on one side only is named alone, or the message would name 0 as the other end.
  function refuseOutOfRange() {
    if (drawnBounds.min !== undefined && drawnBounds.max !== undefined) {
      setError(t('receive.outOfRange', drawnBounds))
    } else if (drawnBounds.min !== undefined) {
      setError(t('receive.belowMin', { min: drawnBounds.min }))
    } else if (drawnBounds.max !== undefined) {
      setError(t('receive.aboveMax', { max: drawnBounds.max }))
    }
  }

  function confirm() {
    if (!typed) {
      props.onConfirm(undefined)
      return
    }
    // A token compares in its base units and hands them on, since its bounds and its figure can hold
    // more places than a double does.
    if (props.tokenBounds) {
      const { min: low, max: high } = props.tokenBounds
      if (tokenEntry === null) {
        setError(t('receive.invalidAmount'))
        return
      }
      if (overAvailable) {
        return
      }
      if ((low !== undefined && tokenEntry < low) || (high !== undefined && tokenEntry > high)) {
        refuseOutOfRange()
        return
      }
      props.onConfirm(tokenEntry)
      return
    }
    const parsed = toBase(entry)
    if (parsed === null) {
      setError(t('receive.invalidAmount'))
      return
    }
    if (overAvailable) {
      return
    }
    if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
      refuseOutOfRange()
      return
    }
    const denomArg = satsBtcToggle ? denom : undefined
    const modeArg = chargeReceiveToggle ? mode : undefined
    if (showComment) {
      props.onConfirm(parsed, denomArg, modeArg, comment.trim() || undefined)
    } else {
      props.onConfirm(parsed, denomArg, modeArg)
    }
  }

  const denomOptions: { label: string; value: Denom }[] = [
    { label: t('common.sats'), value: 'sats' },
    { label: 'BTC', value: 'btc' },
  ]
  if (hasFiat) {
    denomOptions.push({ label: fiatSymbol(fiatCurrency as FiatCurrency), value: 'fiat' })
  }

  // Held, the title and the figure stand over the scroll, so the amount is in view whatever is scrolled.
  // The keyboard leaves the note no room under them, so they scroll with it until it goes, except under an
  // error, which is about the figure.
  const pinned = pins && (!typingNote || shownError !== null)
  const titlePinned = pinned && (held ? held.titleHeld : shares.pinsTitle)
  const overConfirm = held || typingNote ? 0 : shares.overConfirm

  const heading = title ?? t('receive.amountTitle')
  const digits = entryText(entry, satsEntry)
  // A form whose title is in the scroll is read by its title first, and the figure held over the scroll
  // comes before it, so the figure's box says both and the title in the scroll keeps quiet.
  const saysTitle = held !== null && pinned && !titlePinned
  const figureSaid = money ? `${money.before ?? ''}${digits}${money.after ?? ''}` : `${digits}\u00A0${effUnit}`

  const header = (
    <View style={last ? [styles.header, styles.headerLast] : styles.header}>
      <Txt
        role="subheading"
        lines={pins ? 1 : undefined}
        adjustsFontSizeToFit={pins}
        maxFontSizeMultiplier={large ? textScale.sheetTitleMax : undefined}
        {...(saysTitle && UNSAID)}
        style={styles.title}>
        {heading}
      </Txt>
      {/* Drawn at the icon's size so the header keeps the title's height, and reaching 44 by slop. */}
      <Touch onPress={onClose} feedback="link" label={t('common.close')} size={CLOSE_ICON} hitSlop={space.md}>
        <TabIcon name="close" color={colors.textSecondary} size={CLOSE_ICON} />
      </Touch>
    </View>
  )

  // Held, the box keeps the line's height when a long entry shrinks, or what is under it would move with
  // each digit. At large text the sheet's own form leaves the line to the engine where one multiplier says it
  // all, and on Android the figure shrinks by what that line passes the box. By the table it is held there too.
  const figure = (
    <EntryFigure
      figure={digits}
      money={money}
      unit={effUnit}
      empty={entry.length === 0}
      heldLine={held !== null || (pins && !sizes.even)}
      maxFontSizeMultiplier={held ? figureCap(held.figure, sizes) : large ? textScale.aboveKeypadMax : undefined}
      style={[
        styles.display,
        pins && styles.displayHeld,
        pins && { height: held ? held.figure : shares.figure },
        held && { marginTop: held.gaps.figure },
        pinned && !titlePinned && styles.displayFirst,
      ]}
    />
  )

  const confirmButton = (
    <GradientButton
      label={t('receive.confirmAmount')}
      onPress={confirm}
      disabled={overAvailable || (pins && shownError !== null)}
      singleLine={pins}
    />
  )

  const availableShown =
    tokenBounds && tokenAvailable !== undefined
      ? tokenAvailableText(tokenAvailable, tokenBounds.decimals)
      : available !== undefined
      ? availableText(available)
      : availableNote
  const pads = availablePads(lines)
  const padded = held && { paddingTop: pads.over, paddingBottom: pads.under }

  // The half with the keys stands at the end of the panel, over the room the other half leaves it.
  const narrow = held?.narrow
  // A line that lands wraps in a narrow half, so nothing there stands in the middle of what it leaves over.
  const spreads = halves !== null && !narrow
  const beside = halves
    ? narrow
      ? { marginStart: -narrow.reach, marginEnd: halves.keys + NARROW_GAP - narrow.reach }
      : { marginEnd: halves.keys + space.xl }
    : held?.last && { marginHorizontal: -held.last.reach }
  // Its bar stands in the sheet's margin, clear of the keys it scrolls.
  const barRoom = (sides?.gutter ?? space.xl) - (last?.reach ?? 0)
  const endHalf = halves && [styles.endHalf, { end: endSide - (narrow?.reach ?? 0), width: halves.keys }]
  const keypad = (
    <AmountKeypad
      onKey={pressKey}
      decimals={effDecimal}
      atFloor={large && held === null}
      rowHeight={held?.keyHeight}
      marginBottom={held ? undefined : UNDER_KEYPAD}
    />
  )

  const kinds = chargeReceiveToggle && (
    <View style={[styles.modeToggle, held && { marginTop: held.gaps.units }]}>
      <SegmentedControl<AmountKind>
        options={[
          { label: t('receive.modeCharge'), value: 'charge' },
          { label: t('receive.modeReceive'), value: 'receive' },
        ]}
        value={mode}
        onChange={setMode}
      />
    </View>
  )

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      closeLabel={t('common.close')}
      keyboard={showComment}
      ownScroll
      riseTo={held?.riseTo}
      snug={last ? 0 : held && held.form !== 'close' ? held.gaps.under : undefined}
      style={
        last
          ? { height: held?.riseTo }
          : halves && !typingNote && { height: halves.height + sheetFrame(bottomInset, held?.gaps.under) }
      }
      onShow={() => setShown(true)}>
      {pinned && (
        <View
          testID="amount-pinned"
          accessible={saysTitle ? true : undefined}
          accessibilityLabel={saysTitle ? `${heading}, ${figureSaid}` : undefined}
          // Each half's parts stay native views, or Android reads them by height, across the two.
          collapsable={halves ? false : undefined}
          style={[styles.pinned, spreads && styles.pinnedHalf, beside]}>
          {titlePinned && header}
          {figure}
        </View>
      )}

      {/* Placed over a box of one height, so a text that rounding leaves a pixel taller moves no key, and measured
          by its width alone. Beside the figure's box, which a screen reader takes whole. */}
      {last && (
        <View testID="amount-line" style={[styles.line, { height: last.line, marginTop: held?.gaps.conversion }, beside]}>
          {shownError || conversion ? (
            <Figure
              role={shownError ? 'caption' : 'label'}
              tone={shownError ? 'danger' : 'muted'}
              accessibilityRole={shownError ? 'alert' : undefined}
              maxFontSizeMultiplier={last.line / font.leading.sm}
              style={styles.lineText}>
              {shownError ?? conversion}
            </Figure>
          ) : null}
        </View>
      )}

      {/* Without a key of its own, so a window that changes under the note keeps the field and its keyboard.
          The scroll names no flex basis, and Yoga works that one out again on every pass. */}
      <ScrollView
        ref={scroll}
        style={[
          styles.scroll,
          held && !halves && !last && { marginBottom: held.gaps.keys - space.lg },
          beside,
          last && { marginEnd: -last.reach - barRoom },
        ]}
        contentContainerStyle={
          spreads
            ? styles.spread
            : last
            ? { paddingTop: held?.gaps.keys, paddingBottom: held?.gaps.under, paddingEnd: barRoom }
            : undefined
        }
        alwaysBounceVertical={held ? false : undefined}
        keyboardShouldPersistTaps="handled"
        persistentScrollbar={pins}
        onContentSizeChange={(_width, content) => {
          measured({ content })
          keepNoteInView()
        }}
        onLayout={event => {
          measured({ box: event.nativeEvent.layout.height })
          keepNoteInView()
        }}>
        {last && (
          <>
            <View testID="amount-keys">{keypad}</View>
            <View testID="confirm-place" style={{ marginTop: held?.gaps.confirm }}>
              {confirmButton}
            </View>
          </>
        )}

        {!titlePinned && !last && header}

        {!last && kinds}

        {!pinned && figure}

        {/* An absent line holds its own height and margin, so what is below stays put when it comes. */}
        {last ? null : conversion ? (
          <Figure role="label" tone="muted" style={[styles.conversion, held && !saysTitle && styles.conversionHeld]}>
            {conversion}
          </Figure>
        ) : (
          <View style={{ height: captionLine + (held && !saysTitle ? space.xs : space.sm) }} />
        )}

        {/* What the end half leaves over stands around the figure, half over it and half under its line. */}
        {spreads && <View style={styles.spare} />}

        {satsBtcToggle && (
          <View style={[styles.toggle, large && styles.toggleLarge, held && { marginTop: held.gaps.units }]}>
            <SegmentedControl<Denom> options={denomOptions} value={denom} onChange={switchDenom} />
          </View>
        )}

        {last && kinds}

        {boundsHint !== null ? (
          <Txt role="caption" tone="muted" style={[styles.hint, held && styles.hintHeld]}>
            {boundsHint}
          </Txt>
        ) : held && !lines.limits ? null : (
          <View style={{ height: captionLine + (held ? space.sm : space.md) }} />
        )}

        {(held ? lines.available : availableShown !== undefined) && (
          <Row
            gap="md"
            style={[
              styles.available,
              held && [
                styles.availableHeld,
                { marginTop: pads.margin, minHeight: pads.over + captionLine + pads.under },
              ],
            ]}>
            {availableShown !== undefined && (
              <Txt role="caption" tone="muted" style={[styles.availableText, padded]}>
                {t('send.available', { amount: availableShown })}
              </Txt>
            )}
            {availableShown !== undefined && onUseAll && (
              <Touch
                onPress={() => onUseAll(showComment ? comment.trim() || undefined : undefined)}
                feedback="link"
                hitSlop={held ? undefined : space.sm}
                style={held && [styles.useAllHeld, padded]}>
                <Txt role="label" tone="accent">
                  {t('send.useAll')}
                </Txt>
              </Touch>
            )}
          </Row>
        )}

        {showComment && (
          <Field
            value={comment}
            onChangeText={setComment}
            maxLength={commentMax}
            placeholder={t('send.commentPlaceholder')}
            returnKeyType="done"
            style={[styles.comment, held && lines.available && lines.useAll && styles.commentUnderLink]}
          />
        )}

        {last && header}
      </ScrollView>

      {!typingNote &&
        !last &&
        (held ? (
          <View
            testID="amount-keys"
            collapsable={halves ? false : undefined}
            style={endHalf ? [endHalf, { top: SHEET_HANDLE.snug + (narrow?.overKeys ?? 0) }] : { marginBottom: held.gaps.confirm - space.lg }}>
            {keypad}
          </View>
        ) : (
          keypad
        ))}

      {/* Beside Confirm, which raises it, and outside the scroll, which a short screen shows only in
          part. The note ends the scroll, so an error there is the first thing cut off. Where the figure
          is held it takes Confirm's place until the amount changes, as Confirm would only raise it again. */}
      {last ? null : pins ? (
        <View
          testID="confirm-place"
          collapsable={halves ? false : undefined}
          style={endHalf && held && [endHalf, { bottom: held.gaps.under + (typingNote ? 0 : bottomInset) }]}>
          {!held && <View style={{ height: overConfirm }} />}
          {confirmButton}
          {/* Keyed by the text, so a refusal that replaces another starts at its top and shows its bar. */}
          {shownError && (
            <ErrorOverConfirm
              key={shownError}
              text={shownError}
              up={visible && shown}
              centred={held !== null}
              half={narrow && halves ? halves.keys : null}
            />
          )}
        </View>
      ) : (
        <>
          {/* Kept empty at the line's height, so an error moves neither the keypad nor Confirm. */}
          <View style={{ minHeight: captionLine }}>
            {shownError && (
              <Txt role="caption" tone="danger" accessibilityRole="alert" style={styles.error}>
                {shownError}
              </Txt>
            )}
          </View>

          {confirmButton}
        </>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  scroll: {
    flexShrink: SCROLL_SHRINK,
  },
  // Sheet's gap given back, so what scrolls passes right under the figure.
  pinned: {
    marginBottom: -space.lg,
  },
  line: {
    marginBottom: -space.lg,
  },
  lineText: {
    position: 'absolute',
    start: 0,
    end: 0,
    textAlign: 'center',
  },
  // Takes half of what is left over, the scroll under it the other half, with the title at its top and the
  // figure at its foot.
  pinnedHalf: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  spread: {
    flexGrow: 1,
  },
  spare: {
    flexGrow: 1,
  },
  endHalf: {
    position: 'absolute',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  headerLast: {
    marginTop: space.lg,
  },
  // Wraps rather than pushing the close mark out of the sheet at the larger text sizes.
  title: {
    flexShrink: 1,
  },
  modeToggle: {
    marginTop: space.lg,
  },
  display: {
    marginTop: space.lg,
  },
  displayHeld: {
    alignItems: 'center',
  },
  displayFirst: {
    marginTop: 0,
  },
  // A readout, not a CTA, so muted: orange is reserved for actions.
  conversion: {
    marginTop: space.sm,
    textAlign: 'center',
  },
  conversionHeld: {
    marginTop: space.xs,
  },
  toggle: {
    marginTop: space.lg,
  },
  toggleLarge: {
    marginTop: space.sm,
  },
  hint: {
    marginTop: space.md,
    textAlign: 'center',
  },
  hintHeld: {
    marginTop: space.sm,
  },
  available: {
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: space.sm,
  },
  // Its padding is the room of the link's target, so the two texts line up from their top, and a link that
  // wraps under the figure adds no gap to it.
  availableHeld: {
    alignItems: 'flex-start',
    rowGap: 0,
  },
  availableText: {
    flexShrink: 1,
  },
  useAllHeld: {
    justifyContent: 'flex-start',
  },
  error: {
    textAlign: 'center',
  },
  // The bar is drawn over the end of the content, so the text stops short of it.
  errorContent: {
    paddingEnd: space.md,
  },
  errorContentCentred: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingStart: space.md,
  },
  overConfirm: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    start: 0,
    end: 0,
  },
  // Into the gaps around Confirm, so three lines show whole.
  overConfirmCentred: {
    top: -space.xs,
    bottom: -space.xs,
  },
  overConfirmNarrow: {
    top: -space.sm,
    bottom: -space.sm,
  },
  // No bar is drawn over a text that fits, so it takes the whole width.
  errorContentNarrow: {
    paddingStart: 0,
    paddingEnd: 0,
  },
  comment: {
    marginTop: space.sm,
  },
  commentUnderLink: {
    marginTop: 0,
  },
})
