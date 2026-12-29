import React, { useEffect, useRef } from 'react'
import { Animated, StyleSheet } from 'react-native'
import { useAccent } from '../wallet/dollarMode'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { motion, radius, space } from '../theme'
import { animateTo } from './animateTo'
import { TabIcon } from './TabIcon'
import { useColors } from '../hooks/useTheme'

// The disc and the mark of the received overlay's badge, so a step that ends well says it in the
// look a payment already taught: a 48 mark with 24 around it is the badge's 96. Beside its word, where a low
// window has no height for that, it is 40.
const SIZES = {
  96: { mark: 48, stroke: 3, around: space.xl },
  40: { mark: 24, stroke: 2, around: space.sm },
} as const
const FROM_SCALE = 0.6

// A done step's mark: a check on a disc of the accent, grown in as it arrives. With reduced motion
// it only fades. Decorative, since the title beside it says what happened.
export function SuccessMark({ size = 96 }: { size?: keyof typeof SIZES }): React.JSX.Element {
  const { mark, stroke, around } = SIZES[size]
  const colors = useColors()
  const { fill } = useAccent()
  const reduced = useReduceMotion()
  const opacity = useRef(new Animated.Value(0)).current
  const grown = useRef(new Animated.Value(0)).current

  useEffect(() => {
    animateTo(opacity, 1).start()
    animateTo(grown, 1, motion.slow).start()
  }, [opacity, grown])

  const scale = grown.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 1 : FROM_SCALE, 1] })

  return (
    <Animated.View
      testID="success-mark"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.disc,
        { padding: around, backgroundColor: fill, opacity, transform: [{ scale }] },
      ]}>
      <TabIcon name="check" color={colors.onPrimary} size={mark} strokeWidth={stroke} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  disc: {
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
