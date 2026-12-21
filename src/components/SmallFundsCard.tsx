import React from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { SparkDeposit } from '../wallet/spark'
import { formatSats } from '../wallet/amount'
import { space } from '../theme'
import { Card } from './Card'
import { DirectionBadge } from './DirectionBadge'
import { Txt } from './Txt'

type Props = {
  // The deposits a read listed; only those refused for dust are summed here.
  deposits: SparkDeposit[]
  // A hidden balance hides this figure too, since it is money of the wallet's.
  hidden?: boolean
  style?: StyleProp<ViewStyle>
}

// The deposits refused for dust, summed. Their count is outpoints, which may come from different
// payers, and the SDK claims each one again on every sync, so the copy says only where they stand at
// the current fee: no button, no promise that they arrive and none that they are lost. Nothing is
// stored, so the card leaves on the first read that no longer lists them.
export function SmallFundsCard({ deposits, hidden = false, style }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const small = deposits.filter(d => d.stage === 'tooSmall')
  if (small.length === 0) {
    return null
  }
  const amount = hidden ? '••••' : formatSats(small.reduce((total, d) => total + d.amountSat, 0))
  // One part has a sentence of its own: in a language whose only plural category is `other`, a count
  // of 1 would otherwise read as several.
  const body =
    small.length === 1
      ? t('deposits.smallBodyOne', { amount })
      : // The count still picks the plural form, while `replace` masks the number drawn when hidden.
        t('deposits.smallBody', {
          count: small.length,
          replace: { amount, count: hidden ? '••' : small.length },
        })
  return (
    <Card style={[styles.card, style]}>
      <DirectionBadge direction="received" muted />
      <View style={styles.text}>
        <Txt role="bodyBold">{t('deposits.smallTitle')}</Txt>
        <Txt role="caption" tone="muted">
          {body}
        </Txt>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  text: {
    flex: 1,
    gap: space.xs,
  },
})
