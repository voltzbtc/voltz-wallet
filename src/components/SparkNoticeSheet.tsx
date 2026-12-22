import React from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Sheet } from './Sheet'
import { Txt } from './Txt'
import { TabIcon, type TabIconName } from './TabIcon'
import { GradientButton } from './GradientButton'
import { space } from '../theme'
import { makeStyles, useColors } from '../hooks/useTheme'

type Props = {
  visible: boolean
  onTurnOn: () => void
  onClose: () => void
}

// What changes before the notice for Spark payments is turned on, said before the switch moves: the Voltz
// reader sees the wallet, it can only look, deleting the app does not end it, it holds on every phone, and
// with several wallets on a phone only the open one gets it, since the gateway keeps one wallet per device
// token (docs/push-notifications.md). That last fact is a conditional, so it shows without reading the list.
export function SparkNoticeSheet({ visible, onTurnOn, onClose }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const styles = useStyles()
  const colors = useColors()
  const fact = (icon: TabIconName, text: string) => (
    <View style={styles.fact}>
      <TabIcon name={icon} color={colors.textSecondary} size={18} />
      <Txt role="caption" tone="muted" style={styles.factText}>
        {text}
      </Txt>
    </View>
  )
  return (
    <Sheet visible={visible} onClose={onClose} closeLabel={t('common.close')}>
      <Txt role="subheading" wholeWords unspacedWraps>
        {t('notifications.sparkSheetTitle')}
      </Txt>
      <Txt role="body" tone="muted">
        {t('notifications.sparkSheetBody')}
      </Txt>
      <View style={styles.facts}>
        {fact('eye', t('notifications.sparkFactReader'))}
        {fact('bell', t('notifications.sparkFactApp'))}
        {fact('globe', t('notifications.sparkFactEvery'))}
        {fact('globe', t('notifications.sparkFactOpenWallet'))}
      </View>
      <GradientButton label={t('notifications.sparkTurnOn')} onPress={onTurnOn} />
      <GradientButton label={t('notifications.sparkNotNow')} variant="secondary" onPress={onClose} />
    </Sheet>
  )
}

const useStyles = makeStyles(() => ({
  facts: {
    gap: space.md,
  },
  fact: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
  },
  factText: {
    flex: 1,
  },
}))
