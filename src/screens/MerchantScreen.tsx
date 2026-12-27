import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppState, BackHandler, Platform, ScrollView, StyleSheet, View } from 'react-native'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import QRCode from 'react-native-qrcode-svg'
import { FooterAnswer, Screen } from '../components/Screen'
import { ScreenTitle } from '../components/ScreenTitle'
import { Txt } from '../components/Txt'
import { Figure, Amount } from '../components/Amount'
import { Touch } from '../components/Touch'
import { Card } from '../components/Card'
import { Notice } from '../components/Notice'
import { Skeleton } from '../components/Skeleton'
import { SuccessMark } from '../components/SuccessMark'
import { GradientButton } from '../components/GradientButton'
import { AMOUNT_KEYPAD, AmountKeypad } from '../components/AmountKeypad'
import { cardWords, ChargeCardLine } from '../components/ChargeCardLine'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { drawnPng } from '../components/drawnPng'
import { ExportCopy } from '../components/ExportCopy'
import { FigureRow } from '../components/FigureRow'
import { PaperCopy, type PaperCopyHandle } from '../components/PaperCopy'
import { PAPER_WIDTH, paperExportSize, PaperReceipt } from '../components/PaperReceipt'
import { printsAgain, ReceiptAnswer } from '../components/ReceiptAnswer'
import { receiptCardView } from '../components/ReceiptCard'
import { Regroup } from '../components/Regroup'
import { TabIcon } from '../components/TabIcon'
import { useFontScale } from '../components/Text'
import { useUnderLock } from '../components/UnderLock'
import { RECEIVE_QR_SIZE } from '../components/receiveStyles'
import { useAnnounced } from '../hooks/useAnnounced'
import { useChargeCard, type CodeNow, type LeaveAsked } from '../hooks/useChargeCard'
import { useRevealAnswer } from '../hooks/useRevealAnswer'
import { printLine, useCanPrint, useReceiptJobs } from '../hooks/useReceiptJobs'
import { useSideBySide } from '../hooks/useSideBySide'
import { useSwapGuard } from '../hooks/useSwapGuard'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'
import { useColors } from '../hooks/useTheme'
import { font, qrFrame, radius, rhythm, space, textScale, touch } from '../theme'
import { RECEIPT_PREFIX, shareCardImage, sharePdfFile } from '../wallet/addressCard'
import { formatClock } from '../wallet/clock'
import { formatSats } from '../wallet/amount'
import { fiatAffixes, localizeAmount, type FiatCurrency } from '../wallet/fiat'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { deviceDateTimePrefs, resolveDefaultFiat } from '../wallet/deviceLocale'
import {
  chargedFigure,
  chargePaidBy,
  chargeSats,
  chargesToWatch,
  counterOffers,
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
  type ClosedPrinter,
  type CounterOffers,
  type KeypadKey,
  type LockState,
} from '../wallet/merchant'
import { dropCharge, noteCharge, readChargeMode, setAsideCharge } from '../wallet/merchantMode'
import { qrText } from '../wallet/qrText'
import { chargeReceiptFor, receiptText, receiptTitle, type Receipt } from '../wallet/receipt'
import {
  canMakePdf,
  lockState,
  printReceipt,
  printReceiptTo,
  receiptPdfName,
  writeReceiptPdf,
} from '../wallet/receiptOut'
import { loadReceiptPrefs, NO_RECEIPT_PREFS, type ReceiptPrefs } from '../wallet/settings'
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
// What the figures above the keypad give up on a short window, only once the keys are at their floor.
// Yoga takes a shortage out of every child in proportion to its size times its shrink.
const SCROLL_SHRINK = 1e-4
const PREVIEW_WIDTH = PAPER_WIDTH * 0.6
// With no printer chosen before Start, every print goes through the phone's print screen and waits for the
// owner's switch and the lock as the share sheet does.
const printerFor = ({ printer }: ReceiptPrefs): ClosedPrinter => (printer === null ? 'none' : 'ready')
const NO_OFFERS: CounterOffers = { print: null, send: false }

type Rate = { kind: 'reading' } | { kind: 'known'; value: number } | { kind: 'none' }

// `restoring` is a restart with charges in the mode's file, read against the history before anything
// is drawn, so a charge paid while the app was closed shows as paid and not as a code.
type Phase =
  | { kind: 'restoring' }
  | { kind: 'keypad'; failed: boolean }
  | { kind: 'creating' }
  | { kind: 'code'; charge: Charge }
  | { kind: 'paid'; charge: Charge; record: ChargeRecord }
  // The receipt of the Paid it was opened from, in its place and not in a Modal over it.
  | { kind: 'receipt'; charge: Charge; record: ChargeRecord; receipt: Receipt }

type PaidPhase = Extract<Phase, { kind: 'paid' }>
type ReceiptPhase = Extract<Phase, { kind: 'receipt' }>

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

// The day a receipt's file is named by. A record with no time takes the day it is made out.
function madeAtMs(record: ChargeRecord): number {
  return record.madeAt !== null ? record.madeAt * 1000 : Date.now()
}

/**
 * The one screen of charge mode. It types an amount, makes a code for it, and says Paid when that code's
 * own invoice lands completed (merchant.ts, chargePaidBy). It draws nothing else of the wallet: no
 * balance, no history, no address, no wallet name, no notice of any other payment.
 */
export function MerchantScreen({ walletId, onExit }: Props): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const colors = useColors()
  const large = !useSideBySide()
  // The title and Exit are the stage's header, so they keep to the window's usable edges.
  const headerSides = sidePadding(useWindowLayout(), 'usable', styles.header)
  const fontScale = useFontScale()
  const figureCap = large ? textScale.aboveKeypadMax : undefined
  const figures = useRef<ScrollView>(null)
  const areaHeight = useRef(0)
  // The content height last flashed for, so each height that passes the area flashes once.
  const flashedAt = useRef(0)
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
  // Whether the exit's PIN is over the screen. Exit writes it ahead of the lock's own render, so a card at
  // the reader in between finds the screen covered, and the lock writes it only when it changes, so no
  // other render takes that back.
  const covered = useUnderLock()
  const coveredDrawn = useRef(covered)
  const coveredNow = useRef(covered)
  if (coveredDrawn.current !== covered) {
    coveredDrawn.current = covered
    coveredNow.current = covered
  }
  // The code on screen at the instant it is asked for, since a card and its server's answers land between
  // two renders.
  const codeNow = useCallback((): CodeNow | null => {
    const current = phaseNow.current
    if (current.kind !== 'code') {
      return null
    }
    const { charge: up } = current
    return {
      seq: createSeq.current,
      invoice: up.invoice,
      sats: up.sats,
      expired: hasExpired(up, Date.now()),
      covered: coveredNow.current,
    }
  }, [])
  // The press that is waiting on the sheet, with the code it was pressed on.
  const [leaving, setLeaving] = useState<LeaveAsked | null>(null)
  // The charges this run still watches, oldest first, with those of the file it found at mount.
  const watched = useRef<Charge[]>([])
  const fileRead = useRef(false)
  // The invoice of the code the file says was on screen, the one a restart draws again.
  const showingAtMount = useRef<string | null>(null)

  // What the owner set before Start. The mode reads it once and never writes it. A read in flight or
  // failed is the defaults, which open none of the phone's screens.
  const [prefs, setPrefs] = useState<ReceiptPrefs>(NO_RECEIPT_PREFS)
  const prefsNow = useRef(prefs)
  prefsNow.current = prefs
  const [lock, setLock] = useState<LockState>('unknown')
  // Moved by every read of the lock, so an older answer never opens what a newer one shuts.
  const lockSeq = useRef(0)
  // The receipt's own state, apart from the phase, so nothing it does or fails to do reaches Paid.
  const jobs = useReceiptJobs<'open' | 'photo' | 'pdf'>()
  const dropReceiptJobs = jobs.drop
  const paper = useRef<PaperCopyHandle>(null)
  const preview = useRef<Svg>(null)
  const exportCopy = useRef<Svg>(null)
  // On iOS the PNG comes from a copy laid out at the export size; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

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
      // What the phone answered at the last sale says nothing of this one, not even in its first frame.
      setLock('unknown')
      setLeaving(null)
      show({ kind: 'paid', charge: paid, record })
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

  useEffect(() => {
    let current = true
    loadReceiptPrefs(walletId)
      .then(read => current && setPrefs(read))
      .catch((err: unknown) => console.warn(`receipt settings not read: ${(err as Error)?.name ?? 'unknown'}`))
    return () => {
      current = false
    }
  }, [walletId])

  const closeReceipt = useCallback(() => {
    const current = phaseNow.current
    if (current.kind === 'receipt') {
      dropReceiptJobs()
      show({ kind: 'paid', charge: current.charge, record: current.record })
    }
  }, [dropReceiptJobs, show])

  // Which of the phone's own screens may open now, by a read taken for this question. An answer that
  // shuts the share sheet closes the receipt too. One that a newer read replaced opens nothing.
  const offersNow = useCallback(async (): Promise<CounterOffers> => {
    const seq = ++lockSeq.current
    const state = await lockState()
    if (!alive.current || seq !== lockSeq.current) {
      return NO_OFFERS
    }
    setLock(state)
    const read = counterOffers(prefsNow.current, state, printerFor(prefsNow.current))
    if (!read.send) {
      closeReceipt()
    }
    return read
  }, [closeReceipt])

  // The phone can be pinned, or put under Guided Access, while Paid or the receipt is up. Until each read
  // answers, the phone counts as locked.
  const readLock = useCallback(() => {
    setLock('unknown')
    offersNow().catch(() => undefined)
  }, [offersNow])
  const paidUp = phase.kind === 'paid'
  const phonePrints = useCanPrint(paidUp)
  const receiptUp = phase.kind === 'receipt'
  useEffect(() => {
    if (paidUp) {
      readLock()
    }
  }, [paidUp, readLock])
  useEffect(() => {
    if (!paidUp && !receiptUp) {
      return
    }
    const back = AppState.addEventListener('change', state => {
      if (state === 'active') {
        readLock()
      }
    })
    return () => back.remove()
  }, [paidUp, receiptUp, readLock])

  // Android's back leaves the receipt for its Paid. The exit's PIN adds a listener of its own after this
  // one, so it answers first while it is up.
  useEffect(() => {
    if (!receiptUp) {
      return
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeReceipt()
      return true
    })
    return () => back.remove()
  }, [receiptUp, closeReceipt])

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
      figures.current?.scrollTo({ y: 0, animated: false })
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
    // An amount today's rate no longer charges goes back on the keypad, where it is seen and corrected.
    if (sats === null) {
      setEntry({ digits: amount, unit: as.kind === 'fiat' ? as.currency : 'sats' })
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

  // Built at a press and not with Paid, so nothing it needs can hold Paid back or take it down.
  function receiptOf(paid: PaidPhase): Receipt {
    const receipt = chargeReceiptFor(paid.charge, paid.record, prefsNow.current, t, deviceDateTimePrefs())
    if (receipt === null) {
      throw new Error('no receipt for this charge')
    }
    return receipt
  }

  const printPaid = (paid: PaidPhase): Promise<void> =>
    jobs.print(async live => {
      const { printer } = prefsNow.current
      const name = receiptPdfName(madeAtMs(paid.record))
      const png = await paper.current!.png(receiptCardView(receiptOf(paid), t), 'ink')
      // The owner's own printer opens nothing over the app, so neither the lock nor a New charge pressed
      // meanwhile keeps the paper back. When it fails, the print screen is no way around it.
      if (printer !== null) {
        return printLine(await printReceiptTo(png, name, printer.url))
      }
      if (!live()) {
        return null
      }
      // Read with the file written, right before the print screen, since a phone can be locked in between.
      const mayOpen = async (): Promise<boolean> => live() && (await offersNow()).print === 'open' && live()
      return printLine(await printReceipt(png, name, mayOpen))
    })

  const openReceipt = (paid: PaidPhase): Promise<void> =>
    jobs.share('open', async live => {
      if ((await offersNow()).send && live()) {
        show({ kind: 'receipt', charge: paid.charge, record: paid.record, receipt: receiptOf(paid) })
      }
      return null
    })

  const sendReceipt = (as: 'photo' | 'pdf', { receipt, record }: ReceiptPhase): Promise<void> =>
    jobs.share(as, async live => {
      const size = paperExportSize(receiptCardView(receipt, t))
      const png = await drawnPng((fromCopy ? exportCopy : preview).current, size)
      if (!live()) {
        return null
      }
      // Read with the file written, right before the sheet, since a phone can be locked in between.
      const mayOpen = async (): Promise<boolean> => live() && (await offersNow()).send && live()
      const text = receiptText(receipt, t)
      if (as === 'photo') {
        await shareCardImage(png, text, t('receipt.share'), RECEIPT_PREFIX, mayOpen)
        return null
      }
      const file = await writeReceiptPdf(png, receiptPdfName(madeAtMs(record)))
      if (await mayOpen()) {
        await sharePdfFile(file, text, t('receipt.share'), receiptTitle(receipt, t))
      }
      return null
    })

  function toKeypad(clear: boolean): void {
    createSeq.current += 1
    jobs.startOver()
    if (clear) {
      setEntry({ digits: '', unit: null })
    }
    show({ kind: 'keypad', failed: false })
    setAsideCharge(walletId).catch((err: unknown) =>
      console.warn(`code not set aside: ${(err as Error)?.message ?? String(err)}`),
    )
  }

  // A press from a screen reader comes with no touch for the footer to take.
  function newChargePressed(): void {
    if (!guard.early()) {
      toKeypad(true)
    }
  }

  function go(way: LeaveAsked['press']): void {
    if (way === 'cancel') {
      // The payment can be heard between the press and the frame that draws Paid, which stays.
      if (phaseNow.current.kind === 'code') {
        toKeypad(false)
      }
      return
    }
    if (way === 'exit') {
      // A receipt still being drawn would open a screen of the phone's over the PIN.
      jobs.drop()
      coveredNow.current = true
      onExit()
      return
    }
    const current = phaseNow.current
    if (current.kind === 'code') {
      const { fiat, sats } = current.charge
      charge(fiat?.typed ?? String(sats), fiat ? { kind: 'fiat', currency: fiat.currency } : { kind: 'sats' })
    }
  }

  // Cancel, New code and Exit all take the code off the screen, so each asks first when a card's server may
  // still pay it, since that payment would land with nothing here to say Paid.
  function leave(way: LeaveAsked['press']): void {
    const code = card.tryLeave() === 'ask' ? codeNow() : null
    if (code === null) {
      go(way)
    } else {
      setLeaving({ press: way, seq: code.seq, invoice: code.invoice })
    }
  }

  // The answer counts only for the code it was asked about. Paid can land between the press and this call,
  // and the sheet then has nothing left to leave. The tap is kept, since a code under the exit's PIN is on
  // screen again if the person goes back.
  function confirmLeave(asked: LeaveAsked): void {
    const code = codeNow()
    if (code !== null && code.seq === asked.seq && code.invoice === asked.invoice) {
      go(asked.press)
    }
  }
  const confirmLeaveNow = useRef(confirmLeave)
  confirmLeaveNow.current = confirmLeave
  // One object for as long as the question stands, since the screen draws again every second and the sheet
  // takes a new one for another question.
  const leaveRequest = useMemo<ConfirmRequest | null>(
    () =>
      leaving === null
        ? null
        : {
            title: t('merchant.cardLeaveTitle'),
            body: t('merchant.cardLeaveBody'),
            confirm: t(LEAVE_LABEL[leaving.press]),
            cancel: t('merchant.cardLeaveKeep'),
            danger: true,
            onConfirm: () => confirmLeaveNow.current(leaving),
          },
    [leaving, t],
  )

  const header = (
    <Regroup style={[styles.header, large && styles.headerStacked, headerSides]}>
      {/* A title that wraps at the largest text sizes leaves the figures under it no height on a short
          window, so there it keeps to one line and shrinks to fit it. */}
      {large ? (
        <Txt
          role="titleStrong"
          accessibilityRole="header"
          lines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={textScale.aboveKeypadMax}>
          {t('merchant.title')}
        </Txt>
      ) : (
        <Txt
          role="titleStrong"
          accessibilityRole="header"
          wholeWords
          leastScale={textScale.wordLeast}
          unspacedWraps
          style={styles.headerTitle}>
          {t('merchant.title')}
        </Txt>
      )}
      <Touch
        onPress={() => leave('exit')}
        feedback="link"
        hitSlop={space.sm}
        style={styles.exit}>
        <Txt role="labelStrong" tone="accent">
          {t('merchant.exit')}
        </Txt>
      </Touch>
    </Regroup>
  )

  const stale = sync === 'stale'
  const paidLine = phase.kind === 'paid' ? t('merchant.paid') : null
  useAnnounced(paidLine)
  const failed = phase.kind === 'keypad' && phase.failed
  useAnnounced(failed ? t('merchant.createFailed') : null)
  const codeDrawn =
    phase.kind === 'code' ? { invoice: phase.charge.invoice, expired: hasExpired(phase.charge, now) } : null
  const card = useChargeCard(codeNow, codeDrawn, t('merchant.cardPrompt'))
  // One button under a finger becomes another with each step: Charge, Cancel, New charge and Back stand in
  // one place, and New code where a card's button was. A touch meant for the last step answers nothing in the
  // next, so a payment landing under a finger on its way to Cancel never costs Paid, and a double tap on
  // Cancel never makes a second code for the same amount.
  const guard = useSwapGuard()
  const step = codeDrawn?.expired ? 'expired' : phase.kind === 'creating' || phase.kind === 'restoring' ? 'keypad' : phase.kind
  useLayoutEffect(() => guard.arm(), [step, guard])
  const said = cardWords(card.line, t)
  useAnnounced(said?.words, card.line?.kind === 'tap' ? card.line.tap.id : undefined)
  const reveal = useRevealAnswer(said !== null)
  // The area was scrolled to the notice, and an offset past what is left of its content would keep the
  // amount out of view once the notice goes.
  useEffect(() => {
    if (!failed) {
      figures.current?.scrollTo({ y: 0, animated: false })
    }
  }, [failed])

  const { line, sharing, printing } = jobs
  const offers = counterOffers(prefs, lock, printerFor(prefs))
  // At the largest text sizes a receipt's buttons and their answer scroll with the body, since a footer
  // that holds them all grows past a short window and takes its last button along.
  const answerInBody = line !== null && <ReceiptAnswer line={line} />
  const answerInFooter = line !== null && (
    <FooterAnswer>
      <ReceiptAnswer line={line} />
    </FooterAnswer>
  )

  if (phase.kind === 'receipt') {
    const open = phase
    const view = receiptCardView(open.receipt, t)
    const label = t('receipt.cardLabel', { title: view.title, amount: view.amount })
    const actions = (
      <>
        <GradientButton
          label={t('merchant.sendPhoto')}
          loading={sharing === 'photo'}
          disabled={sharing === 'photo' || !offers.send}
          onPress={() => sendReceipt('photo', open)}
        />
        {canMakePdf() && (
          <GradientButton
            label={t('merchant.sendPdf')}
            variant="secondary"
            loading={sharing === 'pdf'}
            disabled={sharing !== null || !offers.send}
            onPress={() => sendReceipt('pdf', open)}
          />
        )}
        <GradientButton label={t('common.back')} variant="secondary" onPress={closeReceipt} />
      </>
    )
    return (
      <View style={styles.root}>
        {header}
        <Screen
          key="receipt"
          layout="center"
          measure="step"
          contentStyle={styles.paidBody}
          footer={
            large ? undefined : (
              <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
                {answerInFooter}
                {actions}
              </View>
            )
          }>
          <Card>
            {fromCopy && (
              <ExportCopy testID="counter-receipt-export">
                <PaperReceipt
                  ref={exportCopy}
                  view={view}
                  width={paperExportSize(view).width}
                  mark="brand"
                  label={label}
                />
              </ExportCopy>
            )}
            <PaperReceipt ref={preview} view={view} width={PREVIEW_WIDTH} mark="brand" label={label} />
          </Card>
          {large && (
            <View style={styles.receiptActions} onStartShouldSetResponderCapture={guard.early}>
              {answerInBody}
              {actions}
            </View>
          )}
        </Screen>
      </View>
    )
  }

  if (phase.kind === 'paid') {
    const paid = phase
    // A print or a send under way keeps its button, whatever the lock says meanwhile.
    const showPrint = printing || (phonePrints && offers.print !== null)
    const showSend = sharing === 'open' || offers.send
    const actions = (
      <>
        {showPrint && (
          <GradientButton
            label={t(printsAgain(line) ? 'receipt.printAgain' : 'merchant.printReceipt')}
            variant="secondary"
            loading={printing}
            disabled={printing}
            onPress={() => printPaid(paid)}
          />
        )}
        {showSend && (
          <GradientButton
            label={t('merchant.sendReceipt')}
            variant="secondary"
            loading={sharing === 'open'}
            disabled={sharing === 'open'}
            onPress={() => openReceipt(paid)}
          />
        )}
      </>
    )
    return (
      <View style={styles.root}>
        <PaperCopy ref={paper} />
        {header}
        <Screen
          key="paid"
          layout="center"
          measure="step"
          contentStyle={styles.paidBody}
          footer={
            <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
              {!large && answerInFooter}
              {!large && actions}
              <GradientButton label={t('merchant.newCharge')} onPress={newChargePressed} />
            </View>
          }>
          <SuccessMark />
          <View style={styles.paidFigures}>
            <ScreenTitle centered title={t('merchant.paid')} />
            <Figure role="display" style={styles.centred}>
              {chargedFigure(paid.charge, t)}
            </Figure>
          </View>
          <Card style={styles.receivedCard}>
            <FigureRow label={t('merchant.received')} labelRole="label">
              <Figure role="labelStrong">{t('merchant.sats', { amount: formatSats(paid.record.amountSat) })}</Figure>
            </FigureRow>
          </Card>
          {large && (line !== null || showPrint || showSend) && (
            <View style={styles.receiptActions} onStartShouldSetResponderCapture={guard.early}>
              {answerInBody}
              {actions}
            </View>
          )}
        </Screen>
      </View>
    )
  }

  if (phase.kind === 'code') {
    const c = phase.charge
    const expired = hasExpired(c, now)
    // The sats a currency's charge comes to. At the largest text sizes they go last, so the code is whole on
    // the screen it opens on.
    const inSats = c.fiat !== null && (
      <Figure role="label" tone="muted" style={styles.centred}>
        {t('merchant.approxSats', { amount: formatSats(c.sats) })}
      </Figure>
    )
    const about = (
      <>
        {!expired && (
          <Txt role="caption" tone="muted" style={styles.centred}>
            {t('merchant.expiresIn', { time: formatClock(msLeft(c, now), i18n.language) })}
          </Txt>
        )}
        {/* Offline the screen never reads as unpaid: a payment of this code shows once the
            connection is back. */}
        {stale && (
          <Txt role="caption" tone="muted" style={styles.centred}>
            {t('merchant.offline')}
          </Txt>
        )}
      </>
    )
    const cardLine = (
      <ChargeCardLine line={card.line} expired={expired} onPlace={reveal.onPlace} onAnswer={reveal.onAnswer} />
    )
    return (
      <View style={styles.root}>
        {header}
        <Screen
          scroll
          layout="padded"
          measure="step"
          contentStyle={styles.codeBody}
          scroller={reveal.scroller}
          footer={
            <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
              {expired && <GradientButton label={t('merchant.again')} onPress={() => leave('again')} />}
              {/* An iPhone reads a card only under a press. While a card holds the code the button keeps its
                  box, so Cancel stays under the same finger. */}
              {!expired && card.tapReads && (
                <GradientButton
                  label={t('merchant.cardTap')}
                  variant="secondary"
                  singleLine={large}
                  concealed={!card.canTap}
                  icon={<TabIcon name="nfc" color={colors.text} size={22} />}
                  onPress={card.tapCard}
                />
              )}
              <GradientButton label={t('common.cancel')} variant="secondary" onPress={() => leave('cancel')} />
            </View>
          }>
          <View style={styles.figures}>
            {c.fiat !== null ? (
              <Figure role="display" maxFontSizeMultiplier={figureCap} style={styles.centred}>
                {chargedFigure(c, t)}
              </Figure>
            ) : (
              <Amount
                value={formatSats(c.sats)}
                unit={t('common.sats')}
                role="display"
                maxFontSizeMultiplier={figureCap}
                style={styles.centredBox}
              />
            )}
            {!large && inSats}
          </View>
          <View style={styles.code} onLayout={reveal.onBlock}>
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
                  accessibilityLabel={t('merchant.codeLabel', { amount: chargedFigure(c, t) })}
                  style={qrFrame}>
                  <QRCode value={qrText(c.invoice)} size={RECEIVE_QR_SIZE} />
                </View>
              </Card>
            )}
            {large ? (
              <>
                {cardLine}
                {about}
                {inSats}
              </>
            ) : (
              <>
                {about}
                {cardLine}
              </>
            )}
          </View>
        </Screen>
        <ConfirmSheet request={leaveRequest} onClose={() => setLeaving(null)} />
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

  const figureHeight = font.leading.display * Math.min(fontScale, figureCap ?? fontScale)
  const lineHeight = font.leading.sm * fontScale
  const notice = (
    <Notice tone="danger">
      <Txt role="caption">{t('merchant.createFailed')}</Txt>
    </Notice>
  )

  return (
    <View style={styles.root}>
      {header}
      <Screen
        layout="padded"
        measure="step"
        contentStyle={large ? styles.keypadBodyLarge : styles.keypadBody}
        footer={
          <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
            {failed && !large && <FooterAnswer>{notice}</FooterAnswer>}
            <GradientButton
              label={t('merchant.charge')}
              // A label on two lines takes from a short window the height the amount is read in.
              singleLine={large}
              disabled={!chargeable || restoring}
              loading={creating}
              onPress={() => unit !== null && charge(typed, unit)}
            />
          </View>
        }>
        {/* At the largest text sizes this area's height is worked out from the window and the text size,
            never from what it holds, so a longer amount, a late rate and the failure notice leave every
            key where it is. */}
        <ScrollView
          key={large ? 'large' : 'beside'}
          ref={figures}
          testID="charge-figures"
          style={[
            styles.figuresArea,
            large && styles.figuresAreaLarge,
            large && { flexBasis: space.xl + figureHeight + space.sm + lineHeight },
          ]}
          onLayout={event => {
            areaHeight.current = event.nativeEvent.layout.height
          }}
          onContentSizeChange={(_width, content) => {
            // The area's height is fixed at the largest sizes, so a sentence under the figure, such as
            // the missing rate, runs past it with nothing drawn to say so. iOS shows the indicator only
            // while scrolling and Android keeps its own drawn.
            const passes = large && content > areaHeight.current
            if (passes && content !== flashedAt.current && Platform.OS === 'ios') {
              figures.current?.flashScrollIndicators()
            }
            flashedAt.current = passes ? content : 0
          }}
          contentContainerStyle={large ? styles.figuresLarge : styles.figuresContent}
          alwaysBounceVertical={false}
          persistentScrollbar>
          {/* One height for any amount, since the figure shrinks to its line. */}
          <View style={[styles.figureBox, { height: figureHeight }]}>
            {unit === null || restoring ? (
              <Skeleton width={FIGURE_SKELETON} height={figureHeight} />
            ) : unit.kind === 'sats' ? (
              <Amount
                value={typedText(typed, unit)}
                unit={t('common.sats')}
                role="display"
                maxFontSizeMultiplier={figureCap}
                style={styles.centredBox}
              />
            ) : (
              <Figure role="display" maxFontSizeMultiplier={figureCap} style={styles.centred}>
                {typedText(typed, unit)}
              </Figure>
            )}
          </View>
          {unit !== null && !restoring && unit.kind === 'fiat' && (
            rate.kind === 'known' ? (
              <Figure role="label" tone="muted" style={styles.centred}>
                {t('merchant.approxSats', { amount: formatSats(typedSats(typed, unit, knownRate) ?? 0) })}
              </Figure>
            ) : (
              <Skeleton width={LINE_SKELETON} height={lineHeight} />
            )
          )}
          {unit?.kind === 'sats' && currency !== null && (
            <Txt role="caption" tone="muted" style={styles.centred}>
              {t('merchant.noRate', { currency })}
            </Txt>
          )}
          {failed && large && (
            <View
              style={styles.notice}
              onLayout={event => {
                const { y, height } = event.nativeEvent.layout
                // The notice ends the content, and iOS takes an offset past the end as it is given.
                const end = Math.max(0, y + height - areaHeight.current)
                figures.current?.scrollTo({ y: Math.min(y, end), animated: false })
                // iOS shows the indicator only while scrolling, and Android keeps its own drawn.
                if (Platform.OS === 'ios') {
                  figures.current?.flashScrollIndicators()
                }
              }}>
              {notice}
            </View>
          )}
        </ScrollView>
        {creating ? (
          <Skeleton
            width="100%"
            height={RECEIVE_QR_SIZE + space.lg * 2}
            borderRadius={radius.lg}
            style={large ? styles.keypadPlace : undefined}
          />
        ) : (
          <AmountKeypad onKey={press} decimals={unit !== null && unitFraction(unit) > 0} disabled={restoring || unit === null} />
        )}
      </Screen>
    </View>
  )
}

// The sheet's confirm says what the press that opened it does.
const LEAVE_LABEL = {
  cancel: 'merchant.cardCancelConfirm',
  again: 'merchant.again',
  exit: 'merchant.exit',
} as const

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
  headerStacked: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'flex-start',
  },
  headerTitle: {
    flexShrink: 1,
  },
  // The word is narrower than its target, so it is held at the target's end, and the target at the header's,
  // beside the title, wrapped under it and stacked under it.
  exit: {
    minHeight: touch.min,
    justifyContent: 'center',
    alignItems: 'flex-end',
    marginStart: 'auto',
  },
  keypadBody: {
    flex: 1,
    justifyContent: 'space-around',
    gap: rhythm.section,
  },
  // The padding above the figure is inside the scrolling area, so a notice scrolled to its top reaches
  // the header.
  keypadBodyLarge: {
    flex: 1,
    paddingTop: 0,
    gap: rhythm.section,
  },
  // Held from the top, so the code stays where it is whatever the line under it says.
  codeBody: {
    paddingTop: rhythm.headerToContent,
    gap: rhythm.section,
  },
  figures: {
    alignItems: 'center',
    gap: space.sm,
  },
  code: {
    gap: space.sm,
  },
  figuresArea: {
    flexGrow: 0,
    flexShrink: SCROLL_SHRINK,
  },
  figuresAreaLarge: {
    flexGrow: 1,
  },
  figuresContent: {
    alignItems: 'center',
    gap: space.sm,
    paddingTop: rhythm.headerToContent,
    paddingBottom: rhythm.section,
  },
  figuresLarge: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.xl,
  },
  figureBox: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notice: {
    alignSelf: 'stretch',
    marginTop: space.sm,
  },
  // What stands in for the keypad takes its place, so the figures above stay where they are.
  keypadPlace: {
    flexBasis: AMOUNT_KEYPAD.full,
    flexShrink: 1,
    minHeight: AMOUNT_KEYPAD.floor,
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
  // Screen's footer spans the screen's width, so the footer pads its own action.
  footer: {
    gap: space.md,
    padding: space.xl,
  },
  paidBody: {
    gap: space.xl,
  },
  paidFigures: {
    gap: space.sm,
  },
  receivedCard: {
    alignSelf: 'stretch',
  },
  receiptActions: {
    alignSelf: 'stretch',
    gap: space.md,
  },
})
