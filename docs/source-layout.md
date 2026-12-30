# Source layout

What each module holds. A new module in `src/wallet` gets its line here.

```
App.tsx                 boot, PIN gate, RTL direction check
src/
  config.ts             the only module that reads '@env'
  theme.ts              design tokens (space, radius, colors, font, touch, motion)
  i18n/                 i18next setup, languages.ts (picker list, isRTL), pluralRules.ts, locales/ with 24 locales,
                        letters.ts (text in letters, each with its marks),
                        reviewers.ts (the translation reviewers who agreed to be named on the picker)
  wallet/               logic kept out of components and tested directly (dollarMode.tsx is its one React module)
    spark.ts passkey.ts the only modules that import the Breez SDK, passkey.ts alone for its passkey provider
    seed.ts             BIP39 generation, validation and Keychain storage
    secureRandom.ts     the one source of random bytes, which refuses a draw that touched Math.random
    wallet.ts           wallet lifecycle over walletRegistry.ts (add, switch, remove)
    amount.ts fiat.ts   amount parsing, fiat conversion and formatting for any currency code
    tokens.ts assets.ts known Spark tokens, the Home asset list and its order
    history.ts payment.ts   history model, grouping, date and time formatting
    paymentNotice.ts    what an in-app payment notice says: the record's rail, the asset, the amount
    receipt.ts          what a payment's receipt may state, from the record alone, and a charge's, from the charge
                        and the record that paid it, and how its lines fit
    receiptLink.ts      the link of a receipt's QR and text to the site's page that checks a Lightning proof, written
                        and read back, pure
    receiptCheck.ts     what the app may say of a receipt someone hands over: the receipt in a scanned code or a text,
                        and the verdict from what the wallet and the operators hold for its hash, pure
    receiptOut.ts       how a receipt leaves the app beyond its image, the receipt bridge's one reader, for the PDF,
                        the print, the printer the counter prints on without the phone's print screen and
                        the lock state that shuts the phone's own screens there
    convertOutcome.ts   whether a Convert that threw was refused before its deposit, or may have left
    conversionNotes.ts      what the SDK quoted for a Convert, read only where it gives nothing else
    paymentNotes.ts     the note a person writes on a payment, one file per wallet, on the device only
    contactRecords.ts   a contact's Spark address, the favourites and the list's sort, one file per wallet, its only writer
    contactBook.ts      the contact list's search, name and recent orders, and the index letters per language
    favourites.ts       Send's favourites row: the tiles in the kept order, and the list a reorder or a removal writes
    onchainAddresses.ts the on-chain addresses handed out, one file per wallet, its only writer, and whether the next is new
    depositMinimum.ts   the smallest on-chain payment Receive advises, an estimate from the fee rate, pure
    historyCsv.ts       the history export as Koinly's Universal CSV, pure, from the rows the export read
    sparkInvoice.ts     whether a Spark invoice names an amount, read from the invoice's own bytes
    batch.ts            a token batch's list: the parse, each line's check, the match of the prepare, the Pay gate
    batchInDoubt.ts     the record of a batch whose outcome is unknown, one file per wallet, its only writer
    amountEntry.ts      the amount typed on the amount keypad, key by key, and how it reads, for the amount sheet and
                        charge mode
    merchant.ts merchantMode.ts   charge mode: what is typed and in which unit, with every change to it, the charge,
                        which receive pays it and what the counter is offered for its receipt, and the mode's one
                        file, its only writer, with the boot's rule for opening into it
    cardTap.ts          a Lightning card on a charge: which texts are a card, the one request that sends a card's
                        server the charge's invoice, and the rules by which a tap takes an answer
    allowance.ts        authorized charges: the switch, the form, the states and the words, free of the SDK
    allowanceFormat.ts  a USDB amount as the charges screens write it, and an authorization as a navigation param
    allowanceIdentity.ts  the keys of the wallet's accounts 1 and 2, derived from its words, the one proof of which opened
    allowanceLegs.ts    the Adds to the balance for charges, one file per wallet, `sparkAddToAllowance` its only writer
                        and `streetHistory` its only reader
    allowanceRead.ts    what a read of the charges screens does when the wallet is not connected or synced yet
    allowanceRemoval.ts whether a removal asks, and the warning it shows, from account 2 and the device's record
    allowanceStore.ts   what the device keeps for the charges screens, one file per wallet, its only writer and remover
    pullInDoubt.ts      the record of a charge whose outcome is unknown, one file per wallet, its only writer
    lnaddress.ts        lightning address rules (LUD-16)
    lnurlAuth.ts        a site's sign-in (LUD-04): the action's verb, the xn-- warning, and the device's read of a sign-in code
    bip353.ts           the DNSSEC bridge's one reader: a name's record over DNS-over-HTTPS, proved by native/dnssec
    addressCard.ts      the shared address card's code and PNG, and the Android image share's one reader
    qrText.ts           what a QR carries: a Lightning invoice or an LNURL in capitals, any other text as written
    price.ts            bitcoin price series for the asset screen
    errors.ts           raw SDK errors mapped to stable codes that screens translate
    store.ts storePurchase.ts   the store bridge's one reader, and a store purchase's talk with the gateway
    screenCapture.ts qrImage.ts the iOS capture bridge's one reader, and the still image QR reader's
    emergencyExit.ts    the switch of everything an emergency exit adds, off until it is measured
    chainRelay.ts       the one reader of the public chain hosts, which takes only hex, txids and addresses
    exitFeeKey.ts       the BIP84 key that pays an exit's fees, derived from words and passphrase, never kept
    exitQuote.ts        whether an exit's quote may go on, what arrives, what of a live exit the balance counts, and when a quote is too old
    exitPlan.ts         the one record of an exit, one file per wallet, the only writer of it
    exitPass.ts         prepare, build, and the pass that checks, writes, sends and writes again
    exitHold.ts         whether an exit holds Send and Receive, asked of the active and the connected wallet
    updateNotice.ts appVersion.ts   the signed update file's one reader, and the version it compares
    relock.ts           the native cover's, leave stamp's and boot clock's one reader, and the rule that asks the PIN again
    securityWait.ts     the mark that biometric unlock was on, and the security wait on the boot clock, their one writer
    wordsGuard.ts       the one reader of words for a screen: typed PIN, then the biometric or an open wait
    streetLimit.ts streetGuard.ts   street protection: the rules (the 24 h sum, a send's value, the wait on
                        the boot clock), and the setting, ledger and one-send approvals, their one writer
    streetSetting.ts    the street setting's read, apart from its writer so securityWait.ts can read it
    session.ts decoy.ts decoyRemoval.ts   the decoy PIN: the session the last unlock opened, held in memory,
                        the decoy settings behind the real PIN, and what a removal does to the decoy
    webhook.ts webhookSecret.ts paymentWebhook.ts   the provider's payment webhook: what it should be,
                        the secret kept in the Keychain per wallet, the removal marker kept per key
                        until the provider confirms, and the pass each connect runs
    deviceForget.ts     the one sender of the forgets the gateway is still owed
    pushTurn.ts         the registration turn: one registration at a time, each slow step bounded at
                        30 s, and the last signed second every signature goes past
    pushEpoch.ts        the install's epoch file and v6 mark, their one reader and writer
    pushRef.ts          the reference a notice names its wallet by, and the session's wallet it names;
                        reads secrets, never draws one
    pushPending.ts      the wallets the line under Notifications names, those not registered in the
                        install's epoch; reads the epoch without drawing one, writes nothing
    sparkWatch.ts       the Spark notice: the gateway's watch and forget, the turn-off marker and the
                        forget queue in the Keychain, and the Receive card's record; spark.ts names the reader
    ageSignal.ts        the stores' age signal, asked once per launch, kept in memory as a verdict
    storeReview.ts      the store's review card, asked once per wallet after an announced receive
    satsfactionWidget.ts onRamps.ts   the one statement the wallet signs for Satsfaction's purchase
                        page and its link, and the providers Buy lists in the phone's region order
    browserTab.ts       the Custom Tab bridge's one reader, for a partner's page on Android
    gifts.ts            Bitrefill's address, with nothing that attributes the visit, and the platform that offers it
  hooks/  navigation/  components/  screens/
    hooks/useWindowLayout.ts   the one reader of a side inset, and what turns a window into the widths
                        and side padding a screen, a sheet, a list and the menu are drawn at, and whether a
                        list and its detail stand side by side
    hooks/useSelectedItem.ts   the one holder of the payment an open detail shows, chosen by a row or found by a
                        link, and whether the list still holds it
    hooks/useReceiptCheck.ts   the one owner of a receipt's check: its runs, what each waits for, whose answer is
                        dropped, and which answers keep listening
    hooks/useFocusOnShow.ts   the keyboard for a sheet that opens on a field
    hooks/useScreenReader.ts   whether a screen reader is on, for a drawing that says less than its words
    hooks/usePinLayout.ts   how the PIN screen stands in the height it gets, and how tall its keys are
    hooks/useAmountLayout.ts   how the amount sheet stands in the window it gets, how tall its keys are, and what
                        it shares at large text
    hooks/useChargeLayout.ts   how charge mode stands in the window it gets, how large its code is there, and
                        what gives way first in the half that holds the amount
    hooks/useRefusalSize.ts   the size of a refusal in a place that may be too low for it, on the amount sheet and in
                        charge mode
  assets/               bundled flags, asset and network marks, logos
native/dnssec/          the Rust crate that proves a BIP-353 record on the device, behind a C interface and JNI
__tests__/              the suite
__mocks__/              native and ESM-only modules replaced under Jest
scripts/                typecheck.sh, audit-gate.mjs, check-secrets.mjs, design-metrics.mjs, design-pending.json, device-smoke.mjs
docs/                   engineering notes
```
