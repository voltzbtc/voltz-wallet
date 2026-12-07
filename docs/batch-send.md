# Pay several at once

A token's asset screen, for a token the wallet holds a balance of, opens `BatchScreen`: a list of
people, one per line, each a Spark address and an amount of that token. The list is checked on the
device, reviewed against what the SDK resolved, and paid in one token transaction through the SDK's
`sendBatch` ([Breez guide, sending to multiple recipients](https://sdk-doc-spark.breez.technology/guide/batch_send.html)).
The SDK records one payment per line, all sharing one transaction hash, and History lists each one.
At zero balance the entry stays while the connected wallet has a batch of that token in doubt, or a
record it cannot read, so the doubt can be seen and resolved.

## The rules

- One token per batch, never sats: the SDK refuses sats in a batch, so bitcoin's asset screen has no
  entry and every recipient carries the token identifier.
- A line is a mainnet Spark address (`spark1` or the legacy `sp1`) and an amount. An address of another
  network, anything that is not a Spark address, and a Spark invoice are refused at the line. No
  lightning address, BOLT11, Bitcoin address or contact.
- A pasted line splits at its first tab, semicolon, comma or run of spaces. The amount takes at most one
  decimal mark, `.` or `,`, and never more places than the token has; it is converted to base units
  exactly, never rounded. `addr,1,50` is refused, since its comma is ambiguous; `addr;1,50`,
  `addr<TAB>1,50` and `addr,"1,50"` read 1.50.
- A repeated address is a warning ("Appears 2 times"), never an error.
- At most 100 lines.
- Review runs `prepareSendBatch` and opens only when its answer matches the list: the same count and
  order, each destination the line's own Spark address, each amount and token the line's, and one total
  equal to the local sum. A line the prepare refuses by its text is marked "Can't be paid in a batch".
  The review draws its rows, count and total from the prepared batch itself, the orders its handle pays,
  never from the list as it stands on screen.
- Pay needs the token balance from a synced read, at least the total. A stale or waiting balance allows
  the review and keeps Pay off; a balance read that fails counts as stale and keeps its error line. The
  review's "left" figure carries the not-updated mark whenever the balance is not synced.
- Pay reads the emergency exit hold again at the press, runs street protection's check and biometric
  as Send does (`street-protection.md`), and spark.ts holds both again before the SDK.
- Only a payment the SDK answers `Completed` is called paid. Any `Pending` line says "On its way", and
  its id goes to the wallet's pending sends, which follow it to its end. No fee line is shown, since
  the SDK reports none.

## The doubt, and why there is no retry

A token transfer has no idempotency key, so a batch sent again after a failure may pay every person
twice. `src/wallet/batchInDoubt.ts` writes a record of the batch, one file per wallet, before
`sendBatch` is called, and clears it only when the outcome is known or the person starts over. While it
stands, no other batch is prepared or paid from that wallet, and the screen opens on the not-known
state: what was being paid, a warning to check History first, See History and Start over. Start over
asks first, then clears the record, and gives the list back to be reviewed again only when the
record's token is the screen's; otherwise, or for a record that could not be read, the list starts
empty. The screen never offers to pay the same batch again on its own.

The doubt the screen shows is always the record on disk: one it read, or the one spark.ts wrote and
hands back with `BatchOutcomeUnknown`, never one the screen builds, so one Start over clears it. Showing
a doubt lets any review the screen holds go, and the prepare under it, in the same turn. A second
batch screen can leave a record behind a first one's review (a link opens Send over the first, and a
route from there reaches another batch screen); once that doubt shows, the first can only pay a list
reviewed after it.

While a batch send of the wallet is under way in this process, from its record's note to the end of the
send, the SDK not having answered yet, only the send itself clears its record: `noteBatchInFlight`
hands it a ticket, and `clearBatch` refuses everyone else, Start over and the history search included
(a search can take an earlier batch of the same list for one not in the history yet). Nothing else is
prepared or paid from the wallet meanwhile, even if the record is gone from disk (`refuseWhileInDoubt`):
a send that has not answered may still go out, and the same list paid beside it would pay everyone
twice. The screen that pressed Pay
owns itself until its send ends, so a doubt read on a focus meanwhile does not land, and the send's own
end shows the result, the error or the record it kept.

The record goes away by itself only when `sparkFindBatch`, on a synced connection of the same wallet,
reads the whole window from 10 minutes before the send and finds one transaction of that token with the
same count and the same amounts in line order, none of them failed. A failed transaction paid no one,
so it never stands for the batch in doubt, and when only failed ones match, the batch is not found.
A failed one still counts beside one that did not fail, since the doubtful batch may be the failed
one (the SDK reads a cancelled token transaction as Failed) and the other an earlier batch of the
same list. A read that does not reach the window's end, two such transactions, or no answer leave
the doubt as it was. Every clear names the record it read or wrote, and a record noted after that
read stays: a slow search never ends the doubt of a batch sent while it waited, and Start over clears
only the record on screen. A search whose record was already taken by another search still answers
found; only another record standing keeps it in doubt.

A record whose write landed and then failed its sync is cleared before the error goes on, since nothing
was sent. A refusal clears the record only when it proves nothing went out: anything thrown before the
SDK was reached, or an `SdkError.InvalidInput` whose words are exactly one of `to_token_recipients`'s
two sentences ("Invalid spark address", or one starting "A batch cannot send sats yet, so address ").
Other `InvalidInput`s reach the binding from the wallet library and from a storage `NotFound` while the
sent payments are saved, the second after the transaction left (`error.rs`, `From<StorageError>` and
`From<SparkWalletError>` at SDK 0.29.0), so they leave the batch in doubt like every other error.

The record of a wallet is read with the connected wallet's id, so a decoy session sees and pays from
its own wallet alone, and removing a wallet forgets its record.

## Known residue

- Any batch of the same amounts in the same order, paid in the 10 minutes before a doubtful one that
  never went out, is taken for it, whatever its addresses, not only an identical one.
- A line paying the wallet's own address keeps the batch in doubt, since that payment is not a send.
- A clear that fails after a proven refusal, or after a record write that landed and then failed,
  shows a doubt that is not one.
- The street spend of a batch is `Number(total)`, as for every token send.

## Files

- `src/wallet/batch.ts`: the parse, the line and list checks, the match of the prepare, the Pay gate.
- `src/wallet/batchInDoubt.ts`: the record of a batch in doubt, its only writer.
- `src/wallet/spark.ts`: `sparkPrepareSendBatch`, `sparkStreetCheckBatch`, `sparkTokenBalance`,
  `sparkSendBatch`, `sparkFindBatch`, `sparkDiscardBatch`.
- `src/screens/BatchScreen.tsx`: the list, the review, the pay and the doubt.
- Tests: `__tests__/batch.test.ts`, `__tests__/batchInDoubt.test.ts`, `__tests__/sparkBatch.test.ts` and
  `__tests__/batchScreen.test.tsx`, which drives the real screen.
