# Payment receipt

Share receipt on the detail of a completed payment turns what the SDK recorded into a portrait PNG
and a text, for a chat, and into a PDF or a paper from a printer. A screenshot of the detail shows
whatever else is on the screen, the private note included; the receipt holds only what is listed here.

## What it states

`src/wallet/receipt.ts` builds the receipt from a `HistoryItem` and nothing else: the direction, the
amount in the asset's own unit (sats, or a token the app knows by identifier, under its own ticker),
the fee of a send above zero, the date the payment was made, the network, the destination of a send
when the record holds a readable one (a lightning address, or the address an on-chain send paid), and
the identifiers in full.

It never states a figure in a local currency, since the record keeps no rate of the hour, nor a
balance, a note, a comment, a success message or a contact name.

What proves the payment, printed on the image in the monospace face and repeated in the text:

- **Lightning send.** The preimage, labelled Proof (preimage), only when it hashes to the payment
  hash, and the payment hash. A hash and a preimage alone prove nothing, since anyone can hash a
  random preimage; the signed BOLT11 invoice ties that hash to the payee and the amount. The invoice
  is too long to print, so it goes with the preimage in
  [the link to the page that checks them](#the-page-that-checks-a-proof), in the text and in the QR.
- **On-chain send.** The txid, with the address and the output that pays it as rows, and a
  mempool.space link in the text and the QR.
- **Token send.** The token transaction hash and a Sparkscan link
  (`https://sparkscan.io/tx/<hash>?network=mainnet`, the site's own link format). Tokens stay visible
  there with private mode on.
- **Spark BTC send.** No public proof exists: private mode hides BTC transfers from Sparkscan. The
  transfer's id is printed as Payment ID, never called proof, and there is no QR or link.

The explorers are fixed public ones, never the explorer chosen in settings, which may be a host of
the person's own. The app prints the links and never opens or fetches them.

- **Pending, failed, conversions.** No receipt. Neither for a conversion's refund, a payment that
  crossed to or from another chain (the provider reports its delivery, not the SDK), nor a token whose
  identifier the app does not know, since a ticker proves nothing.
- **A receive** names nothing that leads to the receiving wallet: no invoice of its own, no Spark
  transfer id, no token transaction and no deposit txid, which an explorer resolves to the wallet's
  Spark or static deposit address. Only a Lightning payment hash stays, which no explorer resolves,
  and there is no QR. The one receive that states more is
  [a charge's](#why-a-charge-states-its-invoice).
- **The date** is `Payment.timestamp`, which the binding documents as when the payment was created.
  It reads "Made on", never as a confirmation.
- **On-chain sends** read "Payment sent". In the SDK (0.29.0, `models/adaptors.rs`) a withdrawal is
  `Completed` once its transfer completed and the provider accepted the payout
  (`CoopExitAcceptance::Accepted`), which starts at `CompleteRequestReceived`, before the transaction
  is broadcast. So `Completed` says neither broadcast nor confirmed, and the receipt says neither.
  `detailEnrichment` maps the withdrawal's `destinationAddress` and `vout` on sends only.
- **A send's own identifiers lead to the sender.** A Spark transfer id or a token hash shows the
  sender's Spark address on an explorer, and a txid shows the transaction's change; the person sees
  them in the preview before choosing to share.

## The page that checks a proof

A Lightning proof is checked on a page of the site, `/r`, in the browser of whoever opens it. The receipt's
QR and the `Check at` line of its text hold one link, made by `receiptLink` in `src/wallet/receiptLink.ts`:

```
https://www.usevoltz.app[/<language>]/r#1.<INVOICE>.<PROOF>
```

- **The invoice and the proof stand after the `#`**, which a browser sends to no server. See
  [what the site's host learns](trust-model.md#the-page-that-checks-a-receipt).
- **`1` is the format.** The link holds all the page needs, so a printed one checks for as long as the page is
  there, and another form of it would take another number.
- **Both are in capitals**, which a QR packs closer. An invoice of about 400 characters with its proof takes 65
  modules a side, 77 in small letters. The host and the path stay in small letters.
- **The page opens in the app's language**, in the folder the site gives each of the 24, with English at the
  root.
- **What is not a BOLT11 invoice has no link**, since the page could not read it.

What the page tells is that the preimage hashes to the invoice's hash and that the invoice's signature holds,
never that a payment was made: whoever makes an invoice has its preimage before anyone pays. So no word of
the receipt beside its QR says paid, in any language (`__tests__/locales.test.ts`).

The app prints the link and never opens it. The page has to answer in every folder before a build that prints
the link is released.

## Checking a receipt in the app

The page tells whether a receipt's proof is its invoice's. Whether the payment reached a wallet is known only to
that wallet, so whoever is handed a receipt reads it with the app, and `ReceiptCheckScreen` answers for the wallet
that is open. Check a receipt, on [charge mode's opening screen](merchant-mode.md#turning-it-on), opens the camera for
it, and a receipt read by the camera that pays goes to the same screen. No path from a receipt leads to a payment, and
the check opens no link and writes nothing.

`verdictOf` in `src/wallet/receiptCheck.ts` settles it by the invoice's payment hash, from the wallet's own payments
and, when none of them completed, from what the Spark operators answer for that hash:

- **Received** takes a completed receive of the hash in the wallet's record. The amount and the date shown are that
  record's, never the paper's, and an amount other than the invoice's is a state of its own.
- **Not in this wallet** takes both answers, each empty, and an invoice made on or after 1 February 2026, since the
  operators may hold nothing of an earlier one. Without all three the screen says it can't tell yet.
- **A proof that is not the invoice's** is a receipt that does not match, whatever the wallet holds.

What it never says:

- **That a receipt was not paid.** The payment may have gone to another wallet, and the two titles that find nothing
  carry no word for paid in any language (`__tests__/locales.test.ts`).
- **Who paid, what for, or that the figure in a local currency is right.** The wallet knows none of them, and the
  screen asks for the amount in sats and the date to be compared with the paper.
- **That a held payment is on its way.** Anyone can lock an amount to a hash of their choice, to any wallet, and have
  it returned, so one that still waits for its preimage (`WaitingForPreimage`) counts for nothing.

The hash is all that leaves the phone, and only when the wallet's record does not answer alone
([trust-model.md](trust-model.md#checking-a-receipt-in-the-app)).

With dollar mode on, the check can say received while History and the payment's detail still say pending, for up to
ten minutes. The check goes by the SDK's own status, which is complete once the money is in, and those two wait for
the conversion queued after it (`legStatus` in `src/wallet/spark.ts`).

## The receipt of a charge

The receipt a shop gives a customer from [charge mode](merchant-mode.md) is the same `Receipt`, built by
`chargeReceiptFor` from the charge and the record that paid it, or null when that record is not the
completed receive of the charge's own invoice. It is titled Payment receipt and states:

- the figure Paid shows, from the same function (`chargedFigure`), and the amount in sats asked for, unless
  the figure is that amount already;
- what was received, only when it differs from what was asked;
- the bitcoin price used, only for a charge typed in a currency, which kept the rate it was made at.
  This is why it can state a currency and the history's receipt cannot;
- when the payment was made, the network and the payment hash. A time or a hash the record lacks drops
  its line;
- the proof, over the hash, with [the link that checks it](#the-page-that-checks-a-proof) in the QR and in the
  text, and a line that asks the customer to compare the preimage and the amount in sats in the wallet that
  paid;
- the shop's name over it and one line under the name, for an address, a phone or a tax number, each when the
  owner set it and either without the other, and at its foot that it is not a tax document.

The proof, the QR and the customer's line stand together or not at all. They need a preimage that hashes to the
record's payment hash and a BOLT11 invoice, and without either the receipt keeps the hash alone. A link too long
for a QR, past about 4,200 characters, leaves out only the QR, and the text still carries it. The record hands
on a preimage only when the payment is complete, since on a receive the SDK can hold it before that, and the
history's detail shows one of a receive under the same rule. No receipt waits for one.

The customer's line names both because a preimage ties a hash and never an amount. Whoever has a preimage can
sign a second invoice for the same hash and any amount, and the page would find that pair good. Only the wallet
that paid knows how much left it.

### Why a charge states its invoice

A receive's own invoice stays off its receipt because it can lead to the wallet. An invoice made for a lightning
address can commit to that address, and one with a Spark route hint names the wallet's Spark address. An invoice
of charge mode is made for one amount, from no address and with no Spark hint (`preferSparkOverLightning` stays
false, [merchant-mode.md](merchant-mode.md)), and the customer already had it, in the code that was paid. It
names the provider's node, the same for every wallet, the hash, the amount, the time and the description. Its
preimage is what the paying wallet got back.

Nothing else of the wallet goes on it: no transfer id, no name and no balance.

`PaperReceipt` draws it for paper: one column 384 units wide, one for each dot of a 58 mm head, scaled
to 576 for 80 mm, in black on white with no grey and no divider, since a thermal head has one ink. Each
label stands over its value. A name too long for the line wraps, between letters where a word alone is wider
than the paper, and a large figure shrinks, so nothing is cut. A value of one word shrinks first, from 24 dots
to no less than the 20 of the identifiers, in as few lines as those sizes allow. Where it still has to break,
a lightning address breaks after its `@` or a dot, since a line that ends inside the ending reads as another
address, and between letters only where one part is wider than the paper. A hash or an on-chain address has no
such mark and fills as many lines as it needs.

The shop's line keeps to two lines of the paper, and shrinks from 20 dots to no less than 16 to stay in them. A
phone stays whole on its line when it opens with a country code, an area code in parentheses or a zero and has
single spaces, dots or hyphens between its groups. Any other breaks as words do, since its groups cannot be told
from a house number. A text whose words do not divide in two, such as three long ones or over 44 characters of
Chinese, takes a third, since nothing is cut. Where the line reads right to left, a phone that opens in one of
those ways, and any number written without spaces, is held left to right (`holdNumbers` in
`src/i18n/direction.ts`), or its groups come out from the last to the first.

A QR takes whole dots for each module and starts on a whole dot. One of 65 modules, as an invoice of about 400
characters makes, takes five a module, with four modules of white or more on every side. The line under it
shrinks to stay on one line, from 20 dots to no less than 16, and one too long for that takes two at 20.

The spaces of the paper come from `space` and `rhythm` (`PAPER_GAPS`), and `__tests__/paperReceipt.test.tsx`
holds them. The caller picks the wordmark's colour: the brand orange for an image and a PDF, black for printed
paper alone. The counter shows the paper at 0.6 of its width, in the middle of a card as wide as the content, as
it shows the code. The photo is drawn 768 pixels wide and leaves by the path below, with the same text beside it.

## How it is drawn and shared

`ReceiptCard` is one `Svg`, laid out as a 360 point wide screen drawn at 3x: 1080 pixels wide and as
tall as what it holds (`receiptCardLayout`). It draws the Voltz wordmark in the brand orange, the
direction and the amount, one list of rows (the side by side rows, then the identifiers, a label over
the value split into lines of equal length in the monospace face, with the app's row padding and
hairline), and the QR on its white frame with a line saying what it holds. Every space between two
parts is a step of `space` or `rhythm` (`RECEIPT_GAPS`): the content margin `space.xl` on every side,
the mark as the header (`headerToContent`), the direction and amount as a title group
(`titleToSubtitle`, then `titleToContent`), a label and its value as one group (`space.sm`), the QR a
section after the list (`rhythm.section`), its frame padded like the app's `qrFrame` (`space.md`).
`__tests__/receiptShare.test.tsx` holds every one. The QR is at least 160 points and gives each module
two points, so a long invoice still scans; the QR of a proof uses level L, which leaves the invoice the most
room, and an invoice too long for any QR goes in the text alone. A
row value too long for its line shrinks to the caption size, and one that still does not fit beside its
label, such as an on-chain address, goes under the label in full in the monospace face, like an
identifier, so the receipt never cuts what it states.
Labels and values swap sides for a right to left language, and each line is drawn as
[How a line is drawn](#how-a-line-is-drawn) says.

The preview is at most 280 points wide and as high as what the title and the buttons leave of the sheet
(`sheetRoom`), so the four buttons are whole at rest under a receipt of any height. At the default text that
is about 375 points on a window of 402 by 874 and 222 on one of 375 by 667. The title and the buttons are measured,
since a label can take two lines, and added up from the tokens until they are laid out. An answer over the
buttons takes its height from the preview, down to half of it, so it moves no button. A larger text leaves the
preview less, down to a fifth of the window, and from there the preview and the buttons scroll as one.

The preview replaces the detail inside the same sheet, so no second Modal opens over the first, which
iOS refuses while one is still dismissing. Share receipt reads the payment again first
(`sparkGetPayment`) and draws only a payment that is still completed; a read that fails, or does not
answer within 10 s, draws nothing and says so, and an answer that arrives after the sheet moved to
another payment or closed is dropped.

Where the detail stands beside History's list, the preview opens in the same sheet over both, and closing it
goes back to the detail. The button leaves the screen free there, so an answer that arrives with any sheet
up, the note's editor included, is dropped too and the button can be pressed again. In a window that shows
one at a time the note's editor alone can be open by then, and the answer is dropped the same.

The PNG goes through the address card's path (`shareCardImage` in `src/wallet/addressCard.ts`, with
the `voltz-receipt-` prefix): a file of its own in `Caches/share`, the system share sheet on iOS and
`NativeVoltzShare` on Android, the iOS copy at the export size, a 5 s limit on the drawing. Each share
removes every image an earlier one left, receipts and address cards alike. Nothing goes through the
network. See [address-card.md](address-card.md).

## How a line is drawn

The history receipt, the charge receipt and the address card draw every line of text through
`src/components/DrawnText.tsx`, never through `SvgText`. react-native-svg (15.15.5) places the letters
of a text one by one:

- Android asks for the outline of each character by itself (`TSpanView.getLinePath`). An Arabic or Urdu
  word comes out in letters that do not join, a Hindi conjunct comes out open, and a Thai mark lands
  beside its letter.
- iOS shapes the word but sets each glyph by its advance alone (`RNSVGTSpan.mm`), so a mark leaves its
  letter, and a line that carries a direction mark is drawn twice. Arabic and Hebrew amounts carry one.

A `TSpan` with an `inlineSize` takes the library's other path, which hands the whole line to the
platform's own text layout, the one that draws the rest of the app. `inlineSize` on the `Text` does
nothing, since the library does not pass it on to the span it makes for a bare string. Releases up to
15.16.2 leave the letter by letter path as it is, so an upgrade does not replace this.

`DrawnText` sends there only a line that needs it, and Latin, Cyrillic, Chinese, Japanese and Korean stay
on the letter by letter path. On Android the platform's layout thickens bold Latin from weight 600 up,
beside rows that are not thickened, so Hebrew letters and marked figures stay on the first path there
too. An emoji or another symbol on a line whose letters stand apart stays on the first path on both
platforms, which draws it as it should. A line that turns around, or whose letters join, takes its emoji to
the platform's layout with it. Inside an `inlineSize`, `start` is where the line's own direction begins on
Android and always the left on iOS, and `DrawnText` takes `left`, `middle` or `right` instead.

On Android a line that goes to the platform's layout sits in a `TextPath` whose `href` names nothing. The
library walks the letters of every `TSpan` before it draws it, one with an `inlineSize` too, and puts a
glyph that has no outline, as an emoji's is, on the canvas during that walk. A path of no length ends the
walk before the first letter, and the layout never reads the path. iOS measures such a line by its box and
draws nothing on the way.

What the app says reads in its language's direction, even where it opens with `QR` or `sats`. A value or a
name reads in the direction of its own first letter (`opensRTL` in `src/i18n/direction.ts`), and a name
wrapped in two lines has one direction for both. A price or an amount that reads right to left has a symbol
of letters and signs held whole (`holdFigure`), so `US$` and `R$` read the same in Arabic and Hebrew as in
English. The price is also held apart from the `1 BTC` before it, which opens its line left to right.
`chargeReceiptFor` does both for the charge's figures, and the history receipt states sats and tokens alone,
whose units are plain words.

Lines are broken and sized by `textWidth`, an estimate, since nothing in the app measures text before it
is drawn. It takes the wider of 0.6 em a character and a sum by kind of letter, close to what Roboto and
San Francisco draw in bold, since a name in capitals passes 0.6 em. Thai has no spaces between words and
Hermes has no `Intl.Segmenter`, so a long Thai name can still break inside a word, never inside a
syllable's letter and marks.

`__tests__/drawnText.test.tsx` holds every line of the three cards, in every language and on both
platforms, to the path its letters need. A picture is the only proof of the shapes, so a change here is
looked at in an exported PNG in Arabic, Urdu, Hebrew, Hindi and Thai, with a short name that ends in an
emoji and with a price in `US$`.

## As a PDF

`src/wallet/receiptOut.ts` is the one reader of the receipt's native side (`specs/NativeVoltzReceipt.ts`,
`android/app/src/main/java/app/usevoltz/receipt/`, `ios/VoltzWallet/Receipt/`). A build made before it makes
no PDF, and with `canMakePdf` false no button offers one, in the history or at the counter. Every output is
the PNG that JS drew, never a layout of the native side's own, which would drift from the receipt the person
was shown.

A PDF and a print are drawn on paper white by `PaperReceipt`, since a dark page wastes a printer's ink,
from the same view as the image (`receiptCardView`), its proof QR included. The history's image stays the
dark card. Where the screen shows no paper, which is Paid and the history's sheet, `PaperCopy` draws one
unseen for that press and drops it after. It asks for the PNG once the copy is laid out, since iOS answers
nothing for a view it has not mounted yet, and it stands beside the buttons, since Android draws nothing
that is scrolled out of sight.

`writeReceiptPdf` writes the PNG to a folder of its own under `Caches/share`, has the platform
(`PdfDocument` on Android, `UIGraphicsPDFRenderer` on iOS) turn it into one page 58 mm wide and as tall as
the drawing is at that width, removes the PNG and answers the file's path. It opens nothing. `sharePdfFile`
in `addressCard.ts` then opens the share sheet on it, as `application/pdf`, with the receipt's text as the
body and a subject for a mail app. The two are apart so that the counter reads the phone's lock between
them. The file is named by its day alone (`voltz-receipt-2026-12-21.pdf`), and the next share of any kind
removes it.

## Through the phone's print screen

`printReceipt` in `receiptOut.ts` hands the same PNG to `PrintManager` on Android and to
`UIPrintInteractionController` on iOS, which open the phone's print screen. That screen shows the owner's
printers and leads to the owner's files, by Save as PDF on Android and by the share button at its top on
iOS, so at the counter it is as open as the share sheet and waits for the same switch and the same lock
read. `canPrint` says whether the phone has such a screen at all, and no button offers a print where it
answers no. From the history no lock is read and no switch is asked for, since there the phone is in its
owner's hands.

The page is the receipt at 58 mm wide, at the top of the printable area and centred, smaller only where
the paper is and never larger. A 58 mm head prints 48 mm of its paper, so the drawing's 384 units land on
its 384 dots.

The PNG stands in `Caches/share` only while the print has no answer (`withPrintImage` in `addressCard.ts`).
A print is no share and takes nothing from that folder, since a share sheet may still be open or the app it
sent to may still be reading, and a share started meanwhile leaves the print its file. Both platforms read
the whole image as the print starts, so the print removes the file once it is answered for, and `blocked` and
`noAnswer` still have their page. One left by a process that ended first goes with the next share.

What the answer means (`PrintAnswer`):

- `completed`, a printer's service says it is done. It is no proof that paper came out, so the app may say
  the receipt was sent to the printer and never that it was printed.
- `saved`, the job ended as a file. The print screen's Save as PDF completes a job as a printer would, and
  what tells it apart is the printer's local id, `PDF printer`, which AOSP's `PrintActivity` gives it from
  Android 7 to 16. A job completed with no printer named counts as one too.
- `cancelled`, the person closed the screen or stopped the job.
- `unsent`, no printer was seen to take the job. The print screen is gone and left it behind, its state could
  not be read, or this build does not know the word.
- `failed`, the job failed, or the screen did not open.
- `blocked`, the job still stands blocked 30 seconds after a printer's service took it, as with no paper. A
  printer that recovers sooner ends as `completed`.
- `noAnswer`, no end in those 30 seconds. The person has to look at the printer.

Android gives an app no listener for its own job, so `PrintJobWatch` reads the state again every half
second, and only with the app in front. A state read behind the print screen is no end, since that screen
can fail a job and stay up. What each state means then:

- Created is a job no printer has. The print screen writes a state as it closes, but the app's icon takes it
  down from behind, with nothing written, and the job stays created for good. Three seconds after the return
  it is `unsent`, a margin for a state still on its way. Where the app never left the front, no print screen
  came up, and after 30 seconds it is `failed`.
- Queued, started and blocked are a job at a printer, from which the 30 seconds count, the app away or not.
- Completed and cancelled are ends, and so is failed at a printer.

The time on the print screen has no limit of its own, but the watch ends after ten minutes with the app away
(`RELOCK_AFTER_OWN_MS`), and as soon as the activity that printed is destroyed, since the job holds that
activity. A return after those minutes meets the lock in the history. Charge mode has no lock on a return, so
there the receipt is still on screen and says nothing of its print. A job no printer had by then is `unsent`,
and one that reaches a printer later is not spoken of. A process that dies takes the watch with it, and nothing about the job is
on disk, so the next one says nothing either.

iOS answers in the words above as its print screen closes, with nothing to follow
(`VoltzReceiptCore.swift`):

- A job it calls completed is `completed` when it names the printer, and `unsent` when it does not. The
  share button of that screen ends the print as completed too, after a Copy or a Save to Files, and names
  none.
- Its completed is the phone's own queue having the job. With the printer off, the screen says so, still
  prints, and the app says the receipt was sent to the printer. While the printer's name is still announced
  on the network, iOS then shows an alert of its own, over whatever app is in front, with the job to cancel
  or try again. A job stuck in that queue holds the ones after it, so with the printer back on a receipt
  still reads as sent and no paper comes until the person cancels the stuck one.
- Closed by the person or by the lock it is `cancelled`, and one that ends in an error is `failed`.
- A print asked for while the last one has not ended is `failed`, with nothing sent. The system has one print
  controller, and a second receipt set on it would take the place of the first.

The page is drawn by a `UIPrintPageRenderer` and not handed over as a PDF, whose size on the paper the
system would choose. Nothing chooses the paper, since `UIPrintPaper.bestPaper` takes the smallest one that
holds the receipt, an envelope on an office printer that has one. A roll is cut where the receipt ends.

After `blocked` and `noAnswer` the job stays in the phone's print queue and can still print there, so the
app never sends one again by itself, and Print again can leave two copies.

The line and the label each answer leaves are the same in the history and at the counter
([merchant-mode.md](merchant-mode.md)). `saved`, `cancelled` and `unsent` leave none, since the person ended
those jobs or left them behind.

## On a printer the owner chose

On an iPhone the owner can choose a printer before charge mode starts, and the counter then prints on it
with no print screen ([merchant-mode.md](merchant-mode.md)). Android has no public call that prints
without its print screen, so there `canPickPrinter` is false and none is offered.

`pickPrinter` opens the system's list and answers the printer's URL and name. `printReceiptTo` asks the
printer at that URL whether it is there and prints on it once it answers. A printer that cannot be reached, or
that is still not heard from after 35 seconds, is `unavailable` with nothing sent, and an answer that comes
later prints nothing. Neither that nor a print that fails opens the print screen, which would show the
owner's things to whoever holds the phone. No file is written before the printer answered.

`UIPrinter.contactPrinter` answers yes from memory for the exact URL iOS has printed on, in a new process and
with the printer off as well, and a print then completes into the phone's own queue. The alert above does not
make up for it, since a printer whose name is gone from the network brings none. So `reachPrinter` asks under
the other spelling of the same host, without its final dot, or with one where the URL has none
(`ipp://name.local:631/ipp/print` for `ipp://name.local.:631/ipp/print`). iOS asks the printer itself under a
spelling it has never printed on. The print goes to the printer's own URL and never to that spelling, which
iOS would remember from then on. An address in numbers has one spelling and is asked as it is, so there the
answer can still be a memory.

Read on an iOS 27.3 simulator against `ippeveprinter`, with a printer iOS had already printed on, both with a
new process for each answer and in one that stayed up through all four:

| The printer | Its own URL | The other spelling | The receipt |
|---|---|---|---|
| on | yes | yes, within 0.2 s | printed |
| off, its name still announced, so the connection is refused | yes | no, within 0.1 s | `unavailable`, nothing sent |
| off, its name gone from the network | yes | no, after 30 s | `unavailable`, nothing sent |
| on again | yes | yes, within 0.2 s | printed |

The list gave host names with the final dot, over `ipp` and `ipps`, and both read alike. It never gave a
service's own name (`Name._ipp._tcp.local.`), which `contactPrinter` refuses in either spelling with the
printer on. The question needs no local network permission, which Apple does not ask of printing through
UIKit ([TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)).
A simulator has no such permission, so that is read and not measured.

## Not measured yet

- The images on an iPhone in the hand. They were read on a simulator, and on an Android 16 emulator.
- Urdu on an iPhone whose own language is Urdu, where the system may choose the Nastaliq face.
- A phone scanning the QR from another phone's screen, for a long invoice.
- The PDF on a device, opened by a reader and attached by a mail app.
- The unseen paper of `PaperCopy` on a device, whether it is drawn in full at zero opacity.
- A print from an iPhone to a real AirPrint printer. The above was read on an iOS 27.3 simulator against
  CUPS's `ippeveprinter` on the same Mac, with letter paper, envelopes and an 80 mm roll.
- Whether a real AirPrint printer answers to the other spelling of its name while on, and stays silent or
  refuses while off, asleep or on another network.
- Guided Access on an iPhone, which a simulator does not have, and whether it lets the print screen's alert
  or a print on a chosen printer through.
- A print on an Android device: the job's states for a print, a printer that is off and one with no paper, and whether
  a terminal's own print service takes the page at its paper's width.
- Home pressed right after Print, with the print screen still preparing the page. By AOSP's source that
  screen then closes with no state written, so nothing prints and the app says nothing.
- Whether a maker's own print screen gives its Save as PDF another id than AOSP's. There the app would say
  the receipt was sent to the printer when it went to a file.
- The charge receipt's photo on a device, and whether a 24 dot text is legible on 58 mm paper.
- That the amount of a charge's receive equals the sats it asked for, and that its hash is the invoice's.
- That a Spark transfer's `Payment.id` is the same on the sender's and the receiver's record. The SDK
  sets it from the transfer's own id (`adaptors.rs`, `id: transfer.id`), which is read, not measured.
