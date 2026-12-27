import React from 'react'
import { StyleSheet } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useTranslation } from 'react-i18next'
import { Touch } from './Touch'
import { TabIcon } from './TabIcon'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { space } from '../theme'
import { useColors } from '../hooks/useTheme'

// The header's way to the notifications, on the content's gutter. Beside another action (`grouped`) it holds
// that place and gives the other its own side, with no reach past its box, which would take presses meant for
// the mark next to it.
export function BellButton({ grouped = false }: { grouped?: boolean }): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  return (
    <Touch
      onPress={() => navigation.navigate('Notifications')}
      feedback="link"
      hitSlop={grouped ? undefined : space.md}
      label={t('notifications.title')}
      style={grouped ? styles.grouped : styles.alone}>
      <TabIcon name="bell" color={colors.text} />
    </Touch>
  )
}

const styles = StyleSheet.create({
  alone: {
    paddingHorizontal: space.xl,
  },
  grouped: {
    paddingStart: space.sm,
    paddingEnd: space.xl,
  },
})
