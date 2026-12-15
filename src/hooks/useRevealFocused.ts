import { useEffect, useRef, type RefObject } from 'react'
import {
  Keyboard,
  ScrollView,
  // Read for which field has focus, never drawn.
  // eslint-disable-next-line no-restricted-imports
  TextInput,
  type HostInstance,
  type ScrollViewProps,
} from 'react-native'
import { space } from '../theme'

type RevealProps = Pick<ScrollViewProps, 'onLayout' | 'onScroll' | 'onFocus' | 'scrollEventThrottle'>

// Keeps the focused field in view in a scroll that the keyboard shrinks. The scroll takes `list` as its
// ref and spreads `scrollProps`; while not `enabled` it listens to nothing and the props are empty.
export function useRevealFocused(enabled: boolean): {
  list: RefObject<ScrollView | null>
  scrollProps: RevealProps
} {
  const list = useRef<ScrollView>(null)
  const viewport = useRef<Viewport>({ offset: 0, height: 0 })
  useEffect(() => {
    if (!enabled) {
      return
    }
    // Also on a keyboard that is already up, which iOS announces again when focus moves to another
    // field.
    const shown = Keyboard.addListener('keyboardDidShow', () => revealFocused(list.current, viewport.current))
    return () => shown.remove()
  }, [enabled])

  const scrollProps: RevealProps = enabled
    ? {
        onLayout: event => {
          const height = event.nativeEvent.layout.height
          const shrank = height < viewport.current.height
          viewport.current.height = height
          if (shrank) {
            revealFocused(list.current, viewport.current)
          }
        },
        onScroll: event => {
          viewport.current.offset = event.nativeEvent.contentOffset.y
        },
        // A field's focus bubbles up here after the field has made itself the focused input. With a
        // hardware keyboard no keyboard shows and the scroll never shrinks, so this is the only event
        // that brings a field gaining focus out from behind the footer.
        onFocus: () => revealFocused(list.current, viewport.current),
        scrollEventThrottle: 16,
      }
    : {}
  return { list, scrollProps }
}

type Viewport = { offset: number; height: number }

// What a reveal brings into view for an input when more than the input belongs to it. Field puts its
// whole group here, label, box and the line under it, so the hint under a field comes up with the box
// rather than staying behind the footer. Keyed by the input, so any other input that takes the focus
// is revealed by itself.
const revealGroups = new WeakMap<HostInstance, HostInstance>()

// Called from a field's own focus handler, which runs once its input is the focused one and before the
// focus bubbles up to the scroll.
export function revealFocusedWith(group: HostInstance | null): void {
  const input = TextInput.State.currentlyFocusedInput()
  if (input && group) {
    revealGroups.set(input, group)
  }
}

// The avoider shrinks the scroll from the bottom, and nothing scrolls a focused field that the new
// bottom edge, or a footer above the keyboard, now covers: iOS leaves it there. So once the visible
// part shrinks, and whenever a field gains focus, the focused field is brought back above that edge.
//
// The field is measured against the scroll's content view. One outside that view, such as a field in
// the footer, fails the measurement and is left alone. A sheet rendered as a child of the scroll is
// not outside it under Fabric: its Modal sits inside the content view in the shadow tree, so a field
// on the sheet can measure, and the scroll behind the sheet can move (ConvertSpark's picker search).
// The sheet is its own window, so its panel stays put and its own body brings the field into view.
function revealFocused(list: ScrollView | null, viewport: Viewport): void {
  const input = TextInput.State.currentlyFocusedInput()
  // getInnerViewRef is part of ScrollView in React Native 0.86 and missing from its .d.ts.
  const content = (list as (ScrollView & { getInnerViewRef?: () => HostInstance | null }) | null)?.getInnerViewRef?.()
  // A focus can arrive before the scroll has measured itself (a field focused as it mounts, for one),
  // and scrolling against a viewport of no height would put the field at the top.
  if (!list || !input || !content || viewport.height === 0) {
    return
  }
  const reveal = (bottom: number) => {
    if (bottom > viewport.offset + viewport.height) {
      list.scrollTo({ y: bottom - viewport.height, animated: true })
    }
  }
  input.measureLayout(
    content,
    (_x, y, _width, height) => {
      const own = y + height + space.lg
      const group = revealGroups.get(input)
      if (!group) {
        reveal(own)
        return
      }
      // The group's bottom, but never past the point where the input's top would leave the view: at
      // the largest text sizes a hint can be taller than what the keyboard leaves, and the input is
      // what is being typed in.
      group.measureLayout(
        content,
        (_gx, groupY, _gw, groupHeight) =>
          reveal(Math.min(groupY + groupHeight + space.lg, y + viewport.height)),
        () => reveal(own),
      )
    },
    () => {},
  )
}
