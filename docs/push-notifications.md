# Push notifications while the app is closed

## What it is and why it exists

On Spark, a payment does not need the app open to arrive. The Breez docs say Lightning payments work
"even if the receiver is offline", and that lightning address payments "are received automatically
without any user interaction" (`guide/receive_payment.html`, `guide/lnurl_webhooks.html`). With the
app open, the payment subscription in `wallet/spark.ts` and `ReceivedOverlayHost` show the arrival.

With the app closed, nothing on the device notices. The push exists for that, to tell the person a
payment reached their lightning address, and the same channel carries the reminders about the
wallet's domain. It is **a notice, not a step the payment depends on**, so a device without push
still receives. `ReceiveSpark.tsx` treats a failed registration as silent for that reason.

## Flow

```
device: ensurePushRegistered() signs a registration with the wallet's identity key
        and POSTs the FCM token to the gateway on the wallet's domain (/api/device)
somebody pays the lightning address while the app is away
  → the gateway sends an FCM message carrying a notification block
  → the system draws the notification; no app code runs
with the app in front, FCM hands the message to the process instead,
  and App.tsx's onMessage shows it inside the app
```

## Design

- **The sender is the lightning address gateway**, which runs next to the LNURL server on the
  wallet's domain (see `docs/custom-domain.md`). Each wallet registers itself on every connect, and
  the gateway notifies every wallet registered on the phone in the install's current epoch, or, beside
  a decoy PIN, only the wallet that registered last (Every wallet).
- **No `setBackgroundMessageHandler`.** Every message the gateway sends carries a notification block
  that the system draws on its own while the app is away, so a background handler would add an
  execution surface and change nothing.
- **The wording is rendered on the device** and sent with the registration, so the 24 locales have
  one copy. `{amount}` and `{domain}` stay literal and are filled in by the gateway.
- **What a locked screen shows of a notice is set by the person, not by the app.** Android draws a
  notice in full on a secure lock screen unless the person hides sensitive content there, and an app
  cannot make its own channel private: `NotificationChannel.setLockscreenVisibility` is modifiable
  only by the system, which resets it on every channel an app creates
  (`PreferencesHelper.createNotificationChannel`), so a new channel id would change nothing. iOS
  follows the person's Show Previews setting. What the app and the gateway decide is the wording,
  which carries `{amount}`, and the visibility a message may name
  (`android.notification.visibility` in FCM's message).
- **The iOS bundle identifier is `app.usevoltz`**, the same as the Android `applicationId`, named
  after the product's domain. A Firebase iOS app cannot change its bundle id after registration, so
  the id is fixed before anything registers it.
- **The push provider is FCM** (`@react-native-firebase/messaging`), which covers Android and iOS.
- **The Android small icon is `drawable/ic_notification`**, named in the manifest as Firebase's
  `default_notification_icon`, with `default_notification_color` set to `notification_accent`
  (#FF7A00, `color/primary` in Figma's `android/ic_notification-color`). The system draws a push
  with no app code running, so the manifest is the only place that picks them; without them
  Firebase falls back to the launcher icon. The gateway's message sets neither an icon nor a colour,
  which would override the manifest. The icon is the Voltz symbol in orange, 22 of 24 dp and
  centred, and the bolt is the gap between its two halves, never a shape of its own. A Samsung
  phone shows the icon as shipped, orange with the bolt open; stock Android reads only its alpha and
  paints the silhouette white or black, where anything opaque in the bolt would close it.
  `react-native-firebase` declares the colour entry as `@color/white`, hence `tools:replace`.
  `__tests__/notificationIcon.test.ts` holds the shape and both entries. Jest cannot draw it, so
  each release that changes it is checked on a Galaxy and on a stock Android, in the status bar and
  in the open shade, with a light and a dark wallpaper.

## What exists in the code

- `wallet/pushToken.ts`, `ensurePushRegistered(prompt)`. It asks for the notification permission
  (through the platform API on Android, a runtime permission from Android 13, and through Firebase
  on iOS, where only an authorized or provisional answer counts), reads the FCM token, and calls
  `registerPushDevice` in `wallet/push.ts` with the platform it runs on. It returns `false` when the
  app has no custom lightning address domain, when permission is refused or not yet given, and when
  the gateway took nothing (a wallet held by a deletion, or a secret it forgot). Nothing is skipped as
  unchanged: every call registers, so a connect always puts its wallet back in the phone's set.
- `App.tsx` calls it without prompting whenever a wallet connects, and `ReceiveSpark.tsx` does the
  same once the wallet has an address someone can pay. While the system's dialog is still to come,
  Receive shows its own card first, and only its Turn on calls it with the prompt; Not now keeps the
  card away for as long as the app runs.
- `App.tsx` routes a tapped notification and a foreground message through `wallet/pushRoute.ts`, the
  only place that turns a payload into a destination.
- Android is measured end to end on a handset, where a payment arriving with the app closed
  produces the push.
- iOS asks for the permission and registers as `ios` like Android does, in the same Firebase project.
  Its `GoogleService-Info.plist`, like the Android `google-services.json`, stays out of git and is
  replaced by a placeholder in a checkout without one
  (see [firebase.md](firebase.md)), and `AppDelegate.swift` calls `FirebaseApp.configure()` before
  the React tree. It then calls RNFB's `observe()`, which sets the notification center's delegate
  inside `didFinishLaunching`: Apple asks for it before launch finishes, or the tap that launched the
  app may not reach it, and RNFB's own hook on `UIApplicationDidFinishLaunchingNotification` is not
  ordered against a scene's delivery, so the app does not leave it to that hook
  ([traps.md](traps.md), 45).
- Payment notices beyond the lightning address come from the Spark provider's own webhooks
  (`guide/webhooks.html`), described in the next section.

## Payment notices from the Spark provider

The LNURL server tells the gateway only about lightning address receives. Every other payment event
the provider knows reaches the gateway through a webhook the wallet registers with it: a Lightning
receive on an invoice the wallet made, a Lightning send that finished either way (a hold invoice that
settles hours later included), an on-chain send and an on-chain deposit claimed. The provider has no
other event, so a Spark transfer and a token payment send a push only through the Spark notice a
wallet turns on ([spark-notice.md](spark-notice.md)), and a conversion sends none.

- **The secret is drawn on the device**, 32 bytes from `crypto.getRandomValues`, and kept in the
  Keychain per wallet with the gateway's webhook id and a marker of the SDK webhook made with it
  (`wallet/webhookSecret.ts`). It travels only inside the signed `voltz-push:v5` or `voltz-push:v6`
  registration and in `registerWebhook`.
- **The v5 statement** is v4 with the five payment notices (`PAYMENT_EVENTS` in `wallet/push.ts`, in
  that order, joined by the unit separator) and then the secret, before the timestamp.
  `__tests__/push.test.ts` pins a golden vector and digest that the gateway has to build byte for
  byte, for v5 and for v6. A device that cannot word every notice, or whose secret cannot be read or
  drawn, sends no registration at all, the lightning address notices included, and the next connect
  tries again (`ensurePushRegistered` in `wallet/pushToken.ts`); it never falls back to v1 to v4. The
  gateway answers with `{ webhookId, applied }`, and the id is kept with the epoch the registration
  signed; an answer without a usable id keeps nothing.
- **The webhook URL** is `https://<domain>/api/push/spark/<webhookId>`. The push token never goes in
  it, since the provider is a third party.
- **Each connect runs one pass** (`wallet/paymentWebhook.ts`) after the registration, never awaited:
  list the wallet's webhooks, remove this device's stale ones, register one with the four events if
  the marker does not vouch for the one at the URL, and note the marker. A webhook counts as this
  device's only by proof (the URL of its current id, the marker's id or URL, or the old notify route
  with its token), since the provider's list is the wallet's and a wallet open on two devices has one
  webhook from each. A failed removal stops the pass before registering, and a pass that does not
  answer releases the queue after `PASS_WAIT_MS`. A wallet held by a deletion keeps no webhook.
- **The webhook comes off the provider** before a data deletion request is filed, when the wallet is
  removed from the device, and when notifications are turned off (`retirePaymentWebhook` and
  `retireWebhookState`). The secret, the id and the marker move into a removal marker in the Keychain,
  keyed by the wallet's identity key, which loses an entry only once a pass on that key removed the
  webhook or saw it gone, and every pass reads it first. A wallet removed while another one is
  connected keeps its marker until its key connects here again, since only that key can list or
  remove its webhooks. Notifications turned on again draw a new secret and register a new webhook.
- **The gateway forgets every registration made with a secret** that goes, by the same triggers
  (`wallet/deviceForget.ts`, `POST /api/device/forget` with the key and a proof). The proof is the
  lowercase hex HMAC-SHA256 of `voltz-push-forget:v1`, the domain and the key, joined by `\n`, keyed
  with the secret's UTF-8 bytes (`forgetProof` in `wallet/webhook.ts`), the primitive the provider
  signs its deliveries with, pinned by a golden vector in `__tests__/deviceForget.test.ts`. Every drop
  of a secret goes through `retireHeld` in `wallet/webhookSecret.ts`, reached from
  `retireWebhookState`, `retireForgottenSecret` and `webhookStateFor`, and it queues the key and the
  proof in the Keychain, or deletes the install's epoch when it cannot (Every wallet), before it drops
  the secret, whether or not a webhook id came back; drawing a
  secret refuses one a
  queued forget names, so a forget never matches a later registration. Notifications off retires
  every wallet listed here, since they are off for the device. The queue needs neither the secret
  nor the words, so it survives a removal and the Forgot PIN erase; it is sent right after queueing,
  on every start, every connect and every return to the foreground, and loses an entry only on
  a 200. A 404 from an older gateway, any other answer and no network keep it, with no time limit.
  The proof has no timestamp, as a token revocation needs none (RFC 7009, section 2.2): it can only
  remove what its secret registered, and the gateway answers alike whether anything matched.
- **Notifications count as off** whenever the system says so, read on every connect and on every
  return from the background (`recheckNotifications`): on Android through RNFB's `hasPermission`,
  which reads `NotificationManagerCompat.areNotificationsEnabled` and so covers the settings switch
  on every SDK level, where `POST_NOTIFICATIONS` exists only from 13 on; on iOS an authorization
  that is not granted or provisional.
- **The amounts the notices state** come only from fields the provider's page defines as what moved:
  `invoice_amount` for a Lightning send, the HTLC or the invoice for a receive, and `credit_amount`
  ("Amount to be credited to the wallet") for a deposit. An on-chain send states none, since the page
  gives `total_amount` as the exit's total and never as what the recipient got, and a send that did not
  complete never says where the sats are.
- **The gateway keeps one record per secret**, each with an id of its own, so a new secret answers a
  new id and a new webhook URL, and the old secret's record stays until its forget lands, FCM reports
  the token gone, the device row it hangs on goes with a forget of the wallet that row names, or the
  wallet's data is deleted. A webhook at the right URL is still replaced unless the marker kept with
  the current secret names it, which is what a wallet
  removed and added again goes through. A forget takes the device row only while that row still names
  the wallet and no record of the wallet under another secret is left on it, so of two secrets of one
  wallet on one device the forget that lands last takes it.
- **The device row keeps the registration signed latest** by the device's own clock: the gateway
  stores the timestamp each registration signs, and one signed earlier than the stored one changes
  nothing of the phone's wording, its mode, its epoch or the wallet a phone beside a decoy PIN
  notifies. A registration that stalled cannot undo a newer one, which would otherwise leave the phone
  on wording or a wallet it left with nothing on the device to say so. A clock set back between two
  registrations that reach the gateway under 20 minutes apart, by more than the time between them,
  leaves the newer one out until the next registration.

## Every wallet

With no decoy PIN, the registration is a `voltz-push:v6`: the v5 fields, then the Spark notices' titles
and bodies and the install's epoch, then the secret and the timestamp. The gateway notifies every wallet
registered from this phone in the phone's current epoch, so each wallet joins the set on its own connect
and a wallet the person does not open stays out until it connects once.

- **The epoch** is 16 random bytes written as 32 lowercase hex characters in `push-epoch/epoch`, a
  folder kept out of backups (`wallet/pushEpoch.ts`, its one reader and writer). A file that is absent
  or does not parse is drawn again inside the registration turn, so two registrations at once sign the
  same epoch. Each wallet keeps, beside its webhook id, the epoch its last registration signed when
  the gateway answered that it applied, and none after a v6 that lost.
- **The v6 mark** is a Keychain entry, `com.voltz.wallet.pushv6`, kept on this device only and written
  before the first v6 is signed. Nothing deletes it, so its absence proves no registration of this
  phone was ever a v6 (docs/decoy-pin.md). It is written only when the Keychain answers that there is
  none, never after a read that throws, since on iOS the write deletes the item before adding it.
- **A v5 instead** is sent beside a decoy PIN (or when the decoy PIN cannot be read), when the epoch
  cannot be read or written, and when the mark cannot be read or written. The v5 puts the phone back
  in the mode that notifies the wallet that registered last, with the wording the decoy read chose.
- **The epoch is deleted** by Forgot PIN, right after the decoy PIN, and by every retire that ends, by a
  return or a throw, before its secret's forget is queued (`underReset` in `wallet/webhookSecret.ts`,
  around each entry into `retireHeld`, the entry's own state read included). The next registration
  draws a new epoch, and every wallet it does not name stops counting until it registers again, so a
  wallet dropped with no forget owed is not notified past that registration. A retire whose read finds
  no entry deletes nothing, since the entry goes only after its forget is queued or the epoch is
  deleted, and removing the open wallet retires it twice. A delete that fails throws `PushResetFailed`
  and keeps the entry for the next retire.
- **A removal retires first.** Both removals run the retire before the decoy PIN, the marks and the
  words, and stop on `PushResetFailed`, since finishing would leave a removed wallet notified for as
  long as the token lives; any other retire failure is logged and the removal goes on. When the retire
  deleted the epoch, `removeWallet` registers the connected wallet once the removed one is unlisted, so
  the new epoch does not wait for the next connect. The erase stops on the failed delete as on any of
  its steps, and the v6 mark stays.
- **The answer's `applied`** says whether the gateway wrote the phone's row. A 200 without it, from an
  older gateway, counts as not applied.
- **`push-registration.json`**, the record an older build kept to skip an unchanged registration, is
  no longer written. Every connect removes it, with notifications off and for a wallet held by a
  deletion too, and so does a data deletion, through `dropLegacyPushRecord`, since it holds the push
  token and an identity key and crosses in iCloud backups.
- **The line under Notifications** names, in the full session, the wallets that still need one open
  (`wallet/pushPending.ts`): every listed wallet but the open one whose kept epoch is not the one on
  file, read through a read of `pushEpoch.ts` that never draws, so the screen starts no epoch a
  registration did not sign. It shows only while the open wallet's own last registration signed the
  epoch on file, since "so it notifies too" holds only then; an absent or torn epoch file, a v5, and
  no registration at all (notifications off, no token, no gateway domain) show none. A wallet held by
  a deletion registers nothing, so it is never named, and a read that fails shows no line. A wallet the
  person never named goes by its fingerprint, as on the notice card, so two unnamed wallets never read
  the same. Beside a
  decoy PIN the same place says that only the open wallet notifies instead, and when whether one
  exists cannot be read it says nothing, since registrations are then v5 and the cause is not proven.
  The decoy session shows neither. The line is read when the screen opens, so it can be one
  registration behind until it opens again; it decides nothing and writes nothing.

## Which wallet a notice is about

A phone that notifies every wallet gets a `ref` in the `data` of every message, whatever its `type`,
and a payment notice gets `{type: 'payment', ref}`. The gateway derives it from the secret this phone
drew for that wallet, as the first 16 hex characters of an HMAC-SHA256 keyed with the secret over
`voltz-push-ref:v1`, and the app derives the same value (`wallet/pushRef.ts`, golden vector in
`__tests__/pushRef.test.ts`, pinned by the gateway too). It names no key and no label, and changes
with the secret. A message with no `ref` comes from a phone that notifies one wallet and is handled as
before. The words stay the gateway's, with no wallet in them, so the lock screen names none.

- **In front** (`routeForegroundMessage` in `wallet/pushRoute.ts`), a message with a `ref` is shown
  only once the session's own list (`loadRegistry`) and each listed wallet's secret, read and never
  drawn, name its wallet. A read that fails or takes more than 2 s, a session that changed meanwhile,
  and a reference the session does not know drop the message, whatever its type, so the decoy session
  never draws a hidden wallet's notice. The open wallet's payment drops, since the wallet announces it
  from the SDK; its domain and operator notices show as before. Another wallet's message shows on the
  card with a line naming that wallet (`notifications.inWallet`), or, for a wallet the person never
  named, its fingerprint as the drawer shows it (`notifications.inUnnamedWallet`), since every unnamed
  wallet shares the default label. The line is drawn on the phone only. A tap on the card switches to
  that wallet, then opens where the type leads.
- **On a tap** from outside, the reference rides in the slot that holds the destination until a PIN
  opens a session, so an unlock into the other session and the exit from charge mode drop it with the
  tap. It is then resolved against that session. Unknown or unreadable, the app opens as it is, with no
  switch and no destination; the open wallet's goes where its type leads; another wallet's switches to
  it through `switchWalletAndConnect` (trap 17), once no send, prepare or address change runs on the
  connection, and not at all once the person has left the screen the tap found. A payment leads to
  Home and a domain notice to the address screen, now of the wallet the domain belongs to. The tap's
  read has no clock, unlike the 2 s a message in front waits. Right after a cold unlock the JS thread
  can stall for seconds (24 s measured on an Android emulator), and a timer that comes due inside the
  stall runs first when it ends, so it would drop the tap. A later tap, another session, or leaving the
  screen that was in front at the tap drops it instead, checked before the switch and before opening.

## The registration turn

Every registration this install signs, the device's and the Spark watch's, runs in one turn
(`wallet/pushTurn.ts`), one at a time, and each signature takes the later of now and one second past the
last one this process signed; the watch's forgets take the same floor. The gateway keeps the
registration signed latest, so of two registrations the one that started later wins, even inside one
second of the clock. The decoy PIN is read inside the turn, after the registration before it ended.

- **Every slow step is bounded at 30 s**, as a forget run is: the push token, each signature, the
  reader read, each request and the body of each answer, a 409 or 410 refusal's included. A step that
  runs out ends that registration with nothing more signed or sent, and the turn passes on. A request
  the app gave up on can still land, but it was signed earlier than every later registration, so it
  loses there.
- **The permission dialog is answered before the turn is taken**, so a dialog left open holds no
  registration behind it.

## APNs on iOS

FCM reaches an iPhone through APNs, with an APNs auth key (.p8) uploaded to the Firebase project
under Cloud Messaging, Apple app config. `ios/VoltzWallet/VoltzWallet.entitlements` carries
`aps-environment` as `development`, and Xcode switches it to production when it exports for the App
Store or TestFlight.

To try a notice with the app closed, use a Debug build (APNs sandbox) or TestFlight (production),
never a Release build signed for development. Firebase would label its sandbox token as production
and the send would fail, and if FCM answers `UNREGISTERED` the gateway drops the device, which the app
does not register again on its own.
