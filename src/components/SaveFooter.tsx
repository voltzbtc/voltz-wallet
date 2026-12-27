import React, { useLayoutEffect, useRef } from 'react'
import { View } from 'react-native'
import { FooterAnswer } from './Screen'
import { GradientButton } from './GradientButton'
import { useSwapGuard } from '../hooks/useSwapGuard'
import { space } from '../theme'
import { makeStyles } from '../hooks/useTheme'

// Save for an edit screen, passed as Screen's `footer`, which stays fixed under the body. It is there only
// while the screen differs from what was saved, and it comes and goes in room under the body, so nothing
// in the body moves: Remove stays where the finger expects it, and while Save is up the body scrolls by
// the footer's height more, so Remove can still be reached above it.
//
// Where the phone is short, the footer comes up over the last of the body, Remove included. A tap that
// was on its way to Remove then lands on Save, so Save ignores touches for its first half second
// (useSwapGuard). The guard runs on every phone: it costs nothing where the footer lands in empty room, and
// whether it does depends on the body's height, which differs by screen, language and text size.
//
// The footer is always an element, never undefined, since Screen lays a footer out in a different tree
// and switching trees would remount the body and drop the focused field and its keyboard.
export function SaveFooter({
  shown,
  label,
  onPress,
  loading = false,
  disabled = false,
  answer,
}: {
  shown: boolean
  label: string
  onPress: () => void
  loading?: boolean
  // For a form shown with Save from the start, a new contact's, while what it holds cannot be saved yet.
  disabled?: boolean
  // What the last save or removal answered, drawn above Save, and kept when Save goes.
  answer?: React.ReactNode
}): React.JSX.Element {
  const styles = useStyles()
  const guard = useSwapGuard()
  const up = useRef(false)
  useLayoutEffect(() => {
    up.current = shown
    if (shown) {
      guard.arm()
    }
  }, [shown, guard])

  function press() {
    if (disabled || !up.current || guard.early()) {
      return
    }
    onPress()
  }

  if (!shown && !answer) {
    // The gap after the body, which a footer's own padding is otherwise. Screen leaves the body none.
    return <View style={styles.rest} />
  }
  return (
    <View style={styles.footer}>
      {answer ? <FooterAnswer>{answer}</FooterAnswer> : null}
      {shown ? (
        <View onStartShouldSetResponderCapture={guard.early}>
          <GradientButton label={label} onPress={press} loading={loading} disabled={disabled} />
        </View>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles(() => ({
  // space.xl on every side of a 52 button, the footer's 100.
  footer: { padding: space.xl, gap: space.md },
  rest: { height: space.xl },
}))
