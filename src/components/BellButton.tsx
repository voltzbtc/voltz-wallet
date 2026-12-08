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

// The header's way to the notifications. On its own it sits on the content's gutter; inside a group of
// header actions (`grouped`) the group carries the gutter.
export function BellButton({ grouped = false }: { grouped?: boolean }): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  return (
    <Touch
      onPress={() => navigation.navigate('Notifications')}
      feedback="link"
      hitSlop={space.md}
      label={t('notifications.title')}
      style={grouped ? undefined : styles.alone}>
      <TabIcon name="bell" color={colors.text} />
    </Touch>
  )
}

const styles = StyleSheet.create({
  alone: {
    paddingHorizontal: space.xl,
  },
})
