import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { Keyboard } from 'react-native'
import type { TextInputRef } from '../components/Text'

// How long after a sheet reports itself shown its field asks for the keyboard, and how long after that
// it asks again when none came. The second look waits past the keyboard's own way in, or a keyboard still
// rising would be sent back.
export const FOCUS_AFTER_MS = 150
export const FOCUS_AGAIN_MS = 500

// For a sheet that opens on a field to type in. A Modal's `autoFocus` fires before its window is on
// screen, and at `onShow` Android has not yet given that window the input: the field takes the focus and
// the request for the keyboard is dropped with no error (`Ignoring showSoftInput() as view=... is not
// served`). A moment later both work, and since how long that takes is the phone's, one more try follows
// when no keyboard is up. It lets the field go first, because a field that already holds the focus asks for
// nothing.
//
// `onShow` goes on the Sheet and `field` on the Field. `open` is whether the field is there to type in,
// and a sheet that closes in between asks for nothing.
export function useFocusOnShow(open: boolean): { field: RefObject<TextInputRef | null>; onShow: () => void } {
  const field = useRef<TextInputRef | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stop = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  useEffect(() => {
    if (open) {
      return stop
    }
  }, [open, stop])

  const onShow = useCallback(() => {
    if (!open) {
      return
    }
    stop()
    timer.current = setTimeout(() => {
      field.current?.focus()
      timer.current = setTimeout(() => {
        if (!Keyboard.isVisible()) {
          field.current?.blur()
          field.current?.focus()
        }
      }, FOCUS_AGAIN_MS)
    }, FOCUS_AFTER_MS)
  }, [open, stop])

  return { field, onShow }
}
