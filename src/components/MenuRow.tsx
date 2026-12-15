import React, { createContext, useContext, useState } from 'react'
import { View, type AccessibilityRole } from 'react-native'
import { Txt } from './Txt'
import { useFontScale } from './Text'
import { TabIcon, type TabIconName } from './TabIcon'
import { Touch } from './Touch'
import { dividerBottom, space } from '../theme'
import { useTranslation } from 'react-i18next'
import { useSideBySide } from '../hooks/useSideBySide'
import { makeStyles, useColors } from '../hooks/useTheme'

type Props = {
  label: string
  icon?: TabIconName
  leading?: React.ReactNode
  // A row without one is not a target: it draws at full strength with no press feedback, and a
  // control passed in `right`, such as a Toggle, answers on its own.
  onPress?: () => void
  // Dims the row and refuses the press, for a target that is locked for now.
  disabled?: boolean
  value?: string
  // The value is an address or a link, which has no words to wrap at: one line, cut in the middle so
  // both its start and its end stay in sight.
  valueIsAddress?: boolean
  // Defaults to a chevron when the row navigates. Pass null to drop it.
  right?: React.ReactNode
  // Only for a container padded by space.xl, since a row inside a card must not overflow it.
  bleed?: boolean
  // Pass false on the last row of a group so the hairline does not dangle over empty space.
  divider?: boolean
  // Makes assistive tech announce the active choice in a picker.
  selected?: boolean
  // For a row whose action takes something away, such as removing a photo.
  danger?: boolean
  // What assistive tech announces a pressable row as; a row that opens a web page is a link.
  role?: AccessibilityRole
}

type Fit = { at: number | undefined; lower: (to: number) => void }
const FitContext = createContext<Fit | null>(null)

// The rows of a list that read as one, such as the drawer's. A label that holds a word wider than its
// line shrinks to fit it, and drawn alone each row would settle at its own size, so a short label
// beside a long one reads as the lesser row. Inside this, every label is drawn no larger than the
// smallest any of them came down to, as the segments of a control are. It only goes down, so the
// labels settle, and starts over when the text size or the language changes.
export function MenuFit({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { i18n } = useTranslation()
  const scope = `${useFontScale()}\n${i18n.language}`
  const [fit, setFit] = useState<{ scope: string; at: number | undefined }>({ scope, at: undefined })
  if (fit.scope !== scope) {
    setFit({ scope, at: undefined })
  }
  const lower = (to: number) => setFit(now => (to < (now.at ?? Infinity) ? { scope, at: to } : now))
  return <FitContext.Provider value={{ at: fit.at, lower }}>{children}</FitContext.Provider>
}

export function MenuRow({
  label,
  icon,
  leading,
  onPress,
  disabled = false,
  value,
  valueIsAddress = false,
  right,
  bleed = false,
  divider = true,
  selected,
  danger = false,
  role,
}: Props): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const shared = useContext(FitContext)
  // Half a row holds neither the name nor the value at the largest text sizes, so there the value goes
  // under the name and each has the width between the two marks. A row without one has nothing to move.
  const sideBySide = useSideBySide()
  const stacked = value != null && !sideBySide
  const trailing =
    right !== undefined ? right : onPress ? <TabIcon name="chevron" color={colors.textSecondary} size={18} /> : null
  const style = [styles.row, bleed && styles.bleed, divider && styles.divider]
  const lead =
    leading ?? (icon && <TabIcon name={icon} color={danger ? colors.danger : colors.textSecondary} size={22} />)
  const shown =
    value != null &&
    (valueIsAddress ? (
      <Txt role="body" tone="muted" lines={1} ellipsizeMode="middle" style={stacked ? undefined : styles.value}>
        {value}
      </Txt>
    ) : (
      <Txt role="body" tone="muted" wholeWords style={stacked ? undefined : styles.value}>
        {value}
      </Txt>
    ))
  // The label fills the row, so where it sits inside that width is its alignment.
  const name = (
    <Txt
      role="body"
      tone={danger ? 'danger' : undefined}
      wholeWords
      onFit={shared?.lower}
      fitAt={shared?.at}
      style={stacked ? undefined : styles.label}>
      {label}
    </Txt>
  )
  const words = stacked ? (
    <View style={styles.stack}>
      {name}
      {shown}
    </View>
  ) : (
    <>
      {name}
      {shown}
    </>
  )
  // Never a disabled Touch, which dims the row and leaves a Toggle inside it unresponsive on iOS.
  if (!onPress) {
    return (
      <View style={style}>
        {lead}
        {words}
        {trailing}
      </View>
    )
  }
  return (
    <Touch
      onPress={onPress}
      disabled={disabled}
      feedback="row"
      role={role}
      state={selected != null ? { selected } : undefined}
      style={style}>
      {lead}
      {words}
      {trailing}
    </Touch>
  )
}

const useStyles = makeStyles(colors => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingVertical: space.lg,
  },
  // Stretching past the container padding and re-insetting runs the fill to the edges.
  bleed: {
    marginHorizontal: -space.xl,
    paddingHorizontal: space.xl,
  },
  divider: {
    ...dividerBottom(colors),
  },
  label: {
    flex: 1,
  },
  // Gives way to the label before it reaches it. The label grows from a basis of 0, so a value that
  // kept its width would take the whole row at a large text size and leave the label none.
  value: {
    maxWidth: '50%',
  },
  // Neither text takes a share here: `flex: 1` in a column starts the label with no height.
  stack: {
    flex: 1,
    gap: space.xs,
  },
}))
