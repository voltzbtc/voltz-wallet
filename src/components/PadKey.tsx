import React, { useMemo, useRef } from 'react'
import { Animated, Pressable, StyleSheet, View } from 'react-native'
import { Text } from './Text'
import { font, radius, space, textScale } from '../theme'
import { leadingText } from '../i18n/direction'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { makeStyles } from '../hooks/useTheme'

// The round key of the PIN's keypad, with its press and its size. An amount is typed on AmountKeypad.
export const PAD_KEY = 72
// How small a key is drawn under the finger.
const HELD_SCALE = 0.9
// Three keys and the two gaps between them.
export const PAD_WIDTH = PAD_KEY * 3 + space.md * 2
// The rows of the keypad, and the gaps between them.
export const PAD_ROWS = 4
export const PAD_GAPS = (PAD_ROWS - 1) * space.md

export const padStyles = StyleSheet.create({
  // A phone keypad reads 1 2 3 from the left in every language, so the grid never mirrors in RTL.
  grid: {
    direction: 'ltr',
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: PAD_WIDTH,
    alignSelf: 'center',
    justifyContent: 'center',
    gap: space.md,
  },
})

export function PadKey({
  label,
  icon,
  accessibilityLabel,
  inert,
  height = PAD_KEY,
  onPress,
}: {
  label: string
  // Drawn in place of a label, for the key that has no digit.
  icon?: React.ReactNode
  // For a key whose glyph a screen reader would read as a symbol rather than as what it does.
  accessibilityLabel?: string
  inert: boolean
  // For a keypad that works out what each row of a short window gets. The width and the full radius stay.
  height?: number
  onPress: () => void
}): React.JSX.Element {
  // With reduced motion the key does not shrink under the finger; its pressed surface stays.
  const reduced = useReduceMotion()
  const styles = useStyles()
  const held = useRef(new Animated.Value(0)).current
  const size = { height }
  // Kept between renders, since a digit typed draws every key again with its spring still running.
  const scale = useMemo(
    () => held.interpolate({ inputRange: [0, 1], outputRange: [1, reduced ? 1 : HELD_SCALE] }),
    [held, reduced],
  )
  const face =
    icon ??
    (label !== '' && (
      <Text maxFontSizeMultiplier={textScale.keypadMax} style={[leadingText(), styles.keyLabel]}>
        {label}
      </Text>
    ))
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        if (!reduced) {
          Animated.spring(held, { toValue: 1, speed: 50, bounciness: 0, useNativeDriver: true }).start()
        }
      }}
      onPressOut={() => {
        if (reduced) {
          held.setValue(0)
          return
        }
        Animated.spring(held, { toValue: 0, speed: 20, bounciness: 8, useNativeDriver: true }).start()
      }}
      disabled={inert}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      // An inert slot only holds the grid in shape, so a screen reader skips it rather than announce
      // a button with no name.
      accessible={!inert}
      importantForAccessibility={inert ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={inert}
      style={[styles.keyHit, size]}>
      {({ pressed }) => (
        <Animated.View
          style={[styles.keyWrap, size, { transform: [{ scale }] }]}>
          <View
            style={[
              styles.key,
              size,
              inert ? styles.keyEmpty : styles.keyFill,
              pressed && !inert && styles.keyPressed,
            ]}>
            {face}
          </View>
        </Animated.View>
      )}
    </Pressable>
  )
}

const useStyles = makeStyles(colors => ({
  keyHit: {
    width: PAD_KEY,
    height: PAD_KEY,
  },
  keyWrap: {
    width: PAD_KEY,
    height: PAD_KEY,
  },
  key: {
    width: PAD_KEY,
    height: PAD_KEY,
    borderRadius: radius.full,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // A solid fill on both platforms. The native glass carries a light rim of its own on iOS 26, and
  // the keys are the one place it would stand in a grid of twelve on every open.
  keyFill: {
    backgroundColor: colors.surface,
  },
  keyEmpty: {
    backgroundColor: 'transparent',
  },
  keyPressed: {
    backgroundColor: colors.pressedOverlay,
  },
  keyLabel: {
    fontSize: font.size.xxl,
    color: colors.text,
    ...font.family.medium,
  },
}))
