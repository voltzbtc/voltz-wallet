import React from 'react'
import { PixelRatio, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Figure } from './Amount'
import { Text, useProvidedSizes } from './Text'
import { makeStyles } from '../hooks/useTheme'
import { font } from '../theme'

// The digits of an amount and what stands beside them. `money` is a currency's own text on the side the
// language writes it, and null for a unit, which follows the digits.
export type EntryParts = { figure: string; money: { before: string; after: string } | null; unit: string }

type Props = EntryParts & {
  // Nothing typed yet, so the figure steps back.
  empty?: boolean
  // The line every other 40pt figure sits on. Left to the engine a mixed paragraph comes out taller on
  // Android, whose line carries the font's padding, and a place held at 48 then shrinks the figure.
  heldLine?: boolean
  maxFontSizeMultiplier?: number
  // The box around the paragraph, for the room a caller holds for it.
  style?: StyleProp<ViewStyle>
}

// The figure of an amount that is typed or charged, the largest thing over its keys and over its code. The
// digits and the unit are one paragraph, as in Amount, so they shrink together and never part. A unit
// drawn beside the figure keeps its width and takes the figure's room.
export function EntryFigure({
  figure,
  money,
  unit,
  empty = false,
  heldLine = false,
  maxFontSizeMultiplier,
  style,
}: Props): React.JSX.Element {
  const styles = useStyles()
  const sizes = useProvidedSizes()
  return (
    <View style={[box.row, style]}>
      <Figure
        role="display"
        tone={empty ? 'muted' : 'default'}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={heldLine && (Platform.OS === 'android' ? underItsBox(sizes.growth(font.size.display, maxFontSizeMultiplier)) : box.line)}>
        {money?.before ? <Text style={styles.unit}>{money.before}</Text> : null}
        {figure}
        {money ? (
          money.after ? <Text style={styles.unit}>{money.after}</Text> : null
        ) : (
          <Text style={styles.unit}>
            {'\u00A0'}
            {unit}
          </Text>
        )}
      </Figure>
    </View>
  )
}

const box = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center' },
  line: { lineHeight: font.leading.display },
})

// On Android React Native shrinks a figure whose line passes its box until it fits. The line keeps its height at any
// type size, so one that is a pixel too tall takes the figure down to the platform's 4pt. Line and box are each
// rounded to whole pixels, the line up and in single precision, and at some text and display sizes (120% at 450 dpi)
// it lands a pixel over a box of the same height. The line is asked for a pixel short and the place is held whole.
const underItsBox = (grown: number) => ({
  lineHeight: font.leading.display - 1 / PixelRatio.get(),
  minHeight: font.leading.display * grown,
})

const useStyles = makeStyles(colors => ({
  // A run inside the paragraph, on its baseline, so it takes no margin of its own.
  unit: {
    ...font.family.semibold,
    color: colors.textSecondary,
    fontSize: font.size.lg,
  },
}))
