# Trust model

The wallet itself needs no server run by the project. Keys, balances, sending and receiving over a
Spark address, a Bitcoin address or a Lightning invoice all go through the Breez SDK Spark running
on the device. The Spark network and the SDK have a trust model of their own, documented upstream at
<https://sdk-doc-spark.breez.technology/>. This page states what the optional server side that
serves lightning addresses can and cannot do, and closes with the parts that sit outside it,
namely passkey wallets, the update notice, the emergency exit relay, payment notices, conversions, the
stable balance rewards, buying bitcoin, a shop's own code, the two ways to check a receipt, the transport to
the gateway and iOS backups. Each of those names at its start the release it applies from.

## When there is a server side at all

A server side run by the project exists only when a build sets `BREEZ_LNURL_DOMAIN` (read through
`getBreezLnurlDomain()` in `src/config.ts`) to a domain the project serves itself. Without the
variable, the SDK keeps the lightning address on its default LNURL server, `ensurePushRegistered`
(`src/wallet/pushToken.ts`) registers nothing, and `readDomainState` (`src/wallet/domainTier.ts`)
returns nothing.

With it, the configured domain carries two services.

- **The LNURL server.** The server a payer's wallet queries to pay `name@domain` (LUD-06, LUD-16).
  It creates invoices on the wallet's behalf while the wallet is offline. The SDK registers the
  wallet's name with it, so it is Breez's open source LNURL server or one compatible with it.
- **The gateway**, under `/api` on the same domain. It answers the app's requests about its own
  address, namely names, custom domains, device registration for push notifications, and pending
  charges. A payer's wallet never reaches it, so it is not in the payment path. With notifications
  on, it also receives the wallet's payment events from the Spark service provider (below), which it
  turns into notices for the wallet's devices.

## What the server side cannot do

- Spend a wallet's funds, or sign anything on its behalf.
- Read the mnemonic, the seed or any private key. The app never sends them.
- Freeze or seize a balance. Stopping an address stops payments to that address and nothing else;
  the funds and every other way of receiving keep working (see
  [custom-domain.md](custom-domain.md)).

Where the app has to prove to the gateway that a request comes from a given wallet, it signs a
statement with the wallet's identity key on the device and sends the identity public key, the
signature and a timestamp. Each statement carries its own versioned prefix and action word (for
example `voltz-push:v1` in `src/wallet/push.ts` and `voltz-domain:v1` in
`src/wallet/domainTier.ts`), so a signature made for one action cannot be replayed as another, nor
against the LNURL server's own `breez-lnurl:` routes.

## What the server side can do, if it is compromised or dishonest

The LNURL server answers payers with invoices, and the payer trusts that the invoice belongs to the
address it asked for. The README of Breez's LNURL server states that the wallet has to trust the
server not to return invoices that are not its own. Running the server moves that point of trust
from Breez to whoever runs it. A server under someone else's control can do the following.

- **Return another recipient's invoice** to a payer, diverting a payment in flight. This is pointed
  rather than systemic, since it reaches only payments made through the address while the diversion
  lasts, and it leaves a trace, since the payer paid and the wallet never received.
- **See preimages** of the invoices it serves. LUD-21 verification returns them by design, so they
  are protocol data, and the server must never log or cache them.
- **See metadata.** Which identity key holds which name or domain, the amount and time of payments
  made through an address, the comment a payer attaches, and the push token and notification wording
  a device registered. Each wallet registers itself on a phone with the phone's one push token, so the
  gateway can tell which wallets share a phone, and a phone with no decoy PIN also sends a random
  value of the app install, its epoch, which names nothing the token does not.
- **Read a wallet that turned the Spark notice on.** For as long as it stays on, the Voltz reader
  that wallet named sees its bitcoin balance and every payment in and out, with amount, time and the
  other side's Spark key. It cannot send, receive, claim or move anything. Token payments were
  already public. Deleting the app does not end it; only the wallet's words do, under Notifications
  or after restoring the wallet in Voltz ([spark-notice.md](spark-notice.md)).
- **See the wallet's payment events, with notifications on.** The device registers a webhook with
  the Spark service provider (Lightspark), which then posts four events to the gateway, signed with a
  secret drawn on the device: a Lightning receive on an invoice the wallet made (its status, preimage,
  invoice amount, received amount and, when another wallet made the invoice, the receiving identity
  key), a Lightning send that finished (status, BOLT11 invoice, fee,
  idempotency key, invoice amount and preimage), an on-chain send (status, fee, on-chain fee,
  destination address, transaction id, speed, expiry and total), and an on-chain deposit claimed
  (status, deposit and credited amounts, maximum fee, transaction id and output, network and
  deposit address), each with the provider's request id and times
  (<https://sdk-doc-spark.breez.technology/guide/webhooks.html>). The gateway keeps the registration
  id the provider posts to (random, at least 128 bits, not derived from any key), the secret, and for
  72 hours a digest of each delivery's wallet, type and request id that drops a repeat. It keeps no
  payload: no amount, invoice, preimage, address or transaction id. The provider holds the webhook's
  URL, which names no device and carries no push token. The gateway keeps one record per secret, each
  with an id of its own, so a registration with a new secret never writes over the record of another.

  A device's row at the gateway also keeps the timestamp its latest registration was signed with, read
  off the device's own clock, and a registration signed earlier changes nothing of the row, its wallet,
  wording, locale or timestamp. So a registration that stalled for a wallet the person has since left
  cannot point the device back at that wallet, and a late copy cannot bring back wording the device
  replaced; the late one still keeps its own record. Beside a decoy PIN that record pushes nothing
  while the device names another wallet. Without one the phone is notified for every wallet that
  registered on it in the install's current epoch, and the app starts a new epoch whenever it drops a
  wallet without its forget queued, so a wallet it no longer holds stops counting at its next
  registration. Only one install's clock is compared with itself, since a push token belongs to one
  install. When the clock is set back between two registrations that reach the gateway under 20
  minutes apart, by more than the time between them, the newer one is left out until the app registers
  again with a change. Of two that arrive 20 minutes or more apart the row always keeps the newer,
  since the gateway takes a signed time only within 10 minutes of its own clock.

  Before a data deletion request, when the wallet is removed from the device and when notifications
  are turned off (in the app or in the system settings, which the app reads on every start and every
  return to the foreground), the app drops the wallet's secret and asks the gateway to forget every
  registration made with it. The request carries the wallet's identity key and a proof: the
  HMAC-SHA256 of a fixed statement (`voltz-push-forget:v1`, the domain and the key) keyed with that
  secret. It proves only that the sender held the secret the registration was made with, and it names
  no device and no time. The provider holds that secret, since it signs each delivery with it, and the
  wallet's public key and the domain the webhook URL names, so it can compute the same proof and send
  a forget too. With it the provider can do what the app's own forget does, stop this device's notices
  of that wallet, and nothing more, since a forget only removes. For that key, the gateway deletes
  each record whose secret makes the proof, under every push token it was registered with, and the
  device row of each of those tokens, its wording with it, while that row still names the wallet and
  no record of the wallet under another secret is left on it; so of two secrets of one wallet on one
  device, whichever forget lands last takes the device row. A device that moved to another wallet, and
  a record made with another secret, stay as they are. On a phone notified for every wallet, the forget
  takes only that wallet off the phone, and the device row goes only when no other wallet is left on it. It answers 410 to any later delivery to a
  deleted webhook id, answers every well formed forget with the same bytes whether anything matched,
  as a token revocation is answered (RFC 7009, section 2.2), and logs nothing of it. The time it takes
  is not the same: a key with registrations costs a read of its rows and one HMAC per stored record
  that an unknown key does not, and a match costs the deletions too. The proof has no timestamp
  because it can only remove: once a forget names a
  secret, that secret is never registered again, so a replayed proof removes nothing that is not
  already removed or refused. The app keeps only the key and the proof, never the secret, sends them
  at once and again on every start, connect and return to the foreground until the gateway answers
  200, with no time limit, and never holds up the removal, the deletion or a payment for it. The app
  also takes the webhook off the provider through the SDK when that wallet is the connected one, and
  otherwise leaves a removal marker that a later connect of the same wallet settles.

  The gateway holds itself to that rule too, so the order in which a forget and a registration reach
  it does not matter. For every well formed forget, matched or not, it writes in the same transaction
  a mark made from the proof alone, with no key, no push token and no platform, and it takes a forget
  and a registration of the same wallet one at a time. A registration whose secret makes a marked
  proof writes nothing, no device row, wording or webhook, and is answered 410 `forgotten`. A forget
  and a registration made with one secret therefore end the same whichever arrives first, even when
  the registration was already in flight as the secret was retired, because the forget wins, as
  removal does in a remove-wins set. The app takes that answer without telling the person anything,
  never sends that secret again, retires it if it still holds it, and registers a fresh one on the
  next connect. The gateway keeps a mark for 7 days from its latest forget, far past the 10 minutes a
  registration's signed time may differ from the gateway's clock. A retired secret (32 random bytes)
  is never drawn again.

  For a wallet removed while another one is connected, or after Forgot PIN erases everything, the
  provider registration cannot be taken down from the device, so the provider may keep posting that
  wallet's events to the gateway; once the forget has reached it, the gateway answers 410, keeps
  nothing of them and logs nothing of them.

  Until the forget reaches the gateway, the gateway still holds those rows and can still notify this
  device of that wallet's payments. Sending it needs only the network, not the words, the PIN or a
  connection, so a removal or an erase made offline is completed by the first start or return to
  the foreground with a network, however long after.

  Forgot PIN removes every wallet as a removal does (`eraseAllWallets` in `wallet/wallet.ts`), so the
  erase leaves in the Keychain each erased wallet's removal marker, which holds its identity public
  key, the gateway's ids for its webhooks and the provider's webhook ids and URLs, and its queued
  forget, which holds the key and the proof. Nothing in the erase clears them. The marker loses a
  wallet's entry only when a connect of that key here removes the webhook or finds it gone, and a
  forget only when the gateway answers it with a 200 (`wallet/webhookSecret.ts`). On iOS, where the
  Keychain can keep an app's items after the app is deleted, they can outlive the app as well.
- **Stop serving** a name or a domain, so payments to that address fail until it is served again.
- **Send or withhold notifications** to a registered device.

None of this is custody. There is no key that can spend a wallet's funds and no balance held on
anyone's behalf. It is a capacity for a pointed, detectable diversion, and it is acceptable only
while it is declared openly and kept narrow.

## What keeps it narrow

An operator of the server side is expected to do six things.

- Run the upstream LNURL server unmodified, so its behaviour is the published one.
- Restrict access to the processes and data that answer payers.
- Keep preimages out of every log, those in the provider's payment events included, and the
  registration id out of the access log.
- Alert when an invoice served for an address does not belong to the wallet behind it.
- Charge, if at all, a fixed price for software, never a share of the payments (see
  [principles.md](principles.md)).
- Keep the Spark reader's key in its own deployment, apart from the HTTP gateway, store nothing it
  reads beyond what deduplicates a notice, and log no amount and no full key.

## Passkey wallets

Applies from release 1.0.1.

A passkey wallet derives its mnemonic on the device from the output of the passkey's PRF. The
passkey lives in the user's Apple or Google account, which may sync it, end to end encrypted
according to Apple and Google, a statement the project has no way to measure. The project never
receives the passkey, its PRF output, the mnemonic or a key. The passkey is bound to the project's
own domain, `usevoltz.app`, so that domain adds two points of trust.

- **Who may ask for the passkey.** Whoever controls the `.well-known` files of `usevoltz.app`
  decides which apps can ask for the passkey. An app listed there still needs the user to approve
  with biometrics inside it, and derives nothing on its own. This reach matches what publishing an
  app version that reads the Keychain already gives.
- **Reaching it on a new device.** Taking those files down cuts the passkey off on a new device, and
  the recovery words stay valid, so the wallet still opens from them. This is availability, not
  control of funds.

An operator is expected to keep the content of those files held by a test, and to be alerted when it
changes.

The SDK also publishes the wallet's fixed label as a public Nostr note, to Breez's relay and to
public relays, signed by a Nostr key derived from the passkey. The note carries no key that can
spend, and opening a wallet with the fixed label does not read it.

## Update notice

Applies from release 1.0.1.

The app reads one public file, `https://www.usevoltz.app/app-notice.json`, to learn whether a newer
version exists. The request is a plain GET with no body, no query and no header of the project's, so
it carries nothing about the wallet. Cloudflare serves the site, so it sees the IP address and the
time of each read.

The file is signed with an Ed25519 key whose public half ships inside the app. It carries version
numbers and no text and no link. The app turns them into one of two fixed banners, each with the
store's fixed link. A notice never blocks anything, so sending, seeing the recovery words and
restoring keep working at any level, and a read that fails, stays unanswered or has a bad signature
shows nothing.

- **Whoever holds the signing key** can show either banner, and nothing else.
- **Whoever controls the site without the key** can withhold the file or serve an older signed one,
  which hides a notice and shows nothing false.

## Emergency exit relay

Applies from release 1.0.1.

The emergency exit takes a wallet's funds to the Bitcoin network without the Spark operators, using
transactions signed on the device. A pair of those transactions has to reach the network together,
so the app sends it as a package to `mempool.space`, with `blockstream.info` as the fallback. The
transactions that follow a package go alone, through any ordinary endpoint. The project runs no
relay of its own, so this path depends on nothing the project operates.

Each of the two hosts learns the IP address, the time, the fee address the app looks up and the
signed transactions, which become public on entering the network. Neither receives a key, and
neither can change or spend anything, because the transactions arrive signed. A host can refuse or
delay, and the app then tries the other. If both refuse, the screen shows the pair of transactions
to copy and take to a node that accepts packages through `submitpackage`.

## Payment notices

Applies from release 1.0.1.

With notifications on, the gateway sends each notice as a Firebase Cloud Messaging message with a
notification block, and FCM reaches an iPhone through the Apple Push Notification service. The block
carries the title and body in the wording the device registered, with the amount in sats filled in
for a payment received at the lightning address, a Lightning payment received, sent or not
completed, and an on-chain payment received, and with the domain filled in for the reminders about a domain
of the wallet's own and the notice that it is serving. A wallet with the Spark notice on also gets a
notice for bitcoin and for USDB or DePix received over Spark, with the amount filled in, or in the
plain wording with no amount and no token name while the phone has a decoy PIN. Google, and Apple for an iPhone, therefore see
that text, the amount and the domain, the time, and the device's push token. A payment notice carries
only that title and body, and a notice about a domain also carries its host, for the app to route the
tap; none carries a key, an invoice, an address or a transaction id. On a phone notified for every
wallet each message also carries a reference to the wallet it is about, the first 16 hex characters of
an HMAC-SHA256 keyed with that wallet's notification secret on that phone over `voltz-push-ref:v1`,
which the app derives again to find the wallet. Google and Apple see an opaque value per wallet and
phone, which changes with the secret and names no key, so they can count the wallets of a phone that
receive payments.

While the app is away the system draws the notice itself and no app code runs, so what a locked
screen shows of it follows the system: on iOS the person's Show Previews setting, and on Android the
lock screen setting. An app cannot make its own channel private on the lock screen: Android resets
that field on every channel an app creates, so the text of a payment notice, amount included, shows
on a locked screen whenever the person's setting shows notice contents.

## Conversions

Applies from the first release built on Breez SDK 0.32.0. Read in the SDK's code at that tag
(`token_conversion/orchestra.rs` and `cross_chain/orchestra`), not captured on the wire.

A conversion between bitcoin and USDB, whether from Convert, from the dollar balance on its own or ahead
of a payment, is an order at Orchestra, a service run by Flashnet. The project runs nothing on this path
and receives nothing of it.

- **Who holds the money.** The device signs a Spark transfer to the provider's deposit address, and from
  then until the provider delivers or refunds, the value is the provider's to return. The wallet holds
  neither side in between, which the SDK waits out for up to 60 seconds and then follows in the
  background. The delivery and a refund are ordinary Spark transfers to the wallet, claimed with the
  wallet's own key. The refund is the provider's own act, with nothing for the wallet to sign. An order
  priced outside the slippage allowed is refunded rather than delivered short. If the provider neither
  delivers nor refunds, no key on the device brings the value back.
- **What Orchestra learns.** Each order carries an invoice of the wallet, which names its Spark identity,
  the asset and the amount, Breez's affiliate ids and a tag with the app's partner id. A deposit of
  bitcoin also carries the wallet's Spark address. The request carries the device's IP address and its
  time. Orchestra can thus tie every conversion of one wallet to its public identity key and to that
  address. An order can be looked up by its id on Orchestra's public explorer.
- **What a price asks.** The minimum is asked as Convert opens, with a sample amount, and the dollar
  switch asks the price of the whole balance as its sheet opens, both before anything is confirmed. Each
  price shown while an amount is typed is asked the same way. Those requests carry the assets, the amount
  and the affiliate ids, with no key and no address of the wallet, and reach the provider from the
  device's IP address.
- **What Breez learns.** The SDK asks Breez's server for Orchestra's address and access key on the first
  use in a session, with the app's API key and the device's IP address.

## Stable balance rewards

Applies from release 1.0.1.

Opening the stable balance screen reads the wallet's USDB rewards from Flashnet
(`src/wallet/rewards.ts`), with two GET requests and no body: `/v1/rewards/<key>` and
`/v1/rewards/<key>/payouts?limit=5` on `rewards.flashnet.xyz`, where `<key>` is the wallet's Spark
identity public key. Try again on the screen sends both again. Flashnet learns that key, the IP
address of the device and the time, so it can tie the key to that address. The requests carry
nothing that signs or spends, and the project receives nothing of them.

## Buying bitcoin

Applies from the first release built on Breez SDK 0.28.6.

Buy (`BuyScreen`) asks the SDK for a Moonpay link (`sparkBuyBitcoinUrl` in `src/wallet/spark.ts`) and
opens it in the system browser. It is a tab of the Android app only. The iOS build leaves it out, as
the App Store asked, so nothing below happens on an iPhone. The project runs nothing on this path and
receives nothing of it.
What the SDK sends was read in its code at the 0.28.6 tag (`common/src/buy/moonpay.rs`,
`common/src/breez_server.rs`, `core/src/sdk/buy.rs`), not captured on the wire.

- **Two address lookups.** The SDK sends a plain HTTPS GET to `wimi4.breez.technology` and another
  to `wimi6.breez.technology`, in parallel and each with a five second limit, and they answer the
  device's public IPv4 and IPv6 address. Breez learns those addresses and the time.
- **One signing call to Breez.** The SDK then calls `SignUrl` on Breez's server
  (`bs1.breez.technology`) with the app's Breez API key as a bearer `authorization` header, the
  Moonpay query (a Bitcoin deposit address of the wallet's, new for each purchase, the currency, the colour, the theme,
  the redirect address and, when an amount is given, which Buy does not do, the amount), the two IP
  addresses, and the wallet's Spark identity public key. A lookup that failed goes as an empty
  string. Breez can thus tie the wallet's identity key and deposit address to the device's
  addresses and to the app's key.
- **What the signed link carries.** The server's code is not in the SDK, so this part was measured on
  30/11/2026 on a link signed for a throwaway wallet: Breez adds `allowedIpAddress`, an opaque
  base64 value of 32 bytes that does not show the address in the clear, and `externalTransactionId`,
  three values separated by commas of which the middle one is the wallet's Spark identity public key
  in the clear. Moonpay, and anything that records the link (the browser's history included), can
  therefore link every purchase of one wallet to its public identity key. Moonpay's page accepted
  that link from the same public address it was signed for.
- **The browser.** The browser then sends the whole link to Moonpay with its own IP address, and what
  the person enters on Moonpay's page goes to Moonpay, which the app never sees.

No seed or private key is involved, and no card, bank or identity detail passes through the app or
Breez. The bitcoin bought arrives at the wallet's own deposit address.

From 0.28.6 the SDK also sends the API key as a bearer header on every call to Breez's server, the
fiat rates the app reads included (Breez commit `1a10a657`), so Breez can tie those calls to this
app's key as well as to the IP address they come from.

## Paying a BIP-353 name

Paying a name such as `₿ana@example.com`, or saving it as a contact, first asks Cloudflare's
DNS-over-HTTPS resolver (`cloudflare-dns.com`) for the record at `ana.user._bitcoin-payment.example.com`
and the DNSSEC chain above it. That traffic is encrypted to Cloudflare, which sees which name is being
paid, when, and from which IP address; the network the device is on sees only that it talks to
Cloudflare. The device proves the chain itself, from the root zone's keys, with the verifier the SDK
runs (`native/dnssec`), and takes nothing on the resolver's word, so the resolver can withhold a
record but not make the device pay one the name's owner did not sign. A record that is withheld or
fails its proof sends the payment down the path below, as if the name had none. A build without the
verifier asks no resolver.

When the record lists a Lightning invoice still valid, the payment goes to it and nothing else is
asked. Otherwise the SDK asks the name's own domain, with an HTTPS GET to
`https://example.com/.well-known/lnurlp/ana` that tells that server the device's IP address and the
name being asked about. When that answers nothing, the SDK looks up the record again itself and
proves it with DNSSEC, by DNS queries to 1.1.1.1 (Cloudflare) over plain TCP on port 53. That traffic
is not encrypted: Cloudflare, the network the device is on and anyone on the path between see which
name is being paid, and when, from the device's IP address. The domain's own DNS servers may see the
lookups too, through Cloudflare.

The record's Spark address is paid only when neither the invoice nor the lightning address pays. A
Spark transfer shows the receiver the paying wallet's Spark identity, the key its Spark address is
made from, and with it whatever Spark shows publicly for that key; the review says so before anything
is sent. The project runs nothing on this path and receives nothing of it. What the record lists is
public, and the address the app pays is what the review shows before anything is sent.

## A shop's own code

Applies from release 1.0.1. Read in the SDK's code at the 0.32.0 tag (`parse_external_input` in
`common/src/input/parser/mod.rs`) and measured on 30/12/2026 with a throwaway wallet and public test codes.

Some shops in South Africa show a code of their own at the till, which is no invoice and no address. The
wallet cannot read one itself, so the SDK asks `cryptoqr.net`, run by
[MoneyBadger](https://www.moneybadger.co.za/), which answers a Pick n Pay code with a Lightning charge for the
total. Its reader for the coffee chain answered nothing when this was measured. The project runs nothing on this
path and receives nothing of it.

- **When it is asked.** Only about text that the wallet does not read as an invoice, an address, an LNURL or a
  name, and that contains `za.co.electrum.picknpay` (Pick n Pay's tills), `wigroup.co` or `yoyogroup.co` (the
  bills of a coffee chain), whether it was scanned, pasted, typed or opened from a link. No other text is sent to
  this host. Builds that used the SDK's own list, before the app wrote these names itself, took any character for
  a dot of the first.
- **What it gets.** The whole text of the code, in the address of an HTTPS GET, with the device's IP address,
  the time and the SDK's User-Agent. A code scanned is asked about by Scan, by Send as it opens, and once more when
  the amount is confirmed, and then the same host is asked for the invoice of that amount. Nothing in these
  requests names the wallet, its keys, its addresses or its balance.
- **What it decides.** The total and the invoice. For a charge, which is what it answers a till code with, the
  review names `cryptoqr.net` as the payee, with the words of its invoice, the amount and the fee, and nothing is
  paid before the person confirms there.

## A Lightning card in charge mode

Not active in any released build yet.

A Lightning card is an NFC tag that carries a link to its own server, and that server, chosen by whoever
wrote the card, pays the invoice it is sent. A card touched to a charge makes the shop's phone call that
server twice, and the project runs nothing on the path.

- **What the server learns.** The first request, made by the SDK, carries the card's own link and nothing
  of the charge. The second, made by `src/wallet/cardTap.ts`, carries the charge's invoice, which names the
  amount, the payment hash, the description `Voltz`, the expiry and the route to the operators' node. Both
  show the phone's IP address, the time and the User-Agent of what sent them. A customer who pays by the
  code sees the same invoice. What is new is the phone's address and the time, on a server the customer's
  side picked.
- **What it never gets.** No key, no Spark address, no lightning address, no wallet name and no balance.
  The invoice carries no Spark address, as [merchant-mode.md](merchant-mode.md) explains, and the second
  request sends no cookies.
- **Which servers are called.** Only a link written for cards (`lnurlw`) is followed, over https, and never
  to an IP address, a local name or an onion name. The first answer has to come from the host in the card's
  link and the second request has to go to that same host, or no invoice is sent. The app judges the name
  and not the address it resolves to. The SDK follows a redirect on the first request and React Native on the
  second, neither with a way for the app to refuse one, so a server can still send either on to another host.
- **What its answer is worth.** Its OK means it took the invoice. Its ERROR does not prove that it will not
  pay, since a server can answer ERROR for a payment still in flight. Neither is shown as Paid, which
  comes only from the wallet's own receive of that invoice.

## The page that checks a receipt

Not active in any released build yet.

The QR on the receipt of a Lightning send or of a charge, and the link in its text, open a page of the site that
checks the preimage against the invoice ([receipt.md](receipt.md#the-page-that-checks-a-proof)). The app only
writes the link. Nothing is sent when a receipt is made.

- **What the site's host learns.** That an IP address and a browser asked for the page, in which language and
  when. The invoice and the preimage stand after the `#`, which a browser keeps to itself.
- **What whoever holds the receipt learns.** The invoice, with the amount, the payment hash, its description,
  when it was made and the node that signed it, and the preimage. The preimage moves no money, since the payment
  it belongs to is already settled. A charge's invoice names nothing of the shop's wallet
  ([receipt.md](receipt.md#why-a-charge-states-its-invoice)). A send's names whoever was paid, as far as their
  own invoice does.
- **What is out of both hands.** The link stays in the history of the browser that opened it, which some browsers
  sync, and an app used to scan the code can send what it reads to its maker.

## Checking a receipt in the app

Not active in any released build yet.

The app checks a receipt someone hands over against the wallet that is open
([receipt.md](receipt.md#checking-a-receipt-in-the-app)). It reads the receipt and the wallet's own payments on the
device.

- **What the Spark operators learn.** That this wallet asked about a payment hash, and when. They are asked over the
  wallet's own connection, and only when no completed payment in its record has that hash. For a receipt of another
  wallet, that ties this one to a payment it had no part in.
- **What stays on the device.** The proof, the invoice, its amount and its description, and what the check answers.
- **What Voltz learns.** Nothing. Neither the gateway nor the site is asked.

## Authorized charges

From the release that adds the Authorized charges screen (`docs/allowances.md`). Charges are paid from a
balance for charges, held by a second account of the same words on the device, and nothing about it
leaves the device but the SDK's own traffic.

- **That balance is public on the Spark network.** The operators charge a public payer only, so account 2
  runs with Spark private mode off, and anyone looking at the network can see its balance and its
  payments, and that the dollars added to it came from the wallet's main account. The main account keeps
  private mode on. The app says both on the first screen of the feature and on Add.
- **A person you authorize can charge up to the total, at any time, with no period.** Each charge is
  limited by the per-charge limit and the total, never by a date inside the validity, and cancelling does
  not recall a charge already under way. The grant ends at its expiry or when cancelled.
- **The server side is not in this path.** The gateway and the treasury call none of the allowance
  methods, which `test/noAllowanceCalls.test.ts` in voltz-gateway holds, and Voltz is never anyone's
  spender, since its address is refused on the form.
- **What stays on the device.** Names, the record of a charge in doubt and the moves between the two
  accounts are in files on the device, never sent.

## Spark private mode

Each connect turns Spark private mode on for a wallet where it is off, so the Spark operators do not
show the public the wallet's balance and payments. It is a setting the operators hold for the
wallet's key, written by a request the wallet signs on the device; no key leaves it. It hides bitcoin
only, and token balances stay public, as the next section says.

A wallet with the Spark notice on names the Voltz reader in the same setting, which lets that one
key read what private mode hides from everyone else. Private mode stays on.

## The Spark address

A wallet's Spark address never changes, and part of what is held under it is public. Receive shows no
notice about either on any option, so this is where both are written.

- **It is the wallet's identity, and it stays the same.** The address carries the wallet's identity
  public key (`identityPublicKey` in the SDK's `SparkAddressDetails`), which the SDK's types call a
  stable, non-secret, per-wallet value. No SDK call gives the same wallet another one. The one input
  that changes it is the account number in the derivation path (`m/8797555'/{account}'/...`), and a new
  number changes every key, so the result is another wallet with its own balance, not a new address for
  this one.
- **Private mode hides bitcoin, not tokens.** Measured on 01/12/2026 on SDK 0.29.0 with two test
  wallets, one of them as control. With private mode on, Sparkscan showed neither the bitcoin balance
  nor bitcoin transfers, while token balances (USDB, DePix) and their conversions stayed public. Anyone
  who has the address can therefore see those token balances and that history. Measured again on
  21/12/2026 on SDK 0.32.0 with one test wallet holding 12 634 sats and 1.51899 USDB: Sparkscan's
  address API gave a bitcoin balance of 0 and the full USDB balance, with 72 transactions counted.
- **Where Receive gives it out.** The Spark option shows the address, for bitcoin and for any token, and
  a Spark invoice made there with an amount carries the same identity key. The Bitcoin option's code
  carries it as `spark=`, so a payer whose wallet knows Spark pays over Spark. With no amount it rides in
  the QR only, and what is drawn, copied and shared is the on-chain address alone. With an amount the
  QR, the text, the copy and the share all carry it, beside the amount and the Lightning invoice.

## Transport to the gateway

Applies from release 1.0.1.

The app reaches the gateway over HTTPS through the platform's own network stack and pins no
certificate or key, so any certificate for the domain from an authority the device trusts is
accepted. A release build on Android trusts only the system's authorities: the app declares no
network security configuration, and at its target API level the default leaves out authorities a
user installs; it also allows no cleartext. iOS trusts, besides the system's authorities, a root the
person installs as a profile and turns on under Certificate Trust Settings.

Reading these requests in transit therefore takes a certificate for the domain issued in error, or
a root the person added to their own iPhone. Such a reader sees what the app sends to the gateway,
the payment webhook's secret in a registration for notifications included, which would let it have
the gateway send this device notices of payments that did not happen. The gateway holds no key and
no funds, so nothing read this way signs or spends, and the balance and the history the app shows
come from the SDK, never from a notice. On these grounds the gateway's requests go unpinned.

## iOS backups

Applies from release 1.0.3.

iOS puts the files of an app's Documents folder into iCloud backups and into computer backups. The
SDK's own folder, `Documents/spark`, which holds the payments, the contacts and the lightning
address in the clear, is flagged out of backups at every connect (`connectInTurn` in
`src/wallet/spark.ts`), and the network gives its content back. The `payment-notes` folder, one
file per wallet with the notes the person wrote on payments, is flagged out of backups before every
write (`src/wallet/paymentNotes.ts`), and nothing gives it back. The `onchain-addresses` folder, one
file per wallet with the on-chain addresses this device handed out and the outputs of the deposits it
knew, is flagged out the same way (`src/wallet/onchainAddresses.ts`), and so is the `push-epoch`
folder, with the random epoch a v6 push registration carries (`src/wallet/pushEpoch.ts`). The seeds, the passphrases, the
PIN, and the mark and security wait that hold the words once biometric unlock has been on
(`docs/app-lock.md`) are in the Keychain, stored `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, which Apple says
does not move to another device. So is the install's v6 push mark, `com.voltz.wallet.pushv6`
(`src/wallet/pushEpoch.ts`), which says only that a registration of this phone was once a v6 and holds
no key, wallet or token. Nothing in the app deletes it, Forgot PIN included, so on iOS it outlives an
uninstall as Keychain items do, and it stays in the phone's own encrypted backup, which gives it back
only to that phone.

Every other file the app keeps in Documents still crosses, and none holds a key that can sign or
spend. They are the following, grouped by what they hold.

- **Which wallets exist.** `wallets.json` (wallet ids, fingerprints and the active one),
  `passkey-wallets.json` (which wallets came from a passkey, with what the authenticator reported),
  `wallet-meta.json` and the `wallet-avatars` folder (the name and photo given to each wallet), and
  `backup-marks.json` (wallets whose words are not confirmed yet).
- **Payments.** `pending-sends-<wallet>.json` (the ids of sends in flight), `conversion-notes.json`
  (what the SDK quoted for each conversion), `refund-fees.json` (the highest fee signed for each
  refunded deposit, by its output), `exit-plan-<wallet>.json` (an emergency exit's plan, with its
  transactions and the fee address) and `merchant.json` (whether charge mode is on, for which wallet,
  and the invoices and amounts of its charges).
- **Addresses and domains.** `lnurl-domain.json` (the domain of each wallet's address),
  `ln-address-last.json` (each wallet's remembered address), `released-lines.json` (answers about a
  name or a year still to be shown, with the address or host they name), `domain-tier.json` and
  `domain-mine.json` (the last answer about a wallet's own domain, and when it was asked),
  `domain-wallet-labels.json` (the names given to wallets let into a domain, by key) and
  `domain-purchase.json` (a domain purchase under way).
- **Purchases.** `purchases.json` and the older `purchase-<kind>.json` (the proof of a name or domain
  bought in sats, with its reference and amount), `purchase-asked.json` (when each wallet last asked
  what it is owed) and `store-orders.json` (orders opened with the App Store or Google Play, and on
  Android, never on iOS, the token of each Play purchase the gateway has not answered about yet).
- **Notices and deletion.** `notification-asked.json`, and `deletion.json`,
  `deletion-read.json` and `deletion-check.json` (the marks of wallets whose data was deleted at
  Voltz, and when their status was read). `push-registration.json` (the push token, a wallet's
  identity key, the domain and the wording an older build last registered) crosses only until this
  build removes it, at the first connect, whether notifications are allowed or off, or at a data
  deletion (`dropLegacyPushRecord` in `src/wallet/push.ts`); no build writes it any more.
- **Preferences.** `settings.json` (currency, language, explorer, the dollar wallet, the shop's name and
  the line under it that charge mode prints, the printer it prints on, and similar choices),
  `token-prefs.json` (the tokens each wallet added or hid), `biometric-offer.json`,
  `store-review.json` (the wallet ids the store's review card was asked for) and `price-cache.json`
  (the bitcoin price series).

A file written through `src/wallet/durableFile.ts` can also leave a `.tmp` copy beside it, and one
that could not be read is set aside as `.unreadable`; both cross with the rest.
