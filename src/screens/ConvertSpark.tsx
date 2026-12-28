import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Animated, Easing, Pressable, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  sparkGetWalletInfo,
  sparkGetFiatRates,
  sparkPrepareConvert,
  sparkPrepareConvertBySpend,
  sparkConfirmConvert,
  sparkDiscardConvertQuote,
  sparkConversionLimits,
  sparkConversionsInFlight,
  sparkRefreshWallet,
  sparkGetStableBalance,
  sparkSubscribeToPayments,
  type SparkToken,
  type SparkConvertQuote,
  type SparkConvertLimits,
  type SparkSendStatus,
  type BalanceSync,
} from '../wallet/spark'
import { useSyncRefresh } from '../hooks/useSyncRefresh'
import { useSideBySide } from '../hooks/useSideBySide'
import { useReduceMotion } from '../hooks/useReduceMotion'
import {
  sparkConvertAssets,
  tokenIdOf,
  iconIdOf,
  leastSpend,
  toBaseUnits,
  toBaseUnitsExact,
  formatBaseUnitsExact,
  quotedFigure,
  fromBaseUnits,
  estimateSparkConvert,
  effectiveConvertCostPct,
  formatCostPct,
  SPARK_BTC,
  type SparkConvertAsset,
  rangeBounds,
} from '../wallet/sparkConvert'
import { loadCatalog } from '../wallet/tokenPrefs'
import { KNOWN_TOKENS, isConvertible } from '../wallet/tokens'
import { convertThrow } from '../wallet/convertOutcome'
import { classifyWalletError, walletErrorKey } from '../wallet/errors'
import { waitForChange } from '../wallet/settleWatch'
import { withUnit, formatSats, parseConvertAmount } from '../wallet/amount'
import { assetFiatValue, formatFiat, localizeAmount, type FiatCurrency } from '../wallet/fiat'
import { resolveDisplayCurrency } from '../wallet/fiatDisplay'
import { AssetIcon } from '../components/AssetIcon'
import { AssetPickerSheet, type PickerItem } from '../components/AssetPickerSheet'
import { AmountSheet } from '../components/AmountSheet'
import { GradientButton } from '../components/GradientButton'
import { ReceivedOverlay } from '../components/ReceivedOverlay'
import { TabIcon } from '../components/TabIcon'
import { useAccent, useDollarMode } from '../wallet/dollarMode'
import { font, press, radius, rhythm, space, touch } from '../theme'
import { Txt } from '../components/Txt'
import { Figure } from '../components/Amount'
import { ErrorBox } from '../components/ErrorBox'
import { FigureRow } from '../components/FigureRow'
import { SectionLabel } from '../components/SectionLabel'
import { Skeleton } from '../components/Skeleton'
import { Screen } from '../components/Screen'
import { Touch } from '../components/Touch'
import { Sheet } from '../components/Sheet'
// Aliased because this screen already has a local `Row`, a two-cell label-and-value line in the
// confirm sheet, and renaming it would touch every call site to gain nothing.
import { Row as RowPrimitive } from '../components/Row'
import { makeStyles, useColors } from '../hooks/useTheme'

type Side = 'send' | 'recv'

// Sats keep their own grouping in every language, while a token takes the language's separators.
function drawAmount(asset: SparkConvertAsset, amount: string): string {
  return isBtc(asset) ? formatSats(Number(amount)) : localizeAmount(amount)
}

const isBtc = (a: SparkConvertAsset): boolean => a.id === SPARK_BTC.id

// The pending line is two sentences, 14 words in English and 16 in German and Hindi, and it fades in
// about 2.1 s after the overlay opens. At a slow 150 words a minute that is 6.4 s of reading, past the
// 7 s every other overlay with a line closes at, so this one stays 10 s, which leaves 7.9 s, about 19
// words. A tap closes it sooner.
const PENDING_HOLD_MS = 10_000

// The display currency plus every peg, since a pegged token is priced by crossing its peg into it.
function rateCoins(currency: string): string[] {
  const pegs = KNOWN_TOKENS.map(token => token.fiatId).filter((f): f is string => f !== undefined)
  return Array.from(new Set([currency, ...pegs]))
}

// Converts bitcoin into USDB and back, as a send to the wallet's own address. The SDK pays the provider,
// Flashnet's Orchestra, which then delivers the other asset.
export function ConvertSpark(): React.JSX.Element {
  const styles = useStyles()
  const { t, i18n } = useTranslation()
  const { accent } = useAccent()
  const sideBySide = useSideBySide()
  const reduced = useReduceMotion()
  const stableOn = useDollarMode()

  const [assets, setAssets] = useState<SparkConvertAsset[]>([SPARK_BTC])
  const [balances, setBalances] = useState<Record<string, number>>({})
  // Max, the range and the picker's amounts offer a balance as spendable, so only a read from a
  // synced connection shows them.
  const [balancesSync, setBalancesSync] = useState<BalanceSync>('waiting')
  const [rates, setRates] = useState<Record<string, number>>({})
  // Null until the saved choice is read, which draws no fiat line rather than one in a default.
  const [currency, setCurrency] = useState<FiatCurrency | null>(null)
  const [from, setFrom] = useState<SparkConvertAsset>(SPARK_BTC)
  const [to, setTo] = useState<SparkConvertAsset>(SPARK_BTC)
  // Only the last-edited side is authoritative, and the other one derives live.
  const [send, setSend] = useState('')
  const [recv, setRecv] = useState('')
  const [edited, setEdited] = useState<Side>('recv')
  const [quote, setQuote] = useState<SparkConvertQuote | null>(null)
  const [quoting, setQuoting] = useState(false)
  // Kept apart from the quote so a ready quote fills the cards without popping the sheet.
  const [reviewing, setReviewing] = useState(false)
  const [result, setResult] = useState<SparkSendStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState<Side | null>(null)
  const [editing, setEditing] = useState<Side | null>(null)
  const [limits, setLimits] = useState<SparkConvertLimits | null>(null)
  // The limits as the quote's failure reads them, with the pair they belong to, since a failure can
  // land before a new pair's limits do.
  const pairLimits = useRef<{ from: string; to: string; limits: SparkConvertLimits | null } | null>(null)
  // The error on screen is a refused quote for an amount under the minimum, which no Convert follows.
  const [belowMin, setBelowMin] = useState(false)
  // Bumped on each edit, so a slower in-flight quote can check it and drop its stale result.
  const quoteRun = useRef(0)
  const sidesChosen = useRef(false)
  // The first run of the sides' read has answered. Before it both sides are bitcoin, which is what
  // no conversion looks like.
  const [sidesRead, setSidesRead] = useState(false)
  // A confirm in flight owns the sides and the review until it settles.
  const confirming = useRef(false)

  const swapSpin = useRef(new Animated.Value(0)).current
  const swapAngle = useRef(0)
  const swapRotate = swapSpin.interpolate({
    inputRange: [0, 360],
    outputRange: ['0deg', '360deg'],
    extrapolate: 'extend',
  })

  // Returns the map it just stored as well as the tokens, so a caller waiting for a balance to move
  // reads the same numbers the screen is showing instead of fetching them a second time.
  const refreshBalances = useCallback(async (): Promise<{
    tokens: SparkToken[]
    balances: Record<string, number>
  }> => {
    const { balanceSat, tokens, sync } = await sparkGetWalletInfo().catch(() => ({
      balanceSat: 0,
      tokens: [] as SparkToken[],
      sync: 'waiting' as BalanceSync,
    }))
    const map: Record<string, number> = { [SPARK_BTC.id]: balanceSat }
    for (const tk of tokens) {
      map[tk.identifier] = tk.balanceBaseUnits
    }
    setBalances(map)
    setBalancesSync(sync)
    return { tokens, balances: map }
  }, [])

  // Moves the balances only, so the sides, the typed amount and a quote under review stay.
  useSyncRefresh(refreshBalances)

  // Default To is the first token, so a BTC to stablecoin convert works out of the box.
  useEffect(() => {
    let active = true
    ;(async () => {
      const [tokens, priced, catalog] = await Promise.all([
        refreshBalances(),
        resolveDisplayCurrency(i18n.language).then(async shown => ({
          shown,
          rate: await sparkGetFiatRates(rateCoins(shown)).catch(() => ({})),
        })),
        loadCatalog().catch(() => undefined),
      ])
      if (!active) {
        return
      }
      setCurrency(priced.shown)
      setRates(priced.rate)
      const list = sparkConvertAssets(tokens.tokens, catalog).filter(a => isBtc(a) || isConvertible(a.id))
      setAssets(list)
      setSidesRead(true)
      // The context catching up is a later run, and the confirm's own leg can be what moves it.
      if (confirming.current) {
        return
      }
      // The dollar wallet turns loose sats into dollars by itself, so its form goes that one way.
      if (stableOn) {
        setFrom(SPARK_BTC)
      }
      setTo(list.find(a => !isBtc(a)) ?? SPARK_BTC)
      // A later run changes the sides under whatever was typed or is under review, so both go. The
      // first run only settles the receive side.
      if (sidesChosen.current) {
        quoteRun.current += 1
        setReviewing(false)
        setQuote(prev => {
          if (prev) {
            sparkDiscardConvertQuote(prev.handle)
          }
          return null
        })
        setSend('')
        setRecv('')
      }
      sidesChosen.current = true
    })()
    return () => {
      active = false
    }
  }, [refreshBalances, i18n.language, stableOn])

  // Best-effort, so missing limits just hide the Min chip and the range hint.
  useEffect(() => {
    let active = true
    sparkConversionLimits(tokenIdOf(from), tokenIdOf(to))
      .then(l => {
        if (active) {
          pairLimits.current = { from: from.id, to: to.id, limits: l }
          setLimits(l)
        }
      })
      .catch(() => active && setLimits(null))
    return () => {
      active = false
    }
  }, [from, to])

  // The SDK converts BTC <-> token only, so both sides on one asset would quote a nonsensical ~100% cost.
  useEffect(() => {
    if (from.id === to.id) {
      setTo(isBtc(from) ? assets.find(a => !isBtc(a)) ?? SPARK_BTC : SPARK_BTC)
    }
  }, [from, to, assets])

  // A deposit or payment arriving while the screen is open must update the balances, Max and range.
  useEffect(() => {
    let unsub: (() => void) | null = null
    let alive = true
    sparkSubscribeToPayments(() => {
      refreshBalances()
    })
      .then(u => (alive ? (unsub = u) : u()))
      .catch(() => undefined)
    return () => {
      alive = false
      if (unsub) {
        unsub()
      }
    }
  }, [refreshBalances])

  // A quote still in flight belongs to the amounts and sides being left, so it is dropped when it lands.
  function reset() {
    quoteRun.current += 1
    setQuoting(false)
    setReviewing(false)
    setResult(null)
    setError(null)
    setBelowMin(false)
    setQuote(prev => {
      if (prev) {
        sparkDiscardConvertQuote(prev.handle)
      }
      return null
    })
  }

  // The send side honors an exact spend through the send-driven search, the receive side takes the SDK's
  // native exact-out path. A retry after a failed confirm passes clearError false to keep that error up.
  const prepareQuote = useCallback(
    async (clearError = true) => {
      // A rate that lands during a confirm asks for a quote too, and its Convert would outlive the confirm.
      if (confirming.current) {
        return
      }
      const editedAsset = edited === 'send' ? from : to
      const editedStr = edited === 'send' ? send : recv
      // A double, for the estimates alone.
      const editedBase = toBaseUnits(editedStr, editedAsset.decimals)
      // What the SDK is handed: sats as they are, and a token's base units read from its figure exactly,
      // since a double carries about 15 significant digits and a token up to 18 places.
      const typed: number | bigint | null = isBtc(editedAsset)
        ? editedBase > 0
          ? editedBase
          : null
        : toBaseUnitsExact(editedStr, editedAsset.decimals)
      // A spend of sats into a token is searched from the token's price. With none, the only seed left
      // would be the sats read as the token's base units, so nothing is asked and the field is read-only.
      const unseeded =
        edited === 'send' && isBtc(from) && !isBtc(to) && estimateSparkConvert(from, to, editedBase, rates) === null
      if (typed === null || from.id === to.id || unseeded) {
        setQuoting(false)
        setQuote(prev => {
          if (prev) {
            sparkDiscardConvertQuote(prev.handle)
          }
          return null
        })
        return
      }
      const run = ++quoteRun.current
      setQuoting(true)
      try {
        const q = edited === 'send'
          ? await sparkPrepareConvertBySpend(
              tokenIdOf(from),
              tokenIdOf(to),
              typed,
              // Unpriced only for a token spent into sats, which is quoted by its exact input and never
              // reads the seed.
              estimateSparkConvert(from, to, editedBase, rates) ?? editedBase,
            )
          : await sparkPrepareConvert(tokenIdOf(from), tokenIdOf(to), typed)
        if (run !== quoteRun.current) {
          sparkDiscardConvertQuote(q.handle)
          return
        }
        if (clearError) {
          setError(null)
        }
        setBelowMin(false)
        setQuote(prev => {
          if (prev && prev.handle !== q.handle) {
            sparkDiscardConvertQuote(prev.handle)
          }
          return q
        })
      } catch (cause) {
        if (run === quoteRun.current) {
          setQuote(null)
          // An amount under the least the range line offers is said as such, with that figure, whatever
          // the refusal's wording. The spend of a typed receive is its estimate at the rate.
          const read = pairLimits.current
          const least =
            read && read.from === from.id && read.to === to.id
              ? leastSpend(from, read.limits?.minFromBaseUnits)
              : undefined
          const spend = edited === 'send' ? editedBase : estimateSparkConvert(to, from, editedBase, rates)
          if (least !== undefined && least > 0 && spend !== null && spend > 0 && spend < least) {
            const min = rangeBounds(least, Number.MAX_SAFE_INTEGER, from.decimals).min
            setError(t('convert.belowMinimum', { min: withUnit(drawAmount(from, min), from.ticker) }))
            setBelowMin(true)
          } else {
            const code = classifyWalletError(cause)
            setError(code === 'unknown' ? t('convert.reviewFailed') : t(`errors.${code}`))
            setBelowMin(false)
          }
        }
      } finally {
        if (run === quoteRun.current) {
          setQuoting(false)
        }
      }
    },
    [send, recv, edited, from, to, rates, t],
  )

  useEffect(() => {
    const timer = setTimeout(() => {
      prepareQuote()
    }, 450)
    return () => clearTimeout(timer)
  }, [prepareQuote])

  // The opposite field derived from a typed source, empty when the pair cannot be priced.
  function counter(
    srcStr: string,
    srcAsset: SparkConvertAsset,
    dstAsset: SparkConvertAsset,
  ): string {
    const srcBase = toBaseUnits(srcStr, srcAsset.decimals)
    if (srcBase <= 0) {
      return ''
    }
    const dstBase = estimateSparkConvert(srcAsset, dstAsset, srcBase, rates)
    return dstBase === null ? '' : fromBaseUnits(dstBase, dstAsset.decimals)
  }

  // Once a quote lands both cards show its executed amounts, the edited side included, because a
  // spend of sats is quoted by its output, in whole cents, and lands a little under what was typed.
  const quotedSend = quote
    ? quotedFigure(quote.spentBaseUnits, quote.spentExact, from.decimals)
    : null
  const quotedRecv = quote
    ? quotedFigure(quote.receivedBaseUnits, quote.receivedExact, to.decimals)
    : null
  const sendDisplay = quotedSend ?? (edited === 'send' ? send : counter(recv, to, from))
  const recvDisplay = quotedRecv ?? (edited === 'recv' ? recv : counter(send, from, to))
  const priceable = counter('1', from, to) !== '' || counter('1', to, from) !== ''
  // Without the token's price a spend of sats into it has nothing to search from, so only the receive,
  // quoted by its exact output, is offered, and nothing fills the spend.
  const spendUnpriced = isBtc(from) && !isBtc(to) && !priceable

  function fieldFiat(display: string, asset: SparkConvertAsset): string | null {
    if (currency === null) {
      return null
    }
    const base = toBaseUnits(display, asset.decimals)
    const rate = rates[currency]
    if (base <= 0 || !(rate > 0)) {
      return null
    }
    if (isBtc(asset)) {
      return formatFiat((base / 1e8) * rate, currency)
    }
    const value = assetFiatValue(base / 10 ** asset.decimals, asset.fiatId, currency, rates)
    return value > 0 ? formatFiat(value, currency) : null
  }

  const maxBase = balances[from.id] ?? 0
  const maxField =
    maxBase > 0 && balancesSync === 'synced' ? fromBaseUnits(maxBase, from.decimals) : null
  const minFromBase = leastSpend(from, limits?.minFromBaseUnits)
  const minField =
    minFromBase !== undefined && minFromBase > 0 ? fromBaseUnits(minFromBase, from.decimals) : null
  // Only a balance under the SDK's own minimum cannot be quoted, so only that one gets the hint. Between it
  // and the margin leastSpend adds the whole balance may still quote, and the range starts at the balance.
  const sdkMin = limits?.minFromBaseUnits
  const belowMinBalance = sdkMin !== undefined && maxBase > 0 && sdkMin > maxBase
  const bounds =
    minFromBase !== undefined && minFromBase > 0 && maxBase > 0 && !belowMinBalance
      ? rangeBounds(Math.min(minFromBase, maxBase), maxBase, from.decimals)
      : null
  const rangeHint =
    minField !== null && maxField !== null
      ? belowMinBalance || bounds === null
        ? t('convert.belowMinBalance')
        : t('receive.range', {
            min: drawAmount(from, bounds.min),
            max: withUnit(drawAmount(from, bounds.max), from.ticker),
          })
      : null

  // The amounts belong to the conversion that ran, so the next one starts from an empty form.
  function finish() {
    reset()
    setSend('')
    setRecv('')
  }

  // One side is always bitcoin, the only asset the SDK converts a token into or out of.
  function otherSide(prev: SparkConvertAsset, picked: SparkConvertAsset): SparkConvertAsset {
    if (!isBtc(picked)) {
      return SPARK_BTC
    }
    return isBtc(prev) ? assets.find(a => !isBtc(a)) ?? SPARK_BTC : prev
  }
  function choose(side: Side, asset: SparkConvertAsset) {
    if (side === 'send') {
      setFrom(asset)
      setTo(prev => otherSide(prev, asset))
    } else {
      setTo(asset)
      setFrom(prev => otherSide(prev, asset))
    }
    setSend('')
    setRecv('')
    reset()
    setPicking(null)
  }

  function swap() {
    // Under reduced motion the arrow stays put; the sides swapping is the whole of the change.
    if (!reduced) {
      swapAngle.current += 180
      Animated.timing(swapSpin, {
        toValue: swapAngle.current,
        // Off the motion scale on purpose, because 350 sits almost exactly between base and slow, and
        // either step would change the feel of the swap by a fifth.
        duration: 350,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }).start()
    }
    setFrom(to)
    setTo(from)
    setSend(recv)
    setRecv(send)
    setEdited(edited === 'send' ? 'recv' : 'send')
    reset()
  }

  function fillMax() {
    if (maxField === null) {
      return
    }
    setSend(maxField)
    setEdited('send')
    reset()
  }

  // The figure the range line shows, which is at or above the real minimum.
  function fillMin() {
    if (minField === null) {
      return
    }
    setSend(bounds ? fromBaseUnits(bounds.minBase, from.decimals) : minField)
    setEdited('send')
    reset()
  }

  // No re-prepare on tap. The debounced quote is seconds old and the confirm's slippage covers the drift,
  // while a second prepare would add a failure point that makes the button look dead when the provider
  // errors.
  function review() {
    if (quote === null || busy || from.id === to.id) {
      return
    }
    setReviewing(true)
  }

  function stop(message: string) {
    setError(message)
    setReviewing(false)
    setQuote(null)
  }

  // Nothing left the wallet and the handle is spent, so the amounts stay and Convert comes back on a
  // fresh quote.
  function offerAgain(message: string) {
    stop(message)
    confirming.current = false
    prepareQuote(false)
  }

  // The context can lag the SDK, which is the one that sweeps loose sats back into USDB, so a leg that
  // leaves sats runs only on the SDK's own off. An unknown mode fails as any refusal does, with nothing
  // spent.
  function refuseLooseSats(q: SparkConvertQuote, stable: boolean | null) {
    sparkDiscardConvertQuote(q.handle)
    if (stable === null) {
      offerAgain(t('convert.failed'))
    } else {
      stop(t('convert.pairNeedsBitcoin'))
    }
  }

  // The confirm ended without an arrival and the deposit may have left. A leg in flight that was not there
  // before is this conversion, still on its way. The wallet lists the leg that left only once it syncs, so a
  // bounded sync comes first. Without a new leg, or without both reads, the screen knows neither where the
  // value is nor that nothing moved, so it says to check, and drops the amounts, which would quote
  // themselves again and bring Convert back.
  async function settleUnknown(before: ReadonlySet<string> | null) {
    const now = before === null ? null : await sparkRefreshWallet().then(sparkConversionsInFlight, () => null)
    if (before !== null && now !== null && [...now].some(id => !before.has(id))) {
      setResult('pending')
      return
    }
    finish()
    setError(t('convert.checkBalance'))
    refreshBalances()
  }

  async function confirm() {
    // The ref as well as the state, which a second press before the next render still reads as idle. Its
    // handle would be spent, and that refusal would offer Convert again over the first.
    if (!quote || busy || confirming.current) {
      return
    }
    setBusy(true)
    confirming.current = true
    // A quote in flight would land over the one being confirmed.
    quoteRun.current += 1
    setQuoting(false)
    setError(null)
    try {
      // Only a leg into bitcoin asks. Sats going out into a token leave nothing loose for the mode to take.
      if (isBtc(to)) {
        const stable = await sparkGetStableBalance().catch(() => null)
        if (stable !== false) {
          refuseLooseSats(quote, stable)
          return
        }
      }
      const legs = await sparkConversionsInFlight()
      // What the destination held before the confirm, so the wait below can tell arrival from silence.
      const before = balances[to.id] ?? 0
      let status: SparkSendStatus
      try {
        status = await sparkConfirmConvert(quote.handle)
      } catch (cause) {
        if (convertThrow(cause) === 'unknown') {
          await settleUnknown(legs)
          return
        }
        const code = classifyWalletError(cause)
        offerAgain(code === 'unknown' ? t('convert.failed') : t(walletErrorKey(code)))
        return
      }
      // The status is the arriving side's, so the deposit left and its delivery fell through.
      if (status === 'failed') {
        await settleUnknown(legs)
        return
      }
      // The call returns once the other side landed, and the balance read can trail it, so the success
      // waits for that read to move and never runs over a stale number. A timed-out wait still
      // celebrates, since the SDK's answer is the arrival and the balance only draws it.
      await waitForChange(
        async () => (await refreshBalances()).balances[to.id] ?? before,
        before,
        ms => new Promise(resolve => setTimeout(resolve, ms)),
      )
      setResult(status)
    } finally {
      confirming.current = false
      setBusy(false)
    }
  }

  // Cancel drops the prepared quote while the amounts stay, so it quotes them again for the next review.
  // A confirm in flight owns the sheet until it settles, or a fresh quote would bring Convert back over
  // what the confirm is about to say.
  function cancelReview() {
    if (busy) {
      return
    }
    reset()
    prepareQuote()
  }

  // Sats come back as a number, and a token in its base units as typed, kept as its exact figure.
  function onSheetConfirm(value: number | undefined) {
    fillEdited(value === undefined || value <= 0 ? '' : String(value))
  }

  function onTokenSheetConfirm(base: bigint | undefined) {
    fillEdited(base === undefined ? '' : formatBaseUnitsExact(base, editAsset.decimals))
  }

  function fillEdited(str: string) {
    const side = editing
    setEditing(null)
    if (side === null) {
      return
    }
    reset()
    if (side === 'send') {
      setSend(str)
    } else {
      setRecv(str)
    }
    setEdited(side)
  }

  if (result === 'complete' || result === 'pending') {
    const received = quote?.receivedBaseUnits ?? 0
    return (
      <ReceivedOverlay
        visible
        // A token counts in its natural unit trimmed to 2 decimals, since base units churn the low digits.
        amount={{
          value: isBtc(to) ? received : received / 10 ** to.decimals,
          unit: to.ticker,
          format: isBtc(to)
            ? formatSats
            : (n: number) => localizeAmount(fromBaseUnits(Math.round(n * 100), 2)),
        }}
        label={t(result === 'pending' ? 'convert.onTheWay' : 'convert.done')}
        // A conversion with no end yet is not called converted. Unlike a send, no record follows it to
        // tell its end (sparkConfirmConvertLeg reads the status and keeps nothing), so the line points at
        // the balance. The minute is the SDK's own wait for the order (DEFAULT_CONVERSION_TIMEOUT_SECS, 60 at
        // 0.32.0). The line promises no return of the amount: a refund is the provider's act, and the SDK
        // has an end for an order with no refund (Failed or Expired, left RefundNeeded).
        pending={result === 'pending' ? t('convert.pendingLine') : undefined}
        holdMs={result === 'pending' ? PENDING_HOLD_MS : undefined}
        onDone={finish}
      />
    )
  }

  // Only held assets have anything to convert, so the send picker filters by balance and shows it.
  // Bitcoin is titled by name, as its card is, since its ticker here is the unit.
  function pickerTitle(a: SparkConvertAsset): { ticker: string; name: string } {
    return isBtc(a) ? { ticker: a.name, name: '' } : { ticker: a.ticker, name: a.name }
  }
  // The dollar wallet's form has one direction, so it offers no other source.
  const sendChoices = stableOn ? [] : assets.filter(a => (balances[a.id] ?? 0) > 0)
  const recvChoices = assets.filter(a => a.id !== from.id)
  // A side whose list holds nothing but what it already shows is a fact, not a picker.
  const canPick = (choices: SparkConvertAsset[], current: SparkConvertAsset) =>
    choices.some(a => a.id !== current.id)
  const pickerItems: PickerItem[] =
    picking === 'send'
      ? sendChoices
          .map(a => ({
            assetId: a.id,
            // Bitcoin's id here is 'btc', which no logo is keyed by, so the mark goes by the icon id.
            iconId: iconIdOf(a),
            ...pickerTitle(a),
            subtitle:
              balancesSync === 'synced'
                ? withUnit(
                    isBtc(a)
                      ? formatSats(balances[a.id])
                      : localizeAmount(fromBaseUnits(balances[a.id], a.decimals)),
                    a.ticker,
                  )
                : undefined,
          }))
      : recvChoices.map(a => ({ assetId: a.id, iconId: iconIdOf(a), ...pickerTitle(a) }))
  const spentFigure = quote
    ? quotedFigure(quote.spentBaseUnits, quote.spentExact, from.decimals)
    : ''
  const receivedFigure = quote
    ? quotedFigure(quote.receivedBaseUnits, quote.receivedExact, to.decimals)
    : ''
  const spent = quote ? withUnit(drawAmount(from, spentFigure), from.ticker) : ''
  const received = quote ? withUnit(drawAmount(to, receivedFigure), to.ticker) : ''
  // Sats per one token, so the executed rate reads the same in both directions.
  const tokenAsset = isBtc(from) ? to : from
  const btcBase = quote ? (isBtc(from) ? quote.spentBaseUnits : quote.receivedBaseUnits) : 0
  const tokenBase = quote ? (isBtc(from) ? quote.receivedBaseUnits : quote.spentBaseUnits) : 0
  const rateLabel =
    quote && tokenBase > 0
      ? t('convert.rateSats', {
          ticker: tokenAsset.ticker,
          amount: formatSats(Math.round((btcBase * 10 ** tokenAsset.decimals) / tokenBase)),
        })
      : ''
  // The whole cost, fee and spread, is inside the price, so it comes from amountIn against what the
  // provider gives at spot, never the floor an exact input signs. The estimate's own fee leaves the
  // spread out.
  const costPct = quote
    ? effectiveConvertCostPct(from, to, quote.spentBaseUnits, quote.expectedBaseUnits ?? quote.receivedBaseUnits, rates)
    : null
  const feeLabel =
    // The wordier "in the price" label is only for a pair that cannot be priced at all.
    costPct !== null
      ? t('convert.feeApprox', { pct: formatCostPct(costPct) })
      : t('convert.feeInPrice')
  const editAsset = editing === 'send' ? from : to
  const editStr = editing === 'send' ? send : recv
  // Only the send side spends the balance, and only a synced read locks the keypad, as for Max. In the
  // sheet's unit, which is the asset's own.
  const sheetAvailable =
    editing === 'send' && balancesSync === 'synced' && Number.isSafeInteger(maxBase) ? maxBase : undefined

  // The range is a sentence and every amount in it is read whole, so it wraps between words with no
  // line cap; at a text size where the chips no longer fit beside it they go under it, by the rule
  // every label and figure share.
  const limitsHint = rangeHint && (
    <Txt
      role="caption"
      tone="muted"
      tabular
      wholeWords
      // A zero basis in a column would lay the sentence out at no height above the chips.
      style={sideBySide ? styles.hint : undefined}>
      {rangeHint}
    </Txt>
  )
  const limitsChips = (
    <RowPrimitive gap="sm" style={styles.chips}>
      {!spendUnpriced && minField !== null && maxField !== null && (
        <Chip label={t('convert.min')} onPress={fillMin} />
      )}
      {!spendUnpriced && maxField !== null && <Chip label={t('convert.max')} onPress={fillMax} />}
    </RowPrimitive>
  )
  // Everything on this line depends on a balance, so a wallet with none draws no line at all, and a
  // known minimum alone is not a line of nothing that moves the swap button when the quote goes away.
  const limitsLine =
    maxField === null ? null : sideBySide ? (
      <RowPrimitive spread gap="md" style={styles.limits}>
        {limitsHint}
        {limitsChips}
      </RowPrimitive>
    ) : (
      <View style={[styles.limits, styles.limitsStacked]}>
        {limitsHint}
        {limitsChips}
      </View>
    )

  return (
    <Screen scroll keyboard layout="padded" measure="step">
      <SectionLabel style={styles.label}>
        {t('convert.send')}
      </SectionLabel>
      <AmountField
        asset={from}
        value={sendDisplay}
        editable={!spendUnpriced && (priceable || edited === 'send')}
        fiat={fieldFiat(sendDisplay, from)}
        note={spendUnpriced ? t('convert.rateUnavailable') : undefined}
        onPickAsset={canPick(sendChoices, from) ? () => setPicking('send') : undefined}
        onPressAmount={() => setEditing('send')}
        accessibilityLabel={t('convert.send')}
      />
      {limitsLine}

      <View style={styles.swapRow}>
        <Touch
          onPress={swap}
          disabled={stableOn}
          feedback="link"
          label={t('convert.swap')}
          hitSlop={space.md}
          style={styles.swapBtn}>
          <Animated.View style={{ transform: [{ rotate: swapRotate }] }}>
            <TabIcon name="convert" color={accent} size={20} />
          </Animated.View>
        </Touch>
      </View>

      <SectionLabel style={styles.label}>
        {t('convert.receive')}
      </SectionLabel>
      {sidesRead ? (
        <AmountField
          asset={to}
          value={recvDisplay}
          editable
          fiat={fieldFiat(recvDisplay, to)}
          note={!priceable ? t('convert.rateUnavailable') : undefined}
          onPickAsset={canPick(recvChoices, to) ? () => setPicking('recv') : undefined}
          onPressAmount={() => setEditing('recv')}
          accessibilityLabel={t('convert.receive')}
        />
      ) : (
        <AmountFieldSkeleton />
      )}

      <View style={styles.action}>
        <ErrorBox message={error} />
        {result === null && !belowMin && (
          <GradientButton
            label={t('convert.action')}
            onPress={review}
            disabled={quote === null || quoting || busy || from.id === to.id}
            loading={quoting || busy}
          />
        )}
      </View>

      <AssetPickerSheet
        visible={picking !== null}
        title={picking === 'send' ? t('convert.send') : t('convert.receive')}
        items={pickerItems}
        selectedId={picking === 'send' ? from.id : picking === 'recv' ? to.id : null}
        onSelect={id => {
          const asset = assets.find(a => a.id === id)
          if (asset && picking) {
            choose(picking, asset)
          }
        }}
        onClose={() => setPicking(null)}
      />

      <AmountSheet
        visible={editing !== null}
        unit={editAsset.ticker}
        allowDecimal={editAsset.decimals > 0}
        initial={editStr}
        parse={parseConvertAmount}
        mayCome={{ available: editing === 'send' }}
        // A token is weighed and handed on in its base units, its balance included.
        {...(isBtc(editAsset)
          ? { available: sheetAvailable, onConfirm: onSheetConfirm }
          : {
              tokenBounds: {
                decimals: editAsset.decimals,
                available: sheetAvailable === undefined ? undefined : BigInt(sheetAvailable),
              },
              onConfirm: onTokenSheetConfirm,
            })}
        onClose={() => setEditing(null)}
      />

      <Sheet
        visible={reviewing && quote !== null && result === null}
        onClose={cancelReview}
        closeLabel={t('convert.cancel')}>
        <Txt role="subheading" wholeWords unspacedWraps>{t('convert.confirmTitle')}</Txt>
        <View style={styles.confirmRows}>
          <Row label={t('convert.youSend')} value={spent} />
          <Row label={t('convert.youReceive')} value={received} />
          <Row label={t('convert.rate')} value={rateLabel} />
          <Row label={t('convert.fee')} value={feeLabel} />
        </View>
        <Txt role="body" tone="muted" style={styles.confirmAsk}>
          {t('convert.sure')}
        </Txt>
        <GradientButton label={t('convert.confirm')} onPress={confirm} loading={busy} />
        <Touch onPress={cancelReview} feedback="link" hitSlop={space.sm} style={styles.cancelBtn}>
          <Txt role="bodyStrong" tone="muted">
            {t('convert.cancel')}
          </Txt>
        </Touch>
      </Sheet>
    </Screen>
  )
}

function AmountField({
  asset,
  value,
  editable,
  fiat,
  note,
  onPickAsset,
  onPressAmount,
  accessibilityLabel,
}: {
  asset: SparkConvertAsset
  value: string
  editable: boolean
  fiat?: string | null
  note?: string
  onPickAsset: (() => void) | undefined
  onPressAmount: () => void
  accessibilityLabel: string
}): React.JSX.Element {
  const styles = useStyles()
  const colors = useColors()
  const { t } = useTranslation()
  // Bitcoin's ticker here is its unit, which the line under the amount already carries. A token's
  // ticker is its unit too, so it is named once, in the selector, and the line under it holds only
  // the fiat.
  const btc = isBtc(asset)
  const name = btc ? asset.name : asset.ticker
  const line = (
    <Figure role="caption" tone="muted" tabular>
      {note ?? (fiat ? t('send.approxAmount', { amount: fiat }) : value || !editable ? '' : t('convert.tapToEnter'))}
    </Figure>
  )
  // The line that says to tap has to be what it says.
  const invitesTap = editable && !value && !fiat && note === undefined
  return (
    <View style={styles.field}>
      {/* The asset names the figure, so the two take one row by the rule every label and figure
          share, and the amount goes under the asset at a large text size. */}
      <FigureRow
        label={
          onPickAsset ? (
            <Pressable
              onPress={onPickAsset}
              accessibilityRole="button"
              accessibilityLabel={`${name}, ${t('receive.chooseAsset')}`}
              hitSlop={space.sm}
              style={({ pressed }) => [styles.selector, pressed && styles.selectorPressed]}>
              <AssetIcon assetId={iconIdOf(asset)} ticker={asset.ticker} size={FIELD_ICON} />
              <Txt role="subheading" wholeWords style={styles.selectorName}>
                {name}
              </Txt>
              <TabIcon name="chevron" color={colors.textSecondary} size={16} />
            </Pressable>
          ) : (
            <View style={styles.selector}>
              <AssetIcon assetId={iconIdOf(asset)} ticker={asset.ticker} size={FIELD_ICON} />
              <Txt role="subheading" wholeWords style={styles.selectorName}>
                {name}
              </Txt>
            </View>
          )
        }>
        <Pressable
          onPress={onPressAmount}
          disabled={!editable}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          hitSlop={space.sm}
          style={styles.amountTrigger}>
          <Figure role="titleStrong" tone={value ? 'default' : 'muted'} tabular>
            {value ? drawAmount(asset, value) : '0'}
          </Figure>
        </Pressable>
      </FigureRow>
      <FigureRow
        label={
          btc ? (
            <Txt role="microCaps" tone="muted">
              {asset.ticker}
            </Txt>
          ) : null
        }>
        {invitesTap ? (
          <Pressable
            onPress={onPressAmount}
            accessibilityRole="button"
            accessibilityLabel={t('convert.tapToEnter')}
            hitSlop={space.sm}
            style={styles.amountTrigger}>
            {line}
          </Pressable>
        ) : (
          line
        )}
      </FigureRow>
    </View>
  )
}

// The field's two lines, the asset and its amount and the line under them, so the form keeps its
// height when the sides are read.
function AmountFieldSkeleton(): React.JSX.Element {
  const styles = useStyles()
  return (
    <View style={styles.field}>
      <RowPrimitive spread>
        <RowPrimitive>
          <Skeleton width={FIELD_ICON} height={FIELD_ICON} borderRadius={radius.full} />
          <Skeleton width={90} height={font.size.lg} />
        </RowPrimitive>
        <Skeleton width={72} height={font.size.xxl} />
      </RowPrimitive>
      <Skeleton width={110} height={font.leading.sm} style={styles.fieldNote} />
    </View>
  )
}

// The slop reaches up and down only. Min and Max sit a gap apart, and a slop to the sides would lay
// each one's target over its neighbour.
const CHIP_SLOP = { top: space.md, bottom: space.md }

function Chip({ label, onPress }: { label: string; onPress: () => void }): React.JSX.Element {
  const styles = useStyles()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      hitSlop={CHIP_SLOP}
      style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}>
      <Txt role="microCaps" tone="muted">
        {label}
      </Txt>
    </Pressable>
  )
}

function Row({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <FigureRow label={label}>
      <Figure role="bodyBold" tabular>
        {value}
      </Figure>
    </FigureRow>
  )
}

const FIELD_ICON = 28
const CHIP_HEIGHT = font.leading.xs + space.xs * 2

const useStyles = makeStyles(colors => ({
  label: {
    marginBottom: rhythm.sectionLabelToList,
  },
  field: {
    backgroundColor: colors.surfaceVariant,
    borderRadius: radius.lg,
    borderCurve: 'continuous',
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  // The selector keeps to its own width inside the label's share, so a tap beside it opens nothing.
  selector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  selectorName: { flexShrink: 1 },
  selectorPressed: { opacity: press.dim },
  // The amount is a target of its own width, never under the minimum, beside or under the selector.
  amountTrigger: { minWidth: touch.min, maxWidth: '100%', alignItems: 'flex-end', justifyContent: 'center' },
  fieldNote: { alignSelf: 'flex-end' },
  // A chip's height as a floor, so the line stands the same when a missing price takes its chips.
  limits: {
    marginTop: space.sm,
    minHeight: CHIP_HEIGHT,
  },
  limitsStacked: {
    gap: space.sm,
  },
  hint: {
    flex: 1,
  },
  chips: { marginLeft: 'auto' },
  chip: {
    borderRadius: radius.full,
    backgroundColor: colors.surfaceVariant,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
  },
  chipPressed: { backgroundColor: colors.surface },
  swapRow: { alignItems: 'center', marginVertical: space.md },
  swapBtn: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceVariant,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: { marginTop: space.xl, gap: space.md },
  confirmRows: { gap: space.sm },
  confirmAsk: { textAlign: 'center' },
  cancelBtn: { alignSelf: 'center', paddingVertical: space.sm },
}))
