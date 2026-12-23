# Charge mode

A shop hands its phone to whoever is at the counter. Charge mode turns the app into a screen that only
charges: an amount typed on a keypad, a Lightning code for it, and a Paid once that code is paid.
Leaving takes the PIN. While the mode is on, App mounts `MerchantScreen` in place of the navigator, so
the wallet, its history, Send, the drawer and Settings are not in the tree at all, rather than guarded
route by route.

## Turning it on

The drawer's Charge mode row opens `MerchantIntroScreen`, which says what the person at the counter can
and cannot do and how to keep the phone on the app with the platform's own feature (Guided Access on
iOS, app pinning on Android; the app does not start either). Start writes the mode's file for the
active wallet (`startChargeMode` in `src/wallet/merchantMode.ts`) and App moves to the `merchant` stage.
A wallet whose emergency exit is alive or unreadable cannot start it, the same hold Send and Receive
read (`exitHold.ts`). The screen says an exit is under way only when one is; a plan it could not read
says the wallet could not be checked, and the next focus reads it again.

The same screen holds the owner's two settings for the receipt, kept per wallet in `settings.ts`: the
shop's name printed over it, and whether the counter may open the phone's own print and share screens,
off until the owner turns it on. The switch is written at once and the name when its field or the screen
is left. A switch the file refused goes back to what the file holds, and Start waits for every write and
does not start on one that failed. The mode reads both at its start and never writes them. A build with
no native side for the receipt draws neither (`counterHasReceipts` in `src/wallet/receiptOut.ts`), since
nothing at its counter would follow them.

## What a charge is

- The keypad types in the display currency, or in sats when no rate for that currency is known. The
  decimal mark follows the language, and a currency takes no more places than it has.
- A rate that did not answer is asked again every 30 seconds, so a start on a slow connection does not
  keep the counter in sats. A connection that did not open is tried again on the same tick, on a return
  to the foreground and before a charge, one attempt at a time. Digits count only in the unit they were
  typed in, since digits typed in sats are another amount in the currency, so a change of unit shows and
  charges nothing typed before it, from the frame that draws the new unit.
- Charge reads the rate again and makes a BOLT11 invoice for exactly `fiatToSats(typed, rate)` sats, or
  the typed sats, with no margin. An amount that comes to zero sats cannot be charged.
- A charge asks for at most 999 999 999 sats, the largest amount the keypad types in sats
  (`MAX_CHARGE_SATS`), because neither the SDK nor its server refuses an invoice above any amount the
  keypad can reach. At a known rate the keypad refuses the digit that would pass it. An amount typed
  before the rate, or moved past the limit by the rate read at the press, keeps its digits and its real
  conversion, makes no invoice and leaves Charge off until a digit goes.
- A charge that could not be made says so and keeps the digits. The line stands in the footer over the
  button, and where the text is too large for a label and its figure side by side (`useSideBySide`), in
  the scrolling area under the figures, scrolled to its top, so the keys stay where they are. The next
  key takes it away and brings the amount back into view.
- The invoice expires in 600 seconds and carries the description `Voltz`, the same for every shop.
- The charges are kept in `merchant.json`, at most ten, each watched until an hour past its expiry, so
  a payment that left before the expiry is still recognised.

## When it says Paid

Paid is tied to the invoice on screen. A receive pays a charge only when its record is a completed
Lightning receive whose invoice is one of the mode's charges (`chargePaidBy` in `src/wallet/merchant.ts`),
and the screen says Paid only when that charge is the code it shows, an expired one included. A pending
event, a receive of another invoice, or a Spark transfer of the same amount changes nothing. Nor does
the payment of a code that was cancelled or replaced: another code for the same amount may be up by
then, and a Paid would be read as the new customer's. That payment is a receive in the wallet's
history like any other.

The SDK's record of a paid charge names the invoice only when the invoice has no Spark route hint. With
the hint, a Spark payer pays by a plain transfer whose record is `spark` and holds nothing to tie it
to the charge. So `spark.ts` pins `preferSparkOverLightning` to false in the config it connects with,
and `__tests__/sparkCharge.test.ts` holds it.

The screen hears the SDK's success event and reads the payment again with `getPayment`. After each
`Synced` and on a restart it also sweeps `listPayments` (Lightning, completed, from the oldest watched
charge less a minute, in pages of 100), so a charge paid while the app was closed or offline shows
Paid when it comes back.

## The receipt

Paid can offer Send receipt over New charge. It draws the receipt in Paid's place, on paper white
(`PaperReceipt`, [receipt.md](receipt.md)), with Send as photo and Back. What the receipt states comes
from the charge that was paid and the record that paid it, both kept with Paid, so neither the code of a
later charge nor the payment of an earlier one reaches it.

The share sheet shows the owner's apps, files and contacts to whoever holds the phone, so it opens only
while both of these hold (`counterOffers` in `src/wallet/merchant.ts`):

- the owner's switch was on before Start;
- the phone answers that it is held by nothing. Android's app pinning and lock task and iOS's Guided
  Access all shut it, and so does a read still in flight, one that failed or did not answer in 2 seconds,
  and a build with no native side to ask (`lockState` in `src/wallet/receiptOut.ts`).

The lock is read when Paid is drawn, at each return to the app, at the press on Send receipt, and once
more between the drawing of the photo and the share sheet. An answer that shuts the sheet closes the
receipt back to Paid. No build has the native side yet, so on a phone every read answers `unknown` and
Paid offers no receipt. Print and Send as PDF have no button, since no build can do either.

Paid waits for none of it. The receipt is built at the press and not with Paid, and a drawing or a share
that fails or never answers leaves a line over the buttons, with Paid, its figure and New charge as they
were. New charge, Back and Exit drop a receipt still on its way, so its share sheet never opens over
another screen. One press is answered at a time, and nothing starts by itself.

## Offline and expired

The screen never says a code is unpaid. With the connection stale, the code shows a line saying a
payment will show when the connection is back. An expired code stays on screen, says it expired and
offers a new one, and its late payment still shows Paid until another code replaces it.

The mode's file names the code on screen, so a restart draws that code again, or Paid when the history
shows it paid meanwhile. A code cancelled before the restart, or one that expired while the app was
closed, opens on the keypad.

## Leaving

Exit asks the PIN on the keypad. It accepts the decoy PIN as the lock does, never offers the
biometric, and counts every wrong PIN in `pin.ts` with the same wait. Forgot PIN leads to the erase,
as on the lock. Android's back closes the PIN and stays in the mode. A `lightning:` link or a
notification tap that arrives during the mode is dropped on the way out, never opened.

The relock does not run in the mode, since the screen holds nothing a returning person could misuse.
It is armed again the moment the mode ends.

## At boot

A cold start opens straight into the mode, without the PIN, only when all of these hold:

- `merchant.json` is on and names the active wallet,
- a PIN is set,
- the active wallet owes no words.

Any other case, a torn file and the file of another wallet included, removes the file and boots as
usual with the PIN. A read the platform refuses boots as usual and leaves the file in place. The erase
removes the file before anything a later wallet could reuse.

## What it does not do

- From the receipt it opens no setup screen, asks for no permission and writes no setting.
- It never shows the balance, the history, the lightning address, the wallet's name, or the notice of
  another receive.
- It switches no wallet and offers no picker.
- It starts no screen pinning or Guided Access session; iOS allows that only to a supervised device.
