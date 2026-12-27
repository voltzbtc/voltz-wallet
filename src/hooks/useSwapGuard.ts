import { useRef } from 'react'

// How long a button that took another's place answers nothing. Past a double tap, so the tap after the one
// that changed the screen never answers what the change brought.
export const SWAP_GUARD_MS = 500

export type SwapGuard = {
  // Called from the layout effect of the change, so the time runs from the frame that drew it.
  arm: () => void
  // Whether it is still too soon. For `onStartShouldSetResponderCapture` of a View around the button, and
  // for the press itself.
  early: () => boolean
}

// Keeps a touch aimed at what stood in a place before from answering for what stands there now.
//
// A press fires as the finger lifts, so timing the press alone would let through a finger that came down too
// soon and lifted late. The View around the button takes such a touch for itself, and the button never hears
// of it. A press from a screen reader or a keyboard comes with no touch, so a press that costs something asks
// `early` too.
//
// Timed on the steady clock of this process, which a change of the phone's time cannot move. A wall clock set
// back inside the window would hold the button until the next change, and one set forward would let the
// second tap through.
export function useSwapGuard(): SwapGuard {
  const changedAt = useRef<number | null>(null)
  return useRef<SwapGuard>({
    arm: () => {
      changedAt.current = performance.now()
    },
    early: () => changedAt.current !== null && performance.now() - changedAt.current < SWAP_GUARD_MS,
  }).current
}
