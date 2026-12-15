# Street protection

Above a limit the person sets, anything that takes money out of the wallets on this phone asks for the
app's biometric entry, never the PIN, so a phone taken unlocked from someone whose PIN was watched
cannot be emptied past that limit. The limit is a sum over a rolling 24 hours. Tightening it applies at
once; raising it or turning the protection off waits 24 hours on the boot clock and asks the biometric
again. Converting is outside the protection, since the money stays in the wallet.

## Where each part lives

- `src/wallet/streetLimit.ts` holds the rules, free of storage and the SDK: the value of a spend, the
  window, the wait to loosen, and the decision.
- `src/wallet/streetSetting.ts` is the read of the setting, apart from its writer so that
  `securityWait.ts` can read it without importing `biometrics.ts`.
- `src/wallet/streetGuard.ts` is the one writer of the setting and of the ledger (Keychain services
  `com.voltz.wallet.street` and `com.voltz.wallet.street.ledger`, this device only), and the one maker
  of approvals. `forgetStreet` is called only by the erase in `wallet.ts`, after the seeds, and removes
  the setting before the ledger, so a cut erase never leaves the protection on over a ledger already
  gone.
- `src/wallet/spark.ts` holds the gate, since it is the only importer of the SDK and the place every
  spend passes.

## The gate

Each SDK call that takes money out runs inside a function of `spark.ts` that first calls `passStreet`
(or `passExit`), which decides and notes the spend in one turn of the guard's queue (`admitSend`):

| SDK call | Function | Spend |
|---|---|---|
| `sendPayment` | `sparkConfirmSend`, `sparkConfirmSendHeld` (also cross-chain sends) | the prepared send |
| `lnurlPay` | `sparkConfirmLnurlPay` | `amountSats`, plus `feeSats` unless fees are included |
| `refundDeposit` | `sparkRefundDeposit` | the deposit's `amountSats`, read from `listUnclaimedDeposits` |
| `recoverFunds` | `sparkRecoverFunds` | everything |

`passStreet` reads the setting first, so a send with the protection off waits on nothing. Otherwise it
reads the SDK's current rates (`listFiatRates`, five seconds at most) and the history below, before the
turn, so the queue never waits on the network: the history only adds what other devices sent, and this
phone's own sends are in the ledger. In one turn `admitSend` then sums the ledger and that history,
decides, takes the approval when the send asks, takes the prepared send out of its handle and writes
the ledger entry. No other spend's decision can fall between a send's decision and its note, so two
sends confirmed at once are summed as if one followed the other. When the send asks, only an approval
from `approveSend` made for the same key passes: the key is the handle and the exact spend
(`approvalKey`), good once and for 60 seconds on the boot clock. A refusal throws `StreetCheckNeeded`
(code `streetCheck` in `errors.ts`) with nothing noted and the approval unspent, and keeps the prepared
send under its handle, so the screen asks the biometric and confirms the same handle again. The handle
is taken in the same turn, once the send may go, so two confirms of one handle never both send nor
both note.

The ledger entry is written before the SDK is called, and a write that fails sends nothing. By then
the send was taken out of its handle and its approval spent, so the confirm puts the prepared send back
and throws `SpendNotNoted`. Send says the send failed, holds nothing in doubt and keeps Confirm on the
same quote, which asks the biometric again when the send asks, and a purchase drops its proof. A spend
whose value no unit here can state (`null`) blinds the ledger instead, so every send in the window
after it asks.

The screens read the same decision before the tap, through `sparkStreetCheck(handle, onchainSpeed?)`,
`sparkStreetCheckRefund(txid, vout, destination, feeSat)` and `sparkStreetCheckExit(quote)`, each
answering `{ ask: false } | { ask: true; reason; key }`. The precheck decides when to ask; the confirm
is the guarantee. Each confirm takes the approval in its last argument, `{ approval }`.

## The screens

Send's review and the refund's review read the precheck only to show a line above Confirm saying why
the biometric is asked, and to mark the button with it; in flight or failed they show nothing. The
press runs its own precheck, asks `approveSend` with that key and hands the approval to the confirm,
with the same on-chain tier, since the fee is part of the key. A precheck that fails at the press asks
nothing and leaves the decision to the confirm's gate, which refuses without an approval. A cancelled
or failed biometric, or a confirm the gate refused (`streetCheck`), says nothing was sent and turns the
button into Try again on the same handle; no other failure says so. The exit asks through `startExit`'s
`approve` and says nothing was moved. No refusal leads to the PIN. The copy names Face ID only on an
iPhone that unlocks with a face, the fingerprint by name, and biometrics otherwise
(`hooks/useStreetBiometry.ts`).

A store purchase paid in sats, which only a development build with `direct` makes (`purchase.ts`), does
not ask yet, so over the limit its confirm is refused with `StreetCheckNeeded`. Nothing reached the SDK,
so the purchase's proof is dropped as it is for an exit's hold, and the next purchase is not held
behind it.

## The settings screen

`StreetProtectionScreen`, opened from a row on the PIN settings whose value says On or Off (an
unreadable setting counts as On), and `StreetLimitScreen`, which edits the limit. Neither writes the
Keychain: every change goes through `streetGuard.ts`.

The screen moves only on a read, on focus, on a return to the front and on a timer while a change waits
(as `SecurityWait` does). Each read takes the setting (`readStreet`), the phase of a pending change
(`pendingPhase`, on the boot clock), the biometric entry (`isBiometricUnlockEnabled`) and the biometry
kind (`getBiometryKind`); the display currency and the rates are read once, for the suggested limit,
and while on, the window's sum (`sparkStreetSent`, the same sum `checkSend` decides with). Times are
shown on the wall clock, today or tomorrow, for reading only.

- Until the first read answers, a skeleton; an unread setting is never drawn as off. An unreadable
  setting, or a pending change the boot clock cannot date, shows an error saying the protection counts
  as on, with Try again.
- Off with biometric unlock on: the limit field, prefilled with `suggestedLimit` in the display
  currency (empty without rates), and Turn on (`turnOn`, after the biometric). Off with biometric
  unlock off or unreadable: the screen asks for it first and never calls `turnOn`; a phone with no
  biometry enrolled is sent to its settings.
- On: the switch and the limit, and a caption whose first sentence, the window's sum, shows only when
  `readSent` answered; an unknown sum is left out, never shown as zero.
- Lowering (`lowerLimit`, same currency, no more than the limit) applies at once and asks nothing.
  Any other amount, or another currency, is a raise (`requestRaise`), and turning the switch off asks a
  confirm sheet first (`requestOff`); both ask the biometric now. While the wait runs the screen offers
  only Cancel the change (`cancelPending`, no biometric); once it is ready, Apply asks the biometric
  again (`applyPending`).
- On with biometric unlock off or unreadable: a danger notice says sends above the limit cannot go out,
  and the button opens Enable biometrics, which runs the 24-hour security wait.
- A cancelled biometric says nothing was changed; a write the guard refuses says it was not saved, and
  the screen keeps the state as read.

The security wait names its length as `securityWaitMs()` reads it, 24 hours under the protection, and
shows the guard's skeleton until that read answers.

## What a send counts

- A send in sats counts its amount and fee; with fees included the amount already holds the fee.
- Lightning counts the dearer of its Lightning and Spark route fees, and on-chain the tier the confirm
  names, or the dearest tier when none is named, so the figure never falls below the cost.
- A token send counts the token's base units, its fee included (`SparkAddress.fee` and
  `SparkInvoice.fee` are in the token's base units when `tokenIdentifier` is set).
- A send funded by selling a token (`conversionEstimate` with `ToBitcoin`) counts the sats it sends,
  which is how its record lists it. Any other conversion ahead of a send is unknown.
- A cross-chain send counts `amountIn` in its source's unit, plus `sourceTransferFeeSats` when the
  source is sats. From a token the binding documents `amountIn` as the wallet's whole token debit. A
  sats send the SDK funds by selling a token keeps `amountIn` in sats, the provider's invoice. The SDK
  writes the token debit there only on a send named in a token that it converts first
  (`prepare/cross_chain.rs` at 0.29.0), and the app names USDB only on a route that takes it and passes
  no conversion options.
- An LNURL pay is always in sats, a token sale ahead of it included.

## The history read

`checkSend` sums the ledger (every wallet on this phone, on the boot clock) and the history (the active
wallet on any device, on the wall clock), and takes the larger. The history comes from the SDK's
`Payment` records, `typeFilter: [Send]` and `fromTimestamp` 24 hours back, never from `HistoryItem`,
where a token payment without metadata carries base units in `amountSat`. Such a record is unknown,
which asks. A conversion's own leg is left out (`isConversionLeg`); a send an automatic conversion
funded is a send. Pages of 100, five at most: a read that stops on a full page does not claim to have
reached past the window, so it asks. The SDK's store answers before the first sync, so right after a
restart the read counts what the wallet last synced, and the ledger covers this phone's own sends.

## Exemptions

- `sparkConfirmConvertLeg` and `sparkConfirmConvert`: a send to the wallet's own address carrying a
  conversion. The money stays in the wallet.
- `sparkRetryHeldSend`: it sends only what `sendHeld` kept, and `sendHeld` is reached only after the
  confirm passed and noted the spend, so nothing is held that the ledger did not see. The retry sends
  the same request under the same key, which the SDK answers with the first payment if that one went
  out.
- A rebuild of an exit under way (`exitContinues`): a live plan of the connected wallet, read from disk,
  that pays where the quote pays. Only an approved first build writes a plan, so its rebuilds for a fee
  or a redo move the same funds to the same place.
- Claiming a deposit and LNURL withdraw bring money in.
- `sparkAddToAllowance` and `sparkMoveFromAllowance`, the moves between the wallet's two accounts. Each
  pays only the other account's own address, and an Add counts toward the 24 hour sum unless the legs
  file names it (below).

`__tests__/streetGateSource.test.ts` fails on a new SDK spend call in `spark.ts` outside these.

## Authorized charges

- **Creating an authorization** is a spend of its total. `sparkCreateAllowance` passes the gate with
  `{ kind: 'token', baseUnits: maxTotal }`, so above the limit it needs an approval made for that request,
  the ledger notes the total before the call, and a ledger that does not write creates nothing. A total
  past `Number.MAX_SAFE_INTEGER` base units is refused, since the value would lose precision.
- **Adding to the balance for charges** moves the wallet's own dollars to its second account and is not
  noted in the ledger. It leaves the history's 24 hour sum only through `allowanceLegs.ts`, which keeps
  the payment id and transfer hash of each Add for 48 hours, written once `sendPayment` answered; `streetHistory`
  drops those sends as it drops a conversion leg. The file only ever lowers the
  sum, so a file that is missing, torn or refused, an Add whose end is unknown, and an Add made on another
  device all count. `sparkAddToAllowance` and `sparkMoveFromAllowance` are the gate's exceptions here,
  beside the conversion legs.
- **Moving back to the wallet** is signed on account 2, never appears among the main account's sends, and
  counts for nothing.

## The exit

While the protection is on, an exit always asks, whatever the limit. `startExit` takes an
`approve(key)` callback and calls it after every network read and right before the build that signs,
so the approval is made within its 60 seconds of `recoverFunds`. Without an approval it answers
`{ kind: 'street', reason }` and writes no plan. The approved first build is noted at
`recoverableValueSats`, in the same turn as its decision and on a best effort: a Keychain that refuses the entry is logged and the exit goes
on, since it is the way out and the biometric has just approved it. Every other spend still sends
nothing when its note fails.

## The security wait

While the protection is on or its setting cannot be read, the security wait before the words and
before biometric unlock comes back runs 24 hours instead of one. See [app-lock.md](app-lock.md). Every
screen that names the wait's length reads it with its own reads (`securityWaitMs()`), and a read that
fails counts as 24 hours: `SecurityWait`, `PinSettingsScreen`, and the recovery phrase's choice after a
biometric that failed (`wordsGuard.*Day`).

## Without the boot clock

`readBootClock` answers null when the native module or its `bootClock` method is missing, as in a
binary older than the bundle it runs. The protection then fails closed and says so nowhere on screen.
With it on, no approval can be dated (`approveSend` answers null, as for a cancel) and no ledger entry
can be written, so no spend goes out, the exit included, and each screen shows its refusal as a
biometric that did not confirm. Raising the limit and turning the protection off fail too, since their
wait is stamped on that clock, and a change already waiting shows the settings screen's error. Turning
it on and lowering the limit still work. With the protection off nothing reads the clock and every send
goes out as before.

## Unmeasured on a device

The biometric prompt, the boot clock across a restart, the ledger in the real Keychain, and how long
`listFiatRates` and `listPayments` take offline have been exercised only under Jest, and so have
the settings screens, which no simulator or phone has drawn yet.
