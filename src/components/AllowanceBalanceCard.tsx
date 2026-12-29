import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Card } from './Card'
import { Regroup } from './Regroup'
import { Skeleton } from './Skeleton'
import { TabIcon } from './TabIcon'
import { Touch } from './Touch'
import { useProvidedSizes } from './Text'
import { Txt } from './Txt'
import { GradientButton } from './GradientButton'
import { font, space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useSideBySide } from '../hooks/useSideBySide'
import { useAccent } from '../wallet/dollarMode'
import type { BalanceCard } from '../wallet/allowance'
import { usdbFigure } from '../wallet/allowanceFormat'
import { formatSats } from '../wallet/amount'

// The mark beside a 14pt label, at the default text size.
const ICON_SIZE = 16

type Props = {
  // `keep` never reaches here: the screen holds the card it showed.
  card: Exclude<BalanceCard, { show: 'keep' }>
  onActivity: () => void
  onRetry: () => void
  // Each action renders only when its handler is passed (F4 wires them with their screens).
  onAdd?: () => void
  onMoveBack?: () => void
}

/**
 * The balance for charges, account 2's USDB, as balanceCard decides it: a figure only under synced, or
 * under stale with its mark; a skeleton while waiting; no figure at all when the read failed or never
 * answered, since a folder that never synced reads zero.
 */
export function AllowanceBalanceCard({ card, onActivity, onRetry, onAdd, onMoveBack }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const { accent } = useAccent()
  const styles = useStyles()
  // Below the regroup width the link goes under the title and the actions stack across the card, so
  // neither label breaks mid-word to share the row.
  const sideBySide = useSideBySide()
  // The mark follows the label it sits beside, which scales with the system text size.
  const linkIcon = ICON_SIZE * useProvidedSizes().growth(font.size.sm)
  return (
    <Card gap="sm">
      <Regroup style={sideBySide ? styles.head : styles.headStacked}>
        <Txt role="caption" tone="muted" style={sideBySide && styles.title}>
          {t('allowance.balance.title')}
        </Txt>
        <Touch onPress={onActivity} feedback="link" hitSlop={space.md} role="button">
          <View style={styles.link}>
            <TabIcon name="document" color={accent} size={linkIcon} />
            <Txt role="labelStrong" tone="accent">
              {t('allowance.balance.activity')}
            </Txt>
          </View>
        </Touch>
      </Regroup>
      {card.show === 'loading' ? (
        <Skeleton width="45%" height={28} />
      ) : card.show === 'figure' ? (
        <View style={styles.figure}>
          <Txt role="titleStrong">{usdbFigure(card.usdb)}</Txt>
          {card.stale && (
            <Txt role="caption" tone="muted">
              {t('allowance.balance.stale')}
            </Txt>
          )}
          {card.sats > 0n && (
            <Txt role="caption" tone="muted">
              {t('allowance.balance.sats', { sats: t('home.sats', { amount: formatSats(Number(card.sats)) }) })}
            </Txt>
          )}
        </View>
      ) : (
        <View style={styles.figure}>
          <Txt role="body" tone="muted">
            {t('allowance.balance.notRead')}
          </Txt>
          <GradientButton label={t('allowance.err.retry')} variant="secondary" onPress={onRetry} />
        </View>
      )}
      {(onAdd || onMoveBack) && (
        <Regroup style={[styles.actions, !sideBySide && styles.actionsStacked]}>
          {onAdd && <GradientButton label={t('allowance.balance.add')} variant="secondary" onPress={onAdd} />}
          {onMoveBack && (
            <GradientButton label={t('allowance.balance.moveBack')} variant="secondary" onPress={onMoveBack} />
          )}
        </Regroup>
      )}
    </Card>
  )
}

const useStyles = makeStyles(() => ({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1 },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  figure: { gap: space.xs },
  actions: { flexDirection: 'row', gap: space.sm, paddingTop: space.sm },
  // No flex on the title in a column, where a zero basis would collapse it.
  headStacked: { alignItems: 'flex-start', gap: space.sm },
  actionsStacked: { flexDirection: 'column', alignItems: 'stretch' },
}))
