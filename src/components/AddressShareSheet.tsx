import React, { useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { answerWithin } from '../wallet/answerWithin'
import { cardExportSize, shareAddressText, shareCardImage } from '../wallet/addressCard'
import { payLinkFor } from '../wallet/lnaddress'
import { alpha, colors, space } from '../theme'
import { AddressCard } from './AddressCard'
import { ErrorBox } from './ErrorBox'
import { GradientButton } from './GradientButton'
import { Sheet } from './Sheet'
import { TabIcon } from './TabIcon'
import { Txt } from './Txt'

// The address as the screen drew it when Share was pressed. The sheet draws and sends this one, never
// a newer or an older read, and the screen closes the sheet when its address moves away from it.
export type CardAddress = { address: string; lnurl: string }

// toDataURL answers through a callback that a view torn down mid draw never calls.
const RENDER_WAIT_MS = 5_000
// The card is never drawn wider than this, so it stays a preview beside the buttons.
const PREVIEW_MAX = 280

type Props = {
  card: CardAddress | null
  onClose: () => void
  // Asked before anything leaves the screen: false when an emergency exit holds the wallet or the card
  // is no longer the address last read for the connected wallet, and the screen then closes this sheet.
  mayShare: (card: CardAddress) => Promise<boolean>
}

export function AddressShareSheet({ card, onClose, mayShare }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const window = useWindowDimensions()
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const size = Math.min(window.width - space.lg * 2, PREVIEW_MAX)
  const exportSize = cardExportSize()
  // iOS draws an Svg's viewBox onto the view's own bounds whatever size toDataURL is asked for
  // (RNSVGSvgView drawToContext), which would leave the card in the corner of a larger PNG, so the PNG
  // comes from a copy laid out at the export size in points. Android maps the viewBox onto the bitmap
  // it is asked for (SvgView drawChildren), so the preview serves there.
  const fromCopy = Platform.OS === 'ios'

  // A sheet opened for another address starts clean.
  useEffect(() => {
    setFailure(null)
    setBusy(false)
  }, [card])

  async function send(shown: CardAddress, asImage: boolean): Promise<void> {
    // A name on the shared domain also has a payment page on the site, and the text carries its link.
    const link = payLinkFor(shown.address)
    const message = link
      ? t('receive.lnShareMessageLink', { address: shown.address, link })
      : t('receive.lnShareMessage', { address: shown.address })
    if (!(await mayShare(shown))) {
      return
    }
    if (!asImage) {
      await shareAddressText(message)
      return
    }
    const drawn = (fromCopy ? exportCopy : preview).current
    if (!drawn) {
      throw new Error('card not drawn')
    }
    const png = await answerWithin(
      new Promise<string>(resolve => drawn.toDataURL(resolve, exportSize)),
      RENDER_WAIT_MS,
    )
    if (!png) {
      throw new Error('card not drawn')
    }
    await shareCardImage(png, message, t('receive.lnShareTitle'))
  }

  function press(asImage: boolean): void {
    if (!card || busy) {
      return
    }
    const shown = card
    setFailure(null)
    setBusy(true)
    send(shown, asImage)
      // Only the kind of failure is logged, since the platform's message can carry the file's path.
      .catch((err: unknown) => {
        console.warn(`address card share failed: ${(err as Error | null)?.name ?? 'unknown'}`)
        setFailure(t('receive.lnShareFailed'))
      })
      .finally(() => setBusy(false))
  }

  return (
    <Sheet visible={card !== null} onClose={onClose} closeLabel={t('common.close')}>
      <Txt role="subheading">{t('receive.lnShareTitle')}</Txt>
      {card && (
        <View style={styles.preview}>
          {fromCopy && (
            // Under the preview, unseen, untouchable and out of the accessibility tree. iOS renders it
            // into the PNG from its own bounds, which takes no account of the layer's opacity.
            <View
              style={styles.exportCopy}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              testID="address-card-export">
              <AddressCard
                ref={exportCopy}
                address={card.address}
                qrValue={card.lnurl}
                invite={t('receive.lnShareInvite')}
                size={exportSize.width}
                label={t('receive.lnShareCardLabel', { address: card.address })}
              />
            </View>
          )}
          <AddressCard
            ref={preview}
            address={card.address}
            qrValue={card.lnurl}
            invite={t('receive.lnShareInvite')}
            size={size}
            label={t('receive.lnShareCardLabel', { address: card.address })}
          />
        </View>
      )}
      <ErrorBox message={failure} />
      <GradientButton
        label={t('receive.lnShareCard')}
        loading={busy}
        disabled={busy}
        icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
        onPress={() => press(true)}
      />
      <GradientButton
        label={t('receive.lnShareText')}
        variant="secondary"
        disabled={busy}
        onPress={() => press(false)}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
  },
  exportCopy: {
    position: 'absolute',
    top: 0,
    left: 0,
    opacity: alpha.concealed,
  },
})
