import React from 'react'
import { StyleSheet, View } from 'react-native'
import type { ChargeLast } from '../hooks/useChargeLayout'
import type { Scroller } from '../hooks/useRevealAnswer'
import type { SwapGuard } from '../hooks/useSwapGuard'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'
import { space } from '../theme'
import { ChargeWords } from './ChargeHalves'

type Props = {
  form: ChargeLast
  figure: React.ReactNode
  // The one line held under the figure, whose height stands whether it says anything or not.
  told: React.ReactNode
  // What scrolls starts over at its top with each.
  step: string
  guard: SwapGuard
  scroller?: Scroller
  children: React.ReactNode
}

// Charge mode in a window that holds no more than its figure: the figure and one line over a scroll with all the
// rest. The keys and the button that takes the amount are in the scroll, so neither is ever in sight without the
// figure over it.
//
// It takes no ref to the scroll, since one brought to its top by a digit or a refusal would move the keys.
export function ChargeColumn({ form, figure, told, step, guard, scroller, children }: Props): React.JSX.Element {
  const page = useWindowLayout()
  // The scroll is as wide as the window, so its bar is beside the keys and a code wider than the column is not cut.
  const sides = { paddingHorizontal: form.margin }
  const held = [sides, sidePadding(page, 'step', sides)]
  return (
    <View
      testID="charge-column"
      style={[styles.column, { paddingBottom: form.under }]}
      onStartShouldSetResponderCapture={guard.early}>
      <View style={held}>
        <View testID="charge-figure" style={[styles.figure, { height: form.figure }]}>
          {figure}
        </View>
        <View testID="charge-line" style={[styles.told, { height: form.line }]}>
          {told}
        </View>
      </View>
      <ChargeWords key={step} scroller={scroller}>
        <View style={held}>{children}</View>
      </ChargeWords>
    </View>
  )
}

const styles = StyleSheet.create({
  column: {
    flex: 1,
  },
  figure: {
    marginTop: space.xs,
  },
  told: {
    justifyContent: 'center',
  },
})
