# History export

The History tab's header has a share icon beside the bell. It opens a sheet that exports the history of
the wallet in front as a CSV in Koinly's Universal format
([Koinly's guide](https://intercom.help/koinly/en/articles/9489976)), through the system share sheet.
The file leaves the device only where the person sends it.

## The read

`sparkReadHistoryForExport` in `src/wallet/spark.ts` reads every payment of the connected wallet:

- Only while the connection is the session's active wallet (`getActiveWalletId`), and again after the
  pages are read, so the decoy session, with the SDK still on the wallet before it, never exports that
  wallet. The sheet names the wallet from the session's registry and fills nothing when the read names
  another.
- Only on a synced connection whose latest sync reported no failure. While the connection waits for its
  sync the sheet stays on skeletons and reads again when the sync lands or the wait runs out; a stale
  connection makes no file and says the history may be incomplete.
- One pass in ascending order, pages of 100 under an upper bound fixed when the read starts (seconds,
  exclusive in the SDK, so the bound is the next second), until a page comes back short, with ids
  deduplicated. A payment landing meanwhile is newer than every page read or past the bound, so it moves
  no page; one a sync dates back among pages already read is read twice and kept once. A page that fails
  fails the read, and no file is made.
- No status filter: `legStatus` can turn an SDK `Completed` leg into failed or pending, so the rows are
  mapped as the list maps them (conversion notes and payment notes included) and the CSV layer decides.

## The file

`src/wallet/historyCsv.ts` is pure: rows in, text out. It imports only the history types and the known
tokens, which `__tests__/paymentNotes.test.ts` holds.

| Column | What goes in |
| --- | --- |
| Date | UTC, `YYYY-MM-DD HH:mm:ss` |
| Sent Amount, Sent Currency | a send's amount; a conversion's outgoing side |
| Received Amount, Received Currency | a receive's amount; a conversion's side that arrived |
| Fee Amount, Fee Currency | a send's fee, or a conversion's, in the asset it was charged in; never on a receive |
| Net Worth Amount, Net Worth Currency, Tag | empty |
| Description | the person's note, else the invoice's description, then a marker for a conversion's outgoing side |
| TxHash | the txid, else the payment hash, else the Spark transfer or the token's txHash |

- Bitcoin is `BTC` with 8 places (`0.00021000`), never sats. A token is its exact base units over its
  own decimals (`HistoryAsset.baseUnits`, never the display amount, so a figure past 2^53 stays exact),
  named by the `KNOWN_TOKENS` ticker of its identifier, and by its identifier when the app does not know
  it, never by the name it carries.
- A receive's amount is what arrived, so it carries no fee; Koinly would take the fee off it again.
- A conversion is one row, on the leg that arrived. Its outgoing side is the SDK's figure, or the quote
  the Convert kept (`conversionNotes.ts`), and then the description says the amount is as quoted. With
  neither, or with a token side the quote cannot name by identifier (quotes kept before the identifier
  was), the row carries the received pair and the description says the outgoing side is unknown. A row
  whose own asset is not the side that arrived is the leg that left, which the SDK lists until it links
  it away, and is not written a second time.
- Only rows whose status is complete go in. Pending rows, and a conversion still running, are counted
  on the sheet as left out. Failed rows, a conversion that did not deliver and a pool's refund of one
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
