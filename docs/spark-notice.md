# The notice for Spark payments

A notice when bitcoin or a known token arrives over Spark while the app is closed. No provider event
reports a Spark transfer or a token payment (Breez's webhooks cover Lightning, on-chain sends and
deposits only), so the wallet has to let someone watch it. With the person's consent it names a
Voltz reader key at the Spark operators, which can read the wallet and nothing else, and a watcher
that holds that key tells the gateway, which sends the push. Off by default, per wallet, and only in
builds that carry the reader.

## The reader

- **One key, from the build.** `SPARK_READER_PUBKEY` in `.env`, read only by `src/config.ts`
  (`getSparkReaderPubkey`), a compressed secp256k1 public key. Empty or malformed leaves the feature
  out: no row, no card, no read, no registration. The key is never taken from a server's answer, so a
  gateway that lies cannot name a reader of its own. Keys Voltz used before go in
  `RETIRED_SPARK_READERS`, which is empty; a wallet that names one is moved to the current key on
  its next connect.
- **In a release.** The key must equal the gateway's and the watcher's, or every turn-on answers
  409 `reader`. An Android release takes it from the variable `SPARK_READER_PUBKEY` of the `release`
  environment, a variable rather than a secret since the key is public and has to be read back to be
  compared. `release-android.yml` appends it to the `.env` it writes from `RELEASE_DOTENV`, and fails
  before the build when the variable is unset or not a compressed public key in lower-case hex, or when
  `RELEASE_DOTENV` names the key itself, so the key has one source. An iPhone release is built from a
  `.env` holding the line, and its archive step refuses one that lacks it, holds it twice or out of
  shape, and an archived bundle that does not carry it. The reproducible build takes the key back out of
  the published APK ([reproducible-build](reproducible-build.md)).
- **One write.** `sparkSetVoltzReader` in `spark.ts` is the only call that passes a defined
  `sparkMasterIdentityPublicKey`. It reads first and writes only over no reader or a retired Voltz
  key, and removes only a Voltz key. A reader someone else named before the read is never replaced or
  taken away (`ReaderTaken`), and the row says so. The read and the write are two calls, since the SDK
  offers no compare-and-set, so one named elsewhere in the moment between them is replaced or removed,
  and no read after it can tell.
- **Reads are capped.** The settings read gives up after 10 s and answers unread (`ReaderUnread`),
  never "no reader". A write with no answer in 15 s says `noAnswer`, since it can still land, and the
  caller reads again before saying anything.
- **An exit holds it.** While an exit's plan is alive, or unreadable, the reader is neither named nor
  removed (`ReaderHeldByExit`), as every other request the wallet signs (trap 25). For an exit under
  way the row says so: a turn-on it refused reads that the notice can be turned on once the exit ends,
  and a turn-off reads that it finishes then, not on the next open. A plan that could not be read may
  be no exit, so the row then says off or turning off as usual.

## The gateway

`src/wallet/sparkWatch.ts` is the one client of both routes. Each request is signed by the wallet's
identity key under its own namespace (trap 37), with the statement's fields joined by newlines and
the timestamp last.

- `POST /api/spark/watch` with `{pubkey, reader, platform, token, locale, titles, bodies, signature,
  timestamp}`. 200 `{watching: true}`; 400 for a field out of shape, 401 for a signature, 409
  `deleted`, `reader` or `device`. A 409 `deleted` notes the deletion as every other route does.
- `POST /api/spark/watch/forget` with `{pubkey, signature, timestamp}`. 200 `{forgotten: true}`.

```
voltz-spark-watch:v1\nwatch\n{domain}\n{pubkey}\n{reader}\n{platform}\n{token}\n{locale}\n{titles}\n{bodies}\n{timestamp}
voltz-spark-watch:v1\nforget\n{domain}\n{pubkey}\n{timestamp}
```

- **Wording.** Three parts, packed with U+001F as the Lightning notices are, in the order the gateway
  reads them: `sparkReceived` (bitcoin whose amount the watcher proved), `sparkReceivedPlain` (bitcoin
  whose amount it could not prove) and `tokenReceived`. The first and last bodies carry `{amount}`, only
  the token part carries `{token}`, the second carries no marker at all, and titles never carry an
  amount. So every arrival finds a wording on every phone, and the gateway refuses with 400 a part that
  breaks these rules. While a decoy PIN exists the plain twins go in all three parts, with no marker
  anywhere, since a lock screen is read by whoever holds the phone. A translation that breaks a rule,
  or carries a marker other than these two, falls back to English for that part.
- **When.** Registration rides on `ensurePushRegistered`, after the device registration, so a new
  token, a locale change and a decoy PIN reach the gateway the way the Lightning notices do. On a phone
  with no decoy PIN the device registration is a v6, which carries the same three parts for the whole
  phone, so the gateway words every watched wallet's arrival there with the phone's latest set and
  reads this route's `titles` and `bodies` only for a phone that notifies one wallet. A decoy PIN
  turned on or moved registers the open wallet's watch with the plain twins inside its save, right after
  the save's device v5 and before the PIN is written (`docs/decoy-pin.md`). It runs
  only for a wallet whose read shows the Voltz reader. A wallet naming none or another reader is never
  registered. It is sent on every call, never skipped as unchanged: the gateway drops this phone's row
  on paths the app never hears of (a turn-off on another phone, the watcher's withdrawal, the cascade
  when this phone's push row goes, a data erase), and only a new registration brings it back. A
  refresh keeps the row's opt-in time.

## Turning it off

The reader is the wallet's setting at the operators, so off is not a local flag.

1. A Keychain marker for the wallet's key is written first. While it lives nothing registers.
2. The forget is signed at once and queued in the Keychain. It is sent now, on each start and each
   return to the foreground, and leaves the queue only on a 200.
3. The reader is unset, and read again. Only a read that shows no Voltz reader clears the marker and
   says off. Anything else says turning off, and each connect finishes it.

A data deletion runs the same steps before its request leaves the device, so Voltz stops reading a
wallet whose data it erases.

## Screens

- **Notifications** shows a row for the connected wallet, named as the session lists it (trap 30). It
  says what the operators answered: on, off, turning off (until the next open, or until an exit ends),
  another reader, unread, or a turn-on an exit refused. A read or a change in flight shows skeletons.
  Turning on opens a sheet that says the reader sees the wallet, can only look, does not end with the
  app, holds on every phone, and that with several wallets on the phone only the open one gets the
  notice; only its button turns it on. From off the switch always opens the
  sheet, whatever the system says, and its button names the reader only while the system shows this
  app's notifications. When they are off and the system would still show its dialog (`pushPromptDue`),
  the button asks through it and turns the notice on only on a yes. When the system will not ask, or
  the person refused, nothing is named and the row says notifications are off on this phone and are
  turned on in the system settings, which the row above opens; that wording stays until a return to
  the app finds them allowed. Turning off never waits on notifications. This follows Apple's guidance
  to ask while the person uses the feature that needs it
  (https://developer.apple.com/design/human-interface-guidelines/privacy#Requesting-permission), and
  that after the answer only the system settings change it
  (https://developer.apple.com/design/human-interface-guidelines/managing-notifications).
- **Receive** shows a card on its Spark option once per wallet, only when the system shows this app's
  notifications and the wallet's notice is off, so it never sits beside the notifications card. The
  record of wallets shown is `spark-notice-card.json` in the app's documents. A turn-on that lands,
  or any turn-off, from the row under Notifications enters the wallet there too, since the person
  already knows the notice; a turn-on that did not land leaves the card due.
- **Several wallets on one phone.** Every wallet whose notice is on gets it, as with the Lightning
  notices, once it has opened on the phone in the install's current epoch
  (`docs/push-notifications.md`, Every wallet), whichever wallet is open. Beside a decoy PIN the phone
  notifies only the wallet that registered last, its open one, and the sheet says so in a last fact,
  shown in the full session while a decoy PIN exists or cannot be read, and never in the decoy session,
  which has to look like a phone with one wallet and no decoy.

## Invariants

- I1. No key that can spend reaches the project. The Set call and the registration carry only the
  build's public key. `__tests__/sparkReader.test.ts`, `__tests__/sparkWatch.test.ts`.
- I3. Off ends the watching, and the row never says off before a read shows it.
  `__tests__/sparkWatch.test.ts`, `__tests__/sparkNoticeRow.test.tsx`.
- I8. Another reader is never overwritten or removed. `__tests__/sparkReader.test.ts`.
- I10. A data deletion removes the Voltz reader first. `__tests__/deletion.test.ts`,
  `__tests__/sparkWatch.test.ts`.
- I11. Every removal of the row is followed by a new registration on the next call.
  `__tests__/sparkWatchPaths.test.ts`.
- I13. The three parts keep the gateway's rules in every locale, and a decoy set carries no marker. A
  v6 device registration carries the full set the watch sends, and a v5 beside a decoy PIN carries
  none. `__tests__/sparkWatch.test.ts`, `__tests__/pushToken.test.ts`.
- I14. The reader is never named while the phone's notifications are not allowed at the turn-on.
  `__tests__/sparkNoticeRow.test.tsx`.
- I15. A phone never asked turns the notice on from Notifications through the system's dialog.
  `__tests__/sparkNoticeRow.test.tsx`.
- I16. A turn-on the system's notifications stop says so until a return to the app finds them
  allowed. `__tests__/sparkNoticeRow.test.tsx`.
- I17. A turn-on that lands and any turn-off from the row mark Receive's card shown for that wallet.
  `__tests__/sparkNoticeRow.test.tsx`.
