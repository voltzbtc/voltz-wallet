import { useRef, useState } from 'react'
import type { LayoutChangeEvent, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PAD_GAPS, PAD_KEY, PAD_ROWS, PAD_WIDTH } from '../components/PadKey'
import { useTextSizes } from '../components/Text'
import { atLeastDefault, type TextSizes } from '../textSize'
import { font, layout, space, touch } from '../theme'
import { useWindowLayout } from './useWindowLayout'

// How the PIN screen stands in the height it gets. Android's own PIN bouncer splits on a small window
// lying down and keeps one column everywhere else, and this does the same by the room rather than by the
// device. Only the window, its insets, the text size and the title decide: what happens in the screen
// (a digit, an error, a wait, the biometric key arriving) moves no key.

// The parts whose height the screen and this file share.
export const PIN_DOT = 16
export const BIOMETRIC_ICON = 34
export const BIOMETRIC_ROW = BIOMETRIC_ICON + 2 * space.sm
// They hold the longest error a PIN itself gives in every locale at the default text size.
const ERROR_LINES = 2

// The least the asked column takes beside the keys, and the pair at that width.
const ASKED_LEAST = 200
const PAIR_LEAST = ASKED_LEAST + space.xl + PAD_WIDTH
// The most it takes, which holds the pair to a step's width.
export const ASKED_MOST = layout.step - space.xl - PAD_WIDTH

export type PinLayout = {
  // `column` keeps the gaps of a phone standing up, `tight` closes them, `folded` leaves the two rows
  // under the keys to a scroll, and `split` stands the keys beside what is asked.
  arrangement: 'column' | 'tight' | 'folded' | 'split'
  keyHeight: number
  // Held for the error whether it shows or not.
  error: number
  // Over the first part and under the last.
  top: number
  bottom: number
  // The height each of the two columns is centred in.
  room: number
}

export type PinRoom = {
  // The height the screen gets, and how much of it at the bottom lies under the window's inset.
  height: number
  covered: number
  // The window less its side insets.
  usable: number
  sizes: TextSizes
  // The title's own height, however many lines it takes.
  title: number
}

const keyIn = (room: number): number => Math.min(PAD_KEY, (room - PAD_GAPS) / PAD_ROWS)

export function pinLayout({ height, covered, usable, sizes, title }: PinRoom): PinLayout {
  const error = ERROR_LINES * atLeastDefault(sizes).line(font.size.sm, font.leading.sm)
  const forgot = Math.max(touch.min, sizes.line(font.size.sm, font.leading.sm))
  const under = space.xl + BIOMETRIC_ROW + space.md + forgot
  const column = title + space.xl + PIN_DOT + space.lg + error + space.md + space.lg + under
  const box = height - covered
  const base = { keyHeight: PAD_KEY, error, room: box - 2 * space.md }

  // Centred in all of the height, the covered part too, since the rows under the keys are taller than
  // any inset and keep the keys clear of it.
  const spare = height - column - PAD_ROWS * PAD_KEY - PAD_GAPS
  if (spare >= 2 * space.md) {
    const pad = spare >= 2 * space.xl ? space.xl : space.md
    return { ...base, arrangement: 'column', top: pad, bottom: pad }
  }

  if (usable - 2 * space.xl >= PAIR_LEAST) {
    return {
      ...base,
      arrangement: 'split',
      keyHeight: Math.max(touch.min, keyIn(base.room)),
      top: space.md,
      bottom: space.md + covered,
    }
  }

  const loose = keyIn(box - 2 * space.md - column)
  if (loose >= touch.min) {
    return { ...base, arrangement: 'column', keyHeight: loose, top: space.md, bottom: space.md + covered }
  }

  const tight = keyIn(box - 2 * space.sm - (title + space.md + PIN_DOT + space.sm + error + space.sm + under))
  if (tight >= touch.min) {
    return { ...base, arrangement: 'tight', keyHeight: tight, top: space.sm, bottom: space.sm + covered }
  }

  return { ...base, arrangement: 'folded', keyHeight: touch.min, top: space.sm, bottom: covered }
}

type Box = { width: number; height: number; y: number | null }

export type PinRoomReader = PinLayout & {
  // Of the view that fills the screen.
  frame: React.RefObject<View | null>
  onFrame: (event: LayoutChangeEvent) => void
  // The title's key and reader in one column. Beside the keys it is narrower and wraps more, and that
  // height says nothing of the column's.
  titleKey: string
  onTitle: (event: LayoutChangeEvent) => void
  onContent: (width: number, height: number) => void
  // Whether there is more than the screen shows.
  scrolls: boolean
}

export function usePinLayout(title: string): PinRoomReader {
  const { width, height, usable } = useWindowLayout()
  const sizes = useTextSizes()
  const insets = useSafeAreaInsets()
  const frame = useRef<View>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [measured, setMeasured] = useState<{ key: string; height: number } | null>(null)
  const [content, setContent] = useState(0)

  // The window less its insets until the screen is measured, which is what the lock gets.
  const under = height - insets.top
  // The layout of a turned window can be reported before the window itself, so a measure is known by its
  // size and not by the render that heard it: the screen is as wide as its window wherever it is drawn.
  const current =
    box !== null && Math.abs(box.width - width) < 1 && box.height < under + 1
      ? box
      : { height: under - insets.bottom, y: null }
  // A stack screen runs under the bottom inset and a stage of the boot stops above it.
  const covered = current.y === null ? 0 : Math.max(0, current.y + current.height - (height - insets.bottom))

  // Everything the title's wrap depends on. As its key too, so each gives a new mount, whose layout is
  // always reported and never one of the text before it.
  const drawn = sizes.drawn(font.size.xl)
  const titleKey = `${drawn}/${usable}/${title}`

  return {
    ...pinLayout({
      height: current.height,
      covered,
      usable,
      sizes,
      // One line of it until it is measured.
      title: measured?.key === titleKey ? measured.height : drawn * font.naturalLine,
    }),
    frame,
    onFrame: event => {
      const { width: wide, height: tall } = event.nativeEvent.layout
      setBox({ width: wide, height: tall, y: null })
      frame.current?.measureInWindow((_x, y) => setBox(now => now && { ...now, y }))
    },
    titleKey,
    onTitle: event => setMeasured({ key: titleKey, height: event.nativeEvent.layout.height }),
    onContent: (_width, tall) => setContent(tall),
    // Read against the last measure of the screen, whatever window it was. Under a point is the rounding
    // to pixels, and hides nothing.
    scrolls: box !== null && content > box.height + 1,
  }
}
