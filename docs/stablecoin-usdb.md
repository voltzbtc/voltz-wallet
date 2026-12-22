# USDB and the stablecoins on Spark

How the app deals with Spark tokens (BTKN), USDB above all. Covers sending, invoicing, the stable
balance and the rewards, and records what is deliberately left out. DePix, the token pegged to the
Brazilian real, is a regular known token on Spark and not a stable balance.

## What exists on the network (measured, not assumed)

The only dollar stablecoin on Spark is **USDB**, issued by **Brale** (a licensed US entity, backed
1:1 by T-bills) and converted through **Flashnet**. The primary source is `flashnet.xyz/api/tokenlist`,
which returns a single token. The stable balance stays on USDB alone (`buildConfig` passes it by name, never the whole
registry, because the SDK refuses two tokens under one label).

**USDB can be frozen by its issuer; DePix cannot.** Measured on 26/11/2026 with `getTokensMetadata` on
mainnet, and the same on Sparkscan: USDB answers `isFreezable: true` (issuer key `024137d3a0a6...`), so
Brale can freeze USDB in any Spark wallet; DePix answers `isFreezable: false` (issuer key
`036a10a09b8f...`). Voltz holds no key that can freeze a token. No copy, in the app or outside it, may
say that a token cannot be frozen unless its flag says so.

**There is no USDT on Spark.** "Native USDT on Bitcoin" refers to **RGB**, a different protocol,
unrelated to Spark. USDC and USDT appear in the app only on **cross-chain routes**, as a
send destination or as a receive source converted on arrival, never as a balance.

The USDB identifier (the bech32m `btkn1...` form, which is what the SDK APIs expect, since the hex
does **not** work) lives in `src/wallet/tokens.ts`, a single source read from three places: the
converter, the SDK config and the rewards lookup.

## The units, which are bug source number one

| Context | Unit |
|---|---|
| `SparkSendQuote.amount` and `.fee` without `tokenIdentifier` | sats |
| `SparkSendQuote.amount` and `.fee` **with** `tokenIdentifier` | the token's base units (USDB has 6 decimals) |
| `sparkReceive(amount)` without a token | sats |
| `sparkReceive(amount)` with a token | the token's base units |
| `SparkCrossChainQuote.amountIn` | what **leaves**, in the unit `source` names: sats or USDB base units |
| `SparkCrossChainQuote.feeSat` | sats |
| `SparkCrossChainQuote.estimatedOut` and `.feeAmount` | base units of the destination asset, what **arrives** |

There is no view in sats of a token send. The SDK denominates everything in base units, the fee
included. Confirmed in the `.d.ts` (`SendPaymentMethod.SparkAddress.inner.fee`: *"Denominated in
sats if token identifier is empty, otherwise in the token base units"*) and in the Breez docs.

This is why `sparkPaymentToHistory` reads `details.tag === 'Token'` and fills `asset`. Without it, a
send of 10 USDB would appear in history as **"10 sats"**.

A list row states a known pegged token as money through `rowAmountText` in `history.ts`, and the
detail keeps the exact figure with its ticker. Only the identifier decides, by `knownToken`, so a
token that calls itself USDB keeps its ticker. Under a cent the row stays exact, since `formatFiat`
would draw zero, and a send or receive that converted reads as money only once the conversion
finished on a figure the SDK reported, never on a quote. A conversion's own row keeps its units.
A token fee is `asset.fee`, in the token, and absent when the SDK recorded 0, which it writes on
every token payment without working one out.

A conversion reaches the history as a receive, the leg the provider delivers, and reads as converted
rather than received. Once the SDK has linked the leg that left under it, the row carries
`conversionDetails` with one AMM step that names both sides, for a stable balance sweep and for a
Convert alike (`may_have_amm_children` in `utils/payments.rs`). Before that it has only the AMM
`conversionInfo` on its details, with the purpose `AutoConversion` or `SelfTransfer`. While the order is
open the leg that left is a row of its own and reads pending, since its own transfer only reached the
provider. It leaves the list when it is linked, and `PaymentMetadataUpdated` is what tells every list to
read again. A refund copies the conversion's purpose, is told apart by its status `Refunded`, and stays a
receive. A conversion's amount carries no sign, in the list and in the detail, since nothing left the
wallet.

What each kind says (read from the SDK source at 0.32.0, `utils/payments.rs` and
`token_conversion/orchestra.rs`, not measured on a device):

| Row | `conversionDetails` | What the app can show |
|---|---|---|
| Dollar wallet on or off, the received leg | status and one AMM step | both sides, both amounts, the fee on its side, automatic |
| Convert (`SelfTransfer`), the received leg | the same, once its other leg is linked | both sides, both amounts, the fee on the token's side. Without the step, what arrived, and the conversion note below fills the rest on the device that ran it |
| A conversion on its way | none, on the sent leg, `Pending` | the leg that left, reading pending |
| A real receive dollar mode took | `Pending` with no steps, then `Completed` with the step, or `Failed` | a receive, with the conversion's state and, once done, its two sides |
| A send funded by a conversion | status and the AMM step | a send, with the conversion's two sides |
| A conversion that did not land | none, on the sent leg | the leg that left, marked `RefundNeeded`, read as not delivered. Once the provider sent the value back, the refund receive, with the leg that left linked under it |

Each conversion is one row, the leg that arrived. Its fee is the one the SDK gave: a side's `fee` is 0
both when nothing was charged there and when the conversion's fee was never learned, so a zero draws no
line, and the leg's own `fees` is never shown as the conversion's cost.

The Convert path also keeps a note of what the SDK quoted (`src/wallet/conversionNotes.ts`), which was the
only record of what left before SDK 0.30 and fills a row whose step is missing. Once `sendPayment`
returns, it writes the estimate's `amountIn` and `fee` with the two assets, under the wallet that ran the
send, keyed by the returned payment's id. For a self conversion that payment is the received leg, read
back by its id (`complete_conversion_and_send`, `sdk/payments/conversion.rs`), and the sent leg's parent
is that same id, so the id is the listed row's, in full: a transfer id for sats, `{hash}:{vout}` for a
token. Nothing matches by time or amount. A confirm that throws writes no note.

- The SDK outranks the note field by field. The note fills what left and, only when the SDK reports
  no fee on either side, the fee. A row naming another asset than the note is not its conversion.
- Every figure from a note is a quote. A conversion by minimum output is priced again at send, so
  what left can differ from the note by the slippage allowed. The row draws it as approximate, the
  detail labels it, and a quoted fee is `quotedFee`, never a side's `fee`.
- The write is detached from the send and logs nothing but that it failed, with no amount or id.
- The file is one document per device, keyed by wallet, through `durableFile`, with the latest 200
  notes of each wallet. It is written over when torn, since a lost note costs only the display. With
  no note, as on a second install, after a restore or past the bound, the row shows what the SDK
  gives. `removeWallet` forgets a wallet's notes. Nothing syncs them.

The delivery can reach the app before the SDK writes the AMM info on it, since the provider pays it on
its own time, and on a second install the info comes by real-time sync. It pays an invoice the SDK makes
with no memo, no amount and no expiry (`delivery_invoice`, `token_conversion/orchestra.rs`), so an invoice
alone does not say that somebody paid. A Spark or token transfer that is bare, or whose invoice carries
neither memo nor amount, is therefore not announced while pending, or the notice would stay up with
nothing to take it down. Once settled it waits `CONVERSION_INFO_WAIT_MS` and is read again through
`getPayment`: conversion info on it, a refund's included, means nothing is announced, still bare means it
is announced that much late, and a failed read announces it, since History holds the record. A wallet
moved or a connection changed during the wait announces nothing.

A refund takes longer to name. It is a plain transfer until the SDK reads the order behind it, which it does
for the conversion's first minute and then every 150 s. So before each read of the transfer the app asks the SDK
for that pass itself (`refundPendingConversions`). The pass moves no money. It names what the provider has
refunded by now and counts the conversions that have no end yet, and while it counts one the transfer is held
and the two are read again every 10 s. The count goes first because the SDK names a refund before it drops the
conversion, so a transfer still bare after a count of none is a payment. Named as the wallet's own money, it
announces nothing. A pass that fails or does not answer counts as one open. After `REFUND_NAMED_WITHIN_MS` the
transfer is announced whatever the count, since a quote whose deposit never left, and an order that failed
with nothing returned, are counted for 24 hours.

The payment list does not answer this. Dollar mode nests a deposit under the receive it converts, where no list
shows it, a receive it stopped converting reads Failed with the deposit still out, and a receive claimed late
carries the date it was sent. Dollar mode converts a payment from someone as well, and the pass counts that
conversion. Its deposit is read by an id the SDK derives from the receive's (`receiveDepositId`), and it is taken
off the count when it was open both before and after the pass. The price is that a payment from someone else,
with no memo or amount, is announced late while any conversion of the wallet is open.

Some refunds still read as a payment in the notice:

- One whose order says refunded and names no transfer, or a token transfer that cannot be looked up. The SDK
  never names it, so History shows a payment as well.
- One of a receive that another install was converting in dollar mode, while the deposit's info has not synced
  here and that install does not name the refund within the time above. Once the info has synced this install
  counts the deposit too (the SDK's unsettled filter lists nested legs), and after the 10 minutes it leaves to
  the install that placed it, it can settle the order and name the refund itself.
- One of a conversion another install placed less than 10 minutes earlier, with that install closed. The SDK
  leaves it to that install for that long.
- One the provider sends more than 24 hours after the deposit, when the SDK has given the order up.

Running the pass every 10 s while a transfer is held makes a race in the SDK likelier. The pass takes its list of
tracked conversions once and settles them one by one; if a live call finishes a later one meanwhile, the pass
settles that one again from its old copy and nests its deposit under the delivery instead of the payment it
served (`settle_unclaimed`, `token_conversion/orchestra.rs`). It needs two tracked conversions and a slow first
one. No money moves and no amount changes, only how History groups that conversion; the app cannot order the
SDK's writes, so it stays a known limit.

When the recheck learns that a refund or a delivery was named, by its own pass or by finding the transfer named,
it tells the open payment lists, since naming raises no event they hear. A naming after the hold, by the SDK's
own pass, still waits for the next event to reach an open History.

The refund of a cross-chain send is a plain transfer the SDK never stamps, since it writes the refund's hash on
the send alone, so the app reads the wallet's sends from 24 hours before the transfer on, with no upper bound,
and announces nothing for a transfer whose id or token hash is a send's `refundTxHash` when a read finds it so.
While a cross-chain send is open (Pending, RefundNeeded, or Refunded with no hash) a bare transfer is held for at
most `CROSS_CHAIN_REFUND_NAMED_WITHIN_MS`, 11 minutes: an install that did not start the send reads it on the
SDK's idle monitor every 10 minutes, and the minute over that is a margin. The price is that a send stuck Pending
holds every bare payment from someone for 11 minutes, for up to 24 hours; an order the provider leaves Expired,
Unfulfilled or awaiting approval keeps its send Pending.

The read has no upper bound because the send and its refund are stamped by two clocks. A token send carries the
sending phone's own time (`client_created_timestamp`, `utils/token.rs`) and its refund the provider's, so on a
phone whose clock runs ahead a send can read as later than its own refund, and a bound at the transfer would drop
it and announce the refund as received. The price is that a cross-chain send started after a payment from
someone, while it is open, holds that payment too, until the send leaves its open states or for at most the
11 minutes.

Some cross-chain refunds still read as a payment in the notice:

- One of a send older than 24 hours, or past the 500 sends the list reads.
- One the list could not tell past the first 180 s, through a read that failed or did not answer in time.
- One whose send reads Refunded with no hash. The install that sent it never polls a Refunded order again
  (`poll_in_flight_sends` lists only orders not yet ended), so the hash can only come from another install's
  sync, and on the sending install the hold only delays the notice by up to 11 minutes.
- One named after the 11 minutes.

In History the same hash links the two both ways (`withCrossChainRefunds` in `spark.ts`). Each connection
keeps in memory the hashes its Orchestra sends name once Refunded, read a page of 100 at a time to the end with no
cap, read again once after the first Synced, and added to by a send's own event. A Spark or token receive whose
`refundKeysOf` holds one of them reads "Returned", its caption names the send's network, it has no receipt, and
its detail opens the send. Nothing else names a receive a refund: not the amount, the time, the asset or an open
send. A refunded send reads "Returned" only once its refund is a payment of this wallet, found by reading the
receives of the send's asset from a day before it; until then it reads "Refund in progress", and its detail
says "Not in the wallet yet" only once that read answered without it on a synced connection (trap 20). An
empty answer before the first sync draws a skeleton in that row, and one on a stale connection draws no row;
the screen reads again on the sync through `useSyncRefresh`. A Refunded send with no hash stays so.
Any read that fails, or answers after the wallet changed, leaves the rows as they read without it. An index
slower than 1.5 s leaves the rows as they read and tells the open lists when it lands. The export holds every
payment, so it links both from what it read, with no read of its own, and the file states the two together
([history-export.md](history-export.md)). Boltz sends are left out, since nothing
they report names the transfer that returns.

Lightning, deposits, HTLC, cross-chain and a transfer whose invoice carries a memo or an amount announce at
once. The amount is read from the invoice's own bytes (`sparkInvoice.ts`), since the SDK hands only its
string. Each subscription announces a payment once, however many events arrive.

## Stable balance (the "dollar balance")

Two distinct pieces, and confusing them breaks the feature:

- **`Config.stableBalanceConfig`**, at `connect`, declares **which** tokens are eligible. The app
  always declares USDB, with `defaultActiveLabel: undefined`.
- **`updateUserSettings({ stableBalanceActiveLabel })`** is the **runtime switch**.

`defaultActiveLabel` stays **off deliberately**, because turning it on by itself would convert
somebody's balance without asking, and deciding what a user holds is not a non-custodial wallet's job. Turning
it off also moves funds, converting back to BTC, so both directions are the user's deliberate act.

On, the SDK converts sats received above a threshold and converts back at payment time. Each
conversion is an order at Orchestra, run by Flashnet. The device signs the deposit that opens it, and the
provider holds the value from that deposit until it delivers or refunds
([trust-model.md](trust-model.md#conversions)).

**The switch belongs to one install, its effect to the whole seed.** The label lives in that install's
SDK storage (`stable_balance_active_label`). It is not on Spark and not in real-time sync, whatever
the doc page on user settings says about instances sharing them (read in the SDK 0.26.0 source). An
install with it on sweeps any sats the wallet holds, including sats another install made, and an
install with it off never converts unasked. No field reaches across installs, so the app cannot
prevent this. `stable.deviceOnly`, a line of its own under the switch, and `stable.confirmOnBody` say
so in every language.

## Paying Lightning from USDB with the dollar mode off

Send offers USDB on a lightning address, an LNURL or an invoice when the wallet holds a USDB balance and
the dollar mode is off (with it on, stable balance funds Lightning already). The request stays in sats:
`fromDollars` on `sparkPrepareSend` and `sparkPrepareLnurlPay` names no token, keeps fees excluded and
passes `ToBitcoin{USDB}` at 100 bps, so the SDK sizes the sale with `MinAmountOut(amount + fee)`
(prepare/bolt11.rs, lnurl/pay.rs at 0.32.0). A fixed invoice goes with no amount.

- The recipient's sats are exact; the USDB that leaves is an estimate, since `sendPayment` quotes the sale
  again and only the floor is checked (orchestra.rs). Every USDB and dollar figure on the review carries ≈.
- `amountAdjustment` on the estimate says the sale was raised to the minimum (`FlooredToMinLimit`) or to the
  whole balance (`IncreasedToAvoidDust`); the surplus stays as sats. A balance under the minimum throws
  `ConversionAmountOutOfRange` at prepare, before anything moves.
- A send with a conversion takes no idempotency key, so a throw at confirm is never retried by the app: the
  sale may have run, and Send offers History. If the Lightning leg fails after the sale, the sats stay in
  the wallet and History shows the conversion as its own row.
- A send the SDK linked to its sale carries the sale's AMM step. When that step completed, the row's figure
  depends on whether the sale left change, which `saleLeftChange` in `history.ts` decides from the sats the
  sale brought in against what the payment took (amount + fee). Up to twice `CONVERT_MAX_SLIPPAGE_BPS` is no
  change: the SDK sizes an unadjusted sale one tolerance above the need (orchestra.rs `price` at 0.32.0), and
  a fill can land above that estimate by as much again. With no change the row reads as the sale in dollars,
  as in the dollar mode, with no caption. With change (a raised sale) the row reads as the payment in sats,
  and the caption "from 1.51 USDB" (`conversionLeft`) names the sale, unless the send failed. A send past
  Spark keeps its own figures. The upper tolerance is an inference from the SDK source, not a documented bound.
  Two effects are accepted: a Lightning fee that settles below the estimate can tip an ordinary sale into
  "change", and in dollar mode a sale the SDK raised shows the sats paid with the caption "from X USDB"
  instead of the pegged dollar figure.
- Street protection counts the sats out (amount + fee); the exit hold refuses it as a bitcoin send; a token
  batch under way refuses it before street protection notes anything.

## Converting between bitcoin and USDB

**Convert offers bitcoin and USDB, nothing else.** The SDK converts only between bitcoin and a token
(`ConversionType` is `FromBitcoin` or `ToBitcoin`), and it refuses every token that its provider does not
pair with bitcoin. `isConvertible` in `tokens.ts` is the list of what converts, so a token that a person
adds, and DePix, stay off both sides without being named. Home reads the same list before it shows
Convert in dollar mode. The others are held, sent and received as any other.

One side is therefore always bitcoin, and a conversion is one send to the wallet's own Spark address.

- **Quote.** A token spent into sats is quoted by its exact input: with the token id and an amount in its
  base units the SDK quotes the sats for that input and converts exactly it at confirm (`AmountIn`), the
  shape Breez's own mainnet tests use. An exact output reaches the spend only to within one sat of token,
  which Max would leave behind. Bitcoin spent into a token has no exact input in the SDK (a `FromBitcoin`
  prepare always reads `amount` as the output wanted), so the output is stepped until its cost fits the
  spend, in whole cents, which is how the provider delivers USDB, and in at most three prepares, since each
  one is several price requests. The quote shown never costs more than was typed, up to two cents and a
  fraction of a percent under it, and when none of the three fits the quote fails. The receive side is the
  SDK's own exact output.
- **The SDK prices bitcoin into USDB again at confirm**, for the same output, so what leaves can differ
  from the review by as much as the price moved. USDB into bitcoin converts exactly the input shown.
- **Confirm.** The SDK pays the provider first and then waits for it to deliver, up to 60 seconds for the
  order and 60 more for the transfer, so a confirm that throws can have its value already out of the
  wallet. What the screen may say follows from what is known (SDK 0.32.0, read from its source).
  - **Refused before the deposit.** `convertThrow` in `convertOutcome.ts` holds the closed list: an exit
    that holds the wallet, a handle not prepared, no connection, and the SDK's `InvalidInput`,
    `InsufficientFunds`, `ConversionAmountOutOfRange`, `NetworkError` and the `Generic` that opens with
    "The price moved". The amounts stay, the screen says why, and Convert comes back on a fresh quote.
    An entry goes on the list only once the SDK's `convert` was read and throws it nowhere after the
    deposit.
  - **Anything else is unknown**, an answer whose status is failed included, since that status is the
    arriving side's. The screen reads the conversions in flight before the confirm and again
    after it, past a bounded sync (`sparkConversionsInFlight`, the sent legs with AMM info, the purpose
    `SelfTransfer` and the status `Pending`). A leg that was not there before is this conversion, shown as
    on its way. No new leg, or a sync or a read that failed, asks to check the balance, with the amounts dropped so nothing
    quotes them again. It is never called a failure, and no balance that moved is read as the place of the
    value, since anything can have arrived.
  - A new leg can be in flight and not be found: the SDK writes the sent leg's conversion right after the
    deposit, and its payment row only with the delivery or the next sync, and the sync can be late.
  - No quote starts while a confirm runs, and Cancel does nothing.
- **A conversion into bitcoin asks for the mode first.** The stable balance sweeps loose sats into USDB
  once they pass its threshold, so USDB into bitcoin would find its sats gone after paying twice. It runs
  only on the SDK's own off, asked at confirm, since the screen's context can lag it. On is refused with a
  message that does not suggest turning the mode off, because that converts the whole balance, and an
  unknown mode fails as any confirm does, with nothing spent. Bitcoin into USDB leaves nothing loose and
  asks nothing.
- **In dollar mode the form is bitcoin into USDB**, which the mode does by itself anyway, with no swap
  and no choice of sides. A run of the loading effect that moves the sides drops what was typed and any
  review, except while a confirm runs. Home shows Convert in dollar mode only while the wallet holds a
  token other than USDB that Convert offers, and there is none today.
- **The switch has one writer and one sheet.** `useStableSwitch` is the only caller of
  `sparkSetStableBalance`, and moves only with the SDK connected to the active wallet.
  `StableConfirmSheet` stands in front of both directions from the dollar screen and from Home, and
  quotes the whole balance on open through `estimateSwitchCost`. The quote is dropped on arrival, and
  the cost comes from `effectiveConvertCostPct`, never from the quote's fee. No figure on a balance
  that is not synced, on a failed quote or past 10 s, and Confirm stands in all three, since leaving
  the mode cannot depend on a provider.
- **A dollar wallet asks, reads and sends in dollars, and the invoice stays in sats.** Send and Receive
  open the amount sheet in US$ when the dollar wallet has a rate, and the SDK is always asked in sats.
  The unit is decided as the sheet opens, so a rate landing later changes neither the unit nor the
  digits. Any figure in dollars made from sats carries `≈`, a figure of USDB is exact, and under a cent
  the sats lead. Arrivals say `≈ US$ 12,30` over the sats and nothing about a conversion, which comes
  after the announcement and under the minimum never comes. What leaves on a converted send is
  `conversion.amountIn` alone: the SDK covers the leg with it (`ensure_token_balance_covers`), and the
  cost is a separate line from the amounts at spot, never added.
- **Use all on a dollar wallet** is the recipe in the SDK's Stable balance page: the full USDB balance
  in, `FeesIncluded`, `ToBitcoin`. The chip shows only on a synced figure, with the SDK saying the mode
  is on, for Lightning and LNURL. `sparkPrepareSend` and `sparkPrepareLnurlPay` take `dollarBalance`
  for it and answer in sats. The SDK sweeps the sats too only when the amount still equals the balance
  at prepare, so the review states what the SDK says arrives, not what the person pressed for.
- **Minimum and range.** The range line reads a token at two places, the minimum rounded up and the
  balance rounded down, with more places only when two would put them out of order (`rangeBounds`), so
  the figure shown as the minimum always passes and the maximum never promises more than is held. Min
  fills that rounded-up figure, up to a cent above the real minimum, and Max fills the exact balance.
  From bitcoin the minimum stands 5% over the SDK's (`leastSpend`). Sats have no exact input, so the
  search for a quote that fits steps down in whole cents and can end up to three of them under what was
  typed, which at a minimum of some eighty cents the provider refuses. The line says the balance is below
  the minimum only under the SDK's own figure, since the whole balance may still quote above it; between
  the two the range starts and ends at the balance.
- **A single choice is a fact.** In either mode, a side whose list holds nothing but the asset it
  shows is drawn without a chevron and opens no list, per the design system.

**Timing the wait needs healthy JS timers.** With screen freezing on, React 19 loops on the hidden
screens, as the Traps in `AGENTS.md` explain, and every JS timer stands still while it does. In a dev
build and in a release build, 1 in 5 to 7 conversions after a visit to the
dollar wallet held the success up for 14 to 54 seconds, against none of 22 before the visit. With
freezing off, none of 18 did in the dev build and none of 18 in the release build, where 4 of 21 had
before. Why the visit matters was not measured. Before timing anything in this path, record a 500 ms
interval and check that it fires on time.

## USDB rewards

Flashnet pays **3.5% to 6% a year** in sats, daily at 01:00 UTC, **straight to the holder's wallet**.
Minimum 10 USDB, cap 500,000, calculated by TWAB. The rate comes from the holder's own trading volume on
Flashnet over a rolling 24 hours, 3.5% with none and up to 6% from $25,000; the balance sets the amount,
not the rate (Flashnet's rewards page, read 26/11/2026). Flashnet funds it from protocol fees and other revenue (its USDB FAQ,
docs.flashnet.xyz/usdb/faq, read 29/11/2026), and Brale's 1:1 redemption stands even if the rewards stop.

Measured on 26/11/2026 against the public API, for a test wallet that used the dollar mode:
`/v1/rewards/<pubkey>/payouts` at the wallet's identity key (`identityPubkey`, derived at
`m/8797555'/1'/0'`) lists 62 paid daily payouts from 25/08 to 10/11/2026, at 350 bps on 60 of them and
at 400 bps (bracket 1) on the one day the wallet's own swaps reached 560,414 sats. Each row carries that
day's `volume.swapSats`, `rewardsBracket`, `annualRewardsBps` and balance, and the list is paged
(`pagination.total`, `limit`, `offset`).

`src/wallet/rewards.ts` only **reads** (`rewards.flashnet.xyz/v1`). The pubkey is validated before it
becomes a URL. The app implements neither the endorsement or delegation call
(`POST /v1/rewards/:pubkey/endorsements`) nor any host fee or volume bonus on Flashnet swaps.

The UI presents USDB as **protection against volatility**, never as an investment. No "yields",
"invest", "deposit into", "profit". The rewards appear as a fact about the token, with explicit
credit to Flashnet.

The app draws **no rate**, in no language. Flashnet sets the rate and the rules and can change or end
them, so a figure on screen would read as one the app stands behind. The rewards card on
`StableBalanceScreen` shows today's estimate and the balance counted, and the line under it says that
Flashnet pays the rewards in bitcoin, every day, to the wallet, from 10 USDB, that the rules and the
amount are Flashnet's and can change or end, and that Voltz takes no part and no cut. It names no hour
and nothing that moves the rate, since both are Flashnet's to change. `__tests__/locales.test.ts`
holds every locale to that line and to no percentage, and `__tests__/stableBalanceScreen.test.tsx`
holds the screen to no rate whatever the API reports.

## Cross-chain (sending USDC or USDT to Solana, Tron, EVM)

`Config.crossChainConfig` is **opt-in**, since the SDK default is `None`, off, because the providers
run background work. In the flow, `parse` recognises the address, `getCrossChainRoutes` lists the
routes, the user picks **which chain and asset arrives** (an EVM address resolves several chains, so
guessing is unacceptable), `PaymentRequest.CrossChain` prepares, and the device signs. An address with
one chain and asset to speak of skips the list (`groupRoutes`), on a first look only: after a refusal
the list stays, since choosing alone would pay on a network nobody saw. The review always names the
chain and the asset, with the token's contract one press away.

**Two providers on one chain and asset are one line on the list.** Both quote once the amount is in,
waiting up to the 15 s of a quote refresh, and the review marks who delivers more, compared only on
equal decimals. One that fails goes quietly. Whatever was quoted and not chosen leaves `preparedSends`
through `sparkDiscardSendQuote`, a late answer included. The SDK has one provider from 0.30 on, so today
this path runs only in tests.

The one provider is **Orchestra** (Flashnet, accepting sats or USDB as the source), on mainnet only. The
binding still names **Boltz**, whose code left the SDK in 0.30, so a payment sent through it before keeps
its name in the history.

**If the provider goes down**, `getCrossChainRoutes` comes back empty and the screen says no network is
available rather than breaking, and there is a test for that. The conversion between bitcoin and USDB goes
through the same provider, so it stops too. On Spark, Lightning, on-chain and Spark transfers do not pass
through it.

A conversion that fails midway **needs no button**. The provider returns the value on its own, as an
ordinary transfer to the wallet, and no request of ours asks for it. The SDK follows each order while
`backgroundTasksEnabled` is `true`, which it is in the app's config (the SDK refuses a stable balance
config otherwise), and only the labels in the history depend on that.

The route id **includes the address**. Without that, a stored id from an earlier destination would
resolve to the right route with the **wrong address**, sending money to the wrong place with no
visible error.

**The source decides the unit of `amount`** (`crossChainSource`, `crossChain.ts`). A dollar wallet on
a route that lists USDB pays in USDB: `amount` is USDB base units, `tokenIdentifier` is USDB, the quote
comes back with `source: 'usdb'` and its `amountIn` in USDB. Everywhere else `amount` is sats and no
token goes in. A dollar wallet short of sats on a sats-only route still gets a quote, because the SDK
adds the conversion on its own, and `conversion.amountIn` is what the balance is weighed against.

**The answer names the unit, not the request.** Asked in sats the wallet cannot cover, with the dollar
mode on in the SDK and a route that lists USDB, the SDK pays in USDB directly (`direct_stable_token`,
`prepare/cross_chain.rs`, from 0.30) and answers with every figure in USDB base units. That is reached when
the mode of the screen lags the SDK's. So `source` on the quote is read from the answer's
`tokenIdentifier`, and an answer in any other token is refused, since the review has no unit for it.

**A token never goes in on a route that takes only sats.** With the stable token active the SDK falls
into `prepare_token_denominated_fees_excluded`, which reads `amount` in the route's decimals, 12 orders
of magnitude off on an 18-decimal route. `sparkPrepareCrossChainSend` refuses that before the SDK, by
identifier, and a token merely named USDB does not count. The source travels with the typed amount and
is held in `crossChainAsked`, so a retry, a refresh or the mode changing with the sheet open never
reads the digits in another unit.

**A send with a token leg is never repeated after an error.** Both USDB sources, the direct one and
the conversion, have no idempotency at the Spark protocol layer (`guide/cross_chain.html`, Retry
safety), so a second send could pay twice. The only way back is a new quote after `quoteExpired`,
which moves nothing.

The Breez docs do **not** document exact-out, so "send exactly 50 USDC" is left out. **What the USDB
source does on a real route, and which routes take it, is pending validation on a device.**

**Route bounds (SDK 0.26).** Each route lists the Spark assets it accepts, each with its own bounds
(`CrossChainAcceptedAsset.limits`), because the same endpoint has a sats floor when funded with BTC
and none when funded with USDB. For sats the app reads the `Bitcoin` entry: `minAmount`/`maxAmount`
are **sats**, and `minUsdCents`/`maxUsdCents` bound the order value in US cents. The keypad applies the
tighter of each pair (`crossChainBoundsSat`), converting the dollar band at the SDK's own USD rate, and
skips the dollar band when no rate is available. The floor rounds up and the ceiling down. For USDB it
reads USDB's own entry, already in dollars (`usdbMin`, `usdbMax`), which needs no rate. A route can still enforce tighter bounds than it publishes, and the SDK caches
them for an hour, so the refusal path stays: `SdkError.CrossChainAmountOutOfRange` (`tooSmall`) and
`SdkError.CrossChainRouteUnavailable` (`temporary` means busy, retry; otherwise pick another network,
and the screen drops that one from the choice). Both are read by `tag`, since the RN error message is
only the class name.

**18-decimal assets.** USDC on BSC has 18 decimals, past what a double holds exactly, so the review
caps the places it shows at 6. The cap is display only, because rounding an amount the user will
spend could round it above the balance.

## Receiving USDT/USDC from another chain (SDK 0.26)

USDT and USDC sit on the Stablecoins side of Receive. SDK 0.26 has the pieces that make it usable:
route bounds, a second quote when gas eats the amount, a typed error for a busy or refused route, and
`PaymentMetadataUpdated` announcing where an arrival came from. The quote is measured on the
simulator against mainnet; an actual arrival is not (see the pending list below).

**Who holds the money at each step** (checked against the three conditions in `docs/principles.md`):

1. The app asks for a quote. The SDK, on the device, asks the provider (Orchestra, run by Flashnet)
   with this wallet's own Spark address as the recipient. Nothing is held; no Voltz server takes
   part.
2. The payer sends USDT/USDC to a **deposit address that belongs to the provider**. From here the
   provider holds it.
3. The provider converts and pays this wallet's Spark address, as sats or USDB. The device claims
   the transfer with its own key.

Voltz is in no leg and adds no fee, and the SDK leaves no room for an app fee on this path.

**What the person does.** Receive, the `Stablecoins` segment. The coin comes first, from the Asset
picker row (the wallet's pegged tokens, such as USDB and DePix, plus USDT and USDC), and for USDT or
USDC its network follows, each with its official mark, the way an exchange withdrawal form asks. The
network opens on the last one received on, else on the network the previous coin was on, else on the
first route. The keypad opens on a tap of the amount link, never by itself, and nothing is quoted
until an amount is typed, because the SDK mints no address without one. The typed amount is what
lands (`FeesExcluded`, the SDK default). The screen then draws the receive card (QR, address, and
here tap to copy, since this panel copies two values), the figures in label and value rows as on the cross-chain
send review (amount to send, which copies; what lands; how long the price holds), and the
single-network warning in the app's warning box. The marks are web3icons (MIT), except Base, drawn
from its official square because the package's round variant reads as a white box.

**What lands follows the dollar wallet.** It is USDB when the dollar wallet is on and the route
accepts it, and bitcoin otherwise; a route that delivers only one of them decides alone
(`pickReceiveLanding`). The landing
is always passed explicitly, because the bounds are per landing asset.

**Units, and why bigint.** The amount is in the paid asset's base units (`route.decimals`). USDC on
BSC has 18 decimals, and a double gets short amounts wrong there (`1.1` by 128 base units, while
`50.12` happens to survive), so the amount and the deposit amount travel as strings and bigint
(`toBaseUnitsExact`, `formatBaseUnitsExact`), never through a Number.

**QR versus copy.** On EVM routes the SDK returns an EIP-681 URI, which a wallet like MetaMask
fills in from the QR. Copying gives the bare deposit address, because an exchange withdrawal form
does not take a URI. The "send exactly" line copies the amount.

**Every quote is single use.** The address is minted per quote and the price holds for about two
minutes, so nothing is cached. After expiry the SDK still watches the old address for 24 hours, and
the provider may reprice a late payment or refuse it; that is its call, not a promise the app can
make. So once the price expires the screen hides the QR, the address and the amount, stops sharing
them, and offers Update, which quotes afresh.

**Bounds on the keypad.** The route bounds what the payer sends, and under `FeesExcluded` that is the
typed amount plus the provider's fees. Its floor is therefore safe to apply to the typed amount (it
only ever refuses too early) and its ceiling is not, so the keypad carries the floor alone and the
SDK's `CrossChainAmountOutOfRange` answers past the ceiling. The keypad also stops taking digits past
the asset's places. The floor travels in base units as well (`receiveBounds`, the sheet's
`tokenBounds`): the keypad compares the typed figure in base units and draws the floor rounded up
to the cent, so at 18 places a floor one base unit past five dollars reads 5.01, and 5 is refused
before any address is minted.

**Fees are the payer's, and they vary a lot by chain.** A measured quote for a 5-dollar receive
landing as USDB asked the payer for 8.459026 USDT on Tron to land 5.03 (3.43 in fees, 68%), and for
5.065454 USDC on Base to land 4.99 (0.075, 1.5%). The screen shows both numbers side by side.

**The warning is not decoration.** One `0x` address exists on every EVM chain. A coin sent on the
wrong chain goes to a provider address nobody watches there, and whether it can be recovered is
not measured.

**What the app cannot see.** There is no "payment seen on Tron" state, since the first event is the
Spark transfer arriving. Up to SDK 0.28.0 a provider refusal or refund closed the order inside the SDK
with no payment and no event. From 0.28.6 the SDK records it as a failed receive under the quote's id,
for what the quote said would arrive, and emits `PaymentFailed` (the guide's `cross_chain.md`, Refunds
and failures). History strikes its amount like any failed payment and reads "Refunded" when the info
says the provider refunded the deposit, with the refund's transaction as a copy row when the provider
names one (`refundTxHash`), since "Failed" alone would read as lost. The notice raises nothing for it,
since nothing arrived. A refund goes to the source address only when that is safe, never to an
exchange's address, so a failed exchange withdrawal becomes a manual case with the provider. Nothing in
the UI promises otherwise.

**On arrival** the received overlay shows the landed asset in its own unit, never its base units as
sats, and the history detail shows a "From" row reading "USDT on Tron" and the funding transaction
on that chain, both read from `conversionInfo` (`Orchestra`).

## Not measured on the real SDK

- sending and invoicing in USDB, including the format of a Spark token invoice;
- the real unit of the fee on a token send, read from the types rather than observed;
- turning the stable balance on and off, and the whole-balance conversion the switch triggers (the
  sweep of loose sats is measured, landing 30 to 50 seconds after them);
- whether `getCrossChainRoutes` answers without `crossChainConfig` having been used before, how long
  a cross-chain quote (`expiresAt`) really lasts, and whether its `amount` is in fact sats at the
  source;
- a real cross-chain receive, with its arrival time, the real fee against the quote, and whether the
  overlay and the history source line show as tested. Two open questions ride on it, because the
  provider's docs say a payer on Tron or BNB Chain needs a refund address, which the app does not
  send, and that a route may return a deposit memo, which the SDK does not model;
- a refunded or failed cross-chain receive as SDK 0.28.6 records it, read from its code and run only
  against the double.

The cross-chain send bounds are measured on the simulator against mainnet with SDK 0.26.0. They read
live as "Between 1,200 sats and 190,176,396 sats" for USDC on Base, and an amount under the floor is
refused inside the keypad without a quote.
