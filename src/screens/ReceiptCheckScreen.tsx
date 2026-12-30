import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, type DimensionValue, type ViewStyle } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import type { RootStackParamList } from '../navigation/RootNavigator'
import { Amount, Figure } from '../components/Amount'
import { Card } from '../components/Card'
import { FigureRow, useListRow } from '../components/FigureRow'
import { GradientButton } from '../components/GradientButton'
import { MenuRow } from '../components/MenuRow'
import { Notice } from '../components/Notice'
import { Regroup } from '../components/Regroup'
import { Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Skeleton } from '../components/Skeleton'
import { SuccessMark } from '../components/SuccessMark'
import { TabIcon } from '../components/TabIcon'
import { useProvidedSizes } from '../components/Text'
import { TransactionDetailSheet } from '../components/TransactionDetailSheet'
import { Txt } from '../components/Txt'
import { confirm } from '../hooks/useAmountLayout'
import { useAnnounced } from '../hooks/useAnnounced'
import { useReceiptCheck, type ReceiptCheck } from '../hooks/useReceiptCheck'
import { useSelectedItem } from '../hooks/useSelectedItem'
import { useSideBySide } from '../hooks/useSideBySide'
import { useSwapGuard } from '../hooks/useSwapGuard'
import { useColors } from '../hooks/useTheme'
import { useWindowLayout } from '../hooks/useWindowLayout'
import { joinLabels, joinSentences } from '../i18n/join'
import { formatSats } from '../wallet/amount'
import { answerWithin } from '../wallet/answerWithin'
import { deviceDateTimePrefs } from '../wallet/deviceLocale'
import { formatDate, formatTime, type DateTimePrefs } from '../wallet/history'
import type { OwnPayment, ReceiptVerdict } from '../wallet/receiptCheck'
import { sparkGetLinkedPayment } from '../wallet/spark'
import { font, radius, rhythm, space, stackedFooter, textScale } from '../theme'

type Translate = (key: string, opts?: Record<string, unknown>) => string

// Under this height the mark is the small one, so that what decides stays in sight over the footer. It is the small
// one too where the title has grown as far as it goes.
const LOW_WINDOW = 700
const MARK_ICON = 32
// How long View waits for the payment, which is on the device.
export const VIEW_WAIT_MS = 10_000

type Fact = { label: string; value: string; money?: true }

// What a state says. Every figure and every date is the wallet's record's, or the operators' amount while the
// record has none: the paper's own never reach this screen.
type Words = {
  title: string
  text?: string
  /** The amount in the title's group, in sats. */
  amountSat?: number
  facts: Fact[]
  /** The payment View opens. */
  payment?: OwnPayment
  warning?: string
  notes: string[]
}

function wordsOf(verdict: ReceiptVerdict, t: Translate, prefs: DateTimePrefs): Words {
  const sats = (amount: number): string => t('home.sats', { amount: formatSats(amount) })
  const madeOn = ({ madeAt }: OwnPayment): Fact[] =>
    madeAt === null
      ? []
      : [{ label: t('receipt.madeOn'), value: `${formatDate(madeAt, prefs)} · ${formatTime(madeAt, prefs)}` }]
  switch (verdict.state) {
    case 'unreadable':
      return { title: t('receiptCheck.damaged'), facts: [], notes: [] }
    case 'testnet':
      return { title: t('receiptCheck.testnet'), text: t('receiptCheck.testnetText'), facts: [], notes: [] }
    case 'mismatch': {
      const { received } = verdict
      const tied =
        received && received.madeAt !== null
          ? [
              t('receiptCheck.mismatchReceived', {
                amount: sats(received.amountSat),
                date: formatDate(received.madeAt, prefs),
              }),
            ]
          : []
      return {
        title: t('receiptCheck.mismatch'),
        text: t('receiptCheck.mismatchText'),
        facts: [],
        // View says nothing of what it opens, so it stands only under the line that does.
        payment: tied.length > 0 && received ? received : undefined,
        notes: tied,
      }
    }
    case 'received':
      return {
        title: t('receiptCheck.received'),
        amountSat: verdict.payment.amountSat,
        facts: madeOn(verdict.payment),
        payment: verdict.payment,
        notes: [...(verdict.invoiceHasAmount ? [] : [t('receiptCheck.noAmount')]), t('receiptCheck.compare')],
      }
    case 'otherAmount':
      return {
        title: t('receiptCheck.otherAmount'),
        amountSat: verdict.payment.amountSat,
        facts: madeOn(verdict.payment),
        payment: verdict.payment,
        warning: t('receiptCheck.otherAmountWarning'),
        notes: [],
      }
    case 'sent':
      return {
        title: t('receiptCheck.sent'),
        text: t('receiptCheck.sentText'),
        facts: [{ label: t('history.sent'), value: sats(verdict.payment.amountSat), money: true }],
        payment: verdict.payment,
        notes: [],
      }
    case 'onItsWay':
      return {
        title: t('receiptCheck.onItsWay'),
        text: t('receiptCheck.onItsWayText', { amount: sats(verdict.amountSat) }),
        facts: [],
        warning: verdict.otherAmount ? t('receiptCheck.otherAmountWarning') : undefined,
        notes: [],
      }
    case 'notCompleted':
      return {
        title: t('receiptCheck.notCompleted'),
        text: t('receiptCheck.notCompletedText', { amount: sats(verdict.amountSat) }),
        facts: [],
        notes: verdict.historyIncomplete ? [t('receiptCheck.historyIncomplete')] : [],
      }
    case 'triedToSend':
      return {
        title: t('receiptCheck.triedToSend'),
        text: t('receiptCheck.triedToSendText'),
        facts: [{ label: t('send.amountLabel'), value: sats(verdict.amountSat), money: true }],
        notes: [],
      }
    case 'notHere':
      return { title: t('receiptCheck.notHere'), text: t('receiptCheck.notHereText'), facts: [], notes: [] }
    case 'cannotTell':
      return { title: t('receiptCheck.cannotTell'), text: reasonText(verdict.reason, t), facts: [], notes: [] }
  }
}

function reasonText(reason: Extract<ReceiptVerdict, { state: 'cannotTell' }>['reason'], t: Translate): string {
  switch (reason) {
    case 'offline':
      return t('receiptCheck.offline')
    case 'failedRead':
      return t('receipt.checkFailed')
    case 'notUpdated':
      return t('receiptCheck.notUpdated')
  }
}

// All a state says, as one line for a screen reader: a title such as Not in this wallet means something else
// without the text under it.
function spokenLine({ title, amountSat, facts, text, warning, notes }: Words, t: Translate): string {
  const amount = amountSat === undefined ? null : t('home.sats', { amount: formatSats(amountSat) })
  const head = joinLabels(t, [title, amount, ...facts.flatMap(({ label, value }) => [label, value])])
  const body = [text, warning, ...notes].filter(Boolean)
  return body.length === 0 ? head : joinLabels(t, [head, joinSentences(t, body)])
}

// Whether the payment of a receipt someone hands over reached this wallet. Nothing here leads to a payment, opens a
// link or writes anything, and the verdict is receiptCheck.ts's alone.
export function ReceiptCheckScreen(): React.JSX.Element {
  const { invoice, preimage } = useRoute<RouteProp<RootStackParamList, 'ReceiptCheck'>>().params
  const { retry, ...check } = useReceiptCheck(invoice, preimage)
  return check.verdict ? <Result check={check} verdict={check.verdict} retry={retry} /> : <Reading named={check.walletName !== null} />
}

function useMarkSize(): 96 | 40 {
  const title = useProvidedSizes().growth(font.size.xxl)
  return useWindowLayout().height < LOW_WINDOW || title >= textScale.answerMax ? 40 : 96
}

// How much of the note's width each of its lines takes.
const NOTE_BARS = ['95%', '98%', '71%'] as const

// The shape of a payment received, the most common answer, so that nothing moves when that one comes: its mark, its
// title and amount, its facts, the row that opens the payment, the note and the button. It has no word, and nothing
// in it answers a tap. A wallet that is named has its row, and the name is not drawn before there is an answer.
function Reading({ named }: { named: boolean }): React.JSX.Element {
  const mark = useMarkSize()
  const sizes = useProvidedSizes()
  const listRow = useListRow()
  const body = sizes.line(font.size.base, font.leading.base)
  const note = sizes.line(font.size.sm, font.leading.sm)
  return (
    <Screen
      key="reading"
      layout="center"
      measure="step"
      footer={
        <View style={styles.footer}>
          <Skeleton height={confirm(sizes)} borderRadius={radius.md} />
        </View>
      }>
      <View testID="receipt-reading" style={[styles.hero, styles.paidHero]}>
        <Skeleton width={mark} height={mark} borderRadius={radius.full} />
        <View style={styles.bars}>
          <Skeleton
            width="77%"
            height={sizes.drawn(font.size.xxl, textScale.answerMax) * font.naturalLine}
            style={styles.centredBar}
          />
          <Skeleton
            width="54%"
            height={sizes.line(font.size.display, font.leading.display, textScale.answerMax)}
            style={styles.centredBar}
          />
        </View>
      </View>
      <View style={styles.under}>
        <Card padding="inset">
          <FactBars line={body} style={listRow} />
          {named && <FactBars line={body} style={listRow} />}
          <View style={[styles.barRow, styles.openRow]}>
            <Bar width="20%" line={body} />
            <Bar width="15%" line={body} />
          </View>
        </Card>
        <View style={styles.noteBars}>
          {NOTE_BARS.map(width => (
            <Bar key={width} width={width} line={note} />
          ))}
        </View>
      </View>
    </Screen>
  )
}

// A fact's label and its value, side by side or one under the other as FigureRow has them.
function FactBars({ line, style }: { line: number; style: ViewStyle }): React.JSX.Element {
  const sideBySide = useSideBySide()
  return (
    <Regroup style={[sideBySide ? styles.barRow : styles.barStack, style]}>
      <Bar width="22%" line={line} />
      <Bar width="47%" line={line} />
    </Regroup>
  )
}

// A bar in the middle of a box as tall as the line it stands for.
function Bar({ width, line }: { width: DimensionValue; line: number }): React.JSX.Element {
  const height = useProvidedSizes().drawn(font.size.base)
  return (
    <View style={[styles.bar, { width, height: line }]}>
      <Skeleton height={height} />
    </View>
  )
}

function Result({
  check: { walletId, walletName, settled },
  verdict,
  retry,
}: {
  check: ReceiptCheck
  verdict: ReceiptVerdict
  retry: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ReceiptCheck'>>()
  const colors = useColors()
  const mark = useMarkSize()
  const prefs = useMemo(() => deviceDateTimePrefs(), [])
  const words = wordsOf(verdict, t, prefs)
  const { title, text, amountSat, payment, warning, notes } = words
  const received = verdict.state === 'received'
  const unknown = verdict.state === 'cannotTell'
  const facts: Fact[] =
    walletName === null ? words.facts : [...words.facts, { label: t('drawer.walletName'), value: walletName }]
  // Read together with the amount, the title gives way to it, so that both are whole before anyone scrolls.
  const cap = amountSat === undefined ? undefined : textScale.answerMax
  const hasCard = facts.length > 0 || payment !== undefined
  const bare = !hasCard && warning === undefined && notes.length === 0

  useAnnounced(settled ? spokenLine({ ...words, facts }, t) : null)

  // A state's buttons can stand where another's stood, so a second tap on Try again answers nothing.
  const guard = useSwapGuard()
  useLayoutEffect(() => guard.arm(), [verdict.state, guard])

  const [detail, showDetail, follow] = useSelectedItem(null)
  const [view, setView] = useState<'idle' | 'reading' | 'failed'>('idle')
  const opening = useRef(false)
  useAnnounced(view === 'failed' ? t('receipt.checkFailed') : null)

  // Only on a tap: the detail holds the wallet's private note, and this screen may be turned to a customer.
  async function openPayment(paymentId: string): Promise<void> {
    if (opening.current || guard.early()) {
      return
    }
    opening.current = true
    setView('reading')
    const item = await answerWithin(sparkGetLinkedPayment({ paymentId, walletId }), VIEW_WAIT_MS).catch(() => null)
    opening.current = false
    setView(item ? 'idle' : 'failed')
    showDetail(item)
  }

  const footer = (
    <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
      {unknown && <GradientButton label={t('common.retry')} onPress={() => !guard.early() && retry()} />}
      <GradientButton
        variant={unknown ? 'secondary' : 'primary'}
        label={t('receiptCheck.other')}
        onPress={() => !guard.early() && navigation.replace('Scan', { mode: 'receipt' })}
      />
    </View>
  )

  return (
    <>
      <Screen key={verdict.state} layout="center" measure="step" footer={footer}>
        <View testID={`receipt-${verdict.state}`} style={[styles.hero, received && styles.paidHero]}>
          {received ? (
            <SuccessMark size={mark} />
          ) : (
            <TabIcon
              name={verdict.state === 'mismatch' ? 'alert' : 'document'}
              color={colors.textSecondary}
              size={MARK_ICON}
            />
          )}
          <View style={styles.stretched}>
            <ScreenTitle
              centered
              alone={bare}
              title={title}
              subtitle={text}
              maxFontSizeMultiplier={cap}
              figure={
                amountSat === undefined ? undefined : (
                  <Amount
                    role="display"
                    value={formatSats(amountSat)}
                    unit={t('common.sats')}
                    maxFontSizeMultiplier={cap}
                  />
                )
              }
            />
          </View>
        </View>
        {!bare && (
          <View style={styles.under}>
            {hasCard && (
              <Card padding="inset">
                {facts.map((fact, i) => (
                  <FactRow key={fact.label} {...fact} last={i === facts.length - 1 && payment === undefined} />
                ))}
                {payment && (
                  <MenuRow
                    label={t('receiptCheck.view')}
                    onPress={() => openPayment(payment.id)}
                    disabled={view === 'reading'}
                    divider={false}
                  />
                )}
              </Card>
            )}
            {view === 'failed' && <Line>{t('receipt.checkFailed')}</Line>}
            {warning !== undefined && (
              <Notice>
                <Txt role="caption">{warning}</Txt>
              </Notice>
            )}
            {notes.map(note => (
              <Line key={note}>{note}</Line>
            ))}
          </View>
        )}
      </Screen>
      <TransactionDetailSheet item={detail} onClose={() => showDetail(null)} onFollow={follow} />
    </>
  )
}

function Line({ children }: { children: string }): React.JSX.Element {
  return (
    <Txt role="caption" tone="muted" style={styles.centredText}>
      {children}
    </Txt>
  )
}

function FactRow({ label, value, money, last }: Fact & { last: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const listRow = useListRow()
  return (
    <View accessible accessibilityLabel={joinLabels(t, [label, value])}>
      <FigureRow label={label} style={last ? styles.lastRow : listRow}>
        {money ? <Figure role="body">{value}</Figure> : <Txt role="body">{value}</Txt>}
      </FigureRow>
    </View>
  )
}

const styles = StyleSheet.create({
  hero: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: space.lg,
  },
  // The disc is larger than a mark and takes more room under it.
  paidHero: {
    gap: space.xl,
  },
  stretched: {
    alignSelf: 'stretch',
  },
  under: {
    alignSelf: 'stretch',
    gap: space.lg,
  },
  bars: {
    alignSelf: 'stretch',
    gap: rhythm.titleToSubtitle,
    marginBottom: rhythm.groupToAction,
  },
  centredBar: {
    alignSelf: 'center',
  },
  bar: {
    justifyContent: 'center',
  },
  barRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  barStack: {
    flexDirection: 'column',
    gap: space.xs,
  },
  // As tall as the MenuRow it stands for.
  openRow: {
    paddingVertical: space.lg,
  },
  noteBars: {
    alignItems: 'center',
  },
  // A row of the list with no line under it.
  lastRow: {
    paddingVertical: space.md,
  },
  centredText: {
    textAlign: 'center',
  },
  footer: stackedFooter,
})
