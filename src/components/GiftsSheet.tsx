import React, { useEffect, useRef, useState } from 'react'
import { Linking, ScrollView, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { GIFTS_SUPPORT, GIFTS_URL } from '../wallet/gifts'
import { ErrorBox } from './ErrorBox'
import { GradientButton } from './GradientButton'
import { Notice } from './Notice'
import { Sheet } from './Sheet'
import { Txt } from './Txt'
import { space } from '../theme'

type Props = {
  visible: boolean
  onClose: () => void
}

// What a person reads before leaving for Bitrefill's site: whose store it is, that Voltz earns nothing
// on it, and that a failed Lightning order does not come back to the wallet by itself. The sheet closes
// once the browser has the page, and stays open when it cannot be opened, so the failure shows where the
// press was. It says nothing about an order afterwards: the app only ever sees the invoice it pays.
export function GiftsSheet({ visible, onClose }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  // Two taps can land before the render that disables the button, so the guard cannot be state.
  const asking = useRef(false)
  // Counts closings. The browser can fail after the sheet was cancelled or locked away, even after it
  // opened again, and that failure belongs to an opening nobody sees any more.
  const closings = useRef(0)

  useEffect(() => {
    if (!visible) {
      closings.current += 1
      setFailed(false)
    }
  }, [visible])

  const close = () => {
    setFailed(false)
    onClose()
  }

  async function open() {
    if (asking.current) {
      return
    }
    asking.current = true
    const shownIn = closings.current
    setOpening(true)
    setFailed(false)
    try {
      await Linking.openURL(GIFTS_URL)
      close()
    } catch {
      if (shownIn === closings.current) {
        setFailed(true)
      }
    } finally {
      asking.current = false
      setOpening(false)
    }
  }

  return (
    <Sheet visible={visible} onClose={close} closeLabel={t('common.cancel')}>
      {/* Under the sheet's cap, since at the largest text sizes the warning would push Continue out of
          reach. */}
      <ScrollView contentContainerStyle={styles.body}>
        <Txt role="subheading">{t('gifts.title')}</Txt>
        <Txt role="body" tone="muted">
          {t('gifts.body')}
        </Txt>
        <Notice>
          <Txt role="body">{t('gifts.refund', { support: GIFTS_SUPPORT })}</Txt>
        </Notice>
        <ErrorBox message={failed ? t('gifts.failed') : null} />
        <GradientButton label={t('gifts.continue')} loading={opening} onPress={open} />
        <GradientButton label={t('common.cancel')} variant="secondary" onPress={close} />
      </ScrollView>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  // The sheet's own gap, which a child scroll does not inherit.
  body: { gap: space.lg },
})
