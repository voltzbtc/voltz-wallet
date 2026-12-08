import React, { useMemo, useState } from 'react'
import { Linking, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { sparkBuyBitcoinUrl, sparkSatsfactionLink } from '../wallet/spark'
import { ReceiveHeldByExit } from '../wallet/errors'
import { openInTab } from '../wallet/browserTab'
import { deviceCountry } from '../wallet/deviceLocale'
import { onRampsFor, type OnRamp } from '../wallet/onRamps'
import { SATSFACTION_SUPPORT, widgetLang } from '../wallet/satsfactionWidget'
import { ErrorBox } from '../components/ErrorBox'
import { OnRampCard } from '../components/OnRampCard'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import type { TabIconName } from '../components/TabIcon'
import { space } from '../theme'

// Each provider hosts its purchase and the money lands at the wallet's own address, so neither fiat
// nor coins pass through Voltz and there is no spread. The app only opens the provider's page: it
// never asks a provider about an order, and only the wallet's own receive says money arrived.
// `support` is the provider's contact, named on its card; with it the line stays on the card's two
// lines in every language, measured in Figma at 280 and 322 wide.
const PROVIDERS: Record<OnRamp, { name: string; method: string; icon: TabIconName; support?: string }> = {
  satsfaction: { name: 'Satsfaction', method: 'buy.methodPix', icon: 'pix', support: SATSFACTION_SUPPORT },
  moonpay: { name: 'MoonPay', method: 'buy.methodCard', icon: 'card' },
}

export function BuyScreen(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const providers = useMemo(() => onRampsFor(deviceCountry()), [])
  const [busy, setBusy] = useState<OnRamp | null>(null)
  // The line under the cards: the page did not open, or it waits out the wallet's emergency exit.
  const [failure, setFailure] = useState<string | null>(null)

  async function open(provider: OnRamp) {
    if (busy) {
      return
    }
    setBusy(provider)
    setFailure(null)
    try {
      if (provider === 'satsfaction') {
        // No asset in the link: the page offers what Satsfaction sells right now, which the app cannot
        // know without asking Satsfaction.
        await openInTab(await sparkSatsfactionLink(undefined, widgetLang(i18n.language)))
      } else {
        await Linking.openURL(await sparkBuyBitcoinUrl())
      }
    } catch (cause) {
      setFailure(
        cause instanceof ReceiveHeldByExit
          ? t(cause.hold === 'exit' ? 'emergencyExit.receiveHeld' : 'emergencyExit.receiveHeldUnread')
          : t('buy.failed'),
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen layout="padded" scroll>
      <ScreenTitle title={t('buy.title')} subtitle={t('buy.subtitle')} />
      <View style={styles.list}>
        {providers.map(provider => {
          const { name, method, icon, support } = PROVIDERS[provider]
          return (
            <OnRampCard
              key={provider}
              name={name}
              method={t(method)}
              line={support ? t('buy.leavingAt', { provider: name, support }) : t('buy.leaving', { provider: name })}
              icon={icon}
              busy={busy === provider}
              disabled={busy !== null && busy !== provider}
              onPress={() => open(provider)}
            />
          )
        })}
      </View>
      {failure !== null && (
        <View style={styles.failure}>
          <ErrorBox message={failure} />
        </View>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  list: { gap: space.md },
  failure: { marginTop: space.md },
})
