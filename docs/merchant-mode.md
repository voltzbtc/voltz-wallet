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

Above the settings, Check a receipt tells whether the payment of a receipt someone hands over reached this wallet
([receipt.md](receipt.md#checking-a-receipt-in-the-app)). It is the owner's, and the counter has no way to it.

The same screen holds the owner's settings for the receipt, kept per wallet in `settings.ts`: the
shop's name printed over it, the line under the name (an address, a phone or a tax number, up to 60
characters), whether the counter may open the phone's own print and share screens, off until the owner turns
it on, and on an iPhone the printer the counter prints on without them. The Printer
row opens the system's list, names the printer chosen and lets it be removed. The list shows what is on the
owner's network, so the mode never opens it. The switch and the printer are written at once, and the name and
the line when their field or the screen is left. One longer than its field shows its start at rest, which on
Android takes holding the caret there until the field is in use. A switch or a printer the file refused goes back to what the file
holds, and Start waits for every write and does not start on one that failed, which it says over the
button. A file the platform refuses to read leaves the settings undrawn, since the switch may be on in it. The mode reads them at its
start and never writes them. A build with no native side for the receipt draws none of them
(`counterHasReceipts` in `src/wallet/receiptOut.ts`), since nothing at its counter would follow them.

## What a charge is

- An amount is typed in the display currency, in sats or in bitcoin, picked on the switch over the keys, the
  one the amount sheet has. The screen opens in the currency. The decimal mark follows the language, and a
  unit takes no more places than it has.
- A pick converts what is typed through sats, as the amount sheet does, and stays for the next charge until
  the mode ends. Nothing is kept of it on disk, so a start and a restart both pick nothing.
- A start with no price for the currency has sats and bitcoin only in the switch, and the line under the figure
  says the price is missing. Digits typed in the currency before that was known stay in it, and Charge reads
  the price again as for any amount in the currency. Taken back to nothing, the screen turns to sats. Sats and
  bitcoin still convert between them, and a pick from or to a currency with no price has nothing to convert
  by, so it clears the digits.
- The mode stays open for a day, so a known price is read again every minute and counts for three minutes from
  the moment its read left, the age `src/wallet/priceLine.ts` gives a price anywhere in the app. It is judged
  every 30 seconds and on the return to the foreground, since no timer runs while the phone sleeps. An answer
  that comes after the phone slept through its read is no price, and a clock set back makes a price old.
- Past that age nothing is converted by the price or stated from it, or a pick of sats would charge by the
  price of the morning. The unit on screen stays, so the digits typed in the currency stay and the next ones
  count in it, and once a read brings nothing the line says the price is missing. Only a start with no price
  and nothing typed, or a press on Charge that finds none, turns the screen to sats (`HeldRate` in `src/wallet/merchant.ts`).
- A rate that did not answer is asked again every 30 seconds. A connection that did not open is tried again
  on the same tick, on a return to the foreground and before a charge, one attempt at a time. The rate that
  lands late turns the screen to the currency only when nothing is typed and no unit was picked. Otherwise
  the currency joins the switch and nothing else moves.
- Digits count only in the unit they are in, since the same digits are another amount in the next one. The
  digits, their unit and the unit picked are one object with one setter, and each change to it is a function
  of `src/wallet/merchant.ts`: a key (`typeKey`), a pick (`pickUnit`), an amount that comes back uncharged
  (`putBack`) and the next sale (`nextSale`). The unit on screen is worked out in the render
  (`unitOnScreen`), so no frame draws or charges digits of another unit.
- Charge makes a BOLT11 invoice for exactly the typed sats, the typed bitcoin times 1e8, or
  `fiatToSats(typed, rate)` at a rate read again at the press, with no margin. When that rate is not there
  nothing is charged and the screen turns to sats with nothing typed.
- A charge asks for at most 999 999 999 sats in any unit (`MAX_CHARGE_SATS`), because neither the SDK nor its
  server refuses an invoice above any amount the keypad can reach. The keypad refuses the digit that would
  pass it. An amount that a pick, or a rate that came after the digits, puts over it stays on screen with
  Charge off, and the line under it gives the limit in the unit on screen. An amount under one sat is told
  the same way, and so are sats that a pick of the currency turned into a zero. Their count is kept behind it
  until a key is typed, so another pick brings it back.
- The line under the figure is the one place that speaks of the amount: its conversion, the price that is
  missing, the limit and a charge that could not be made, the last two in the colour of danger and said to a
  screen reader. Its height is held when it is empty, and the keys never move for it
  ([design-system.md](design-system.md)).
- While the code is made the screen is already the code's, with the card to come where the code will stand,
  so the figure moves once. A charge typed in bitcoin reads in sats from there on, since that is all a
  charge keeps. Where the window is split in two sides, on a phone lying down and on a tablet, the amount and the
  keys stay, taking nothing, until there is a code, except in the narrow halves of half a phone's screen, where the
  code takes more than its half. One that could not be made goes back to the amount with its digits and its unit. At the
  largest text sizes the line that says so is scrolled to its top, and the next key brings the amount back.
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

Paid holds the word, the figure of the code and the sats received. On a window too short for them and the
buttons under them it rests as low as shows the sats received whole, and never so low that the word leaves.
At the largest text sizes it opens at its top. With the phone lying down, and in a wide window, Paid is on the
counter's side and the figure, the sats received and the buttons are on the merchant's. In a low window, such as
half a phone's screen, the figure and the word are held over what scrolls, so both are whole in sight as Paid
opens, whatever the height ([design-system.md](design-system.md)).

A window that turns or is resized in the middle of a sale loses nothing of it: the digits, the unit, the
invoice and its countdown, a card being charged, a print and a share stay, and none is asked for again
(`__tests__/merchantForms.test.tsx`). A share under way asks the receipt drawn in the new window for its
picture, since the one that left never answers.

A tap enlarges the code, with the piece Receive draws (`src/components/EnlargeableCode.tsx`). The enlarged code
is a window over the whole screen, and a Paid under it would leave the counter waiting in front of a code
that is paid. So it closes at once with Paid, with the expiry, with a code that leaves the screen in any
other way, with the exit's PIN, and with each thing the line about a card says. It is mounted with the
code and goes with it, so what draws in the code's place has nothing to close. It is no larger than the window
either way, a phone lying down included. It closes when a window that turns or is resized puts the charge in
another form, and a tap opens it again there. A wide window draws the code larger than that from the start and
has none to enlarge.

## A card at the counter

A customer can pay the code with a Lightning card, an NFC card that carries an `lnurlw://` link (LUD-03,
the kind Bolt Card describes). The code stays on screen the whole time, and either pays it.

- On Android the reader listens for as long as the mode is on, so a card is touched to the phone with
  nothing pressed, and the line under the code says so. With NFC off it says to turn it on. On an iPhone
  Tap a card opens the system's reading sheet, one press for each card. An iPhone or iPad with no reader
  is offered no press, by the question Send asks before its own chip (`nfcState`).
- The card's server is asked what it pays. When the charge fits, that server is sent the code's own
  invoice, once, to pay as any other payer would. Which hosts are asked, and what that server learns, are
  in [trust-model.md](trust-model.md).
- Paid still comes only from the Lightning receive of the code's invoice. A server's OK reads as the card
  accepting, and a refusal or a silence leaves the code on screen to be paid.
- Until the invoice leaves the phone, a card that was refused, did not answer or cannot pay here lets the
  next one in. Once it left, the code takes no other card, whatever the server says, because an answer of
  "failed" can come before the payment does. On an iPhone the button goes out of sight and keeps its place.
- On Android a card that was refused, or cannot pay this charge, rests for two and a half seconds, so one
  still held to the phone is not read over and over. The same card is told by its link before the query,
  which changes at every read. After no answer the line asks for another try, so nothing rests.
- A payment of a code that has left the screen shows no Paid, so while a card's server holds the code,
  Cancel, New code and Exit ask first. Going back from the exit PIN finds the code as it was, still held.
- Cancel over a card that has only been read asks nothing, and its server's first answer is then dropped.

`src/hooks/useChargeCard.ts` holds the one tap and the reader, `src/wallet/cardTap.ts` has the rules, and
`src/components/ChargeCardLine.tsx` words the line. The screen gives the hook `codeNow`, which answers for the
instant it is called and not for the last frame, since a card and its server's answers land between two.

In one column the line's place is never shorter than a notice of two lines, and the body hangs from its top, so
the code does not move when the line changes. In the other forms the code is over the line or beside it. An answer that ends under the footer is scrolled into view, never so
far that the top of the code leaves the screen (`useRevealAnswer`). At the largest text sizes the line comes
right under the code, before the time left and the sats. A server's own words are a stranger's, so they are
quoted inside the refusal, held apart from a right-to-left sentence, and never logged.

What was asked of a card is not on disk. A restart draws the code again with no memory of the card, as it
has none of a customer who scanned the code and is still paying.

`__tests__/merchantCard.test.tsx` drives the real screen with each answer held back past the code it was for.
No Lightning card has paid a charge on a device yet.

## The receipt

Charge, Cancel, New charge and Send as photo stand in one place, each on its own step, and so does New code
where an expired code's two buttons do not both fit. A touch that starts in the half second after a step comes
up reaches none of its buttons (`useSwapGuard`), so one meant for Cancel as the payment lands never takes Paid
off the screen, and a double tap on Cancel never makes a second code. In a low window what the paper did opens
what scrolls and moves Print and Send, so those two wait the same half second after it. With the phone lying
down the unit switch stands there too, and the same half second keeps a second tap on New charge from reading
the next amount in another unit. In a wide window the keys stand under the buttons over it. Charge, New charge
and New code ask the same of a press that comes with no touch, from a screen reader or a keyboard. A finger that
is down through the change can lift after that half second, so each button is keyed by what it does: the one
under the finger goes off the screen with its step, and never answers for the one that took its place.

Paid can offer Print receipt and Send receipt over New charge. Print hands the receipt to the phone's
print screen, or to the printer the owner chose. Send draws it in Paid's place, on paper white (`PaperReceipt`,
[receipt.md](receipt.md)), with Send as PDF and Send as photo under it. The way back to Paid is the arrow in the
header, or Android's back, so nothing that leaves the receipt stands where New charge was. What the receipt
states comes from the charge that was paid and the record that paid it, both kept with Paid, so neither the
code of a later charge nor the payment of an earlier one reaches it. When that record brings the payment's
preimage, the receipt states it as the proof, with a QR that opens the page that checks it, in the app's
language ([receipt.md](receipt.md#the-page-that-checks-a-proof)). Paid never waits for it, and a receipt without
it states the hash alone. The photo and the PDF carry the orange wordmark and the print the black one.

The print screen and the share sheet show the owner's apps, files, printers and contacts to whoever holds
the phone, so either opens only while both of these hold (`counterOffers` in `src/wallet/merchant.ts`):

- the owner's switch was on before Start;
- the phone answers that it is held by nothing. Android's app pinning and lock task and iOS's Guided
  Access all shut it, and so does a read still in flight, one that failed or did not answer in 2 seconds,
  and a build with no native side to ask (`lockState` in `src/wallet/receiptOut.ts`).

The lock is read when Paid is drawn, at each return to the app, at the press on Send receipt, and once
more right before either screen opens, after the receipt is drawn and its file written. An answer that
shuts them closes the receipt back to Paid. Android answers `ActivityManager.getLockTaskModeState()` and iOS
`UIAccessibility.isGuidedAccessEnabled`. Print also needs a phone that can print at all (`canPrint`), asked
at each Paid.

A printer the owner chose before Start needs neither the switch nor the lock, since its print opens no
screen of the phone's, so Paid can offer Print alone. It prints on the printer the settings name and on no
other. When that printer cannot be reached or the print fails, Paid says so and keeps Print again, and the
print screen never opens in its place, whatever the switch and the lock say. How it is reached, and what iOS
does not tell of it, is in [receipt.md](receipt.md).

Paid waits for none of it. The receipt is built at the press and not with Paid, and a drawing, a print or
a share that fails or never answers leaves a line over the buttons, with Paid, its figure and New charge
as they were. New charge, Back and Exit drop a receipt still on its way, so no screen of the phone's opens
over another of the app's. A print on the printer the owner chose opens none, so once drawn it goes on, and
the customer who asked for the paper gets it.

What is said of a print is what the printer side answered to this Paid's own (`printLine` in
`src/hooks/useReceiptJobs.ts`):

| The answer | The line | The button |
|---|---|---|
| `completed` | Sent to the printer, never printed, since no platform knows that paper came out | Print receipt |
| `saved` | none, the receipt went to a file and not to a printer | Print receipt |
| `cancelled`, `unsent` | none, the person closed the print screen or left it behind | Print receipt |
| `failed` | The receipt did not print | Print again |
| `unavailable`, on a printer the owner chose alone | The printer is not available, look at whether it is on and on the same Wi-Fi | Print again |
| `blocked`, `noAnswer` | The printer has not answered, look at the paper first. Either job can still print | Print again |

The answer can come half a minute after a printer took the job. Until then Print shows its spinner and
takes no other press, or one job more would leave two copies, while Send and New charge go on. The latest
action owns the line, so an answer that comes after New charge, Exit or Send is dropped and never speaks
under another customer's Paid. The next Paid has a print of its own and does not wait for the last one's.
Nothing starts by itself and no print is sent again but by a press on Print again.

At the largest text sizes the receipt's buttons and their line scroll with the body, and New charge alone
stays in the footer, which has no cap and would otherwise lose it past a short window's edge.

## Offline and expired

The screen never says a code is unpaid. With the connection stale, the code shows a line saying a
payment will show when the connection is back. An expired code stays on screen, says it expired and
offers a new one, in a card of the code's own height, and its late payment still shows Paid until another
code replaces it.

The mode's file names the code on screen, so a restart draws that code again, or Paid when the history
shows it paid meanwhile. A code cancelled before the restart, or one that expired while the app was
closed, opens on the keypad.

## Leaving

Exit asks the PIN on the keypad, after the question a card's hold on the code brings up. It accepts the
decoy PIN as the lock does, never offers the biometric, and counts every wrong PIN in `pin.ts` with the
same wait. Forgot PIN leads to the erase, as on the lock. Android's back closes the PIN and stays in the mode. A `lightning:` link or a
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
