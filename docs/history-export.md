# History export

The History tab's header has a share icon beside the bell. It opens a sheet that exports the history of
the wallet in front as a CSV in Koinly's Universal format
([Koinly's guide](https://intercom.help/koinly/en/articles/9489976)), through the system share sheet.
The file leaves the device only where the person sends it.

## The read

`sparkReadHistoryForExport` in `src/wallet/spark.ts` reads every payment of the connected wallet:

- Only while the connection is the session's active wallet (`getActiveWalletId`), so the decoy session,
  with the SDK still on the wallet before it, never exports that wallet. Once the read answers, the
  connection must still be the one it started on, so a switch or a disconnect meanwhile gives no rows,
  and the active wallet is asked again before the notes are read, so a change of it meanwhile gives no
  rows either, never a file without the notes. The sheet names the wallet from the session's registry
  and fills nothing when the read names another.
- Only on a synced connection whose latest sync reported no failure. While the connection waits for its
  sync the sheet stays on skeletons and reads again when the sync lands or the wait runs out; a stale
  connection makes no file and says the history may be incomplete.
- One read in ascending order, with no page, under an upper bound fixed when the read starts (seconds,
  exclusive in the SDK, so the bound is the next second). The SDK orders by timestamp alone
  (`persist/sqlite.rs` at 0.29.0), so two payments of one second could change places between two pages,
  and paging could read one twice and the other never. A read that fails makes no file.
- No status filter: `legStatus` can turn an SDK `Completed` leg into failed or pending, so the rows are
  mapped as the list maps them, with conversion notes and payment notes, and the CSV layer decides. The
  export reads the payment notes on its own: a read the platform refuses makes no file, where the list
  would show its rows without notes.

## The file

`src/wallet/historyCsv.ts` is pure: rows in, text out. It imports only the history types and the known
tokens, which `__tests__/paymentNotes.test.ts` holds.

| Column | What goes in |
| --- | --- |
| Date | UTC, `YYYY-MM-DD HH:mm:ss` |
| Sent Amount, Sent Currency | a send's amount; a conversion's outgoing side |
| Received Amount, Received Currency | a receive's amount; a conversion's side that arrived |
| Fee Amount, Fee Currency | a send's fee in the asset it was charged in; on a conversion, only the fee of a bitcoin side that went in; never on a receive, never a pool's fee |
| Net Worth Amount, Net Worth Currency, Tag | empty |
| Description | the person's note, else the invoice's description, then the markers: a conversion's outgoing side quoted or unknown, a conversion inside a payment |
| TxHash | the txid, else the payment hash, else the Spark transfer or the token's txHash; empty on the row of a conversion inside a payment |

- Bitcoin is `BTC` with 8 places (`0.00021000`), never sats. A token is its exact base units over its
  own decimals (`HistoryAsset.baseUnits`, never the display amount, so a figure past 2^53 stays exact),
  named by the `KNOWN_TOKENS` ticker of its identifier, and by its identifier when the app does not know
  it, never by the name it carries.
- A receive's amount is what arrived, so it carries no fee; Koinly would take the fee off it again.

### Fees and conversions

Koinly books each row as Received minus Sent minus Fee, per currency, with a fee taken in its own
currency on either side. So over the file, that sum equals what the wallet's transfers moved: a send
leg takes its amount and its fees, a receive leg brings its amount. `__tests__/historyCsv.test.ts`
parses the file text back and checks the sum against the transfers for every conversion shape.

- A conversion's two sides are the two transfers themselves (`build_amm_conversion` in the SDK). The
  pool's fee is in token units on the token side and sits inside the rate between those transfers, so
  it never leaves the wallet on top of either and is never written. A token transfer's own fee is
  always 0 in the SDK.
- A conversion row is Sent the side that went in, Received the side that arrived, and Fee only when
  the side that went in is bitcoin, which is that transfer's own fee. The side that arrived carries no
  fee, as a receive does, and a quoted fee is the pool's, so it is never written either.
- A Convert is one row, on the leg that arrived. Its outgoing side is the SDK's figure, or the quote the
  Convert kept (`conversionNotes.ts`), and then the description says the amount is as quoted. With
  neither, or with a token side the quote cannot name by identifier (quotes kept before the identifier
  was), the row carries the received pair alone, with no fee, and the description says the outgoing
  side is unknown. A row whose own asset is not the side that arrived is the leg that left, which the
  SDK lists until it links it away, and is not written a second time.
- The SDK (0.29.0) gives no figure for a Convert's outgoing side. It nests the leg that left under the
  leg that arrived (`pre_link_conversion_children`), lists only payments with no parent, and attaches
  children only to a payment with a stored conversion status, which a Convert's arriving leg never
  gets; the link travels with real-time sync, so a restored wallet hides the leg too. The outgoing side
  is therefore the quote kept on the device that ran the Convert, or unknown. A restored wallet keeps
  no quote, so each of its Converts reads unknown, and the balance Koinly sums per asset differs from
  the wallet's by those sides until the person fills them in.
- A send the wallet funded by converting (dollar mode) and a receive stable balance converted are one
  payment in the SDK's list, which lists only payments with no parent, with the conversion as its step.
  Each writes the step as a conversion row of its own, at the payment's time: before the send, after
  the receive. The step row carries the payment's description followed by the marker for a conversion
  inside a payment, and an empty TxHash, so Koinly never meets one transfer id on two rows.
- A step that did not complete writes nothing, and the payment's own row follows its own status. A
  send that failed after its step delivered writes the step alone, since the wallet holds what that
  conversion brought. A payment still pending writes neither row and counts once as pending.

### Status and text

- Only what completed goes in: a payment whose status is complete, and the step of a payment whose
  conversion delivered. Pending rows, and a conversion still running, are counted on the sheet as left
  out. Failed rows, a conversion that did not deliver and a pool's refund of one
  stay out.
- RFC 4180: CRLF line ends, a field with a comma, a quote or a line break is quoted, quotes doubled. A
  text field that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a `'` in front and is quoted
  (OWASP CSV injection), since an invoice description is text from whoever was paid. No BOM.
- Numbers take a dot and no grouping in every language ([i18n.md](i18n.md)). No fiat value is written:
  the app keeps no rate for any payment, and the tool values each row by its date.

## The share

`shareCsvFile` in `src/wallet/addressCard.ts`, the one reader of `specs/NativeVoltzShare.ts`, writes the
file as `Caches/share/<ms>-<n>/voltz-history-YYYY-MM-DD.csv`. A folder of its own per share keeps the
name the other app shows clean while the path is new each time, so a grant an app still holds never
reaches a later file. The next share of any kind removes those folders with the earlier images. Android
sends it through `shareFile` with `text/csv` and no text; iOS through `Share.share({ url })`, and the
folder goes once the sheet closes. A share sheet closed without a choice is not an error.

## What never happens

- Nothing of the export goes to the gateway or any server. The read is the SDK's local store, and the
  file goes only through the system share sheet.
- No other wallet's rows reach the file or the sheet, in the decoy session or after a switch mid read.
- No file is made from a history that is still syncing, stale, or partly read.
- A pending or failed payment never enters the file as completed.

## Not measured yet

- The Kotlin `shareFile` and its codegen spec on a device, and which apps take a `text/csv`.
- The test file imported into Koinly, including whether `USDB` lands on this token, since Koinly takes
  an ambiguous ticker for the most popular token with that symbol.
- Read time for a long history on an entry level Android.
