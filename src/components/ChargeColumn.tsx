import React from 'react'
import { StyleSheet, View, type ScrollView } from 'react-native'
import type { Scroller } from '../hooks/useRevealAnswer'
import type { SwapGuard } from '../hooks/useSwapGuard'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'
import { font, space } from '../theme'
import { ChargeWords } from './ChargeHalves'
import { SuccessMark } from './SuccessMark'
import { Txt } from './Txt'

type Props = {
  // The box of the figure, the margin at each side and what is under it all.
  form: { figure: number; margin: number; under: number }
  figure: React.ReactNode
  // What is held under the figure, at a height of its own.
  held: React.ReactNode
  // The step's last button, where it is held under what scrolls.
  last?: React.ReactNode
  // The last thing that scrolls stands on its bottom edge while there is room.
  spread?: boolean
  // What scrolls starts over at its top with each.
  step: string
  guard: SwapGuard
  list?: React.RefObject<ScrollView | null>
  scroller?: Scroller
  // What scrolls takes for itself a touch this answers, over the guard of the whole.
  early?: () => boolean
  children: React.ReactNode
}

// Charge mode in a low window with one column: the figure and one row under it, held over a scroll with the rest.
//
// On the amount and on the code the row is a line. The keys and the button that takes the amount are in the scroll
// there, so neither is ever in sight without the figure over it, and `list` is not given, since a scroll brought to
// its top by a digit or a refusal would move the keys. On Paid the row is the mark and the word.
export function ChargeColumn({
  form,
  figure,
  held,
  last,
  spread = false,
  step,
  guard,
  list,
  scroller,
  early,
  children,
}: Props): React.JSX.Element {
  const page = useWindowLayout()
  // The scroll is as wide as the window, so its bar is beside the keys and a code wider than the column is not cut.
  const sides = { paddingHorizontal: form.margin }
  const column = [sides, sidePadding(page, 'step', sides)]
  return (
    <View
      testID="charge-column"
      style={[styles.column, { paddingBottom: form.under }]}
      onStartShouldSetResponderCapture={guard.early}>
      <View style={column}>
        <View testID="charge-figure" style={[styles.figure, { height: form.figure }]}>
          {figure}
        </View>
        {held}
      </View>
      <ChargeWords key={step} list={list} scroller={scroller} spread={spread}>
        <View style={spread ? [column, styles.spread] : column} onStartShouldSetResponderCapture={early}>
          {children}
        </View>
      </ChargeWords>
      {last !== undefined && (
        <View testID="charge-last" style={[column, styles.last]}>
          {last}
        </View>
      )}
    </View>
  )
}

// The one line under the figure, whose height stands whether it says anything or not. What it says is laid over the
// box and measured by its width alone, since Android rounds a line up to a whole pixel, and one held to the box it
// passes falls to the platform's floor.
export function ChargeLine({ height, children }: { height: number; children: React.ReactNode }): React.JSX.Element {
  return (
    <View testID="charge-line" style={{ height }}>
      <View style={styles.said}>{children}</View>
    </View>
  )
}

// The word that ends a sale beside its mark, on one line that shrinks to the row's width and height.
export function PaidRow({ label, height }: { label: string; height: number }): React.JSX.Element {
  return (
    <View testID="paid" style={[styles.paid, { height }]}>
      <SuccessMark size={40} />
      <Txt
        role="title"
        accessibilityRole="header"
        lines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={height / (font.size.xxl * font.naturalLine)}
        style={styles.label}>
        {label}
      </Txt>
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
  said: {
    position: 'absolute',
    start: 0,
    end: 0,
  },
  paid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  label: {
    flexShrink: 1,
  },
  spread: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  last: {
    paddingVertical: space.sm,
  },
})
