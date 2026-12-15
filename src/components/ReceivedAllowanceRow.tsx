import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { TabIcon } from './TabIcon'
import { Notice } from './Notice'
import { GradientButton } from './GradientButton'
import { Regroup } from './Regroup'
import { alpha, dividerBottom, radius, space } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import { useSideBySide } from '../hooks/useSideBySide'
import { maxThisCharge, remainingOf, statusKey, type AllowanceView } from '../wallet/allowance'
import { usdbFigure } from '../wallet/allowanceFormat'

// What sits under the row for its own pair: a charge still being checked, or one whose deadline passed
// with no end, which alone offers History and Start over (D-d, D-p).
export type ReceivedRowBlock =
  | { kind: 'inDoubt'; amount: bigint }
  | { kind: 'lapsed'; amount: bigint; onHistory: () => void; onStartOver: () => void }

// A charge a resume settled in this opening, shown once on its row (D-n).
export type ReceivedRowOutcome = { kind: 'received' | 'notCharged'; amount: bigint }

type Props = {
  view: AllowanceView
  name: string
  // The expiry as the screen formats dates.
  until: string
  divider: boolean
  // Charge answers only when the row's state, the record and the exit hold all allow it.
  chargeable: boolean
  onCharge: () => void
  block: ReceivedRowBlock | null
  outcome: ReceivedRowOutcome | null
}

/**
 * One allowance granted to this wallet (T8): who pays, what one charge and the rest may take by the
 * operator's count, until when, and Charge. The pair's own block and outcome sit under it, so a second
 * pair in doubt never borrows its words or its buttons.
 */
export function ReceivedAllowanceRow({ view, name, until, divider, chargeable, onCharge, block, outcome }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  // Below the regroup width Cobrar goes under the text at the row's width, so the text keeps the
  // whole width and no word of it breaks to make room for the chip.
  const sideBySide = useSideBySide()
  const unlimited = t('allowance.row.unlimited')
  // The figure per charge is what one charge can take now, never above what is left; a row no longer
  // active can take nothing, so it keeps its terms beside its status.
  const most = view.status === 'active' ? maxThisCharge(view) : view.maxPerPayment
  const per = most === null ? unlimited : usdbFigure(most)
  const remaining = remainingOf(view)
  const left = remaining === null ? unlimited : usdbFigure(remaining)
  return (
    <View style={[styles.pair, divider && styles.divider]}>
      <Regroup style={sideBySide ? styles.row : styles.stacked}>
        <View style={sideBySide ? styles.text : styles.textStacked}>
          <Txt role="bodyBold" lines={1}>
            {name}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.received.limits', { per, remaining: left })}
          </Txt>
          <Txt role="caption" tone="muted">
            {t('allowance.received.until', { date: until })}
          </Txt>
          {view.status !== 'active' && (
            <Txt role="caption" tone="muted">
              {t(statusKey(view.status, false))}
            </Txt>
          )}
          {outcome && (
            <Txt role="caption" tone={outcome.kind === 'received' ? 'success' : 'muted'}>
              {outcome.kind === 'received'
                ? t('allowance.charge.received', { amount: usdbFigure(outcome.amount) })
                : t('allowance.charge.notCharged')}
            </Txt>
          )}
        </View>
        <Touch
          onPress={onCharge}
          disabled={!chargeable}
          feedback="surface"
          role="button"
          state={{ disabled: !chargeable }}
          style={[styles.chip, !sideBySide && styles.chipStacked, !chargeable && styles.inactive]}
        >
          <View style={[styles.chipInner, !sideBySide && styles.chipInnerStacked]}>
            <TabIcon name="dollar" color={colors.text} size={16} />
            <Txt role="label">{t('allowance.charge.button')}</Txt>
          </View>
        </Touch>
      </Regroup>
      {block && (
        <View style={styles.block}>
          <Notice>
            <Txt role="body">
              {t(block.kind === 'inDoubt' ? 'allowance.received.inDoubt' : 'allowance.received.lapsed', {
                amount: usdbFigure(block.amount),
              })}
            </Txt>
          </Notice>
          {block.kind === 'lapsed' && (
            <>
              <GradientButton
                label={t('allowance.received.seeHistory')}
                variant="secondary"
                icon={<TabIcon name="history" color={colors.text} size={18} />}
                onPress={block.onHistory}
              />
              <GradientButton
                label={t('allowance.received.startOver')}
                variant="secondary"
                icon={<TabIcon name="refresh" color={colors.text} size={18} />}
                onPress={block.onStartOver}
              />
            </>
          )}
        </View>
      )}
    </View>
  )
}

const useStyles = makeStyles(colors => ({
  // One divider per pair, under its block, so the block reads as the row's own.
  pair: { paddingVertical: space.md, gap: space.md },
  divider: dividerBottom(colors),
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { flex: 1, gap: space.xs },
  // No flex in a column, where a zero basis would let the text collapse under the chip.
  stacked: { gap: space.md },
  textStacked: { gap: space.xs },
  chip: {
    borderRadius: radius.full,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  chipInner: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  chipStacked: { alignSelf: 'stretch' },
  // The label wraps inside the chip rather than past it, centred across the row.
  chipInnerStacked: { justifyContent: 'center', flexWrap: 'wrap' },
  inactive: { opacity: alpha.disabled },
  block: { gap: space.md },
}))
