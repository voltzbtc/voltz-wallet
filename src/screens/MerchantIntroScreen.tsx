import React, { useCallback, useEffect, useState } from 'react'
import { Platform, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Card } from '../components/Card'
import { Row } from '../components/Row'
import { Notice } from '../components/Notice'
import { TabIcon, type TabIconName } from '../components/TabIcon'
import { Txt } from '../components/Txt'
import { GradientButton } from '../components/GradientButton'
import { ErrorBox } from '../components/ErrorBox'
import { space } from '../theme'
import { makeStyles } from '../hooks/useTheme'
import { useAccent } from '../wallet/dollarMode'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { resolveDefaultFiat } from '../wallet/deviceLocale'
import { getActiveWalletId } from '../wallet/walletRegistry'
import { PRIMARY_ID } from '../wallet/seed'
import { ChargeModeHeldByExit, chargeModeHeld, startChargeMode } from '../wallet/merchantMode'

// What turning charge mode on means, read before the phone is handed over, and its one way on. Once
// the mode starts, App takes the navigator down for the charge screen (App.tsx, onChargeModeChanged),
// so this screen never sees its own success.
export function MerchantIntroScreen(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { accent } = useAccent()
  const styles = useStyles()
  const [currency, setCurrency] = useState<string>(() => resolveDefaultFiat(i18n.language))
  // Null while the wallet's exit is read; a read that fails holds the start, as an unreadable plan does.
  const [held, setHeld] = useState<boolean | null>(null)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    resolveDisplayCurrency(i18n.language)
      .then(cur => live && setCurrency(cur))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [i18n.language])

  useFocusEffect(
    useCallback(() => {
      let live = true
      getActiveWalletId()
        .then(id => chargeModeHeld(id ?? PRIMARY_ID))
        .catch(() => true)
        .then(answer => live && setHeld(answer))
      return () => {
        live = false
      }
    }, []),
  )

  async function start(): Promise<void> {
    setStarting(true)
    setFailed(false)
    try {
      await startChargeMode((await getActiveWalletId()) ?? PRIMARY_ID)
    } catch (err) {
      if (err instanceof ChargeModeHeldByExit) {
        setHeld(true)
      } else {
        console.warn(`charge mode not started: ${(err as Error)?.message ?? String(err)}`)
        setFailed(true)
      }
      setStarting(false)
    }
  }

  const facts: { icon: TabIconName; text: string }[] = [
    { icon: 'currency', text: t('merchant.introCan', { currency }) },
    { icon: 'eye-off', text: t('merchant.introCannot') },
    { icon: 'lock', text: t('merchant.introExit') },
  ]

  return (
    <Screen
      scroll
      layout="padded"
      footer={
        <View style={styles.footer}>
          {held ? (
            <Notice>
              <Txt role="caption">{t('merchant.exitHeld')}</Txt>
            </Notice>
          ) : (
            <GradientButton label={t('merchant.start')} disabled={held !== false} loading={starting} onPress={start} />
          )}
        </View>
      }>
      <ScreenTitle title={t('merchant.introTitle')} subtitle={t('merchant.introBody')} />
      <Card padding="inset">
        {facts.map((fact, i) => (
          <Row key={fact.icon} pad="default" gap="md" divider={i < facts.length - 1}>
            <TabIcon name={fact.icon} color={accent} size={20} />
            <Txt role="body" style={styles.factText}>
              {fact.text}
            </Txt>
          </Row>
        ))}
      </Card>
      <Txt role="caption" tone="muted" style={styles.tip}>
        {t(Platform.OS === 'ios' ? 'merchant.introPinIos' : 'merchant.introPinAndroid')}
      </Txt>
      {failed && <ErrorBox message={t('merchant.startFailed')} style={styles.error} />}
    </Screen>
  )
}

const useStyles = makeStyles(colors => ({
  factText: {
    flex: 1,
    color: colors.text,
  },
  tip: {
    marginTop: space.sm,
  },
  error: {
    marginTop: space.lg,
  },
  // Screen's footer spans the screen's width, so the footer pads its own action.
  footer: {
    padding: space.xl,
  },
}))
