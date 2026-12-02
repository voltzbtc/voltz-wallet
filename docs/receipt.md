# Payment receipt

Share receipt on the detail of a completed payment turns what the SDK recorded into a portrait PNG
and a text, for a chat. Android draws the whole window with `FLAG_SECURE`, so no screenshot of a
payment exists there; the receipt is the one way to show one as an image.

## What it states

`src/wallet/receipt.ts` builds the receipt from a `HistoryItem` and nothing else: the direction, the
amount in the asset's own unit (sats, or a token the app knows by identifier, under its own ticker),
the fee of a send above zero, the date the payment was made, the network, the destination of a send
when the record holds a readable one (a lightning address, or the address an on-chain send paid), and
an identifier. The image shows the first 8 characters of the identifier; the text carries it whole,
with the preimage of a Lightning send when it hashes to the payment hash.

It never states a figure in a local currency, since the record keeps no rate of the hour, nor a
balance, a note, a comment, a success message or a contact name.

- **Pending, failed, conversions.** No receipt. Neither for a leg a pool sent back, a payment that
  crossed to or from another chain (the provider reports its delivery, not the SDK), nor a token whose
  identifier the app does not know, since a ticker proves nothing.
- **A receive** names nothing that leads to the receiving wallet: no invoice of its own, no Spark
  transfer id and no deposit txid, which an explorer resolves to the wallet's Spark or static deposit
  address. Only a Lightning payment hash stays, which no explorer resolves.
- **The date** is `Payment.timestamp`, which the binding documents as when the payment was created.
  It reads "Made on", never as a confirmation.
- **On-chain sends** read "Payment sent" with the txid. In the SDK (0.29.0,
  `models/adaptors.rs`) a withdrawal is `Completed` once its transfer completed and the provider
  accepted the payout (`CoopExitAcceptance::Accepted`), which starts at `CompleteRequestReceived`,
  before the transaction is broadcast. So `Completed` says neither broadcast nor confirmed, and the
  receipt says neither. `detailEnrichment` maps the withdrawal's `destinationAddress` to
  `destination` on sends only.

## How it is drawn and shared

`ReceiptCard` is one `Svg`, laid out as a 360 by 450 point screen drawn at 3x (1080 by 1350 pixels,
4:5), with the Voltz wordmark in the brand orange, the direction, the amount and the rows. A value too
long for its line shrinks to the caption size and is then cut in the middle (`fitRowValue`). The label
and the value swap sides for a right to left language.

The preview replaces the detail inside the same sheet, so no second Modal opens over the first, which
iOS refuses while one is still dismissing. Share receipt reads the payment again first
(`sparkGetPayment`) and draws only a payment that is still completed; a read that fails, or does not
answer within 10 s, draws nothing and says so, and an answer that arrives after the sheet moved to
another payment or closed is dropped.

The PNG goes through the address card's path (`shareCardImage` in `src/wallet/addressCard.ts`, with
the `voltz-receipt-` prefix): a file of its own in `Caches/share`, the system share sheet on iOS and
`NativeVoltzShare` on Android, the iOS copy at the export size, a 5 s limit on the drawing. Each share
removes every image an earlier one left, receipts and address cards alike. Nothing goes through the
network. See [address-card.md](address-card.md).

## Not measured yet

- The PNG on a device, on both platforms, and Arabic, Hebrew, Urdu, Hindi and Thai inside the `Svg`,
  the same open point as the address card.
- `fitRowValue` estimates glyph widths (0.6 em, a full em for wide scripts); a real font can run
  wider, which the device run checks.
