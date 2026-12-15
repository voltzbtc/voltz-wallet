# Authorized charges

A person can let another Spark address charge them in USDB, up to a total and a limit per charge, until
a date. The wallet is both sides of it, and the drawer's Authorized charges screen has a tab for what the
person authorized (the payer side) and one for what others authorized them to charge (the charger
side). The calls are the SDK's token allowances (`createTokenAllowance`, `revokeTokenAllowance`,
`listTokenAllowances`, `preparePullPayment`, `pullPayment`), and `spark.ts` is the only module that
calls them. Everything here sits behind `ALLOWANCES_LIVE` in `src/wallet/allowance.ts`, which ships off.

## The second account

An authorization is paid from a balance for charges, which is not the wallet's main balance. It lives in
a second SDK instance built from the same words and passphrase with `withAccountNumber(2)`, in its own
folder (`Documents/spark-allowance`, kept out of backups like the main one and erased with it). The
instance is opened on demand, by the screen that needs it, and is closed on leaving that screen, on
lock, on a change of PIN session or wallet, on `disconnectSpark` and on erase. Boot never opens it, and
it never opens before the main account's first sync.

- **Its identity is proved on the device.** `withAccountNumber` answers nothing, so nothing in its reply
  says which account opened. `allowanceIdentity.ts` derives both public keys (`m/8797555'/1'/0'` and
  `m/8797555'/2'/0'`) from the same words, and an instance counts as account 2 only when `getInfo` answers
  the second key and the keys differ. Any other answer closes it, and create, Add and Move back refuse
  with `AllowanceIdentityMismatch`.
- **It is public.** The operators charge a public payer only, so account 2 runs with Spark private mode
  off. Each opening that prepares a create or an Add reads `getUserSettings` and writes `false` only if it
  finds `true`, after the identity proof, and a read or write that fails refuses the action as not ready.
  This is the one writer of `sparkPrivateModeEnabled: false`; the main account keeps calling
  `keepPrivate`, which writes only `true`. An opening that only reads writes no setting.
- **It mints nothing.** Its config has no `lnurlDomain`, no stable balance and no Spark route hint in
  invoices, and it asks for no invoice, Bitcoin address or lightning address, only its own Spark address.
- **One at a time.** Openings queue behind one another, and every call checks that the open instance is
  the active wallet's and that the main connection signs for the same wallet.

Every function that touches the main connection for this feature starts with `requireConnected(walletId)`.
Switching wallets does not reconnect the SDK (trap 17), so a call for a wallet that is not the connected one
refuses with `WalletNotConnected` before it reaches the SDK, and the screen waits for the connection.

## The payer side

- **Authorize.** The form takes a plain Spark address (an invoice, the wallet's own two addresses and
  Voltz's are refused), a total, a limit per charge that may equal the total, a validity of 30 days, 90
  days or a year, and an optional name that stays on the device. Amounts parse to base units with
  `toBaseUnitsExact`, never a float. There is no recipient list and no period. The review says that
  charges have no interval, that the person authorized can use the whole total at any time, and that the
  total can go in one charge when the two limits are equal.
- **Creating.** `sparkCreateAllowance` refuses under a live emergency exit or an unreadable plan, then
  opens account 2 to read and refuses the wallet's own addresses, then opens it again with its public
  check, and only after that passes street protection with the total as the spend and calls the SDK.
  So account 2 is already public when the street gate stops a create. A create with no answer is never
  repeated, since the screen reads the list again and finds the authorization by its fields, or says it
  could not confirm.
- **Adding to the balance for charges.** The review offers to add the gap between the total and the
  balance, and the balance card has Add and Move to wallet. Both are token sends between the wallet's two
  accounts. Neither takes a destination, and each reads the other account's address inside `spark.ts` and
  pays it only when it carries the key derived for that account. A token send has no idempotency key, so
  one whose outcome is unknown is never sent again; the screen reads both balances instead. When a synced
  read of the main account holds no USDB, the review says so and offers Convert, which only opens Convert
  and reads the main account again on the way back; Authorize still creates the authorization. Some
  dollars short of the gap are not none, so they hide the offer and claim nothing. The done line says the
  payee can charge now only when the balance for charges, as read when Authorize was tapped, held the
  total, or the add completed; otherwise it says each charge waits for that balance
  (`doneBodyKey`, `__tests__/allowanceReview.test.tsx`).
- **Cancelling.** `sparkRevokeAllowance` calls `revokeTokenAllowance` with no exit or street gate, since
  it only lowers what someone can take. The screen says Cancelled only after a list read that started
  after the call resolved says Revoked, says it failed when the call rejected, and says the network has
  not confirmed it otherwise. A charge already under way can still finish, and the copy says so.
- **What it reads.** The list, the balance card, the activity of account 2 and the removal warning read
  account 2 without writing a setting. A read for a wallet that stopped being the connected one is
  discarded, not shown.

## The charger side

The wallet charges allowances granted to its main address, on the main connection, into its own main
account. A charge brings money in, so street protection does not see it, but a wallet whose exit is
alive waits like any receive (`receiverFreeOfExit`).

- **Prepare.** `sparkPrepareCharge` refuses while the pair (who pays, token) has a record or the record
  file cannot be read, then calls `preparePullPayment` with one receiver and no address, so it lands in
  the wallet. The wall clock is read just before the call and the boot clock just after it.
- **The record comes first.** `sparkCharge` writes the whole prepared answer to `pullInDoubt.ts`, one
  record per pair, before `pullPayment`. A write that fails sends nothing. The call is made on the stored
  record, so every resume sends the same bytes, which the operator never charges twice.
- **Outcomes.** `Completed` is Received. `PreparedPullStale` proves the operator never took the
  charge, and on a resume it is the only answer that says Not charged. On the first call a refusal that
  nothing later changes (not enabled, not found, revoked, expired, recipient not allowed, over the per
  charge limit) ends it with its reason. Every other answer, a retried call's refusals included, leaves
  the record and the screen on Checking, since the operator can still land the charge.
- **The deadline.** A record may be given up on at its `expiryTime` plus 600 seconds (the SDK's rule for
  preparing again) plus 120 seconds for the phone's clock. It has passed only when the wall clock is past
  it and, in the boot that prepared it, the boot clock has moved on as far, so setting the clock forward
  does not shorten the wait. After the deadline, a call that the operator answered without an end makes
  the state final ("Couldn't confirm", with See History and Start over); a call with no answer stays on
  Checking.
- **Checking.** It means the charge was sent and is not confirmed. The app calls again on each sync of the
  connected wallet, when the charge screen gains focus, when the received list gains focus, and when a
  charge finds another call holding the wallet's turn and the screen checks the pair afresh, one call at a
  time per wallet. Nothing offers to prepare the same pair again meanwhile.
- **Start over.** It opens a confirmation that says the charge may have arrived and that History is where
  to check, and it clears the record only after the deadline, so the pair can be charged again. A record
  that cannot be parsed can be set aside at any time; one the platform refused to read never is. When it
  does not go through, the record and the pair stay as they were and the place it was asked from says so,
  until it is asked again, a charge is made there or the screen is next opened.

## What the device keeps

- `pullInDoubt.ts`, one file per wallet, the charges in doubt by pair, its only writer.
- `allowanceLegs.ts`, one file per wallet, the payment ids and hashes of the Adds of the last 48 hours.
- `allowanceStore.ts`, one file per wallet, the names, the last amount seen used per authorization, the last
  lists read, the intro marker and the time of account 2's first sync here. Its existence says the screen
  was opened for the wallet on this device. Losing it costs a name and the removal warning, never money.
- The folder of account 2's SDK storage.

Removing a wallet clears its three files, erase clears the folder, and the other wallets keep theirs.

## Beside the rest of the app

- **Home never reads account 2.** The figure and its label are the main account's, under the rule of trap
  21, so an Add lowers it and a Move back raises it, and no state of account 2 changes either.
- **Nothing here blocks the wallet.** The refusals this feature adds sit only in its own actions (create,
  Add, Move back, prepare, charge and resume) and never in sending, receiving, converting, batch,
  boot or a switch of wallet. An account 2 that does not open leaves its card on Not read yet.
- **The decoy session.** Every call reads the session's active wallet, so in the decoy session the lists
  and account 2 are the decoy wallet's and nothing of the real one opens. No module here joins the closed
  list of `loadAllWallets` importers.
- **Removing a wallet.** With the feature on and a record in `allowanceStore.ts` (or one that cannot be
  read), a warning comes before the usual confirmation. It reads active authorizations and the balance
  for charges of the connected wallet within the sync wait, says "couldn't check" for any other wallet or a
  read that fails, and offers Remove anyway or See authorizations. Removing cancels nothing and moves
  nothing, and the balance stays with the recovery words.
- **The switch.** With `ALLOWANCES_LIVE` off the drawer has no entry and the route is not mounted, no
  allowance method is called, account 2 is never opened, the charge resume does nothing and removal asks
  its usual question. Only the suite can force it.
- **The gateway and treasury** call none of the allowance methods, and Voltz is never anyone's spender.
  `test/noAllowanceCalls.test.ts` in voltz-gateway holds both services to that.

## What never happens

Each rule has the test that holds it, in `__tests__/`.

- The main account is never made public, and account 2 is never used without its derived identity,
  held by `allowancePrivateSource.test.ts`, `allowanceIdentity.test.ts`, `allowanceAccount.test.ts`.
- Create and Add never run on account 2 whose public mode was not checked in this opening, held by
  `sparkAllowance.test.ts`.
- Account 2 never mints an address or asks for an invoice, held by `allowanceAccount.test.ts`.
- Only `spark.ts` calls an allowance method, and Voltz and the wallet's own addresses are refused as
  spender, held by `allowanceSource.test.ts`, `allowance.test.ts`.
- Add and Move back pay no address but the other account's, held by `sparkAllowance.test.ts`.
- A function of the main connection never runs on another wallet's connection, held by `sparkAllowanceLegs.test.ts`,
  `allowanceLegsSource.test.ts`.
- A limit is never a float, held by `allowance.test.ts`, `allowanceSource.test.ts`.
- Create and Add never go out under a live or unreadable exit, and cancelling still reaches the SDK, held by
  `sparkAllowanceExit.test.ts`.
- A create above the street limit never goes without an approval made for it, held by `sparkAllowanceStreet.test.ts`,
  `streetGateSource.test.ts`.
- An Add never leaves the 24 hour sum unless its id is in the file, and a lost file makes it count, held by
  `sparkAllowanceStreet.test.ts`.
- Cancelled is never shown before a later read says Revoked, and a failed revoke is never shown as done, held by
  `allowance.test.ts`, `allowanceCancel.test.tsx`.
- A screen never promises a period, and a review always says charges have no interval, held by
  `allowanceCopy.test.ts`, `allowanceReview.test.tsx`. The detail repeats that line only while a list read
  says the authorization is active, never on a view no read answered, during a cancel or after it, held by
  `allowance.test.ts`, `allowanceCancel.test.tsx`.
- A clock the network refuses is never a generic error, held by `allowance.test.ts`.
- A charge is never sent without its record on disk, never twice at once, and its pair is never prepared
  again while the record stands, held by `sparkPull.test.ts`, `allowanceChargeScreen.test.tsx`.
- A resumed charge never says Not charged without `PreparedPullStale`, a retried call never ends it on a refusal, and
  Start over never clears a record before its deadline, held by `allowance.test.ts`, `pullDeadline.test.ts`,
  `sparkPull.test.ts`, `allowanceCopy.test.ts`.
- The charger's words never say the payer has no money, since a private payer who holds the balance is
  refused with the same reason, held by `allowance.test.ts`, `allowanceCopy.test.ts`.
- Home never reads account 2 and nothing here blocks Send, Receive or the wallet, held by `allowanceHomeSource.test.ts`,
  `allowanceHome.test.tsx`, `allowanceSource.test.ts`.
- Nothing of another wallet opens in the decoy session, held by `allowanceDecoy.test.tsx`.
- Removing a wallet with this feature opened for it never skips the warning, held by `allowanceRemoval.test.ts`.
- With the switch off nothing appears and nothing is called, held by `allowanceSwitch.test.tsx`.

## Known residue

- Erasing everything (Forgot PIN) and removing a wallet revoke nothing. Restoring the words returns control
  of the authorizations and of the balance for charges.
- An authorization made on another device for a wallet that never opened this screen here gets no warning on
  removal. A wallet other than the connected one is shown as not checked.
- A person authorized can charge up to the total at any time, in any number of charges, so a limit is a
  ceiling and not a schedule. Cancelling does not recall a charge already under way.
- An Add made on another device, or whose record failed to write, counts toward the street limit, which
  can ask for the biometric sooner than needed and never later.
- An answer from the operator that the SDK does not classify arrives as `SparkError` and keeps the pair on
  Checking for as long as it repeats. Nothing is lost, and only that pair waits.
- On a binary that cannot read the boot clock, the wall clock alone decides the deadline, so a clock set
  forward can end the wait early, and Start over then lets a second charge go while the first may still land,
  within the payer's grant. The same holds after a restart of the phone, since the boot clock proves
  nothing across boots and only the wall clock decides (`pullDeadlinePassed`).
- The stamps a record keeps are never shorter than the real wait only while the wall clock does not step
  back during the prepare call. A step back there makes the boot-clock wait shorter than the SDK's window.
- `sparkStartChargeOver` checks only the deadline. The rule that Start over appears only after an answered
  call lives in the screen, which no caller bypasses today.
- The used amount of an authorization also counts charges that started and did not finish, so it can read
  higher than what left. The activity of account 2 does not say who charged.
- Removing a wallet forgets its record of a charge in doubt, as it forgets a batch in doubt. A record that
  was set aside as unreadable (`<file>.unreadable`) is kept, since removal deletes the file and its
  temporary copy by id and nothing else.
- Bitcoin or a token other than USDB that reaches account 2's address stays there. The wallet moves only
  USDB between its two accounts and has no screen for the rest, which the recovery words reach.
- The lists read at most 1000 allowances per role, the revoked, spent and expired included. A longer list
  reads as incomplete, so the payer's list shows as not read and the received list is never shown as current.

## Files

- `src/wallet/allowance.ts`, the switch, the form, the states and the words for each outcome, free of the SDK.
- `src/wallet/allowanceFormat.ts`, `allowanceRead.ts`, `allowanceIdentity.ts`, `allowanceLegs.ts`,
  `allowanceRemoval.ts`, `allowanceStore.ts`, `pullInDoubt.ts`, `chargeResume.ts`.
- `src/wallet/spark.ts`, account 2's opening and every allowance call.
- `src/screens/Allowance*Screen.tsx`, `AllowancesScreen.tsx` and `src/components/Allowance*.tsx`.
