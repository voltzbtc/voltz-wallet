import React, { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { Platform, ScrollView, StyleSheet, View, type LayoutChangeEvent, type TextProps } from 'react-native'
import type { StartHalf } from '../hooks/useChargeLayout'
import { useRefusalSize } from '../hooks/useRefusalSize'
import type { Scroller } from '../hooks/useRevealAnswer'
import type { SwapGuard } from '../hooks/useSwapGuard'
import { useWindowLayout } from '../hooks/useWindowLayout'
import { space } from '../theme'
import { Card } from './Card'

type Props = {
  height: number
  // From the usable start of the window to the first half.
  before: number
  // Between the two, where they stand closer than two columns do.
  apart?: number
  start: { width: number; children: React.ReactNode }
  end: { width: number; height: number; children: React.ReactNode }
  // Whether a touch comes too soon after a change (useSwapGuard). The code and the keys stand in one another's
  // place, so the end half takes such a touch for itself.
  early: SwapGuard['early']
}

// Charge mode in two sides, the merchant's at the start and the counter's at the end, on every step. It
// measures nothing and knows no step, so any layout that splits the screen the same way hands it two sides.
//
// Neither half is flattened, so a screen reader is through with the first before it meets the second.
export function ChargeHalves({ height, before, apart, start, end, early }: Props): React.JSX.Element {
  const { inset } = useWindowLayout()
  return (
    <View
      testID="charge-halves"
      style={[styles.halves, { height, paddingStart: inset.start + before }, apart !== undefined && { gap: apart }]}>
      <View testID="charge-start" collapsable={false} style={{ width: start.width, height }}>
        {start.children}
      </View>
      <View
        testID="charge-end"
        collapsable={false}
        style={[styles.end, { width: end.width, height: end.height }]}
        onStartShouldSetResponderCapture={early}>
        {end.children}
      </View>
    </View>
  )
}

// Rests a scroll at its end while it holds an answer, so the answer is whole and what is over it leaves first,
// or at the answer's first line where that alone is taller than the scroll. Each part is told as it is laid out.
function useRest(
  list: RefObject<ScrollView | null>,
  answered: boolean,
): (part: Partial<Record<'body' | 'content' | 'answer', number>>) => void {
  const at = useRef({ body: 0, content: 0, answer: 0 })
  return part => {
    Object.assign(at.current, part)
    const { body, content, answer: first } = at.current
    if (answered && body > 0 && content > body && first > 0) {
      list.current?.scrollTo({ y: Math.min(content - body, first - space.lg), animated: false })
    }
  }
}

// What scrolls under a held figure. iOS shows its indicator only while a finger is down and Android keeps its
// own drawn, so on iOS it is flashed once for each height that passes the area.
export function ChargeWords({
  list,
  scroller,
  spread = false,
  answer,
  onArea,
  children,
}: {
  list?: RefObject<ScrollView | null>
  scroller?: Scroller
  // The last thing it holds stands on its bottom edge while there is room.
  spread?: boolean
  // What became of the last press, on the bottom edge over the buttons, where the scroll rests (useRest).
  answer?: React.ReactNode
  // Told of the height it has on screen.
  onArea?: (height: number) => void
  children: React.ReactNode
}): React.JSX.Element {
  const own = useRef<ScrollView>(null)
  const rest = useRest(own, Boolean(answer))
  const area = useRef(0)
  const flashedAt = useRef(0)
  const { ref: scrolled, onLayout, ...moves } = scroller ?? {}
  // One callback for as long as the list is the same, since a scroller takes each call for a list that mounted.
  const hold = useCallback(
    (node: ScrollView | null) => {
      own.current = node
      if (list) {
        list.current = node
      }
      scrolled?.(node)
    },
    [list, scrolled],
  )
  return (
    <ScrollView
      ref={hold}
      testID="charge-words"
      style={styles.words}
      contentContainerStyle={[spread && styles.spread, answer ? styles.filled : undefined]}
      alwaysBounceVertical={false}
      persistentScrollbar
      {...moves}
      onLayout={event => {
        area.current = event.nativeEvent.layout.height
        onLayout?.(event)
        rest({ body: area.current })
        onArea?.(area.current)
      }}
      onContentSizeChange={(_width, content) => {
        const passes = content > area.current && area.current > 0
        if (passes && content !== flashedAt.current && Platform.OS === 'ios') {
          own.current?.flashScrollIndicators()
        }
        flashedAt.current = passes ? content : 0
        rest({ content })
      }}>
      {children}
      {answer ? (
        <>
          <View style={styles.apart} />
          <View testID="charge-words-answer" onLayout={event => rest({ answer: event.nativeEvent.layout.y })}>
            {answer}
          </View>
        </>
      ) : null}
    </ScrollView>
  )
}

// ChargeWords under the figure of the least form, which can be one line tall. A refusal that wraps past it is
// drawn smaller until it is whole there, and is left to the scroll only past the least size (useRefusalSize).
// `refusal` names the one told and what its size depends on, and is null for a line that is none.
export function ChargeToldWords({
  list,
  refusal,
  line,
  told,
  children,
}: {
  list: RefObject<ScrollView | null>
  refusal: string | null
  // The least height of the line, so what is under it stays where it is.
  line: number
  told: (refused?: Pick<TextProps, 'style' | 'onLayout'>) => React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const { style, shrinks } = useRefusalSize(refusal)
  const place = useRef({ area: 0, end: 0, of: refusal })
  // The end of a refusal that is gone, or of a size that is, says nothing of the one that comes.
  const placed = (next: { area: number } | { end: number }): void => {
    const { area, end, of } = place.current
    const now = { area, end: of === refusal ? end : 0, of: refusal, ...next }
    place.current = shrinks(now.area, now.end) ? { ...now, end: 0 } : now
  }
  return (
    <ChargeWords list={list} spread onArea={area => placed({ area })}>
      <View key={refusal ?? 'line'} style={[styles.told, { minHeight: line }]}>
        {refusal === null
          ? told()
          : told({
              style,
              onLayout: ({ nativeEvent: { layout } }) => placed({ end: space.xs + layout.y + layout.height }),
            })}
      </View>
      {children}
    </ChargeWords>
  )
}

type StartProps = {
  shares: StartHalf
  // Of the figure and of the header, so what each draws never moves what is under it. Neither, where the
  // header stands over both sides.
  headerHeight?: number
  header?: React.ReactNode
  figure: React.ReactNode
  words: React.ReactNode
  // Told under the words and over the controls (ChargeWords).
  answer?: React.ReactNode
  // From top to bottom. The last is in sight whatever scrolls. Each is keyed by what it does, or React would
  // hand the button of one action to the next, along with the finger and the reader's focus still on it.
  controls: React.ReactNode[]
  // Over the first of them, and between two.
  over: number
  between?: number
  guard: SwapGuard
  // The step, so what scrolls starts over at its top with each.
  step: string
  list?: RefObject<ScrollView | null>
  scroller?: Scroller
}

// The merchant's half: the header, the figure held under it, what is said of the charge and the step's
// controls. The controls of one step stand where another's did, the unit switch among them, so the half takes
// for itself a touch that comes too soon after a change (useSwapGuard). The others joining what scrolls, or
// leaving it, is such a change with no other step.
export function ChargeStart({
  shares,
  headerHeight,
  header,
  figure,
  words,
  answer,
  controls,
  over,
  between = space.sm,
  guard,
  step,
  list,
  scroller,
}: StartProps): React.JSX.Element {
  const drawn = controls.filter(Boolean)
  // Only as it changes: the step or the form that brings the half up starts the guard itself, and a charge being
  // made is no step, so one that fails leaves the keys as ready as they were.
  const joined = useRef(shares.joined)
  useLayoutEffect(() => {
    if (joined.current !== shares.joined) {
      joined.current = shares.joined
      guard.arm()
    }
  }, [shares.joined, guard])
  return (
    <>
      {shares.headerHeld && <View style={[styles.header, { height: headerHeight }]}>{header}</View>}
      <View style={styles.guarded} onStartShouldSetResponderCapture={guard.early}>
        <View testID="charge-figure" style={{ height: shares.figure, marginTop: shares.air }}>
          {figure}
        </View>
        <ChargeWords key={step} list={list} scroller={scroller} answer={answer}>
          {words}
          {shares.joined && <View style={{ marginTop: space.md, gap: between }}>{drawn.slice(0, -1)}</View>}
          {!shares.headerHeld && header}
        </ChargeWords>
        <View testID="charge-controls" style={{ marginTop: over, gap: between }}>
          {shares.joined ? drawn.slice(-1) : drawn}
        </View>
      </View>
    </>
  )
}

// A box of the counter's half, which scrolls inside itself where a short window cuts what it holds. With an
// `answer` it rests on it (useRest).
export function HalfBox({
  answer,
  children,
}: {
  answer?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const list = useRef<ScrollView>(null)
  const rest = useRest(list, Boolean(answer))
  const height = (event: LayoutChangeEvent): number => event.nativeEvent.layout.height
  return (
    <Card padding="none" style={styles.box}>
      <ScrollView
        ref={list}
        testID="charge-box"
        alwaysBounceVertical={false}
        persistentScrollbar
        contentContainerStyle={styles.boxed}
        onLayout={event => rest({ body: height(event) })}
        onContentSizeChange={(_width, content) => rest({ content })}>
        <View style={styles.middle}>{children}</View>
        {answer ? (
          <View
            testID="charge-box-answer"
            style={styles.answer}
            onLayout={event => rest({ answer: event.nativeEvent.layout.y })}>
            {answer}
          </View>
        ) : null}
      </ScrollView>
    </Card>
  )
}

// The same box with nothing that scrolls, for what is sized to stand whole in it.
export function StillBox({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <Card padding="none" style={[styles.box, styles.still]}>
      {children}
    </Card>
  )
}

const styles = StyleSheet.create({
  halves: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.xl,
  },
  // The keys and Charge stand on the bottom edge, and so does the air a full row of keys leaves.
  end: {
    justifyContent: 'flex-end',
    alignItems: 'stretch',
  },
  told: {
    marginTop: space.xs,
  },
  // Exit is at the bottom of it, so a way back over the title never moves Exit.
  header: {
    justifyContent: 'flex-end',
  },
  guarded: {
    flex: 1,
  },
  words: {
    flex: 1,
  },
  spread: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  // What the answer stands on the bottom edge of, and the least space over it.
  filled: {
    flexGrow: 1,
  },
  apart: {
    flexGrow: 1,
    minHeight: space.xl,
  },
  box: {
    flex: 1,
    overflow: 'hidden',
  },
  still: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxed: {
    flexGrow: 1,
    padding: space.lg,
  },
  middle: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  answer: {
    marginTop: space.md,
  },
})
