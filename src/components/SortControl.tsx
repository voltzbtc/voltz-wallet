import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { Txt } from './Txt'
import type { ContactSort } from '../wallet/contactBook'
import { radius, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useColumnSides } from '../hooks/useWindowLayout'

type Props = { value: ContactSort; onChange: (sort: ContactSort) => void }

// "Sort by" with its two choices, small and to the trailing side, so it sits under the search without
// taking a row of its own the height of a full selector. It keeps the list's column, as the search does.
export function SortControl({ value, onChange }: Props): React.JSX.Element {
  const styles = useStyles()
  const { t } = useTranslation()
  const sides = useColumnSides(styles.line)
  const options: Array<{ sort: ContactSort; label: string }> = [
    { sort: 'name', label: t('contacts.sortName') },
    { sort: 'recent', label: t('contacts.sortRecent') },
  ]
  return (
    <View style={[styles.line, sides]} accessibilityRole="radiogroup" accessibilityLabel={t('contacts.sortBy')}>
      <Txt role="caption" tone="muted" style={styles.label}>
        {t('contacts.sortBy')}
      </Txt>
      {options.map(option => {
        const active = option.sort === value
        return (
          <Touch
            key={option.sort}
            onPress={() => onChange(option.sort)}
            feedback="surface"
            role="radio"
            state={{ selected: active, checked: active }}
            style={[styles.chip, active && styles.chipActive]}>
            <Txt role={active ? 'labelStrong' : 'label'} tone={active ? 'default' : 'muted'}>
              {option.label}
            </Txt>
          </Touch>
        )
      })}
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.xl,
    marginBottom: space.sm,
  },
  label: { flex: 1 },
  chip: {
    paddingHorizontal: space.md,
    borderRadius: radius.full,
  },
  chipActive: { backgroundColor: colors.surfaceRaised },
}))
