import React, { useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { exportSizeFor, RECEIPT_PREFIX, shareAddressText, shareCardImage, sharePdfFile } from '../wallet/addressCard'
import { RECEIPT_WIDTH, receiptText, type Receipt } from '../wallet/receipt'
import { canMakePdf, printReceipt, receiptPdfName, writeReceiptPdf } from '../wallet/receiptOut'
import { space } from '../theme'
import { drawnPng } from './drawnPng'
import { ErrorBox } from './ErrorBox'
import { ExportCopy } from './ExportCopy'
import { GradientButton } from './GradientButton'
import { PaperCopy, type PaperCopyHandle } from './PaperCopy'
import { printsAgain, ReceiptAnswer } from './ReceiptAnswer'
import { ReceiptCard, receiptCardLayout, receiptCardView } from './ReceiptCard'
import { SheetBody } from './Sheet'
import { TabIcon } from './TabIcon'
import { Txt } from './Txt'
import { printLine, useCanPrint, useReceiptJobs } from '../hooks/useReceiptJobs'
import { useColors } from '../hooks/useTheme'

// The card is never drawn wider than this, so it stays a preview above the buttons.
const PREVIEW_MAX = 280
// Nor taller than this share of the window, so the buttons stay in view under a receipt whose proof and QR
// make it tall.
const PREVIEW_MAX_HEIGHT = 0.45
// The share of that height it keeps over the tallest answer, which at the largest text sizes scrolls with
// the buttons.
const PREVIEW_LEAST = 0.5

type Props = {
  receipt: Receipt
  // When the payment was made, in seconds, whose day names the PDF and the print.
  madeAt: number
}

// The receipt as it will leave the device, drawn in the detail sheet in place of the detail, so the
// person sees what goes out before choosing where. One sheet rather than a second Modal over the
// first, which iOS refuses to present while the first is still on its way. Nothing leaves from here
// but through the system share sheet or the phone's print screen, to where the person picks.
//
// The PDF and the print draw the same receipt on paper white, since a dark page wastes a printer's ink.
// No lock is read for them as the counter does, since here the phone is in its owner's hands.
export function ReceiptShare({ receipt, madeAt }: Props): React.JSX.Element {
  const colors = useColors()
  const { t } = useTranslation()
  const window = useWindowDimensions()
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  const paper = useRef<PaperCopyHandle>(null)
  const { sharing, printing, line, share, print } = useReceiptJobs<'image' | 'pdf' | 'text'>()
  const phonePrints = useCanPrint(true)
  // On iOS the PNG comes from a copy laid out at the export size; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

  const view = useMemo(() => receiptCardView(receipt, t), [receipt, t])
  const height = receiptCardLayout(view).height
  const exportSize = exportSizeFor(RECEIPT_WIDTH, height)
  // An answer takes its height, and the gap under it, from the preview, so it moves no button off the screen.
  const [answerHeight, setAnswerHeight] = useState(0)
  const tallest = window.height * PREVIEW_MAX_HEIGHT
  const room = line === null ? tallest : Math.max(tallest - answerHeight - space.lg, tallest * PREVIEW_LEAST)
  const width = Math.min(window.width - space.lg * 2, PREVIEW_MAX, (room * RECEIPT_WIDTH) / height)
  const label = t('receipt.cardLabel', { title: view.title, amount: receipt.amount })

  const shareText = (): Promise<void> =>
    share('text', async () => {
      await shareAddressText(receiptText(receipt, t))
      return null
    })

  const shareImage = (): Promise<void> =>
    share('image', async live => {
      const png = await drawnPng((fromCopy ? exportCopy : preview).current, exportSize)
      if (live()) {
        await shareCardImage(png, receiptText(receipt, t), t('receipt.share'), RECEIPT_PREFIX, live)
      }
      return null
    })

  const sharePdf = (): Promise<void> =>
    share('pdf', async live => {
      const png = await paper.current!.png(view, 'brand')
      if (!live()) {
        return null
      }
      const file = await writeReceiptPdf(png, receiptPdfName(madeAt * 1000))
      if (live()) {
        await sharePdfFile(file, receiptText(receipt, t), t('receipt.share'), view.title)
      }
      return null
    })

  const printPaper = (): Promise<void> =>
    print(async live => {
      const png = await paper.current!.png(view, 'ink')
      return live() ? printLine(await printReceipt(png, receiptPdfName(madeAt * 1000), live)) : null
    })

  const busy = sharing !== null
  const showPrint = printing || phonePrints
  const showPdf = canMakePdf()
  return (
    <SheetBody>
      <Txt role="subheading" wholeWords unspacedWraps>{t('receipt.share')}</Txt>
      <View style={styles.preview}>
        {fromCopy && (
          <ExportCopy testID="receipt-card-export">
            <ReceiptCard ref={exportCopy} view={view} width={exportSize.width} label={label} />
          </ExportCopy>
        )}
        <ReceiptCard ref={preview} view={view} width={width} label={label} />
      </View>
      {line !== null && (
        <View testID="receipt-answer" onLayout={event => setAnswerHeight(event.nativeEvent.layout.height)}>
          {line === 'notMade' ? <ErrorBox message={t('receipt.failed')} /> : <ReceiptAnswer line={line} />}
        </View>
      )}
      <GradientButton
        label={t('receipt.shareImage')}
        loading={sharing === 'image'}
        disabled={sharing === 'image'}
        icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
        onPress={shareImage}
      />
      {(showPdf || showPrint) && (
        // The paper is drawn beside the buttons that ask for it, which are on screen when they are pressed.
        <View style={styles.paper}>
          <PaperCopy ref={paper} />
          {showPdf && (
            <GradientButton
              label={t('receipt.sharePdf')}
              variant="secondary"
              loading={sharing === 'pdf'}
              disabled={busy}
              onPress={sharePdf}
            />
          )}
          {showPrint && (
            <GradientButton
              label={t(printsAgain(line) ? 'receipt.printAgain' : 'receipt.print')}
              variant="secondary"
              loading={printing}
              disabled={busy || printing}
              onPress={printPaper}
            />
          )}
        </View>
      )}
      <GradientButton
        label={t('receipt.shareText')}
        variant="secondary"
        disabled={busy}
        onPress={shareText}
      />
    </SheetBody>
  )
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
  },
  // The space SheetBody puts between its children.
  paper: {
    gap: space.lg,
  },
})
