import React, { useRef, useState } from 'react'
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { answerWithin } from '../wallet/answerWithin'
import { exportSizeFor, RECEIPT_PREFIX, shareAddressText, shareCardImage } from '../wallet/addressCard'
import {
  RECEIPT_HEIGHT,
  RECEIPT_WIDTH,
  receiptRowLabel,
  receiptText,
  receiptTitle,
  type Receipt,
} from '../wallet/receipt'
import { alpha, colors, space } from '../theme'
import { ErrorBox } from './ErrorBox'
import { GradientButton } from './GradientButton'
import { ReceiptCard } from './ReceiptCard'
import { TabIcon } from './TabIcon'
import { Txt } from './Txt'

// toDataURL answers through a callback that a view torn down mid draw never calls.
const RENDER_WAIT_MS = 5_000
// The card is never drawn wider than this, so it stays a preview above the buttons.
const PREVIEW_MAX = 280

// The receipt as it will leave the device, drawn in the detail sheet in place of the detail, so the
// person sees what goes out before choosing where. One sheet rather than a second Modal over the
// first, which iOS refuses to present while the first is still on its way. Nothing is sent from here
// but through the system share sheet, to the app the person picks.
export function ReceiptShare({ receipt }: { receipt: Receipt }): React.JSX.Element {
  const { t } = useTranslation()
  const window = useWindowDimensions()
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const width = Math.min(window.width - space.lg * 2, PREVIEW_MAX)
  const exportSize = exportSizeFor(RECEIPT_WIDTH, RECEIPT_HEIGHT)
  // iOS draws an Svg's viewBox onto the view's own bounds whatever size toDataURL is asked for, so the
  // PNG comes from a copy laid out at the export size in points; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

  const title = receiptTitle(receipt, t)
  const rows = receipt.rows.map(row => ({ label: receiptRowLabel(row.key, t), value: row.value }))
  const label = t('receipt.cardLabel', { title, amount: receipt.amount })

  async function send(asImage: boolean): Promise<void> {
    const message = receiptText(receipt, t)
    if (!asImage) {
      await shareAddressText(message)
      return
    }
    const drawn = (fromCopy ? exportCopy : preview).current
    if (!drawn) {
      throw new Error('receipt not drawn')
    }
    const png = await answerWithin(
      new Promise<string>(resolve => drawn.toDataURL(resolve, exportSize)),
      RENDER_WAIT_MS,
    )
    if (!png) {
      throw new Error('receipt not drawn')
    }
    await shareCardImage(png, message, t('receipt.share'), RECEIPT_PREFIX)
  }

  function press(asImage: boolean): void {
    if (busy) {
      return
    }
    setFailure(null)
    setBusy(true)
    send(asImage)
      // Only the kind of failure is logged, since the platform's message can carry the file's path.
      .catch((err: unknown) => {
        console.warn(`receipt share failed: ${(err as Error | null)?.name ?? 'unknown'}`)
        setFailure(t('receipt.failed'))
      })
      .finally(() => setBusy(false))
  }

  // A scroll, so the buttons stay in reach on a short screen or at a large text size.
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Txt role="subheading">{t('receipt.share')}</Txt>
      <View style={styles.preview}>
        {fromCopy && (
          // Under the preview, unseen, untouchable and out of the accessibility tree. iOS renders it into
          // the PNG from its own bounds, which takes no account of the layer's opacity.
          <View
            style={styles.exportCopy}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID="receipt-card-export">
            <ReceiptCard
              ref={exportCopy}
              title={title}
              amount={receipt.amount}
              rows={rows}
              width={exportSize.width}
              label={label}
            />
          </View>
        )}
        <ReceiptCard ref={preview} title={title} amount={receipt.amount} rows={rows} width={width} label={label} />
      </View>
      <ErrorBox message={failure} />
      <GradientButton
        label={t('receipt.shareImage')}
        loading={busy}
        disabled={busy}
        icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
        onPress={() => press(true)}
      />
      <GradientButton
        label={t('receipt.shareText')}
        variant="secondary"
        disabled={busy}
        onPress={() => press(false)}
      />
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  body: {
    gap: space.lg,
  },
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
