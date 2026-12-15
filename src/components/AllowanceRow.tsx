import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { dividerBottom, radius, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { statusKey, type AllowanceView } from '../wallet/allowance'
import { usdbAmount, usdbFigure } from '../wallet/allowanceFormat'

type Props = {
  view: AllowanceView
  name: string
  // The expiry as the screen formats dates.
  until: string
  revoking: boolean
  divider: boolean
  onPress: () => void
}

/** One authorization the wallet granted: its name, limits, what the operator counts as used, and its status. */
export function AllowanceRow({ view, name, until, revoking, divider, onPress }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const total = view.maxTotal === null ? t('allowance.row.unlimited') : usdbFigure(view.maxTotal)
  const active = view.status === 'active'
  return (
    <Touch onPress={onPress} feedback="row">
      <View style={[styles.row, divider && styles.divider]}>
        <View style={styles.text}>
          <Txt role="bodyBold" lines={1}>
            {name}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.row.limits', { total, date: until })}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.row.used', { used: usdbAmount(view.spentAmount), total })}
          </Txt>
        </View>
        <View style={styles.chip}>
          <Txt role="labelStrong" tone={active && !revoking ? 'success' : revoking ? 'default' : 'muted'}>
            {t(statusKey(view.status, revoking))}
          </Txt>
        </View>
      </View>
    </Touch>
  )
}

const useStyles = makeStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  divider: dividerBottom(colors),
  text: { flex: 1, gap: space.xs, minWidth: 0 },
  chip: { borderRadius: radius.full, backgroundColor: colors.surfaceRaised, paddingHorizontal: space.md, paddingVertical: space.xs },
}))
