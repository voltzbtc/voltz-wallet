import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import QRCode from 'react-native-qrcode-svg'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Txt } from '../components/Txt'
import { Figure, Amount } from '../components/Amount'
import { Touch } from '../components/Touch'
import { Card } from '../components/Card'
import { Row } from '../components/Row'
import { Notice } from '../components/Notice'
import { Skeleton } from '../components/Skeleton'
import { SuccessMark } from '../components/SuccessMark'
import { GradientButton } from '../components/GradientButton'
import { AmountKeypad } from '../components/AmountKeypad'
import { RECEIVE_QR_SIZE } from '../components/receiveStyles'
import { useAnnounced } from '../hooks/useAnnounced'
import { font, qrFrame, radius, rhythm, space, textScale, touch } from '../theme'
import { formatClock } from '../wallet/clock'
import { formatSats } from '../wallet/amount'
import { fiatAffixes, formatFiat, localizeAmount, type FiatCurrency } from '../wallet/fiat'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { resolveDefaultFiat } from '../wallet/deviceLocale'
import {
  chargePaidBy,
  chargeSats,
  chargesToWatch,
  hasExpired,
  msLeft,
  newCharge,
  pressKey,
  typedSats,
  typedValue,
  unitFraction,
  watchedSince,
  type Charge,
  type ChargeRecord,
  type ChargeUnit,
  type KeypadKey,
} from '../wallet/merchant'
import { dropCharge, noteCharge, readChargeMode, setAsideCharge } from '../wallet/merchantMode'
import {
  SYNC_WAIT_MS,
  connectActiveSpark,
  onSparkConnected,
  onSparkSynced,
  sparkCreateCharge,
  sparkFindChargeRecords,
  sparkGetFiatRates,
  sparkSyncState,
  sparkWatchCharges,
  type BalanceSync,
} from '../wallet/spark'

// How long a rate read and a charge's creation may take before the screen gives up on them. An answer
// after the limit is dropped, never shown or watched.
const READ_LIMIT_MS = SYNC_WAIT_MS
const CREATE_LIMIT_MS = 20_000
const TICK_MS = 1000
// How often a rate that did not answer is asked again, so a start with no price does not keep the
// keypad in sats until the mode is left.
const RATE_RETRY_MS = 30_000

type Rate = { kind: 'reading' } | { kind: 'known'; value: number } | { kind: 'none' }

// `restoring` is a restart with charges in the mode's file, read against the history before anything
// is drawn, so a charge paid while the app was closed shows as paid and not as a code.
type Phase =
  | { kind: 'restoring' }
  | { kind: 'keypad'; failed: boolean }
  | { kind: 'creating' }
  | { kind: 'code'; charge: Charge }
  | { kind: 'paid'; charge: Charge; receivedSat: number }

type Props = {
  walletId: string
  onExit: () => void
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), ms)
    work.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

async function readRate(currency: FiatCurrency): Promise<number | null> {
  const rates = await within(sparkGetFiatRates([currency]), READ_LIMIT_MS).catch(() => ({}) as Record<string, number>)
  const value = rates[currency]
  return value !== undefined && value > 0 ? value : null
}

// The amount as typed, before it is charged: sats grouped as every sats figure is, a currency in its own
// affixes and the language's separators.
function typedText(typed: string, unit: ChargeUnit): string {
  if (unit.kind === 'sats') {
    return formatSats(typedValue(typed))
  }
  const { before, after } = fiatAffixes(unit.currency)
  return `${before}${localizeAmount(typed === '' ? '0' : typed)}${after}`
}

/**
 * The one screen of charge mode. It types an amount, makes a code for it, and says Paid when that code's
 * own invoice lands completed (merchant.ts, chargePaidBy). It draws nothing else of the wallet: no
 * balance, no history, no address, no wallet name, no notice of any other payment.
 */
export function MerchantScreen({ walletId, onExit }: Props): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [currency, setCurrency] = useState<FiatCurrency | null>(null)
  const [rate, setRate] = useState<Rate>({ kind: 'reading' })
  // The digits typed, with the unit they were typed in (unitKey below).
  const [entry, setEntry] = useState<{ digits: string; unit: string | null }>({ digits: '', unit: null })
  const [phase, setPhase] = useState<Phase>({ kind: 'restoring' })
  const [now, setNow] = useState(() => Date.now())
  const [sync, setSync] = useState<BalanceSync>(() => sparkSyncState())

  const alive = useRef(true)
  // Written with the state, so a step that runs before the next render (the restore after a sweep
  // that found the charge paid) reads the phase just set, not the one drawn.
  const phaseNow = useRef(phase)
  const show = useCallback((next: Phase) => {
    phaseNow.current = next
    setPhase(next)
  }, [])
  const currencyNow = useRef(currency)
  currencyNow.current = currency
  // Moved by every create, Cancel and Paid, so a create that answers after any of them is dropped.
  const createSeq = useRef(0)
  // The charges this run still watches, oldest first, with those of the file it found at mount.
  const watched = useRef<Charge[]>([])
  const fileRead = useRef(false)
  // The invoice of the code the file says was on screen, the one a restart draws again.
  const showingAtMount = useRef<string | null>(null)

  const noRate = rate.kind === 'none'
  const unit = useMemo<ChargeUnit | null>(
    () => (currency === null ? null : noRate ? { kind: 'sats' } : { kind: 'fiat', currency }),
    [currency, noRate],
  )
  const rateNow = useRef(rate)
  rateNow.current = rate
  const knownRate = rate.kind === 'known' ? rate.value : null
  // Digits typed in one unit are another amount in the next, so they count only in the unit they were
  // typed in. Derived in the render, a change of unit draws and charges nothing typed in the same frame
  // that draws the new unit.
  const unitKey = unit === null ? null : unit.kind === 'fiat' ? unit.currency : 'sats'
  const typed = entry.unit === unitKey ? entry.digits : ''
  // Whether this mount has heard a connection, and the connect under way, so a connect that failed is
  // asked again (the retry tick, a return to the foreground, a press on Charge) and never twice at once.
  const connectedNow = useRef(false)
  const connecting = useRef<Promise<void> | null>(null)
  const connectAgain = useCallback((): Promise<void> => {
    if (connecting.current === null) {
      connecting.current = connectActiveSpark().finally(() => {
        connecting.current = null
      })
    }
    return connecting.current
  }, [])

  const settleRestore = useCallback(() => {
    if (!alive.current || !fileRead.current || phaseNow.current.kind !== 'restoring') {
      return
    }
    const shown = watched.current.find(c => c.invoice === showingAtMount.current)
    show(
      shown !== undefined && !hasExpired(shown, Date.now())
        ? { kind: 'code', charge: shown }
        : { kind: 'keypad', failed: false },
    )
  }, [show])

  const heard = useCallback(
    (record: ChargeRecord) => {
      const paid = chargePaidBy(watched.current, record)
      if (paid === null || !alive.current) {
        return
      }
      watched.current = watched.current.filter(kept => kept !== paid)
      dropCharge(walletId, paid.invoice).catch((err: unknown) =>
        console.warn(`paid charge not forgotten: ${(err as Error)?.message ?? String(err)}`),
      )
      // Paid speaks of the code on screen. A code cancelled or replaced may be paid while another is
      // up for the same amount, and a Paid then would be read as the new customer's; that payment is
      // a receive in the wallet's history like any other.
      const current = phaseNow.current
      const onScreen =
        (current.kind === 'code' && current.charge.invoice === paid.invoice) ||
        (current.kind === 'restoring' && paid.invoice === showingAtMount.current)
      if (!onScreen) {
        return
      }
      createSeq.current += 1
      show({ kind: 'paid', charge: paid, receivedSat: record.amountSat })
    },
    [walletId, show],
  )

  // Reads the history for every charge still watched. A read that fails proves nothing, and the next
  // Synced reads again.
  const sweeping = useRef(false)
  const sweep = useCallback(async () => {
    const since = watchedSince(watched.current)
    if (since === null || sweeping.current) {
      settleRestore()
      return
    }
    sweeping.current = true
    try {
      const records = await sparkFindChargeRecords(since)
      records.forEach(heard)
    } catch (err) {
      console.warn(`charges not read from the history: ${(err as Error)?.message ?? String(err)}`)
    } finally {
      sweeping.current = false
    }
    settleRestore()
  }, [heard, settleRestore])

  // The file, the currency and the connection, once. Every connect, the first included, watches again
  // and sweeps, since a watch belongs to the connection it was made on.
  useEffect(() => {
    alive.current = true
    let stopWatch: (() => void) | null = null
    connectedNow.current = false

    const rateOnce = (): void => {
      const cur = currencyNow.current
      if (cur === null || !connectedNow.current) {
        return
      }
      readRate(cur).then(value => {
        if (!alive.current || currencyNow.current !== cur) {
          return
        }
        setRate(current =>
          value !== null ? { kind: 'known', value } : current.kind === 'known' ? current : { kind: 'none' },
        )
      })
    }

    readChargeMode()
      .then(read => {
        if (read.kind === 'on' && read.record.walletId === walletId) {
          watched.current = chargesToWatch(read.record.charges, Date.now())
          showingAtMount.current = read.record.showing
        }
      })
      .catch((err: unknown) => console.warn(`charge mode file not read: ${(err as Error)?.message ?? String(err)}`))
      .finally(() => {
        fileRead.current = true
        if (watched.current.length === 0) {
          settleRestore()
        } else if (connectedNow.current) {
          sweep().catch(() => undefined)
        }
      })

    resolveDisplayCurrency(i18n.language)
      .catch(() => resolveDefaultFiat(i18n.language))
      .then(cur => {
        if (alive.current) {
          currencyNow.current = cur
          setCurrency(cur)
          rateOnce()
        }
      })

    const stopConnected = onSparkConnected(() => {
      connectedNow.current = true
      stopWatch?.()
      stopWatch = null
      sparkWatchCharges(heard)
        .then(stop => {
          if (alive.current) {
            stopWatch = stop
          } else {
            stop()
          }
        })
        .catch((err: unknown) => console.warn(`charges not watched: ${(err as Error)?.message ?? String(err)}`))
      if (fileRead.current) {
        sweep().catch(() => undefined)
      }
      rateOnce()
    })
    const stopSynced = onSparkSynced(() => {
      setSync(sparkSyncState())
      sweep().catch(() => undefined)
    })
    const connect = (): void => {
      connectAgain().catch((err: unknown) =>
        console.warn(`charge mode not connected: ${(err as Error)?.message ?? String(err)}`),
      )
    }
    connect()
    // A restart whose sweep never answers still draws, from the file alone.
    const restoreLimit = setTimeout(settleRestore, READ_LIMIT_MS)
    const retry = setInterval(() => {
      if (!connectedNow.current) {
        connect()
      } else if (rateNow.current.kind === 'none') {
        rateOnce()
      }
    }, RATE_RETRY_MS)
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active' && !connectedNow.current) {
        connect()
      }
    })

    return () => {
      alive.current = false
      clearTimeout(restoreLimit)
      clearInterval(retry)
      foreground.remove()
      stopConnected()
      stopSynced()
      stopWatch?.()
    }
  }, [walletId, i18n.language, heard, sweep, settleRestore, connectAgain])

  // The countdown and the connection line move once a second while a code is up.
  useEffect(() => {
    if (phase.kind !== 'code') {
      return
    }
    setNow(Date.now())
    setSync(sparkSyncState())
    const timer = setInterval(() => {
      setNow(Date.now())
      setSync(sparkSyncState())
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [phase.kind])

  const press = useCallback(
    (key: KeypadKey) => {
      if (unit === null) {
        return
      }
      setEntry(current => ({
        digits: pressKey(current.unit === unitKey ? current.digits : '', key, unit, knownRate),
        unit: unitKey,
      }))
      const current = phaseNow.current
      if (current.kind === 'keypad' && current.failed) {
        show({ kind: 'keypad', failed: false })
      }
    },
    [unit, unitKey, knownRate, show],
  )

  // A charge of `amount` in `as`, the rate read again for a currency, as every press does, and kept
  // with the charge. With no rate the keypad turns to sats and charges nothing yet.
  async function charge(amount: string, as: ChargeUnit): Promise<void> {
    const seq = ++createSeq.current
    show({ kind: 'creating' })
    if (!connectedNow.current) {
      try {
        await connectAgain()
      } catch (err) {
        console.warn(`charge mode not connected: ${(err as Error)?.message ?? String(err)}`)
        if (alive.current && seq === createSeq.current) {
          show({ kind: 'keypad', failed: true })
        }
        return
      }
      if (!alive.current || seq !== createSeq.current) {
        return
      }
    }
    let fiat: Charge['fiat'] = null
    let sats: number | null
    if (as.kind === 'fiat') {
      const fresh = await readRate(as.currency)
      if (!alive.current || seq !== createSeq.current) {
        return
      }
      if (fresh === null) {
        setRate({ kind: 'none' })
        setEntry({ digits: '', unit: null })
        show({ kind: 'keypad', failed: false })
        return
      }
      setRate({ kind: 'known', value: fresh })
      sats = chargeSats(amount, as, fresh)
      fiat = { typed: amount, currency: as.currency, rate: fresh }
    } else {
      sats = chargeSats(amount, as, null)
    }
    if (sats === null) {
      show({ kind: 'keypad', failed: false })
      return
    }
    let invoice: string
    try {
      invoice = await within(sparkCreateCharge(sats), CREATE_LIMIT_MS)
    } catch (err) {
      console.warn(`charge not created: ${(err as Error)?.message ?? String(err)}`)
      if (alive.current && seq === createSeq.current) {
        show({ kind: 'keypad', failed: true })
      }
      return
    }
    if (!alive.current || seq !== createSeq.current) {
      return
    }
    const made = newCharge(invoice, sats, fiat, Date.now())
    watched.current = chargesToWatch([...watched.current, made], made.createdAt)
    // A charge the file misses is still watched in this run, and still a receive the history holds.
    noteCharge(walletId, made, made.createdAt).catch((err: unknown) =>
      console.warn(`charge not kept: ${(err as Error)?.message ?? String(err)}`),
    )
    show({ kind: 'code', charge: made })
  }

  function toKeypad(clear: boolean): void {
    createSeq.current += 1
    if (clear) {
      setEntry({ digits: '', unit: null })
    }
    show({ kind: 'keypad', failed: false })
    setAsideCharge(walletId).catch((err: unknown) =>
      console.warn(`code not set aside: ${(err as Error)?.message ?? String(err)}`),
    )
  }

  const header = (
    <View style={styles.header}>
      <Txt
        role="titleStrong"
        accessibilityRole="header"
        wholeWords
        leastScale={textScale.wordLeast}
        unspacedWraps
        style={styles.headerTitle}>
        {t('merchant.title')}
      </Txt>
      <Touch onPress={onExit} feedback="link" hitSlop={space.sm} style={styles.exit}>
        <Txt role="labelStrong" tone="accent">
          {t('merchant.exit')}
        </Txt>
      </Touch>
    </View>
  )

  const chargedFigure = (c: Charge): string =>
    c.fiat !== null ? formatFiat(Number(c.fiat.typed), c.fiat.currency) : t('merchant.sats', { amount: formatSats(c.sats) })

  // The figure a charge was made for, and its sats under it when it was made in a currency.
  const chargeFigures = (c: Charge): React.JSX.Element => (
    <View style={styles.figures}>
      {c.fiat !== null ? (
        <>
          <Figure role="display" style={styles.centred}>
            {formatFiat(Number(c.fiat.typed), c.fiat.currency)}
          </Figure>
          <Figure role="label" tone="muted" style={styles.centred}>
            {t('merchant.approxSats', { amount: formatSats(c.sats) })}
          </Figure>
        </>
      ) : (
        <Amount value={formatSats(c.sats)} unit={t('common.sats')} role="display" style={styles.centredBox} />
      )}
    </View>
  )

  const stale = sync === 'stale'
  const paidLine = phase.kind === 'paid' ? t('merchant.paid') : null
  useAnnounced(paidLine)

  if (phase.kind === 'paid') {
    const c = phase.charge
    return (
      <View style={styles.root}>
        {header}
        <Screen
          layout="padded"
          contentStyle={styles.paidBody}
          footer={
            <View style={styles.footer}>
              <GradientButton label={t('merchant.newCharge')} onPress={() => toKeypad(true)} />
            </View>
          }>
          <SuccessMark />
          <View style={styles.paidFigures}>
            <ScreenTitle centered title={t('merchant.paid')} />
            <Figure role="display" style={styles.centred}>
              {chargedFigure(c)}
            </Figure>
          </View>
          <Card style={styles.receivedCard}>
            <Row spread>
              <Txt role="label" tone="muted">
                {t('merchant.received')}
              </Txt>
              <Figure role="labelStrong">{t('merchant.sats', { amount: formatSats(phase.receivedSat) })}</Figure>
            </Row>
          </Card>
        </Screen>
      </View>
    )
  }

  if (phase.kind === 'code') {
    const c = phase.charge
    const expired = hasExpired(c, now)
    return (
      <View style={styles.root}>
        {header}
        <Screen
          scroll
          layout="padded"
          footer={
            <View style={styles.footer}>
              {expired && <GradientButton label={t('merchant.again')} onPress={() => charge(c.fiat?.typed ?? String(c.sats), c.fiat ? { kind: 'fiat', currency: c.fiat.currency } : { kind: 'sats' })} />}
              <GradientButton label={t('common.cancel')} variant="secondary" onPress={() => toKeypad(false)} />
            </View>
          }>
          {chargeFigures(c)}
          {expired ? (
            <Card centered gap="sm" style={styles.codeCard} padding="roomy">
              <Txt role="labelStrong" style={styles.centred}>
                {t('merchant.expired')}
              </Txt>
              <Txt role="caption" tone="muted" style={styles.centred}>
                {t('merchant.expiredBody')}
              </Txt>
            </Card>
          ) : (
            <Card centered style={styles.codeCard}>
              <View
                accessible
                accessibilityRole="image"
                accessibilityLabel={t('merchant.codeLabel', { amount: chargedFigure(c) })}
                style={qrFrame}>
                <QRCode value={c.invoice} size={RECEIVE_QR_SIZE} />
              </View>
            </Card>
          )}
          <View style={styles.status}>
            {!expired && (
              <>
                <Txt role="caption" tone="muted" style={styles.centred}>
                  {t('merchant.expiresIn', { time: formatClock(msLeft(c, now), i18n.language) })}
                </Txt>
                <Txt role="label" style={styles.centred}>
                  {t('merchant.waiting')}
                </Txt>
              </>
            )}
            {/* Offline the screen never reads as unpaid: a payment of this code shows once the
                connection is back. */}
            {stale && (
              <Txt role="caption" tone="muted" style={styles.centred}>
                {t('merchant.offline')}
              </Txt>
            )}
          </View>
        </Screen>
      </View>
    )
  }

  const creating = phase.kind === 'creating'
  const restoring = phase.kind === 'restoring'
  // With a rate known, what the press would charge is known too, and an amount that comes to no sat or
  // passes the most a charge takes is not chargeable. Without one yet, the press reads the rate and then
  // decides.
  const chargeable =
    unit !== null &&
    (unit.kind === 'fiat' && knownRate === null ? typedValue(typed) > 0 : chargeSats(typed, unit, knownRate) !== null)

  return (
    <View style={styles.root}>
      {header}
      <Screen
        layout="padded"
        contentStyle={styles.keypadBody}
        footer={
          <View style={styles.footer}>
            {phase.kind === 'keypad' && phase.failed && (
              <FooterAnswer>
                <Notice tone="danger">
                  <Txt role="caption">{t('merchant.createFailed')}</Txt>
                </Notice>
              </FooterAnswer>
            )}
            <GradientButton
              label={t('merchant.charge')}
              disabled={!chargeable || restoring}
              loading={creating}
              onPress={() => unit !== null && charge(typed, unit)}
            />
          </View>
        }>
        <View style={styles.figures}>
          {unit === null || restoring ? (
            <Skeleton width={FIGURE_SKELETON} height={font.leading.display} />
          ) : unit.kind === 'sats' ? (
            <Amount value={typedText(typed, unit)} unit={t('common.sats')} role="display" style={styles.centredBox} />
          ) : (
            <Figure role="display" style={styles.centred}>
              {typedText(typed, unit)}
            </Figure>
          )}
          {unit !== null && !restoring && unit.kind === 'fiat' && (
            rate.kind === 'known' ? (
              <Figure role="label" tone="muted" style={styles.centred}>
                {t('merchant.approxSats', { amount: formatSats(typedSats(typed, unit, knownRate) ?? 0) })}
              </Figure>
            ) : (
              <Skeleton width={LINE_SKELETON} height={font.leading.sm} />
            )
          )}
          {unit?.kind === 'sats' && currency !== null && (
            <Txt role="caption" tone="muted" style={styles.centred}>
              {t('merchant.noRate', { currency })}
            </Txt>
          )}
        </View>
        {creating ? (
          <Skeleton width="100%" height={RECEIVE_QR_SIZE + space.lg * 2} borderRadius={radius.lg} />
        ) : (
          <AmountKeypad onKey={press} decimals={unit !== null && unitFraction(unit) > 0} disabled={restoring || unit === null} />
        )}
      </Screen>
    </View>
  )
}

const FIGURE_SKELETON = 160
const LINE_SKELETON = 96

const styles = StyleSheet.create({
  // The stage around it draws the background and the top inset, as for every stage outside the navigator.
  root: {
    flex: 1,
  },
  // Wraps, so at the larger text sizes Exit drops under the title, which keeps the whole width.
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: touch.min,
    paddingHorizontal: space.xl,
  },
  headerTitle: {
    flexShrink: 1,
  },
  exit: {
    minHeight: touch.min,
    justifyContent: 'center',
  },
  keypadBody: {
    flex: 1,
    justifyContent: 'space-around',
    gap: rhythm.section,
  },
  figures: {
    alignItems: 'center',
    gap: space.sm,
    marginTop: rhythm.headerToContent,
    marginBottom: rhythm.section,
  },
  centred: {
    textAlign: 'center',
  },
  centredBox: {
    alignSelf: 'center',
  },
  codeCard: {
    minHeight: RECEIVE_QR_SIZE + space.lg * 2,
  },
  status: {
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.sm,
  },
  // Screen's footer spans the screen's width, so the footer pads its own action.
  footer: {
    gap: space.md,
    padding: space.xl,
  },
  paidBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xl,
  },
  paidFigures: {
    gap: space.sm,
  },
  receivedCard: {
    alignSelf: 'stretch',
  },
})
