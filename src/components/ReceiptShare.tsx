import React, { useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { asData } from '../i18n/direction'
import { exportSizeFor, RECEIPT_PREFIX, shareAddressText, shareCardImage, sharePdfFile } from '../wallet/addressCard'
import { RECEIPT_WIDTH, receiptText, receiptTitle, type Receipt } from '../wallet/receipt'
import { canMakePdf, printReceipt, receiptPdfName, writeReceiptPdf } from '../wallet/receiptOut'
import type { TextSizes } from '../textSize'
import { font, space, touch } from '../theme'
import { drawnPng } from './drawnPng'
import { ErrorBox } from './ErrorBox'
import { ExportCopy } from './ExportCopy'
import { GradientButton } from './GradientButton'
import { PaperCopy, type PaperCopyHandle } from './PaperCopy'
import { printsAgain, ReceiptAnswer, useAnswerSaid } from './ReceiptAnswer'
import { ReceiptCard, receiptCardLayout, receiptCardView } from './ReceiptCard'
import { SheetBody, sheetRoom } from './Sheet'
import { TabIcon } from './TabIcon'
import { useTextSizes } from './Text'
import { Txt } from './Txt'
import { printLine, useCanPrint, useReceiptJobs } from '../hooks/useReceiptJobs'
import { useColors } from '../hooks/useTheme'

// The card is never drawn wider than this, so it stays a preview above the buttons.
const PREVIEW_MAX = 280
// Nor taller than what the title and the buttons leave of the sheet, so a receipt whose proof and QR make it
// tall cuts no button. It keeps this share of the window where the largest text leaves less, and the sheet
// scrolls.
const PREVIEW_LEAST = 0.2
// The share of its height it keeps over the tallest answer, which at the largest text sizes scrolls with
// the buttons.
const PREVIEW_UNDER_ANSWER = 0.5

type Props = {
  receipt: Receipt
  // When the payment was made, in seconds, whose day names the PDF and the print.
  madeAt: number
}

// The height of one line of a text that names no leading, before it is laid out.
const lineOf = (size: number, sizes: TextSizes): number => sizes.drawn(size) * font.naturalLine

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
  const sizes = useTextSizes()
  const insets = useSafeAreaInsets()
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  const paper = useRef<PaperCopyHandle>(null)
  const { sharing, printing, line, share, print } = useReceiptJobs<'image' | 'pdf' | 'text'>()
  // The box of a receipt that was not made says its own.
  useAnswerSaid(line === 'notMade' ? null : line)
  const phonePrints = useCanPrint(true)
  // On iOS the PNG comes from a copy laid out at the export size; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

  const view = useMemo(() => receiptCardView(receipt, t), [receipt, t])
  const height = receiptCardLayout(view).height
  const exportSize = exportSizeFor(RECEIPT_WIDTH, height)
  const showPrint = printing || phonePrints
  const showPdf = canMakePdf()
  const buttons = 2 + (showPdf ? 1 : 0) + (showPrint ? 1 : 0)
  // A label can take two lines, so what stands around the preview is measured. Until it is, and in the render
  // that adds Print, it is added up as if each label took one line.
  const [titleHeight, setTitleHeight] = useState<number | null>(null)
  const [actions, setActions] = useState<{ buttons: number; height: number } | null>(null)
  const title = titleHeight ?? lineOf(font.size.lg, sizes)
  const button = Math.max(touch.action, 2 * touch.actionPad + lineOf(font.size.base, sizes))
  const actionsHeight = actions?.buttons === buttons ? actions.height : buttons * (button + space.lg) - space.lg
  // Whole points, so rounding to the screen's pixels never makes a body that fits scroll.
  const left = Math.floor(sheetRoom(window.height, insets.bottom) - title - actionsHeight - 2 * space.lg)
  const tallest = Math.max(left, window.height * PREVIEW_LEAST)
  // An answer takes its height, and the gap under it, from the preview, so it moves no button off the screen.
  const [answerHeight, setAnswerHeight] = useState(0)
  const room = line === null ? tallest : Math.max(tallest - answerHeight - space.lg, tallest * PREVIEW_UNDER_ANSWER)
  const width = Math.min(window.width - space.lg * 2, PREVIEW_MAX, (room * RECEIPT_WIDTH) / height)
  const label = t('receipt.cardLabel', { title: view.title, amount: receipt.amount })
  // For what leaves with the receipt, and never for what is drawn.
  const said = asData(t)

  const shareText = (): Promise<void> =>
    share('text', async () => {
      await shareAddressText(receiptText(receipt, said))
      return null
    })

  const shareImage = (): Promise<void> =>
    share('image', async live => {
      const png = await drawnPng((fromCopy ? exportCopy : preview).current, exportSize)
      if (live()) {
        await shareCardImage(png, receiptText(receipt, said), said('receipt.share'), RECEIPT_PREFIX, live)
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
        await sharePdfFile(file, receiptText(receipt, said), said('receipt.share'), receiptTitle(receipt, said))
      }
      return null
    })

  const printPaper = (): Promise<void> =>
    print(async live => {
      const png = await paper.current!.png(view, 'ink')
      return live() ? printLine(await printReceipt(png, receiptPdfName(madeAt * 1000), live)) : null
    })

  const busy = sharing !== null
  return (
    <SheetBody>
      <Txt
        role="subheading"
        wholeWords
        unspacedWraps
        onLayout={event => setTitleHeight(event.nativeEvent.layout.height)}>
        {t('receipt.share')}
      </Txt>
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
      <View
        testID="receipt-actions"
        style={styles.buttons}
        onLayout={event => setActions({ buttons, height: event.nativeEvent.layout.height })}>
        <GradientButton
          label={t('receipt.shareImage')}
          loading={sharing === 'image'}
          disabled={sharing === 'image'}
          icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
          onPress={shareImage}
        />
        {(showPdf || showPrint) && (
          // The paper is drawn beside the buttons that ask for it, which are on screen when they are pressed.
          <View style={styles.buttons}>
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
      </View>
    </SheetBody>
  )
}

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
  },
  // The space SheetBody puts between its children.
  buttons: {
    gap: space.lg,
  },
})
