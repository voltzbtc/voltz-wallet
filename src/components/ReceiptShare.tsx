import React, { useMemo, useRef, useState } from 'react'
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { answerWithin } from '../wallet/answerWithin'
import { exportSizeFor, RECEIPT_PREFIX, shareAddressText, shareCardImage } from '../wallet/addressCard'
import {
  RECEIPT_WIDTH,
  receiptIdLabel,
  receiptQrLevel,
  receiptQrNote,
  receiptRowLabel,
  receiptText,
  receiptTitle,
  type Receipt,
} from '../wallet/receipt'
import { space } from '../theme'
import { ErrorBox } from './ErrorBox'
import { ExportCopy } from './ExportCopy'
import { GradientButton } from './GradientButton'
import { ReceiptCard, receiptCardLayout, type ReceiptCardView } from './ReceiptCard'
import { TabIcon } from './TabIcon'
import { Txt } from './Txt'
import { useColors } from '../hooks/useTheme'

// toDataURL answers through a callback that a view torn down mid draw never calls.
const RENDER_WAIT_MS = 5_000
// The card is never drawn wider than this, so it stays a preview above the buttons.
const PREVIEW_MAX = 280
// Nor taller than this share of the window, so both buttons stay in view under a receipt whose proof
// and QR make it tall.
const PREVIEW_MAX_HEIGHT = 0.45

// The receipt as it will leave the device, drawn in the detail sheet in place of the detail, so the
// person sees what goes out before choosing where. One sheet rather than a second Modal over the
// first, which iOS refuses to present while the first is still on its way. Nothing is sent from here
// but through the system share sheet, to the app the person picks.
export function ReceiptShare({ receipt }: { receipt: Receipt }): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const window = useWindowDimensions()
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // On iOS the PNG comes from a copy laid out at the export size; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

  const view = useMemo<ReceiptCardView>(
    () => ({
      title: receiptTitle(receipt, t),
      amount: receipt.amount,
      rows: receipt.rows.map(row => ({ label: receiptRowLabel(row.key, t), value: row.value })),
      ids: receipt.ids.map(id => ({ label: receiptIdLabel(id.key, t), value: id.value })),
      qr: receipt.qr
        ? { payload: receipt.qr.payload, level: receiptQrLevel(receipt.qr.kind), note: receiptQrNote(receipt.qr.kind, t) }
        : null,
    }),
    [receipt, t],
  )
  const height = receiptCardLayout(view).height
  const exportSize = exportSizeFor(RECEIPT_WIDTH, height)
  const width = Math.min(
    window.width - space.lg * 2,
    PREVIEW_MAX,
    (window.height * PREVIEW_MAX_HEIGHT * RECEIPT_WIDTH) / height,
  )
  const label = t('receipt.cardLabel', { title: view.title, amount: receipt.amount })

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
          <ExportCopy testID="receipt-card-export">
            <ReceiptCard ref={exportCopy} view={view} width={exportSize.width} label={label} />
          </ExportCopy>
        )}
        <ReceiptCard ref={preview} view={view} width={width} label={label} />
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
})
