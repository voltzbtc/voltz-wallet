import { useCallback, useMemo, useRef, type RefCallback } from 'react'
import type { LayoutChangeEvent, ScrollView, ScrollViewProps } from 'react-native'
import { space } from '../theme'
import { useReduceMotion } from './useReduceMotion'

/** What a scrolling Screen hands its scroll view, for a hook that moves it. */
export type Scroller = { ref: RefCallback<ScrollView> } & Pick<
  ScrollViewProps,
  'onLayout' | 'onScroll' | 'scrollEventThrottle'
>

type RevealAnswer = {
  scroller: Scroller
  /** On the block that stays in sight above the answer, a direct child of the scroll's content. */
  onBlock: (event: LayoutChangeEvent) => void
  /** On the answer's place inside that block. */
  onPlace: (event: LayoutChangeEvent) => void
  /** On the answer itself, which can be shorter than its place. */
  onAnswer: (event: LayoutChangeEvent) => void
}

const UNPLACED = { offset: 0, body: 0, block: 0, place: 0, answer: 0 }

/**
 * Brings an answer that lands under the footer into view, by the least that shows it and never so far
 * that the top of the block above it leaves the screen. Nothing moves for an answer already in view, and
 * nothing ever scrolls back.
 *
 * It moves on a layout, and an answer that takes another's place at the same height reports none, so its
 * view is keyed by its words and mounts again.
 */
export function useRevealAnswer(answered: boolean): RevealAnswer {
  const reduced = useReduceMotion()
  const list = useRef<ScrollView>(null)
  const at = useRef({ ...UNPLACED })
  const latest = useRef({ answered, reduced })
  latest.current = { answered, reduced }

  const reveal = useCallback(() => {
    const { offset, body, block, place, answer } = at.current
    if (!latest.current.answered || body === 0 || answer === 0) {
      return
    }
    const past = block + place + answer - body
    const y = Math.min(past, block - space.sm)
    if (past > offset && y > offset) {
      list.current?.scrollTo({ y, animated: !latest.current.reduced })
    }
  }, [])

  return useMemo(
    () => ({
      scroller: {
        // A scroll that mounts again starts at its top, with every part still to report its place.
        ref: scroll => {
          list.current = scroll
          at.current = { ...UNPLACED }
        },
        onLayout: event => {
          at.current.body = event.nativeEvent.layout.height
          reveal()
        },
        onScroll: event => {
          at.current.offset = event.nativeEvent.contentOffset.y
        },
        scrollEventThrottle: 16,
      },
      onBlock: event => {
        at.current.block = event.nativeEvent.layout.y
        reveal()
      },
      onPlace: event => {
        at.current.place = event.nativeEvent.layout.y
        reveal()
      },
      onAnswer: event => {
        at.current.answer = event.nativeEvent.layout.height
        reveal()
      },
    }),
    [reveal],
  )
}
