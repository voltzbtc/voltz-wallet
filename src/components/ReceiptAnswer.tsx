import React from 'react'
import { StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useAnnounced } from '../hooks/useAnnounced'
import type { ReceiptLine } from '../hooks/useReceiptJobs'
import { Notice } from './Notice'
import { Txt } from './Txt'

const TEXT: Record<ReceiptLine, string> = {
  sent: 'receipt.sentToPrinter',
  notPrinted: 'receipt.notPrinted',
  noAnswer: 'receipt.printNoAnswer',
  unavailable: 'receipt.printerUnavailable',
  notMade: 'merchant.receiptFailed',
}

// What became of the last thing asked of a receipt, over its buttons. A printer that has not answered is a
// warning and not a failure, since the paper may be out.
export function ReceiptAnswer({ line }: { line: ReceiptLine }): React.JSX.Element {
  const { t } = useTranslation()
  const text = t(TEXT[line])
  useAnnounced(text)
  if (line === 'sent') {
    return (
      <Txt role="caption" tone="muted" style={styles.sent}>
        {text}
      </Txt>
    )
  }
  return (
    <Notice tone={line === 'noAnswer' ? 'warning' : 'danger'}>
      <Txt role="caption">{text}</Txt>
    </Notice>
  )
}

// Whether the next press on Print is another go at the same paper, which its label says.
export function printsAgain(line: ReceiptLine | null): boolean {
  return line === 'notPrinted' || line === 'noAnswer' || line === 'unavailable'
}

const styles = StyleSheet.create({
  sent: {
    textAlign: 'center',
  },
})
