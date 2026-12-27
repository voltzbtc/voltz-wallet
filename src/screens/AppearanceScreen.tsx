import React from 'react'
import { useTranslation } from 'react-i18next'
import { MenuRow } from '../components/MenuRow'
import { Screen } from '../components/Screen'
import { TabIcon } from '../components/TabIcon'
import { useAppearancePref } from '../hooks/useTheme'
import { APPEARANCES, chooseAppearance, type AppearancePref } from '../wallet/appearance'
import { useAccent } from '../wallet/dollarMode'

export const APPEARANCE_LABEL: Record<AppearancePref, string> = {
  dark: 'settings.appearanceDark',
  light: 'settings.appearanceLight',
  system: 'settings.appearanceSystem',
}

// Dark, light or the phone's. The app repaints at the tap, and the choice is kept for the next launch.
export function AppearanceScreen(): React.JSX.Element {
  const { t } = useTranslation()
  const current = useAppearancePref()
  const { accent } = useAccent()
  return (
    <Screen scroll layout="padded">
      {APPEARANCES.map((pref, index) => (
        <MenuRow
          key={pref}
          bleed
          divider={index < APPEARANCES.length - 1}
          selected={current === pref}
          label={t(APPEARANCE_LABEL[pref])}
          onPress={() => {
            chooseAppearance(pref).catch(() => undefined)
          }}
          right={current === pref ? <TabIcon name="check" color={accent} size={20} /> : null}
        />
      ))}
    </Screen>
  )
}
