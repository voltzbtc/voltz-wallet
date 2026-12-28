import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Text, useFitRound, useFontScale } from './Text'
import { alpha, font, radius, space, textScale, touch } from '../theme'
import { leadingText } from '../i18n/direction'
import { makeStyles } from '../hooks/useTheme'

type Option<T extends string | number> = {
  label: string
  value: T
  // A mark before the label, for a choice between things that have one (a coin, a network).
  icon?: React.ReactNode
}

type Props<T extends string | number> = {
  options: Option<T>[]
  value: T
  onChange: (value: T) => void
  // Takes no press, and says so to the eye and to a screen reader.
  disabled?: boolean
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: Props<T>): React.JSX.Element {
  const styles = useStyles()
  // Two or three labels have room to wrap and follow the text size without limit.
  const cap = options.length > 3 ? textScale.crowdedMax : undefined
  // One size for every label, the smallest any of them came down to, since a word that shrinks alone
  // reads as a lesser choice. It only goes down, so the labels settle, and starts over when the words or
  // the text size change, and at a fit round once it has come down.
  const set = [useFontScale(), ...options.map(option => option.label)].join('\n')
  const round = useFitRound()
  const [fit, setFit] = useState<{ set: string; round: number; at: number | undefined }>({
    set,
    round,
    at: undefined,
  })
  if (fit.set !== set || (fit.at !== undefined && fit.round !== round)) {
    setFit({ set, round, at: undefined })
  }
  const lower = (to: number) => setFit(now => (to < (now.at ?? Infinity) ? { set, round, at: to } : now))
  return (
    <View style={disabled ? [styles.track, styles.inert] : styles.track}>
      {options.map(option => {
        const active = option.value === value
        return (
          <Pressable
            key={String(option.value)}
            onPress={() => onChange(option.value)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            // The segment is 40 inside a 48 track; the slop reaches the track's edge for a 48pt target.
            hitSlop={{ top: space.xs, bottom: space.xs }}
            style={({ pressed }) => [
              styles.segment,
              active && styles.segmentActive,
              pressed && !active && styles.segmentPressed,
            ]}>
            {option.icon}
            {/* Cut to one line, two options can read the same ("Auth…" twice), so the label wraps
                between words and the track grows with it. */}
            <Text
              // A label measured beside other words keeps the size it found there and does not ask again.
              key={set}
              wholeWords
              onFit={lower}
              fitAt={fit.at}
              leastScale={textScale.wordLeast}
              maxFontSizeMultiplier={cap}
              style={[leadingText(), styles.label, active && styles.labelActive]}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  // The height of every full-width selector, and the field radius, since it stacks with picker rows.
  // The segment's radius is the track's less its padding, so the two curves stay concentric.
  track: {
    flexDirection: 'row',
    minHeight: touch.selector,
    backgroundColor: colors.surfaceVariant,
    borderRadius: radius.lg,
    borderCurve: 'continuous',
    padding: space.xs,
    gap: space.xs,
  },
  inert: {
    opacity: alpha.inert,
  },
  // A row, so an optional mark sits before the label; a label alone lays out the same either way.
  segment: {
    flex: 1,
    flexDirection: 'row',
    gap: space.xs,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentActive: {
    backgroundColor: colors.segmentActive,
  },
  // A segment lights up under the finger, as a list row does, rather than fading. The chosen one keeps
  // its own fill, since pressing it again changes nothing.
  segmentPressed: {
    backgroundColor: colors.pressedOverlay,
  },
  // Shrinks beside a mark rather than pushing past the segment. Centred, since a wrapped label is as
  // wide as its segment and its short lines would otherwise sit at one side.
  label: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: font.size.sm,
    ...font.family.medium,
    color: colors.textSecondary,
  },
  labelActive: {
    color: colors.text,
  },
}))
