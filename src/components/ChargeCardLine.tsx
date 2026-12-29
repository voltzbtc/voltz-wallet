import React from 'react'
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { CardLine, Tap } from '../hooks/useChargeCard'
import { holdName } from '../i18n/direction'
import { font, space } from '../theme'
import { formatSats } from '../wallet/amount'
import { Notice } from './Notice'
import { useProvidedSizes } from './Text'
import { Txt } from './Txt'

/** What became of a card, in the words the screen draws and says. */
export type CardWords = { tone: 'status' | 'warning' | 'danger'; words: string }

/**
 * Null while the tap has nothing to say, as under the iPhone's own reading sheet. A card's yes is a status
 * and never a success, since only the payment itself is Paid, and `unknown` is the one ending that is not a
 * refusal, because its server may still pay.
 */
export function cardWords(line: CardLine | null, t: TFunction): CardWords | null {
  if (line?.kind !== 'tap') {
    return null
  }
  const { tap } = line
  switch (tap.step) {
    case 'scanning':
      return null
    case 'reading':
    case 'sent':
      return { tone: 'status', words: t('merchant.cardSending') }
    case 'accepted':
      return { tone: 'status', words: t('merchant.cardAccepted') }
    case 'unknown':
      return { tone: 'warning', words: t('merchant.cardUnknown') }
    case 'refused':
    case 'declined':
      return {
        tone: 'danger',
        words: tap.reason
          ? t('merchant.cardDeclinedSays', { reason: holdName(tap.reason) })
          : t('merchant.cardDeclined'),
      }
    case 'outOfRange':
      return { tone: 'danger', words: limitWords(tap, t) }
    case 'noAnswer':
      return { tone: 'danger', words: t('merchant.cardNoAnswer') }
    case 'cannotPay':
      return { tone: 'danger', words: t('merchant.cardCannotPay') }
    case 'notRead':
      return { tone: 'danger', words: t('merchant.cardNotRead') }
  }
}

// The limit alone is kept with the tap, and the side of the charge it stands on says which limit it is.
function limitWords({ amount = 0, sats }: Tap, t: TFunction): string {
  return t(amount > sats ? 'merchant.cardBelowMin' : 'merchant.cardAboveMax', {
    amount: t('merchant.sats', { amount: formatSats(amount) }),
  })
}

type Props = {
  line: CardLine | null
  /** An expired code waits for nothing, and only a card that already has its invoice has a line there. */
  expired: boolean
  /** Keeps no empty place, where nothing but air stands under it. */
  loose?: boolean
  onPlace: (event: LayoutChangeEvent) => void
  onAnswer: (event: LayoutChangeEvent) => void
}

/**
 * The line under the code on the charge screen. It waits for the payment, says a card can be tapped where
 * the phone listens, and gives way to what became of a card. Its place is never shorter than a notice of two
 * lines, so an answer that comes and goes moves nothing around it, unless it is `loose`.
 */
export function ChargeCardLine({
  line,
  expired,
  loose = false,
  onPlace,
  onAnswer,
}: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const sizes = useProvidedSizes()
  const answer = cardWords(line, t)
  if (answer === null && expired) {
    return null
  }
  const minHeight = space.lg * 2 + sizes.line(font.size.sm, font.leading.sm) * 2
  return (
    <View testID="card-line" style={loose ? styles.line : [styles.line, { minHeight }]} onLayout={onPlace}>
      <View key={answer?.words ?? 'waiting'} style={styles.said} onLayout={onAnswer}>
        {answer === null ? (
          <>
            <Txt role="label" style={styles.centred}>
              {t('merchant.waiting')}
            </Txt>
            {(line?.kind === 'listening' || line?.kind === 'nfcOff') && (
              <Txt role="caption" tone="muted" style={styles.centred}>
                {t(line.kind === 'listening' ? 'merchant.cardHint' : 'merchant.cardNfcOff')}
              </Txt>
            )}
          </>
        ) : answer.tone === 'status' ? (
          <Txt role="label" style={styles.centred}>
            {answer.words}
          </Txt>
        ) : (
          <Notice tone={answer.tone} style={styles.notice}>
            <Txt role="caption">{answer.words}</Txt>
          </Notice>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  line: {
    alignSelf: 'stretch',
  },
  said: {
    alignItems: 'center',
    gap: space.sm,
  },
  notice: {
    alignSelf: 'stretch',
  },
  centred: {
    textAlign: 'center',
  },
})
