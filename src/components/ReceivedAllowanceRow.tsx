import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { Txt } from './Txt'
import { TabIcon } from './TabIcon'
import { Notice } from './Notice'
import { GradientButton } from './GradientButton'
import { Regroup } from './Regroup'
import { NAME_LINES } from './assetRowHeight'
import { alpha, dividerBottom, radius, space, touch } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'
import { useSideBySide } from '../hooks/useSideBySide'
import { useAnnounced } from '../hooks/useAnnounced'
import { maxThisCharge, remainingOf, statusKey, type AllowanceView } from '../wallet/allowance'
import { usdbFigure } from '../wallet/allowanceFormat'

// What sits under the row for its own pair: a charge still being checked, or one whose deadline passed
// with no end, which alone offers History and Start over (D-d, D-p). `notOver` is a Start over that did
// not go through.
export type ReceivedRowBlock =
  | { kind: 'inDoubt'; amount: bigint }
  | { kind: 'lapsed'; amount: bigint; notOver: boolean; onHistory: () => void; onStartOver: () => void }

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
 * operator's count, until when, and Charge. One no longer active takes no charge, so it draws the terms
 * it was given and its status, with no figure left and no Charge. The pair's own block and outcome sit
 * under it, so a second pair in doubt never borrows its words or its buttons.
 */
export function ReceivedAllowanceRow({ view, name, until, divider, chargeable, onCharge, block, outcome }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  // Below the regroup width Cobrar goes under the text at the row's width, so the text keeps the
  // whole width and no word of it breaks to make room for the chip.
  const sideBySide = useSideBySide()
  const unlimited = t('allowance.row.unlimited')
  const active = view.status === 'active'
  const figure = (units: bigint | null) => (units === null ? unlimited : usdbFigure(units))
  const notOver = block?.kind === 'lapsed' && block.notOver ? t('store.retry') : null
  useAnnounced(notOver)
  return (
    <View style={[styles.pair, divider && styles.divider]}>
      <Regroup style={sideBySide ? styles.row : styles.stacked}>
        <View style={sideBySide ? styles.text : styles.textStacked}>
          <Txt role="bodyBold" lines={sideBySide ? 1 : NAME_LINES}>
            {name}
          </Txt>
          {active ? (
            <>
              {/* The figure per charge is what one charge can take now, never above what is left. */}
              <Txt role="caption" tone="muted">
                {t('allowance.received.limits', { per: figure(maxThisCharge(view)), remaining: figure(remainingOf(view)) })}
              </Txt>
              <Txt role="caption" tone="muted">
                {t('allowance.received.until', { date: until })}
              </Txt>
            </>
          ) : (
            <>
              <Txt role="caption" tone="muted">
                {t('allowance.row.limits', { total: figure(view.maxTotal), date: until })}
              </Txt>
              <Txt role="caption" tone="muted">
                {t(statusKey(view.status, false))}
              </Txt>
            </>
          )}
          {outcome && (
            <Txt role="caption" tone={outcome.kind === 'received' ? 'success' : 'muted'}>
              {outcome.kind === 'received'
                ? t('allowance.charge.received', { amount: usdbFigure(outcome.amount) })
                : t('allowance.charge.notCharged')}
            </Txt>
          )}
        </View>
        {active && (
          <Touch
            onPress={onCharge}
            disabled={!chargeable}
            feedback="surface"
            role="button"
            state={{ disabled: !chargeable }}
            style={[styles.chip, !sideBySide && styles.chipStacked, !chargeable && styles.inactive]}
          >
            <View style={[styles.chipInner, !sideBySide && styles.chipInnerStacked]}>
              <TabIcon name="dollar" color={colors.text} size={18} />
              <Txt role="label">{t('allowance.charge.button')}</Txt>
            </View>
          </Touch>
        )}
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
          {/* A Notice rather than an ErrorBox, whose red caption loses its contrast on the list's card. */}
          {notOver !== null && (
            <Notice tone="danger">
              <Txt role="body">{notOver}</Txt>
            </Notice>
          )}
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
  // surfaceRaised is the one fill that holds on the card the row sits on.
  chip: {
    justifyContent: 'center',
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceRaised,
  },
  chipInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  chipStacked: { alignSelf: 'stretch' },
  // The label wraps inside the chip rather than past it.
  chipInnerStacked: { flexWrap: 'wrap' },
  inactive: { opacity: alpha.disabled },
  block: { gap: space.md },
}))
