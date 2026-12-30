import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppState, BackHandler, Platform, ScrollView, StyleSheet, View, type TextProps } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import type Svg from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { asData } from '../i18n/direction'
import VoltzWordmark from '../assets/voltz-text.svg'
import { BackButton } from '../components/BackHeader'
import { FooterAnswer, Screen } from '../components/Screen'
import { HeaderTitle } from '../components/HeaderTitle'
import { ScreenTitle } from '../components/ScreenTitle'
import { Txt } from '../components/Txt'
import { Figure } from '../components/Amount'
import { EntryFigure, type EntryParts } from '../components/EntryFigure'
import { Touch } from '../components/Touch'
import { Card } from '../components/Card'
import { ChargeColumn, ChargeLine, PaidRow } from '../components/ChargeColumn'
import { ChargeHalves, ChargeStart, ChargeToldWords, HalfBox, StillBox } from '../components/ChargeHalves'
import { SegmentedControl } from '../components/SegmentedControl'
import { Skeleton } from '../components/Skeleton'
import { SuccessMark } from '../components/SuccessMark'
import { GradientButton } from '../components/GradientButton'
import { AmountKeypad } from '../components/AmountKeypad'
import { cardWords, ChargeCardLine } from '../components/ChargeCardLine'
import { ConfirmSheet, type ConfirmRequest } from '../components/ConfirmSheet'
import { EnlargeableCode } from '../components/EnlargeableCode'
import { drawnPng } from '../components/drawnPng'
import { ExportCopy } from '../components/ExportCopy'
import { FigureRow } from '../components/FigureRow'
import { PaperCopy, type PaperCopyHandle } from '../components/PaperCopy'
import { PAPER_WIDTH, paperExportSize, PaperReceipt } from '../components/PaperReceipt'
import { printsAgain, ReceiptAnswer, useAnswerSaid } from '../components/ReceiptAnswer'
import { receiptCardView } from '../components/ReceiptCard'
import { Regroup } from '../components/Regroup'
import { Row } from '../components/Row'
import { TabIcon } from '../components/TabIcon'
import { useProvidedSizes } from '../components/Text'
import { useUnderLock } from '../components/UnderLock'
import { RECEIVE_QR_SIZE } from '../components/receiveStyles'
import { useAnnounced } from '../hooks/useAnnounced'
import { useChargeCard, type CodeNow, type LeaveAsked } from '../hooks/useChargeCard'
import {
  amountStart,
  codeIn,
  codeLeast,
  halvesGap,
  LEAST_CODE_MARGIN,
  overCharge,
  saidHeight,
  stepStart,
  toldLines,
  useChargeLayout,
  WIDE_MARGIN,
  type ChargeHalves as Halves,
  type ChargeWide as Wide,
} from '../hooks/useChargeLayout'
import { figureCap, selector } from '../hooks/useAmountLayout'
import { useRevealAnswer } from '../hooks/useRevealAnswer'
import { printLine, useCanPrint, useReceiptJobs } from '../hooks/useReceiptJobs'
import { useSideBySide } from '../hooks/useSideBySide'
import { useSwapGuard } from '../hooks/useSwapGuard'
import { sidePadding, useWindowLayout } from '../hooks/useWindowLayout'
import { useColors } from '../hooks/useTheme'
import { font, qrFrame, radius, rhythm, space, textScale, touch } from '../theme'
import { qrModuleCount, RECEIPT_PREFIX, shareCardImage, sharePdfFile } from '../wallet/addressCard'
import { formatClock } from '../wallet/clock'
import { formatBtcTrim, formatSats } from '../wallet/amount'
import { entryText, type KeypadKey } from '../wallet/amountEntry'
import { fiatAffixes, fiatSymbol, formatFiat, satsToFiat, type FiatCurrency } from '../wallet/fiat'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { deviceDateTimePrefs, resolveDefaultFiat } from '../wallet/deviceLocale'
import {
  chargedFigure,
  chargedParts,
  chargePaidBy,
  chargeRefusal,
  chargeSats,
  chargesToWatch,
  counterOffers,
  digitsOnScreen,
  hasExpired,
  leastCharged,
  mostCharged,
  msLeft,
  newCharge,
  nextSale,
  NOTHING_TYPED,
  pickUnit,
  putBack,
  rateAfter,
  typedSats,
  typedValue,
  typeKey,
  unitFraction,
  unitOnScreen,
  watchedSince,
  type Charge,
  type ChargePrice,
  type ChargeRecord,
  type ChargeUnit,
  type ClosedPrinter,
  type CounterOffers,
  type HeldRate,
  type LockState,
  type TypedCharge,
} from '../wallet/merchant'
import { dropCharge, noteCharge, readChargeMode, setAsideCharge } from '../wallet/merchantMode'
import { PRICE_READ_EVERY_MS, priceIsOld, rateFor } from '../wallet/priceLine'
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
// How often a connection or a price that did not answer is asked again, and the age of a known one judged.
const RATE_RETRY_MS = 30_000
// What the area above the keypad gives up on a short window, only once the keys are at their floor.
// Yoga takes a shortage out of every child in proportion to its size times its shrink.
const SCROLL_SHRINK = 1e-4
const PREVIEW_WIDTH = PAPER_WIDTH * 0.6
// With no printer chosen before Start, every print goes through the phone's print screen and waits for the
// owner's switch and the lock as the share sheet does.
const printerFor = ({ printer }: ReceiptPrefs): ClosedPrinter => (printer === null ? 'none' : 'ready')
const NO_OFFERS: CounterOffers = { print: null, send: false }

// `restoring` is a restart with charges in the mode's file, read against the history before anything
// is drawn, so a charge paid while the app was closed shows as paid and not as a code.
type Phase =
  | { kind: 'restoring' }
  | { kind: 'keypad'; failed: boolean }
  // The amount being charged, which a code made again after a restart takes from the charge and not from
  // what is typed.
  | { kind: 'creating'; amount: string; as: ChargeUnit }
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

// An answer that comes after the phone slept through its read is as old as the read, and no price.
async function readRate(currency: FiatCurrency): Promise<{ value: number; readAt: number } | null> {
  const readAt = Date.now()
  const rates = await within(sparkGetFiatRates([currency]), READ_LIMIT_MS).catch(() => ({}) as Record<string, number>)
  const value = rateFor(rates, currency)
  return value !== null && !priceIsOld(readAt, Date.now()) ? { value, readAt } : null
}

// The amount as typed, before it is charged.
function typedParts(typed: string, unit: ChargeUnit, sats: string): EntryParts {
  return {
    figure: entryText(typed, unit.kind === 'sats'),
    money: unit.kind === 'fiat' ? fiatAffixes(unit.currency) : null,
    unit: unit.kind === 'btc' ? 'BTC' : sats,
  }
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
  const page = useWindowLayout()
  const headerSides = sidePadding(page, 'usable', styles.header)
  // Drawn, and never kept, so a window that turns finds the same sale in another form.
  const { form, paid: lowPaid } = useChargeLayout()
  const sizes = useProvidedSizes()
  const typedCap = large ? textScale.aboveKeypadMax : undefined
  const figures = useRef<ScrollView>(null)
  const areaHeight = useRef(0)
  // The content height last flashed for, so each height that passes the area flashes once.
  const flashedAt = useRef(0)
  // Where the line that tells a failure was laid out, while it is up at the largest text sizes.
  const failedLine = useRef<{ y: number; height: number } | null>(null)
  const paidList = useRef<ScrollView | null>(null)
  // The height Paid is given, the height of what it holds, and where its word starts in that. None of them
  // moves with the centring, so each can be laid out in any order.
  const paidAt = useRef({ room: 0, holds: 0, word: 0 })
  const [currency, setCurrency] = useState<FiatCurrency | null>(null)
  const [rate, setRate] = useState<HeldRate>({ kind: 'reading' })
  // The digits typed, the unit they are in and the unit picked, in one object since none of them says how
  // much is typed without the others.
  const [entry, setEntry] = useState<TypedCharge>(NOTHING_TYPED)
  const [phase, setPhase] = useState<Phase>({ kind: 'restoring' })
  const narrow = form?.form === 'narrow'
  // The narrow halves leave Paid and the receipt to one column.
  const inColumn = narrow && (phase.kind === 'paid' || phase.kind === 'receipt')
  const half = !inColumn && (form?.form === 'halves' || form?.form === 'narrow') ? form : null
  const wide = form?.form === 'wide' ? form : null
  const last = form?.form === 'last' ? form : null
  const low = phase.kind === 'paid' ? lowPaid : null
  // The merchant's side and the counter's, in either of the two forms that split the window.
  const sides = half ?? wide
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
  // A window that changes form draws the receipt again in it, and a picture asked of the drawing that left
  // never comes, so a share under way asks the one that took its place.
  const formTurned = useRef<() => void>(() => undefined)
  useLayoutEffect(() => formTurned.current(), [form?.form])
  // On iOS the PNG comes from a copy laid out at the export size; Android maps the viewBox onto the
  // bitmap it is asked for, so the preview serves there (docs/address-card.md).
  const fromCopy = Platform.OS === 'ios'

  const noRate = rate.kind === 'none'
  const knownRate = rate.kind === 'known' ? rate.value : null
  const price = useMemo<ChargePrice | null>(
    () => (currency === null ? null : { currency, rate: knownRate, missing: noRate }),
    [currency, knownRate, noRate],
  )
  const rateNow = useRef(rate)
  rateNow.current = rate
  // Worked out in the render, so the frame that draws a price draws and charges no digit of another unit.
  const unit = price === null ? null : unitOnScreen(entry, price)
  const typed = price === null ? '' : digitsOnScreen(entry, price)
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

  // A read that brought nothing speaks only while no later one is out.
  const lastRead = useRef(0)
  const askRate = useCallback((): void => {
    const cur = currencyNow.current
    if (cur === null || !connectedNow.current) {
      return
    }
    const mine = ++lastRead.current
    readRate(cur).then(read => {
      if (!alive.current || currencyNow.current !== cur || (read === null && mine !== lastRead.current)) {
        return
      }
      const at = Date.now()
      setRate(held => rateAfter(held, read, at))
    })
  }, [])

  // The mode stays open for a whole day, so a price is read again while it holds and counts only for the
  // app's own age of one (priceLine.ts). Past it nothing is converted by it or stated from it.
  const keepRate = useCallback((): void => {
    const held = rateNow.current
    const at = Date.now()
    if (held.kind === 'known') {
      if (priceIsOld(held.readAt, at)) {
        // Judged again on what the update finds, since an answer can have come since the last render.
        setRate(kept => (kept.kind === 'known' && priceIsOld(kept.readAt, at) ? { kind: 'again' } : kept))
      } else if (at - held.readAt < PRICE_READ_EVERY_MS) {
        return
      }
    }
    askRate()
  }, [askRate])

  // The file, the currency and the connection, once. Every connect, the first included, watches again
  // and sweeps, since a watch belongs to the connection it was made on.
  useEffect(() => {
    alive.current = true
    let stopWatch: (() => void) | null = null
    connectedNow.current = false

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
          askRate()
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
      askRate()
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
    const refresh = (): void => {
      keepRate()
      if (!connectedNow.current) {
        connect()
      }
    }
    const retry = setInterval(refresh, RATE_RETRY_MS)
    // No timer runs while the phone sleeps, so the price is judged by its age on the way back too.
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refresh()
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
  }, [walletId, i18n.language, heard, sweep, settleRestore, connectAgain, askRate, keepRate])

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

  // A key or the switch. Either takes a failure away and brings the amount back into view.
  const change = useCallback(
    (next: (current: TypedCharge, at: ChargePrice) => TypedCharge) => {
      if (price === null) {
        return
      }
      setEntry(current => next(current, price))
      const current = phaseNow.current
      if (current.kind === 'keypad' && current.failed) {
        show({ kind: 'keypad', failed: false })
      }
      failedLine.current = null
      figures.current?.scrollTo({ y: 0, animated: false })
    },
    [price, show],
  )

  // A charge of `amount` in `as`, the rate read again for a currency, as every press does, and kept
  // with the charge. With no rate the keypad turns to sats and charges nothing yet. Any other way back to the
  // keypad leaves the amount there as it was charged.
  async function charge(amount: string, as: ChargeUnit): Promise<void> {
    const seq = ++createSeq.current
    failedLine.current = null
    show({ kind: 'creating', amount, as })
    const back = (failed: boolean): void => {
      setEntry(current => putBack(current, amount, as))
      show({ kind: 'keypad', failed })
    }
    if (!connectedNow.current) {
      try {
        await connectAgain()
      } catch (err) {
        console.warn(`charge mode not connected: ${(err as Error)?.message ?? String(err)}`)
        if (alive.current && seq === createSeq.current) {
          back(true)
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
        setEntry(nextSale)
        show({ kind: 'keypad', failed: false })
        return
      }
      const at = Date.now()
      setRate(held => rateAfter(held, fresh, at))
      sats = chargeSats(amount, as, fresh.value)
      fiat = { typed: amount, currency: as.currency, rate: fresh.value }
    } else {
      sats = chargeSats(amount, as, null)
    }
    // An amount today's rate no longer charges goes back on the keypad, where it is seen and corrected.
    if (sats === null) {
      back(false)
      return
    }
    let invoice: string
    try {
      invoice = await within(sparkCreateCharge(sats), CREATE_LIMIT_MS)
    } catch (err) {
      console.warn(`charge not created: ${(err as Error)?.message ?? String(err)}`)
      if (alive.current && seq === createSeq.current) {
        back(true)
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
    const locale = { ...deviceDateTimePrefs(), language: i18n.language }
    const receipt = chargeReceiptFor(paid.charge, paid.record, prefsNow.current, t, locale)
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
      let png: string | null = null
      while (png === null) {
        const turned = new Promise<null>(resolve => {
          formTurned.current = () => resolve(null)
        })
        png = await Promise.race([drawnPng((fromCopy ? exportCopy : preview).current, size), turned])
      }
      if (!live()) {
        return null
      }
      // Read with the file written, right before the sheet, since a phone can be locked in between.
      const mayOpen = async (): Promise<boolean> => live() && (await offersNow()).send && live()
      const said = asData(t)
      const text = receiptText(receipt, said)
      if (as === 'photo') {
        await shareCardImage(png, text, said('receipt.share'), RECEIPT_PREFIX, mayOpen)
        return null
      }
      const file = await writeReceiptPdf(png, receiptPdfName(madeAtMs(record)))
      if (await mayOpen()) {
        await sharePdfFile(file, text, said('receipt.share'), receiptTitle(receipt, said))
      }
      return null
    })

  function toKeypad(clear: boolean): void {
    createSeq.current += 1
    jobs.startOver()
    if (clear) {
      setEntry(nextSale)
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
      if (fiat !== null) {
        charge(fiat.typed, { kind: 'fiat', currency: fiat.currency })
      } else if (entry.picked === 'btc') {
        // A charge keeps no unit but a currency, and one that fails goes back to the keypad in bitcoin.
        charge(formatBtcTrim(sats), { kind: 'btc' })
      } else {
        charge(String(sats), { kind: 'sats' })
      }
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

  const titled = (
    <Row style={styles.titled}>
      {phase.kind === 'receipt' && <BackButton onBack={closeReceipt} />}
      <HeaderTitle maxFontSizeMultiplier={half?.stacked ? textScale.aboveKeypadMax : typedCap}>
        {t('merchant.title')}
      </HeaderTitle>
    </Row>
  )
  const exit = (
    <Touch
      onPress={() => leave('exit')}
      feedback="link"
      hitSlop={space.sm}
      style={styles.exit}>
      <Txt role="labelStrong" tone="accent">
        {t('merchant.exit')}
      </Txt>
    </Touch>
  )
  const header = (
    <Regroup style={[styles.header, large && styles.headerStacked, headerSides]}>
      {titled}
      {exit}
    </Regroup>
  )
  // The lowest forms bring the code's place up as Charge is pressed, and where the header scrolls Exit with it,
  // where a key or the switch was. A charge being made is no step, so only the header takes a touch meant for one.
  const headerGuard = useSwapGuard()
  const placeHeld = phase.kind === 'creating' && (narrow || last !== null || form?.form === 'least')
  useLayoutEffect(() => {
    if (placeHeld) {
      headerGuard.arm()
    }
  }, [placeHeld, headerGuard])
  // The same inside a block that has its own gutters, in the rows its own width asks for. Keyed by them, as
  // Regroup is by the side it is on.
  const headerInside = (stacked: boolean) => (
    <View
      key={stacked ? 'stacked' : 'beside'}
      style={[styles.header, stacked && styles.headerStacked, styles.headerInside]}
      onStartShouldSetResponderCapture={headerGuard.early}>
      {titled}
      {exit}
    </View>
  )

  const stale = sync === 'stale'
  const paidLine = phase.kind === 'paid' ? t('merchant.paid') : null
  useAnnounced(paidLine)
  const failed = phase.kind === 'keypad' && phase.failed
  // Why the amount on screen is not charged, in the one line under it.
  const wrong = ((): string | null => {
    if (phase.kind !== 'keypad' || unit === null) {
      return null
    }
    if (failed) {
      return t('merchant.createFailed')
    }
    switch (chargeRefusal(typed, unit, knownRate, entry.tooSmall)) {
      case 'over':
        return t('receive.aboveMax', { max: mostCharged(unit, knownRate, t) })
      case 'under':
        return t('receive.belowMin', { min: leastCharged(unit, knownRate, t) })
      default:
        return null
    }
  })()
  useAnnounced(wrong)
  // Where the figure is held, what is told under it opens the scroll, so a failure brings the scroll to its top.
  const held = form !== null
  useEffect(() => {
    if (held && wrong !== null) {
      figures.current?.scrollTo({ y: 0, animated: false })
    }
  }, [held, wrong])
  const codeDrawn =
    phase.kind === 'code' ? { invoice: phase.charge.invoice, expired: hasExpired(phase.charge, now) } : null
  const invoice = codeDrawn?.invoice ?? null
  const modules = useMemo(() => (invoice === null ? 0 : qrModuleCount(qrText(invoice))), [invoice])
  const card = useChargeCard(codeNow, codeDrawn, t('merchant.cardPrompt'))
  // One button under a finger becomes another with each step: Charge, Cancel, New charge and Send as photo
  // stand in one place, and New code where a card's button was, or where Cancel was when one of the two has to
  // scroll. A touch meant for the last step answers nothing in the next, so a payment landing under a finger on
  // its way to Cancel never costs Paid, and a double tap on Cancel never makes a second code for the same amount.
  // In two halves the unit switch stands under the last button of a step, and a code where the keys were. In two
  // columns the keys stand where the buttons over it do. A window that turns moves them all.
  const guard = useSwapGuard()
  const typing = phase.kind === 'keypad' || phase.kind === 'creating' || phase.kind === 'restoring'
  const step = typing ? 'keypad' : codeDrawn?.expired ? 'expired' : phase.kind
  // How a low Paid stands moves its buttons within one form.
  const stands = low && (low.whole ? 'whole' : low.nextHeld ? 'held' : 'scrolled')
  useLayoutEffect(() => guard.arm(), [step, form?.form, stands, guard])
  // What scrolls starts at its top as the code's place comes up too, which is no step.
  const scrolled = placeHeld ? 'creating' : step
  const said = cardWords(card.line, t)
  const tap = card.line?.kind === 'tap' ? card.line.tap : null
  useAnnounced(said?.words, tap?.id)
  const reveal = useRevealAnswer(said !== null)
  const { line, sharing, printing } = jobs
  useAnswerSaid(line)
  // Beside the paper a receipt that was not made is told over the buttons, some of which can scroll with it.
  const beside = half !== null && phase.kind === 'receipt'
  // On a low Paid it opens what scrolls.
  const toldFirst = beside || low !== null
  useEffect(() => {
    if (toldFirst && line !== null) {
      figures.current?.scrollTo({ y: 0, animated: false })
    }
  }, [toldFirst, line])
  const offers = counterOffers(prefs, lock, printerFor(prefs))
  // A print or a send under way keeps its button, whatever the lock says meanwhile.
  const showPrint = printing || (phonePrints && offers.print !== null)
  const showSend = sharing === 'open' || offers.send
  // On a low Paid the lock's answer and the paper's move Print and Send in what scrolls, so that takes for itself
  // a touch meant for where they stood. New charge is held under it and stays ready.
  const paidGuard = useSwapGuard()
  const inScroll = low && [line, showPrint, showSend].join()
  useLayoutEffect(() => {
    if (inScroll !== null) {
      paidGuard.arm()
    }
  }, [inScroll, paidGuard])
  // At the largest text sizes a receipt's buttons and their answer scroll with the body, since a footer
  // that holds them all grows past a short window and takes its last button along.
  const answerInBody = line !== null && <ReceiptAnswer line={line} />
  const answerInFooter = line !== null && (
    <FooterAnswer>
      <ReceiptAnswer line={line} />
    </FooterAnswer>
  )

  // A step in two sides: what the merchant reads and presses at the start, what is shown to the counter at the
  // end. The halves have the header in the first of them, and the columns stand in the middle of what the
  // screen's own leaves. The two are other trees, so an enlarged code goes with the half that drew it.
  const inSides = (
    at: Halves | Wide,
    parts: Omit<
      React.ComponentProps<typeof ChargeStart>,
      'header' | 'headerHeight' | 'between' | 'guard' | 'step'
    > & {
      end: React.ComponentProps<typeof ChargeHalves>['end']
      width?: number
    },
  ) => {
    const { end, width = at.start, ...start } = parts
    const placed =
      at.form === 'wide'
        ? { between: space.md }
        : { header: headerInside(at.stacked), headerHeight: at.header }
    const drawn = (
      <ChargeHalves
        height={at.height}
        before={at.before}
        apart={at.form === 'wide' ? undefined : halvesGap(at)}
        early={guard.early}
        start={{
          width,
          children: <ChargeStart {...start} {...placed} step={scrolled} guard={guard} />,
        }}
        end={end}
      />
    )
    return at.form === 'wide' ? (
      <>
        {header}
        <View testID="charge-columns" style={[styles.columns, { paddingBottom: at.under }]}>
          {drawn}
        </View>
      </>
    ) : (
      drawn
    )
  }

  if (phase.kind === 'receipt') {
    const open = phase
    const view = receiptCardView(open.receipt, t)
    const label = t('receipt.cardLabel', { title: view.title, amount: view.amount })
    const sendPdf = canMakePdf() && (
      <GradientButton
        key="pdf"
        label={t('merchant.sendPdf')}
        variant="secondary"
        singleLine={sides !== null}
        loading={sharing === 'pdf'}
        disabled={sharing !== null || !offers.send}
        onPress={() => sendReceipt('pdf', open)}
      />
    )
    const sendPhoto = (
      <GradientButton
        key="photo"
        label={t('merchant.sendPhoto')}
        singleLine={sides !== null}
        loading={sharing === 'photo'}
        disabled={sharing === 'photo' || !offers.send}
        icon={<TabIcon name="share" color={colors.onPrimary} size={18} />}
        onPress={() => sendReceipt('photo', open)}
      />
    )
    const actions = (
      <>
        {sendPdf}
        {sendPhoto}
      </>
    )
    const receiptAt = (width: number) => (
      <>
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
        <PaperReceipt ref={preview} view={view} width={width} mark="brand" label={label} />
      </>
    )
    if (sides !== null) {
      const shares = stepStart(sides, saidHeight(sides, { money: false, notice: line !== null }), sendPdf ? 2 : 1)
      return (
        <View style={styles.root}>
          {inSides(sides, {
            shares,
            figure: (
              <EntryFigure
                {...chargedParts(open.charge, t)}
                heldLine
                maxFontSizeMultiplier={figureCap(shares.figure, sizes)}
              />
            ),
            words: beside && answerInBody && <View style={styles.underFigure}>{answerInBody}</View>,
            answer: wide !== null && answerInBody,
            controls: [sendPdf, sendPhoto],
            over: space.md,
            list: figures,
            end: {
              width: sides.paper,
              height: sides.end.height,
              children: <HalfBox>{receiptAt(Math.min(PREVIEW_WIDTH, sides.paper - 2 * space.md))}</HalfBox>,
            },
          })}
        </View>
      )
    }
    return (
      <View style={styles.root}>
        {header}
        <Screen
          key="receipt"
          layout="center"
          measure="step"
          footer={
            large ? undefined : (
              <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
                {answerInFooter}
                {actions}
              </View>
            )
          }>
          <Card centered style={styles.stretched}>
            {receiptAt(PREVIEW_WIDTH)}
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

  // Where a short window cuts Paid, it rests as low as shows the sats received whole, and never so low that
  // the word leaves. At the largest text sizes it stays at its top, since the word and the figure fill it.
  const restPaid = (part: Partial<typeof paidAt.current>): void => {
    Object.assign(paidAt.current, part)
    const { room, holds, word } = paidAt.current
    if (large || room === 0) {
      return
    }
    const past = rhythm.headerToContent + holds - room
    const y = Math.max(0, Math.min(past, rhythm.headerToContent + word - space.sm))
    paidList.current?.scrollTo({ y, animated: false })
  }

  if (phase.kind === 'paid') {
    const paid = phase
    const print = showPrint && (
      <GradientButton
        key="print"
        label={t(printsAgain(line) ? 'receipt.printAgain' : 'merchant.printReceipt')}
        variant="secondary"
        singleLine={sides !== null || low !== null}
        loading={printing}
        disabled={printing}
        onPress={() => printPaid(paid)}
      />
    )
    const send = showSend && (
      <GradientButton
        key="send"
        label={t('merchant.sendReceipt')}
        variant="secondary"
        singleLine={sides !== null || low !== null}
        loading={sharing === 'open'}
        disabled={sharing === 'open'}
        onPress={() => openReceipt(paid)}
      />
    )
    const nextCharge = (
      <GradientButton
        key="next"
        label={t('merchant.newCharge')}
        singleLine={sides !== null || low !== null}
        onPress={newChargePressed}
      />
    )
    const actions = (
      <>
        {print}
        {send}
      </>
    )
    const received = (
      <FigureRow label={t('merchant.received')} labelRole="label">
        <Figure role="labelStrong">{t('merchant.sats', { amount: formatSats(paid.record.amountSat) })}</Figure>
      </FigureRow>
    )
    // A print under way draws in the copy, so it keeps its place under the root in either form.
    const copy = <PaperCopy key="paper" ref={paper} />
    if (low !== null) {
      return (
        <View style={styles.root}>
          {copy}
          {low.whole && header}
          <ChargeColumn
            key="low"
            form={low}
            step={step}
            guard={guard}
            list={figures}
            spread={low.whole}
            figure={
              <EntryFigure
                {...chargedParts(paid.charge, t)}
                heldLine
                maxFontSizeMultiplier={figureCap(low.figure, sizes)}
              />
            }
            held={<PaidRow label={t('merchant.paid')} height={low.word} />}
            last={low.nextHeld ? nextCharge : undefined}
            early={paidGuard.early}>
            {low.whole ? (
              <>
                <View style={styles.lastButtons}>
                  {answerInBody}
                  {received}
                </View>
                <View style={styles.apart}>{actions}</View>
              </>
            ) : (
              <>
                <View style={styles.lastButtons}>
                  {answerInBody}
                  {!low.nextHeld && nextCharge}
                  {actions}
                  {received}
                </View>
                <View style={styles.lastHeader}>{headerInside(large)}</View>
              </>
            )}
          </ChargeColumn>
        </View>
      )
    }
    if (sides !== null) {
      const buttons = 1 + Number(showPrint) + Number(showSend)
      const shares = stepStart(sides, saidHeight(sides, { money: true }), buttons)
      return (
        <View style={styles.root}>
          {copy}
          {inSides(sides, {
            width: sides.end.start,
            shares,
            figure: (
              <EntryFigure
                {...chargedParts(paid.charge, t)}
                heldLine
                maxFontSizeMultiplier={figureCap(shares.figure, sizes)}
              />
            ),
            words:
              wide === null ? (
                <View style={styles.underFigure}>{received}</View>
              ) : (
                <View style={{ marginTop: wide.said }}>
                  <Card>{received}</Card>
                </View>
              ),
            answer: wide !== null && answerInBody,
            controls: [print, send, nextCharge],
            over: space.md,
            list: figures,
            end: {
              ...sides.end,
              children: (
                // In halves what the paper did is told here and not over the buttons, which leave it no room to
                // be whole.
                <HalfBox answer={half !== null && answerInBody}>
                  <View testID="paid" style={styles.paid}>
                    <SuccessMark />
                    <View style={styles.stretched}>
                      <ScreenTitle centered alone title={t('merchant.paid')} />
                    </View>
                  </View>
                </HalfBox>
              ),
            },
          })}
        </View>
      )
    }
    return (
      <View style={styles.root}>
        {copy}
        {header}
        <Screen
          key="paid"
          layout="center"
          measure="step"
          contentStyle={styles.paidBody}
          scroller={{
            ref: list => {
              paidList.current = list
            },
            onLayout: event => restPaid({ room: event.nativeEvent.layout.height }),
          }}
          footer={
            <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
              {!large && answerInFooter}
              {!large && actions}
              {nextCharge}
            </View>
          }>
          <View
            testID="paid"
            style={styles.paid}
            onLayout={event => restPaid({ holds: event.nativeEvent.layout.height })}>
            <SuccessMark />
            <View
              testID="paid-word"
              style={styles.stretched}
              onLayout={event => restPaid({ word: event.nativeEvent.layout.y })}>
              <ScreenTitle
                centered
                title={t('merchant.paid')}
                figure={<EntryFigure {...chargedParts(paid.charge, t)} heldLine />}
              />
              <Card>{received}</Card>
              {large && (line !== null || showPrint || showSend) && (
                <View style={styles.receiptActions} onStartShouldSetResponderCapture={guard.early}>
                  {answerInBody}
                  {actions}
                </View>
              )}
            </View>
          </View>
        </Screen>
      </View>
    )
  }

  // The line under the figure, and where it stops growing in the one form that may hold it to less than its own.
  const lineOwn = sizes.line(font.size.sm, font.leading.sm)
  const lineHeight = last?.line ?? lineOwn
  const lineCap = lineHeight < lineOwn ? lineHeight / font.leading.sm : undefined

  // The press goes straight to the code's own layout, with a card that is still to come, so the figure moves
  // once and the code lands under a figure that stays.
  // In two sides a charge being made keeps the amount's own drawing instead, since the code takes the counter's
  // once there is one and the figure is where it will be. In the narrow ones it is not, since the code takes
  // more than its half.
  if (phase.kind === 'code' || (phase.kind === 'creating' && (sides === null || narrow))) {
    const made = phase.kind === 'code' ? phase.charge : null
    const expired = made !== null && hasExpired(made, now)
    const charged = phase.kind === 'code' ? phase.charge : asksFor(phase, knownRate)
    // The sats a currency's charge comes to. At the largest text sizes they go last, so the code is whole on
    // the screen it opens on.
    const inSats =
      charged.fiat !== null &&
      (charged.sats === null ? (
        <Skeleton width={LINE_SKELETON} height={lineHeight} style={styles.centredBox} />
      ) : (
        <Figure role="label" tone="muted" maxFontSizeMultiplier={lineCap} style={styles.centred}>
          {t('merchant.approxSats', { amount: formatSats(charged.sats) })}
        </Figure>
      ))
    const about = made !== null && (
      <>
        {!expired && (
          <Txt role="caption" tone="muted" style={styles.centred}>
            {t('merchant.expiresIn', { time: formatClock(msLeft(made, now), i18n.language) })}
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
    const cardLine = made !== null && (
      <ChargeCardLine
        line={card.line}
        expired={expired}
        loose={held && wide === null}
        onPlace={reveal.onPlace}
        onAnswer={reveal.onAnswer}
      />
    )
    const again = expired && (
      <GradientButton
        key="again"
        label={t('merchant.again')}
        singleLine={held}
        tight={narrow}
        onPress={() => !guard.early() && leave('again')}
      />
    )
    // An iPhone reads a card only under a press. While a card holds the code the button keeps its box, so
    // Cancel stays under the same finger.
    const tapCard = made !== null && !expired && card.tapReads && (
      <GradientButton
        key="tapCard"
        label={t('merchant.cardTap')}
        variant="secondary"
        singleLine={large || held}
        tight={narrow}
        concealed={!card.canTap}
        // In a narrow half the label has the icon's room too, or it shrinks past reading.
        icon={narrow ? undefined : <TabIcon name="nfc" color={colors.text} size={18} />}
        onPress={card.tapCard}
      />
    )
    const cancel = made !== null && (
      <GradientButton
        key="cancel"
        label={t('common.cancel')}
        variant="secondary"
        singleLine={held}
        tight={narrow}
        onPress={() => leave('cancel')}
      />
    )
    // Of an expired code's two buttons the one that goes on charging is over Cancel, which stands where it did
    // under the code. Where only one of them is out of the scroll it is that one.
    const buttonsIn = ({ joined }: { joined: boolean }): React.ReactNode[] =>
      expired && joined ? [cancel, again] : [again, tapCard, cancel]
    const expiredWords = (
      <>
        <Txt role="labelStrong" style={styles.centred}>
          {t('merchant.expired')}
        </Txt>
        <Txt role="caption" tone="muted" style={styles.centred}>
          {t('merchant.expiredBody')}
        </Txt>
      </>
    )
    // Keyed, so the question stands through a change of form.
    const question = <ConfirmSheet key="question" request={leaveRequest} onClose={() => setLeaving(null)} />
    // What is said of the charge under a held figure. Large, the card's line is read before the rest of it
    // scrolls, as in one column. In two columns the money keeps its place under the figure, and the rest starts
    // where the unit switch did. The last form has the money in the line it holds.
    const saidUnder = (stacked: boolean) => {
      const timed = made !== null && (!expired || stale)
      const answer = (
        <View
          style={stacked ? styles.apart : (timed || wide === null) && styles.close}
          onLayout={reveal.onBlock}>
          {cardLine}
        </View>
      )
      const clock = timed && (
        <View style={stacked ? styles.close : wide === null ? styles.apart : styles.told}>{about}</View>
      )
      const money =
        last !== null ? null : wide === null ? (
          inSats && <View style={stacked ? styles.close : styles.underFigure}>{inSats}</View>
        ) : (
          <View style={[styles.close, { minHeight: wide.said - space.sm }]}>{inSats}</View>
        )
      return stacked ? (
        <>
          {answer}
          {clock}
          {money}
        </>
      ) : (
        <>
          {money}
          {clock}
          {answer}
        </>
      )
    }
    const makes = made === null && (
      <GradientButton
        key="charge"
        label={t('merchant.charge')}
        singleLine={large || held}
        tight={narrow}
        loading
        onPress={() => undefined}
      />
    )
    const chargedFor = chargedParts({ sats: charged.sats ?? 0, fiat: charged.fiat }, t)
    if (sides !== null) {
      const room = Math.min(sides.end.width, sides.end.height)
      const plate = codeIn(room, modules)
      const label = made === null ? '' : t('merchant.codeLabel', { amount: chargedFigure(made, t) })
      const shares = stepStart(
        sides,
        saidHeight(sides, { money: charged.fiat !== null, waiting: !expired, notice: expired && said !== null }),
        expired || card.tapReads ? 2 : 1,
      )
      return (
        <View style={styles.root}>
          {inSides(sides, {
            width: sides.end.start,
            shares,
            figure: (
              <EntryFigure {...chargedFor} heldLine maxFontSizeMultiplier={figureCap(shares.figure, sizes)} />
            ),
            words: saidUnder(half !== null && half.stacked),
            controls: [makes, ...buttonsIn(shares)],
            over: space.md,
            scroller: reveal.scroller,
            end: {
              ...sides.end,
              children: made === null ? (
                <View style={styles.plate}>
                  <Skeleton width={room} height={room} borderRadius={qrFrame.borderRadius} />
                </View>
              ) : expired ? (
                <HalfBox>
                  <View style={styles.code}>{expiredWords}</View>
                </HalfBox>
              ) : wide !== null ? (
                // Larger than an enlarged one, so a tap on it does nothing.
                <StillBox>
                  <View accessible accessibilityRole="image" accessibilityLabel={label} style={styles.codeWide}>
                    <QRCode value={qrText(made.invoice)} size={wide.plate - 2 * WIDE_MARGIN} />
                  </View>
                </StillBox>
              ) : (
                <View style={styles.plate}>
                  <EnlargeableCode
                    value={made.invoice}
                    label={label}
                    news={said === null ? null : tap}
                    size={plate.size}
                    margin={plate.margin}
                  />
                </View>
              ),
            },
          })}
          {question}
        </View>
      )
    }
    const margin = last !== null || form?.form === 'least' ? LEAST_CODE_MARGIN : undefined
    const codeFrame = RECEIVE_QR_SIZE + 2 * (margin ?? qrFrame.padding)
    const codePlace = made === null ? (
      <Skeleton width={codeFrame} height={codeFrame} borderRadius={qrFrame.borderRadius} />
    ) : (
      <EnlargeableCode
        value={made.invoice}
        label={t('merchant.codeLabel', { amount: chargedFigure(made, t) })}
        news={said === null ? null : tap}
        margin={margin}
      />
    )
    const codeFirst = expired ? (
      <Card centered gap="sm" style={styles.codeLeast}>
        {expiredWords}
      </Card>
    ) : (
      <View style={styles.codeLeast}>{codePlace}</View>
    )
    if (last !== null) {
      // Into the margins of a window about as wide as the code, or its white would be cut to the column.
      const past = Math.min(0, (page.usable - codeFrame) / 2 - last.margin)
      return (
        <View style={styles.root}>
          <ChargeColumn
            form={last}
            step={scrolled}
            guard={guard}
            scroller={reveal.scroller}
            figure={
              <EntryFigure {...chargedFor} heldLine maxFontSizeMultiplier={figureCap(last.figure, sizes)} />
            }
            held={<ChargeLine height={last.line}>{inSats}</ChargeLine>}>
            <View style={!expired && { marginHorizontal: past }}>{codeFirst}</View>
            {saidUnder(large)}
            <View style={styles.lastButtons}>
              {makes}
              {again}
              {tapCard}
              {cancel}
            </View>
            <View style={styles.lastHeader}>{headerInside(large)}</View>
          </ChargeColumn>
          {question}
        </View>
      )
    }
    if (form?.form === 'least') {
      const shares = codeLeast(form, expired || (made !== null && card.tapReads) ? 2 : 1)
      return (
        <View style={styles.root}>
          <View style={[styles.least, { paddingBottom: form.under }, sidePadding(page, 'step', styles.least)]}>
            <ChargeStart
              shares={shares}
              step={step}
              header={headerInside(large)}
              headerHeight={form.header}
              figure={
                <EntryFigure {...chargedFor} heldLine maxFontSizeMultiplier={figureCap(shares.figure, sizes)} />
              }
              words={
                <>
                  {codeFirst}
                  {saidUnder(large)}
                </>
              }
              controls={[makes, ...buttonsIn(shares)]}
              over={space.md}
              guard={guard}
              scroller={reveal.scroller}
            />
          </View>
          {question}
        </View>
      )
    }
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
              {makes}
              {again}
              {tapCard}
              {cancel}
            </View>
          }>
          <View style={styles.figures}>
            <EntryFigure {...chargedFor} heldLine maxFontSizeMultiplier={typedCap} />
            {!large && inSats}
          </View>
          <View style={styles.code} onLayout={reveal.onBlock}>
            {expired ? (
              <Card centered gap="sm" style={styles.codeCard} padding="roomy">
                {expiredWords}
              </Card>
            ) : (
              <Card centered style={styles.codeCard}>
                {codePlace}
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
        {question}
      </View>
    )
  }

  // Nothing is typed before the currency is known and the mode's file has said what was on screen.
  const waiting = phase.kind === 'restoring' || price === null || unit === null
  // What is drawn as typed. A charge being made says it itself, since New code makes one with nothing typed.
  const making = phase.kind === 'creating'
  const drawn = phase.kind === 'creating' ? { typed: phase.amount, unit: phase.as } : waiting ? null : { typed, unit }
  // With a rate known, what the press would charge is known too, and an amount that comes to no sat or
  // passes the most a charge takes is not chargeable. Without one yet, the press reads the rate and then
  // decides.
  const chargeable =
    unit !== null &&
    (unit.kind === 'fiat' && knownRate === null ? typedValue(typed) > 0 : chargeSats(typed, unit, knownRate) !== null)

  const figureHeight = sizes.line(font.size.display, font.leading.display, typedCap)
  // The switch's own height with labels on one line, so nothing moves when it takes its place.
  const switchHeight = selector(sizes)

  // The one line under the figure. Where the keys share their height with it, it stays on one line and shrinks
  // to it, or a longer sentence would move them. At the largest text sizes the keys are at their floor and a
  // sentence wraps in the scrolling area, and in two halves nothing stands under it but air. `lines` holds it to
  // what is in sight under the figure, and it shrinks to them. `refused` is what the least form gives a sentence
  // that wraps, whose size comes down with its place.
  const reading = wrong === null && (drawn === null || rate.kind === 'reading' || rate.kind === 'again')
  const missing =
    price !== null && (noRate || rate.kind === 'lapsed') ? t('merchant.noRate', { currency: price.currency }) : null
  const sentence = wrong ?? missing
  const underFigure = (lines?: number, refused?: Pick<TextProps, 'style' | 'onLayout'>): React.ReactNode => {
    if (reading) {
      return <Skeleton width={LINE_SKELETON} height={lineHeight} style={styles.centredBox} />
    }
    if (sentence !== null) {
      const told = {
        role: 'caption',
        tone: wrong === null ? 'muted' : 'danger',
        accessibilityRole: wrong === null ? undefined : 'alert',
        style: styles.centred,
      } as const
      if (lines !== undefined) {
        return (
          <Txt {...told} lines={lines} adjustsFontSizeToFit wholeWords>
            {sentence}
          </Txt>
        )
      }
      return (large && last === null) || half !== null ? (
        <Txt {...told} style={[styles.centred, refused?.style]} onLayout={refused?.onLayout}>
          {sentence}
        </Txt>
      ) : (
        <Figure {...told} maxFontSizeMultiplier={lineCap}>
          {sentence}
        </Figure>
      )
    }
    const sats = drawn === null ? null : typedSats(drawn.typed, drawn.unit, knownRate)
    if (sats === null || sats === 0 || knownRate === null || price === null) {
      return null
    }
    return (
      <Figure role="label" tone="muted" maxFontSizeMultiplier={lineCap} style={styles.centred}>
        {drawn?.unit.kind === 'fiat'
          ? t('merchant.approxSats', { amount: formatSats(sats) })
          : t('receive.approxFiat', { amount: formatFiat(satsToFiat(sats, knownRate), price.currency) })}
      </Figure>
    )
  }

  // At the largest text sizes a failure can run past the area, so it is scrolled to its top, and never past
  // the end of the content, which iOS would take as it is given.
  const revealFailure = (): void => {
    const told = failedLine.current
    if (told === null || areaHeight.current === 0) {
      return
    }
    const end = Math.max(0, told.y + told.height - areaHeight.current)
    figures.current?.scrollTo({ y: Math.min(told.y, end), animated: false })
    // iOS shows the indicator only while scrolling, and Android keeps its own drawn.
    if (Platform.OS === 'ios') {
      figures.current?.flashScrollIndicators()
    }
  }

  const figureTyped = (cap: number | undefined, height: number): React.ReactNode =>
    drawn === null ? (
      <Skeleton width={FIGURE_SKELETON} height={height} style={styles.centredBox} />
    ) : (
      <EntryFigure
        {...typedParts(drawn.typed, drawn.unit, t('common.sats'))}
        empty={drawn.typed === ''}
        heldLine
        maxFontSizeMultiplier={cap}
      />
    )
  const priced = price === null || price.missing ? null : price.currency
  const coin = drawn?.unit.kind === 'fiat' ? drawn.unit.currency : priced
  const unitSwitch =
    drawn === null ? (
      <Skeleton key="unit" height={switchHeight} borderRadius={radius.lg} />
    ) : (
      <SegmentedControl<ChargeUnit['kind']>
        key="unit"
        options={[
          { label: t('common.sats'), value: 'sats' },
          { label: 'BTC', value: 'btc' },
          ...(coin === null ? [] : [{ label: fiatSymbol(coin), value: 'fiat' as const }]),
        ]}
        value={drawn.unit.kind}
        disabled={making || undefined}
        // Held, the switch stands where the last button of a step did, and a press from a screen reader comes
        // with no touch for the half to take.
        onChange={kind => !(held && guard.early()) && change((current, at) => pickUnit(current, kind, at))}
      />
    )
  // The unit is known before what was on screen is, and the comma stands from then, so it never comes late.
  const keyed = drawn?.unit ?? unit
  const pad = {
    onKey: (key: KeypadKey) => change((current, at) => typeKey(current, key, at)),
    decimals: keyed !== null && unitFraction(keyed) > 0,
    disabled: drawn === null || making,
  }
  const chargeButton = (
    <GradientButton
      key="charge"
      label={t('merchant.charge')}
      // A label on two lines takes from a short window the height the amount is read in.
      singleLine={large || held}
      loading={making}
      disabled={!making && (!chargeable || waiting)}
      onPress={() => !guard.early() && unit !== null && charge(typed, unit)}
    />
  )

  if (wide !== null) {
    return (
      <View style={styles.root}>
        {inSides(wide, {
          shares: stepStart(wide, 0, 1),
          figure: figureTyped(figureCap(wide.figure, sizes), wide.figure),
          words: (
            <>
              <View style={[styles.close, { minHeight: lineHeight }]}>{underFigure()}</View>
              {wide.switchScrolls && <View style={styles.switchUnder}>{unitSwitch}</View>}
            </>
          ),
          controls: [
            <View key="keys" style={styles.wideKeys}>
              {!wide.switchScrolls && unitSwitch}
              {/* With the gap, space.xl over Charge. */}
              <AmountKeypad {...pad} rowHeight={wide.keyHeight} marginBottom={space.sm} />
              {chargeButton}
            </View>,
          ],
          over: space.lg,
          list: figures,
          end: {
            ...wide.end,
            children: (
              // The mark says nothing of the wallet, and that the counter's side has something to come.
              <StillBox>
                {making ? (
                  <Skeleton width={wide.plate} height={wide.plate} borderRadius={qrFrame.borderRadius} />
                ) : (
                  <View
                    testID="counter-mark"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants">
                    <VoltzWordmark {...MARK} color={colors.primary} />
                  </View>
                )}
              </StillBox>
            ),
          },
        })}
      </View>
    )
  }

  if (half !== null) {
    const shares = amountStart(half)
    return (
      <View style={styles.root}>
        {inSides(half, {
          shares,
          figure: figureTyped(figureCap(shares.figure, sizes), shares.figure),
          words: <View style={styles.underFigure}>{underFigure(narrow ? toldLines(half, shares) : undefined)}</View>,
          controls: [unitSwitch],
          over: space.sm,
          list: figures,
          end: {
            width: half.keys,
            height: half.height,
            children: (
              <>
                <AmountKeypad {...pad} rowHeight={half.keyHeight} marginBottom={overCharge(half)} />
                {chargeButton}
              </>
            ),
          },
        })}
      </View>
    )
  }

  if (last !== null) {
    return (
      <View style={styles.root}>
        <ChargeColumn
          form={last}
          step={scrolled}
          guard={guard}
          figure={figureTyped(figureCap(last.figure, sizes), last.figure)}
          held={<ChargeLine height={last.line}>{underFigure()}</ChargeLine>}>
          <View style={styles.lastButtons}>
            <AmountKeypad {...pad} rowHeight={touch.min} />
            {chargeButton}
            {unitSwitch}
          </View>
          <View style={styles.lastHeader}>{headerInside(large)}</View>
        </ChargeColumn>
      </View>
    )
  }

  if (form?.form === 'least') {
    return (
      <View style={styles.root}>
        {form.headerHeld && header}
        {/* The keys and Charge are higher than the footer of the step before, so all of it takes a late touch. */}
        <View
          style={[styles.least, { paddingBottom: form.under }, sidePadding(page, 'step', styles.least)]}
          onStartShouldSetResponderCapture={guard.early}>
          <View testID="charge-figure" style={{ height: form.figure, marginTop: form.air }}>
            {figureTyped(figureCap(form.figure, sizes), form.figure)}
          </View>
          <ChargeToldWords
            list={figures}
            refusal={
              large && !reading && sentence !== null
                ? [page.usable, sizes.drawn(font.size.sm), sentence].join(' ')
                : null
            }
            line={lineHeight}
            told={refused => underFigure(undefined, refused)}>
            <View style={styles.close}>{unitSwitch}</View>
            {!form.headerHeld && headerInside(large)}
          </ChargeToldWords>
          <View style={styles.leastKeys}>
            <AmountKeypad {...pad} rowHeight={touch.min} />
            {chargeButton}
          </View>
        </View>
      </View>
    )
  }

  return (
    <View style={styles.root}>
      {header}
      <Screen
        layout="padded"
        measure="step"
        contentStyle={styles.amountBody}
        footer={
          <View style={styles.footer} onStartShouldSetResponderCapture={guard.early}>
            {chargeButton}
          </View>
        }>
        {/* The switch, the keys and Charge stand together at the bottom, and this area takes the rest. What it
            holds keeps one height whatever the line says, and at the largest text sizes the keys are at their
            floor, so no key moves while an amount is typed. */}
        <ScrollView
          ref={figures}
          testID="charge-figures"
          style={styles.figuresArea}
          onLayout={event => {
            areaHeight.current = event.nativeEvent.layout.height
            revealFailure()
          }}
          onContentSizeChange={(_width, content) => {
            // Where the area is shorter than what it holds, nothing drawn says so. iOS shows the indicator
            // only while scrolling and Android keeps its own drawn.
            const passes = large && content > areaHeight.current
            if (passes && content !== flashedAt.current && Platform.OS === 'ios') {
              figures.current?.flashScrollIndicators()
            }
            flashedAt.current = passes ? content : 0
          }}
          contentContainerStyle={styles.figuresContent}
          alwaysBounceVertical={false}
          persistentScrollbar>
          <View testID="charge-figure" style={styles.figurePlace}>
            {figureTyped(typedCap, figureHeight)}
            <View
              testID="charge-line"
              style={{ minHeight: lineHeight }}
              onLayout={event => {
                failedLine.current = large && failed ? event.nativeEvent.layout : null
                revealFailure()
              }}>
              {underFigure()}
            </View>
          </View>
          <View testID="charge-switch" style={{ minHeight: switchHeight }}>
            {unitSwitch}
          </View>
        </ScrollView>
        <AmountKeypad {...pad} atFloor={large} />
      </Screen>
    </View>
  )
}

// What a charge still being made asks for. Its sats are known once a rate is, and the one read at the press
// can still move them, which is why the screen writes them as about.
function asksFor(
  { amount, as }: Extract<Phase, { kind: 'creating' }>,
  rate: number | null,
): { sats: number | null; fiat: { typed: string; currency: FiatCurrency } | null } {
  return {
    sats: typedSats(amount, as, rate),
    fiat: as.kind === 'fiat' ? { typed: amount, currency: as.currency } : null,
  }
}

// The sheet's confirm says what the press that opened it does.
const LEAVE_LABEL = {
  cancel: 'merchant.cardCancelConfirm',
  again: 'merchant.again',
  exit: 'merchant.exit',
} as const

const FIGURE_SKELETON = 160
const LINE_SKELETON = 96
// Twice the one in Home's header.
const MARK = { width: 168, height: 56 }
// The white square the code is drawn on.
const CODE_FRAME = RECEIVE_QR_SIZE + 2 * qrFrame.padding

const styles = StyleSheet.create({
  // The stage around it draws the background and the top inset, as for every stage outside the navigator.
  root: {
    flex: 1,
  },
  // One row, since the title shrinks to the room Exit and the receipt's way back leave it.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: touch.min,
    paddingHorizontal: space.xl,
  },
  // Under the title Exit keeps its whole size at the largest text sizes, with no space of its own between them.
  headerStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 0,
  },
  headerInside: {
    paddingHorizontal: 0,
  },
  titled: {
    flexShrink: 1,
  },
  // The word is narrower than its target, so it is held at the target's end, and the target at the header's,
  // beside the title and stacked under it.
  exit: {
    minHeight: touch.min,
    justifyContent: 'center',
    alignItems: 'flex-end',
    marginStart: 'auto',
  },
  // The padding above the figure is inside the scrolling area, so a line scrolled to its top reaches the header.
  amountBody: {
    flex: 1,
    paddingTop: 0,
    gap: space.lg,
  },
  // Held from the top, so the code stays where it is whatever the line under it says.
  codeBody: {
    paddingTop: rhythm.headerToContent,
    gap: rhythm.section,
  },
  figures: {
    gap: space.sm,
  },
  code: {
    gap: space.sm,
  },
  figuresArea: {
    flexGrow: 1,
    flexShrink: SCROLL_SHRINK,
  },
  figuresContent: {
    flexGrow: 1,
    gap: space.lg,
  },
  // Where the figure stands in the height the switch, the keys and Charge leave.
  figurePlace: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: space.sm,
    paddingTop: rhythm.headerToContent,
  },
  // Under a figure that is held: the line that is the same money, what is told of the charge, and one of those
  // under another.
  underFigure: {
    marginTop: space.xs,
  },
  apart: {
    marginTop: space.md,
    gap: space.sm,
  },
  close: {
    marginTop: space.sm,
    gap: space.sm,
  },
  told: {
    gap: space.sm,
  },
  codeLeast: {
    marginTop: space.sm,
    alignSelf: 'center',
  },
  plate: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The columns in the middle of what the header leaves.
  columns: {
    flex: 1,
    justifyContent: 'center',
  },
  switchUnder: {
    marginTop: space.lg,
  },
  wideKeys: {
    gap: space.lg,
  },
  codeWide: {
    ...qrFrame,
    padding: WIDE_MARGIN,
  },
  least: {
    flex: 1,
    paddingHorizontal: space.xl,
  },
  leastKeys: {
    marginTop: space.xs,
    gap: space.sm,
  },
  lastButtons: {
    marginTop: space.sm,
    gap: space.sm,
  },
  // The end of what scrolls.
  lastHeader: {
    marginVertical: space.sm,
  },
  centred: {
    textAlign: 'center',
  },
  centredBox: {
    alignSelf: 'center',
  },
  // The height the code gives it, for the code to come and for one that expired.
  codeCard: {
    minHeight: CODE_FRAME + 2 * space.lg,
  },
  // Screen's footer spans the screen's width, so the footer pads its own action.
  footer: {
    gap: space.md,
    padding: space.xl,
  },
  paidBody: {
    paddingTop: rhythm.headerToContent,
  },
  // The mark, the word and the figure are one group, which the title closes.
  paid: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: space.sm,
  },
  stretched: {
    alignSelf: 'stretch',
  },
  receiptActions: {
    alignSelf: 'stretch',
    marginTop: rhythm.groupToAction,
    gap: space.md,
  },
})
