import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { Platform } from 'react-native'
import type Svg from 'react-native-svg'
import { answerWithin } from '../wallet/answerWithin'
import { drawnPng, RENDER_WAIT_MS } from './drawnPng'
import { ExportCopy } from './ExportCopy'
import { PAPER_WIDTH, paperExportSize, PaperReceipt, type PaperMark } from './PaperReceipt'
import type { ReceiptCardView } from './ReceiptCard'

export type PaperCopyHandle = {
  // The PNG, base64, of `view` on paper. Rejects when it is not drawn in time. A new ask takes the place of
  // one still being drawn, which then runs out of time.
  png: (view: ReceiptCardView, mark: PaperMark) => Promise<string>
}

type Ask = { key: number; view: ReceiptCardView; mark: PaperMark; width: number; onLayout: () => void }

// Draws a receipt on paper unseen, for an output whose drawing the screen does not show, and holds nothing
// until it is asked. It takes no room and stands at the top left of the view it is put in, which has to be
// on screen at the press, since Android draws nothing outside the visible part of a scroll.
export const PaperCopy = forwardRef<PaperCopyHandle>(function ConcealedPaper(_props, ref) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const drawn = useRef<Svg>(null)
  const asks = useRef(0)

  useImperativeHandle(
    ref,
    () => ({
      async png(view, mark) {
        const size = paperExportSize(view)
        asks.current += 1
        const key = asks.current
        try {
          const png = await answerWithin(
            new Promise<string>(resolve => {
              let asked = false
              setAsk({
                key,
                view,
                mark,
                // iOS draws the viewBox onto the view's own bounds, and Android onto the bitmap it is
                // asked for (docs/address-card.md), so there a small view spares the memory of a large one.
                width: Platform.OS === 'ios' ? size.width : PAPER_WIDTH / 2,
                // The view is asked for its PNG once it is laid out and not in the commit that makes it,
                // since iOS answers nothing at all for a view it has not mounted yet.
                onLayout: () => {
                  if (!asked) {
                    asked = true
                    resolve(drawnPng(drawn.current, size))
                  }
                },
              })
            }),
            RENDER_WAIT_MS,
          )
          if (png === null) {
            throw new Error('receipt not drawn')
          }
          return png
        } finally {
          setAsk(current => (current?.key === key ? null : current))
        }
      },
    }),
    [],
  )

  if (ask === null) {
    return null
  }
  return (
    <ExportCopy key={ask.key} testID="paper-copy" onLayout={ask.onLayout}>
      <PaperReceipt ref={drawn} view={ask.view} width={ask.width} mark={ask.mark} label={ask.view.title} />
    </ExportCopy>
  )
})
