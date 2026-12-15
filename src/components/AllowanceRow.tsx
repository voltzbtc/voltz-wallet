import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { Regroup } from './Regroup'
import { NAME_LINES } from './assetRowHeight'
import { dividerBottom, radius, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useSideBySide } from '../hooks/useSideBySide'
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
  // Below the regroup width the status goes under the text, so the text keeps the whole width and no
  // word of it breaks to make room for the chip.
  const sideBySide = useSideBySide()
  const total = view.maxTotal === null ? t('allowance.row.unlimited') : usdbFigure(view.maxTotal)
  const active = view.status === 'active'
  return (
    <Touch onPress={onPress} feedback="row">
      <Regroup style={[sideBySide ? styles.row : styles.stacked, divider && styles.divider]}>
        <View style={sideBySide ? styles.text : styles.textStacked}>
          <Txt role="bodyBold" lines={sideBySide ? 1 : NAME_LINES}>
            {name}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.row.limits', { total, date: until })}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.row.used', { used: usdbAmount(view.spentAmount), total })}
          </Txt>
        </View>
        <View style={[styles.chip, !sideBySide && styles.chipStacked]}>
          <Txt role="labelStrong" tone={active && !revoking ? 'success' : revoking ? 'default' : 'muted'}>
            {t(statusKey(view.status, revoking))}
          </Txt>
        </View>
      </Regroup>
    </Touch>
  )
}

const useStyles = makeStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  divider: dividerBottom(colors),
  text: { flex: 1, gap: space.xs },
  // No flex in a column, where a zero basis would let the text collapse under the chip.
  stacked: { gap: space.md, paddingVertical: space.md },
  textStacked: { gap: space.xs },
  chip: { borderRadius: radius.full, backgroundColor: colors.surfaceRaised, paddingHorizontal: space.md, paddingVertical: space.xs },
  // As wide as its label, at the start side, rather than stretched across the column.
  chipStacked: { alignSelf: 'flex-start' },
}))
