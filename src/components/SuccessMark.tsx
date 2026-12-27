import React, { useEffect, useRef } from 'react'
import { Animated, StyleSheet } from 'react-native'
import { useAccent } from '../wallet/dollarMode'
import { useReduceMotion } from '../hooks/useReduceMotion'
import { motion, radius, space } from '../theme'
import { animateTo } from './animateTo'
import { TabIcon } from './TabIcon'
import { useColors } from '../hooks/useTheme'

// The disc and the mark of the received overlay's badge, so a step that ends well says it in the
// look a payment already taught: a 48 mark with 24 around it is the badge's 96.
const MARK = 48
const MARK_STROKE = 3
const FROM_SCALE = 0.6

// A done step's mark: a check on a disc of the accent, grown in as it arrives. With reduced motion
// it only fades. Decorative, since the title beside it says what happened.
export function SuccessMark(): React.JSX.Element {
  const colors = useColors()
  const { fill } = useAccent()
  const reduced = useReduceMotion()
  const opacity = useRef(new Animated.Value(0)).current
  const scale = useRef(new Animated.Value(FROM_SCALE)).current

  useEffect(() => {
    animateTo(opacity, 1).start()
  }, [opacity])

  useEffect(() => {
    if (reduced) {
      scale.setValue(1)
      return
    }
    animateTo(scale, 1, motion.slow).start()
  }, [scale, reduced])

  return (
    <Animated.View
      testID="success-mark"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.disc,
        { backgroundColor: fill, opacity, transform: [{ scale }] },
      ]}>
      <TabIcon name="check" color={colors.onPrimary} size={MARK} strokeWidth={MARK_STROKE} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  disc: {
    padding: space.xl,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
