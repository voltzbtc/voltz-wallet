# The on-chain address

The wallet hands out a new on-chain address after each use. The SDK keeps one active address per wallet
and archives it when a new one is asked for (`ReceivePaymentMethod.BitcoinAddress({ newAddress: true })`).
An archived address keeps receiving, and the SDK claims what arrives there as on any other.
`src/wallet/onchainAddresses.ts` holds the record and the decision, and `sparkReceive('onchain')` in
`src/wallet/spark.ts` makes the calls.

## When a new one is made

- When the wallet holds a deposit that was not known at the last hand-out. The SDK does not say which
  address a deposit paid, so any new deposit counts, a late one to an old address included. A wallet with
  no record and any deposit counts as used, once.
- Deposits are compared by their output (`txid:vout`), never by time. They come from
  `listUnclaimedDeposits`, from the whole history in one read, and from the events the connection heard,
  since an automatic claim takes a deposit off the first before its payment is in the second.
- A deposit in sight counts at once, synced or not, since a sync brings deposits and takes none away. Only
  finding none waits for the sync.
- Anything uncertain hands out the active address and makes none: no deposit in sight and no sync within
  3 s or one that failed, a list or a record that could not be read, a record that could not be written. The
  request itself never fails for it, and its answer says the address may have been used (`mayBeUsed`).
- The deposits and the address they retired are on disk before the new address is asked for. One that
  could not be made is owed to the next request, and a record that cannot be written makes none, so no
  failure turns into an address per request.
- Requests that overlap share one answer, unless a deposit was heard between them. The later one then waits
  for the earlier and asks for itself. The exit's hold is asked again after the wait.

The address shown is always the SDK's answer to that request. The record is never a source for one.

## The record

- One file per wallet, `Documents/onchain-addresses/<encodeURIComponent(walletId)>.json`, with the known
  deposits, the address retired last and every address this device handed out. The folder is out of iCloud
  and computer backups, and nothing in it is sent or logged.
- It goes with the wallet, its temporary copy and any set aside included. A hand-out begun before the
  removal writes nothing after it.
- The list is for the exit's destination, which refuses every address on it (`docs/emergency-exit.md`).
  The address a purchase gives Moonpay joins it, read from the link, and so does the one that purchase
  archives.
- The list knows this device only. An address another device showed, or one archived before the list
  existed, is not on it.

## On the screen

A code on screen is never swapped. Receive keeps the codes it drew under `depositMark()`, which moves
with each deposit heard of or found, so a later request never gets a code from before one. A code whose
address may have been used is not kept, since the sync can confirm the deposit without naming a new one.
