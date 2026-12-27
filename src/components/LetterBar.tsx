import React, { useMemo, useRef, useState } from 'react'
import { PanResponder, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Txt } from './Txt'
import { LETTER_BUBBLE, LetterBubble } from './LetterBubble'
import { space, touch } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useColumnSides } from '../hooks/useWindowLayout'

// The touch strip is wider than the letters, which sit in the screen's 24 margin and are too small to
// be aimed at one by one; the finger slides along the strip instead.
export const LETTER_STRIP = touch.min
const LETTER_STEP = 16

type Props = {
  letters: readonly string[]
  // Called with the letter's index each time the finger, or a screen reader swipe, reaches another one.
  onLetter: (index: number) => void
  style?: StyleProp<ViewStyle>
}

// The index down the trailing edge of the list's column, in the column's own gutter. Placed with `end`, so a
// right-to-left layout puts it on the left. For a screen reader it is one adjustable control, each swipe one letter.
export function LetterBar({ letters, onLetter, style }: Props): React.JSX.Element {
  const styles = useStyles()
  const { t } = useTranslation()
  const edge = useColumnSides()
  const [height, setHeight] = useState(0)
  const [stripY, setStripY] = useState(0)
  const [at, setAt] = useState<number | null>(null)
  const [fingerY, setFingerY] = useState(0)
  // Read inside the responder, which is made once.
  const live = useRef({ letters, onLetter, height, at })
  live.current = { letters, onLetter, height, at }

  const reach = (y: number) => {
    const { letters: now, height: tall, at: was, onLetter: report } = live.current
    if (tall <= 0 || now.length === 0) {
      return
    }
    const index = Math.min(now.length - 1, Math.max(0, Math.floor((y / tall) * now.length)))
    setFingerY(Math.min(tall, Math.max(0, y)))
    if (index !== was) {
      live.current.at = index
      setAt(index)
      report(index)
    }
  }

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // The list under it must not take the gesture back once a finger is on the letters.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e: GestureResponderEvent) => reach(e.nativeEvent.locationY),
        onPanResponderMove: (e: GestureResponderEvent) => reach(e.nativeEvent.locationY),
        onPanResponderRelease: () => {
          live.current.at = null
          setAt(null)
        },
        onPanResponderTerminate: () => {
          live.current.at = null
          setAt(null)
        },
      }),
    [],
  )

  // A swipe moves from the letter last reached, or from the first.
  const [spoken, setSpoken] = useState(0)
  const step = (by: number) => {
    const next = Math.min(letters.length - 1, Math.max(0, spoken + by))
    setSpoken(next)
    onLetter(next)
  }

  return (
    <View style={[styles.host, edge && { end: edge.paddingEnd }, style]} pointerEvents="box-none">
      <View
        {...responder.panHandlers}
        testID="letter-bar"
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('contacts.letters')}
        accessibilityValue={{ text: letters[spoken] }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        onLayout={event => {
          setHeight(event.nativeEvent.layout.height)
          setStripY(event.nativeEvent.layout.y)
        }}
        style={[styles.strip, { height: letters.length * LETTER_STEP }]}>
        {letters.map((letter, index) => (
          // The strip is what the finger touches, so a letter never becomes the target and moves locationY.
          <View key={letter} pointerEvents="none" style={styles.slot}>
            <Txt role="micro" tone={index === at ? 'accent' : 'muted'}>
              {letter}
            </Txt>
          </View>
        ))}
      </View>
      {at !== null && (
        <LetterBubble
          letter={letters[at]}
          style={[styles.bubble, { top: stripY + fingerY - LETTER_BUBBLE / 2 }]}
        />
      )}
    </View>
  )
}

const useStyles = makeStyles(() => ({
  host: {
    position: 'absolute',
    end: 0,
    justifyContent: 'center',
  },
  // Shrinks to the room it has on a short screen; the index is read against the height it was given.
  strip: {
    width: touch.min,
    maxHeight: '100%',
    alignItems: 'flex-end',
  },
  // The letters in the 24 margin at the trailing edge.
  slot: {
    flex: 1,
    width: space.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Beside the finger, on the side away from the edge.
  bubble: {
    position: 'absolute',
    end: LETTER_STRIP + space.sm,
  },
}))
