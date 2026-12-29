# Traps in full

Each of these breaks something without breaking the suite. [AGENTS.md](../AGENTS.md) carries the rule
of each one in a line or two, under the same number; this file says why it holds, how it was found to
fail and what keeps it. Read an entry before changing the code it names, and change both files together.

## 1. The binding's types outrank the SDK documentation's examples

`connect()` resolves to an
interface whose methods do the work, `balanceSats` is a `bigint`, variants are enums and tagged
classes, and events are tagged unions read through `.tag` and `.inner`. Open the `.d.ts` before
using a new method. Detail in [docs/breez-sdk-binding.md](breez-sdk-binding.md).

## 2. The SDK's native artifacts are not checked against the package version

The download step
skips itself when the artifact directories exist, whatever version put them there. An Android
crash with `checksum mismatch` at startup has its own diagnosis. Both are in
[docs/breez-sdk-binding.md](breez-sdk-binding.md).

## 3. A second Rust library beside the Breez SDK is a dynamic framework on iOS

The SDK's binding is
a static Rust library, so with the C++ and ObjC the app carries, its image already holds three
personality routines, the most compact unwind encodes. A static library with its own Rust std makes
four and the app does not link, which a probe in C alone never shows. `native/dnssec` ships as
`VoltzDnssec.framework` for that reason, and its CI link check links an ObjC and C++ probe with the
whole SDK, beside a staticlib control that must fail. See
[docs/supply-chain.md](supply-chain.md).

## 4. Dependencies install with `npm run setup`

`.npmrc` sets `ignore-scripts=true` and
`min-release-age=7`, so a plain install never fetches the SDK's native artifacts, and the iOS and
Android builds fail while the JavaScript tests still pass. Changing a dependency follows
[docs/supply-chain.md](supply-chain.md).

## 5. A release build is never signed with the debug key

The tracked `android/app/debug.keystore`
holds the stock Android SDK debug key, whose private half is on every machine with the SDK, so an
APK signed with it installs as an update of the app and inherits its Keystore. `assembleRelease`
and `bundleRelease` fail when `android/keystore.properties` is missing, on purpose. See
[docs/release-signing.md](release-signing.md).

## 6. A release ships arm64-v8a and armeabi-v7a only

`releaseArchitectures` in
`android/gradle.properties` names them, and a release build passes them as
`-PreactNativeArchitectures`, which every library reads while it is configured, too early for
`app/build.gradle` to narrow. So `app/build.gradle` fails a release build given any other list.
Debug builds keep the four ABIs of `reactNativeArchitectures`, and so do the DNSSEC artifacts they
load.

## 7. Storage and entropy hardening needs a real device

Requiring `SECURE_HARDWARE` from the Android
Keystore makes wallet creation fail on devices without a TEE. `seed.ts` refuses to generate a seed
when `crypto.getRandomValues` is missing or when the draw falls back to `Math.random`, and any
stricter rule is validated on hardware before it lands.

## 8. Screens are never frozen

`enableFreeze` and the `freezeOnBlur` option of `react-native-screens`
hide a screen by suspending it on react-freeze's one shared thenable, and React 19 retries three or
more such boundaries in a loop ([react/react#37556](https://github.com/react/react/issues/37556)).
The JS thread then commits about 150 times a second with no update scheduled, every timer stands
still, and an overlay that closes on a timer stays up for up to a minute. `__tests__/entry.test.ts`
keeps the entry from turning it back on.

## 9. An animated view's resting value reaches React late

React keeps a Reanimated view's
first-render style until a JS timer hands it the value the animation rested on. Reanimated before
4.5.3 discards that value two seconds after the last frame whether React has it or not, so a JS
thread busy at a cold start leaves the drawer drawn closed while its status stays open, and Back and
TalkBack act on a drawer nobody sees
([reanimated#9527](https://github.com/software-mansion/react-native-reanimated/pull/9527)).
`__tests__/reanimatedSettledProps.test.ts` holds the version the lockfile installs.

## 10. iOS reports a capture and cannot stop one

On iOS `specs/NativeVoltzCapture.ts` only relays UIKit's signals, so a
screen that draws words goes through `useScreenCapture`, which keeps them off the tree until the
first read answers and while the screen is recorded or mirrored, and takes the confirm with them.
A screenshot cannot be undone, only asked to be deleted. Android has no such module.

Two sources can say that the screen is captured, and UIKit documents no order between them. One is the
screen's `isCaptured`, deprecated from iOS 27.0 and the only source below iOS 17. The other, from iOS
17, is each window scene's `traitCollection.sceneCaptureState`. Two triggers send the state to JS, and
either can fire while the other source still holds its old value. `UIScreenCapturedDidChangeNotification`
names the screen whose value changed, and from iOS 17 a trait change registration on every window
scene, one that connects later included, fires when its `sceneCaptureState` changes.
`ios/VoltzWallet/Capture/VoltzCaptureWatch.m` owns both triggers and the one read, `VoltzCaptured`,
and the rule is **captured while any source says so**. A late "not captured" from one source never
clears a capture another source still reports, so the words come back only when both say not captured
at once, and with no window scene to ask the answer is captured. The promise behind `readCaptured` and
every event carry that same read, and each return to the app reads again. The screen is read through
the notification's object and each window scene, never `UIScreen.mainScreen`, which the iOS 26 SDK
deprecates and which need not be the scene's screen while the phone is mirrored.

`__tests__/captureWatch.test.ts` reads those rules from the source, and
`ios/VoltzWalletTests/VoltzCaptureWatchTests.swift` drives the trait and the notification in both
orders on a simulator. A simulator's screen never says captured, so the case of a screen that says so
ahead of a late trait is proven only by a recording on a device.

Android stops a capture with `FLAG_SECURE`, a flag of the whole window, and the app sets it only while
a secret is up, so that any other screen can be photographed. A screen that draws or takes the words, a
passphrase or a PIN is wrapped in `SecretScreen` (`src/components/SecretScreen.tsx`), with the secret
inside it and never beside it. Its native view counts itself while it is attached, and
`SecureWindow.kt` is the one writer of the flag:

- **Coming in**, the view attaches on the main thread inside the mount, so the flag is in the window's
  attributes before the first frame is drawn. From Android 14 those attributes reach the window manager
  in a call that does not wait, so a secret that arrives in an open window is drawn 100 ms after they
  are sent (`SETTLE_MS`), counted from the traversal that sends them and not from the attach, since a
  busy main thread can separate the two.
- **Going out**, a screen popped by react-native-screens stays attached until its exit animation ends,
  and the flag stays 300 ms more (`RELEASE_HOLD_MS`), since the last frame with the secret is still on
  screen when the view leaves.
- **The window opens only when everything is known**: the app has mounted `OrdinaryScreen`, which the
  boot and its lock do not, no secret is attached, the activity is in front, and the system agreed to
  keep the app out of the recents thumbnail. A missing view, a JS that never starts and a refused call
  all leave it secure.
- **The stored recents thumbnail stays blank.** Right after the gesture the card is still the live window, so it
  shows an ordinary screen as it is and a guarded one black. The launcher's swipe takes it before `onPause`, so the flag
  cannot be raised in time, and `setRecentsScreenshotEnabled(false)` (API 33) does it instead, or the
  hidden method it replaced, from API 26 to 32. Android 7 has neither, so its window is always secure.
  Every pause raises the flag as well, for a thumbnail taken with a translucent activity of another app
  on top, where the system reads that activity's setting.
- **A Modal** copies the flag only as it opens, so `SecureWindow` keeps each one in step afterwards.

`__tests__/secretScreens.test.tsx` works out from the source which modules draw a secret and goes red on
one without the guard. `__tests__/androidActivity.test.ts` holds the native side, which Jest can read and
not run, so a change to either Kotlin file needs a run on a device.

From API 34 the activity window is also accessibility data sensitive
(`MainActivity`), secure or not, so only services declared as accessibility tools read its text; React
Native copies `FLAG_SECURE` into a Modal window but not that mark, so words and passphrases never go in
a Modal, which `__tests__/androidActivity.test.ts` holds.

## 11. A decoded image is a scanned code

Text from `src/wallet/qrImage.ts` goes through `submit` in
`ScanScreen`, never to a confirm, and an image with two different codes answers neither. ML Kit
comes from VisionCamera's `implementation`, so the app compiles against it with a `compileOnly` at
the same version and adds nothing to the APK. The Vision half is Swift because an Objective-C++
import does not link a framework.

## 12. iOS offers to save a passphrase as a password

A secure field iOS takes for a password is
offered to Passwords once it leaves the screen, and one tap on Save puts the BIP39 passphrase in
iCloud Keychain, off the device. `textContentType="none"`, `autoComplete="off"` and
`importantForAutofill="no"` did not stop it on iOS 26.5; `textContentType="oneTimeCode"` does, so
every secure field carries it, and `__tests__/secureFieldSave.test.ts` reads src to hold that.

## 13. Pasting into a controlled `TextInput` does not fire `onChangeText`

Pasting into a controlled `TextInput` does not fire `onChangeText` on React Native 0.86 with
the New Architecture. The text shows in the native field while React state stays empty, so
`ImportScreen` and `AddAssetScreen` have an explicit Paste button that reads `Clipboard.getString()`
and routes the text through the same path as typing. A unit test that calls `onChangeText` directly
does not see this.

## 14. On iOS the read that shows the paste permission prompt can return an empty string

A Paste
button treats an empty read as nothing to do, never as an error, so the next tap pastes, which is
what both paste buttons do.

## 15. On Android 15 and later `adjustResize` does nothing

An app targeting SDK 35 or later is drawn
edge to edge there, and React Native 0.86 turns that on for the activity and for every Modal
window whatever `edgeToEdgeEnabled` says (`WindowUtil.kt`, `ReactModalHostView.kt`). The system
does not resize an edge-to-edge window for the keyboard, so a field or a footer stays above it only
through a `KeyboardAvoidingView` with `behavior="padding"` on both platforms, which `Screen` and
`Sheet` add when given `keyboard`. An emulator on Android 14 or earlier still resizes and hides the
problem.

## 16. The leave is stamped and covered natively, and JS only decides

A JS `'background'` handler runs
only on the return when iOS suspends first, and a cover drawn from JS comes after the snapshot and
the first frame back. So `sceneDidEnterBackground` (in `SceneDelegate`, since the app adopted scenes)
and `MainActivity.onPause` (before super)
stamp the leave on the boot clock (`CLOCK_MONOTONIC_RAW`, `elapsedRealtime`) and raise a native
cover above every Modal, and `useRelock` decides on `'active'` through
`specs/NativeVoltzPrivacy.ts`: under `RELOCK_AFTER_MS` it only lowers the cover; at the limit it draws
the PIN over the mounted navigator in the commit that closes every Modal (`useCloseOnLock`), and
lowers the cover once the PIN lays out, through `hideCoverAfterModals`. Android plays a closed
Dialog's exit after the app lets go of its window, so there the cover waits for each Modal window
under it to close and finish its exit. Every Modal in src calls `useCloseOnLock`, which
`__tests__/relock.test.tsx` holds. A prompt or picker the app starts goes through `asOwnActivity`,
which times Android's pause under it against `RELOCK_AFTER_OWN_MS` (ten minutes) instead of two.
See [docs/app-lock.md](app-lock.md).

## 17. Switching wallets does not reconnect the SDK

`switchWalletWithoutReconnecting` repoints the
registry and notifies listeners, which is what the wallet picker wants. The SDK reconnects when
`HomeScreen`, `HistoryScreen` or `AssetDetailScreen` gains focus. A flow that switches and then calls the SDK
without navigating uses `switchWalletAndConnect`; otherwise it signs with the previously connected
wallet and keeps that wallet's lightning address domain, which the SDK reads once at connect.
Adding, switching, removing and the boot all move the pointer through `activate` in `wallet.ts`,
which announces the move; a bare `setActiveWallet` leaves Home on the previous wallet's figure. The
one exception is the boot's repair of an unreadable list, which writes the pointer with the rebuilt
list before any screen listens.

## 18. A listed wallet can have no seed on the device

The registry (`wallets.json`) lives in
Documents, which an iCloud or computer backup carries to a new iPhone, while every seed is stored
`WHEN_UNLOCKED_THIS_DEVICE_ONLY`, which Apple says does not migrate to a new device. So `activate`
asks `hasSeedFor` before any move and refuses an absent seed with `WalletSeedAbsent`; the boot
(`settleActiveWallet`) moves the pointer to the first listed wallet that has its seed, then to a
primary seed the registry does not list, and shows Welcome only when none has; the first-run
onboarding registers and activates its wallet (`addFirstWallet`). The words of a listed wallet whose
seed is absent take that wallet's id back, in the first run and in Add wallet, because the domain,
the remembered address, purchase proofs and deletion marks are kept per id; other words take the
primary id only when the registry is empty. A read that throws is not an absent seed: it moves
nothing, and the boot stops on its error screen. Android reaches this state through no backup: the
manifest sets `allowBackup="false"`, and `res/xml/data_extraction_rules.xml` excludes every domain
from cloud backup and from device-to-device transfer, which some makers still run without it. A copy
that arrives anyway brings ciphertexts whose Keystore keys stayed behind, so the boot's first read
rejects with `E_CRYPTO_FAILED`; the boot moves nothing on it, since a passing Keystore fault answers
the same, and its error screen says what happened and offers the Forgot PIN erase.
The SDK's own folder (`Documents/spark`), with the payments, the contacts and the address in the
clear, is flagged out of backups at every connect, so a backup taken after one leaves it out; the
network gives it back. Every other file in Documents still crosses, the registry and
`passkey-wallets.json` among them, and the words of a listed wallet take its id back only because
the list crossed. What each of those files holds is listed in
[docs/trust-model.md](trust-model.md).

## 19. A file whose loss costs wallets or money is never written in place

Android's `writeFile`
truncates before it writes, so a process killed mid write leaves the file torn, and a reader that
takes an unreadable file for an empty one hands the next writer an empty start to write over. Such
files go through `src/wallet/durableFile.ts`, which writes whole to a temporary copy first and
throws `UnreadableFile` rather than answer empty, with every read and write of a file in one queue.
RNFS never syncs, and an emulator power cut seconds after a write left an exit plan at 0 bytes, so
the copy is synced, renamed over the file and the directory synced before a write resolves, through
`specs/NativeVoltzDurable.ts` (F_FULLFSYNC on iOS, where fsync stops at the drive's cache);
a few readers answer empty by design and say why where they read, such as the address memory. A
file is torn only when its bytes are. A read the platform refuses rejects with its own error, which
nothing takes for torn, sets aside or writes over, and the screens that guard a payment read it as
a record they could not read. RNFS decodes UTF-8 in JS, so a file cut inside a multibyte character
fails its text read too, and `readAt` tells the two apart by reading the bytes as base64. A
`wallets.json` that cannot be read is rebuilt at boot from the seeds the Keychain lists, each under
the fingerprint of its words and passphrase, and the file is set aside as `wallets.json.unreadable`,
never deleted; listed wallets whose seeds are not on the device are lost from the list, and on iOS,
where the Keychain can keep an app's items after the app is deleted, the rebuilt list also brings
back wallets whose seeds an earlier install left there. A boot that cannot finish, that repair
included, shows a way out (Try again, Write to support) rather than the splash, and opens no wallet.

## 20. A balance read before the first sync is the last sync's figure, however old

`getInfo` with
`ensureSynced: false` answers the stored account state, and `ensureSynced: true` blocks until a sync
that never comes offline. Its `lastSyncedAt` is kept in storage across connects, so it dates the
figure and never makes one current on a new connection. Its `lastSyncError` is the reverse: set, it
says the latest sync could not refresh the balances, and unset it proves nothing, since each connect
clears it. Each connection in `spark.ts` counts as synced after its own first `SdkEvent.Synced`, and
again after the first one heard since each return from the background (`sparkNoteResumed`), and
`sparkGetWalletInfo` reports `waiting`, `stale` (past `SYNC_WAIT_MS`) or `synced`. A reported failure
makes it `stale` at once, whatever the wait says, and its text stays in `spark.ts`, since the SDK
writes it for logs. Only the SDK's first `Synced` waits for the wallet's own sync. A later one is
sent when any part of a sync succeeded, so `spark.ts` reads `lastSyncError` before it takes one as
proof, and a figure counted as synced after a resume can still predate the suspension only when a
`Synced` lands before the wallet's own sync has ended; see
[docs/breez-sdk-binding.md](breez-sdk-binding.md). A screen shows a balance as current only
when it is `synced`, keeps the skeleton while `waiting`, marks it as not updated when `stale`, and
re-reads through `useSyncRefresh`. Home reads by itself as well (`useLiveFigures`), on every SDK
event, on a return from the background and every 30 s while it is in front, one read at a time, and
those rules hold for each read; such a read leaves the editor open and the rows in the order shown. The payment list follows the same rule, and says it holds no
transactions only when `synced`. A pull (`sparkRefreshWallet`) proves nothing by resolving, since
`syncWallet` answers `Ok` when the wallet sync failed and puts the failure in its answer, so a
reported failure, or no `Synced` heard, leaves the connection `stale` at once, until the next
`Synced` with no failure behind it.

## 21. A figure that skips a holding is not the available balance

Without the rates (offline, or a feed missing a
peg's currency) a pegged token has no value, and a token with no peg never has one. Home labels its
figure the available balance only when `walletFiatTotal` values every nonzero holding; otherwise it shows the
bitcoin balance under its own label and leaves the tokens to the asset list. A tap on the figure
walks the fiat figure, sats and BTC and skips what cannot be stated: with tokens the sats and BTC figures
are that fiat figure at the rate and carry the approximate mark, since tokens are not bitcoin (`heroRead`
in `src/wallet/heroFigure.ts`).

## 22. An empty address read is not an empty wallet

`getLightningAddress` answers nothing both
while a domain is off the edge and after a refund took a bought name back, and a wallet holds one
address, so registering is replacing. A wallet that remembers a name never mints over it:
`sparkEnsureLnAddress` asks the gateway (`POST /api/name/state`, `src/wallet/nameState.ts`) and
moves on only when the answer says the name was taken back, or is another wallet's after a
transfer, and nothing is live, to the wallet's first name or, when it has none, a generated name
that is never the one taken back; no answer claims the remembered name back. A wallet that
remembers nothing (every Android restore) asks about its key alone before it mints, since the
gateway makes only a wallet's first name free once it has one: it takes that first name back, notes
a live address without touching it, and mints only with no first name or no answer. A transfer's
claim forgets the name on the wallet that gave it, and removing a wallet forgets its memory. The
SDK's cache keeps a name a refund took back until the next connect, so the purchase sweep, seeing
an annulled credit, has `sparkRefreshTakenBackAddress` reconnect once for that wallet and name,
after the address turn and never while a send, a prepare or an address change is in flight.
Every register, transfer claim and delete runs in one turn (`inAddressTurn`), and an automatic
register reads the address and the memory again inside it, so a name chosen meanwhile is the one
kept and a delete meanwhile is not undone.

## 23. The SDK's passkey provider does not fit its own bridge

It rejects with an exception the generated
callback does not recognise. Up to SDK 0.29 that reached Rust as a panic in a library built to abort, so
a sheet the person closed could take the app down; from 0.30 the SDK turns it into a `Generic` with no
name, as its source says and no device run has shown. It answers absent fields with null and the domain check
with a plain object, which never lower, so the Rust call never answers; and it iterates the
ArrayBuffers of a pinned sign-in. `bridgedProvider` in `passkey.ts` is what crosses, and
`PasskeyClient` built with no provider is never used. All of it is read in the generated code and
reproduced with the real provider under Jest, not on a device. See [docs/passkey.md](passkey.md).

## 24. `PASSKEY_LIVE` and `VoltzWallet.entitlements` change in one commit

Without
`webcredentials:usevoltz.app` every ceremony fails with a configuration error while the availability
check says yes. On iOS that check is answered `Skipped` in `bridgedProvider` without reaching the
native module, which takes two arguments where the package passes one and ends the app when asked.
`__tests__/passkeyWallet.test.ts` reads both and fails
on one without the other. The relying party, its name and the label are constants for the same kind
of reason: changing any leaves every passkey without its wallet.

## 25. An exit's plan is the one record of it, and preparing the same leaves again starts a rival

The
SDK keeps no recovery: `checkRecoverFunds` follows only what it is handed, so the plan goes to disk
before the first transmission and each check replaces it before the next, and a failed write sends
nothing. Only `exitPlan.ts` writes it, through its own codec, since JSON has no bigint and the
binding's converters read `tag` and `inner`. While a plan is alive the drawer row and the Home card
open the follow-up, `prepareExit` and `startExit` refuse, `removeWalletById` refuses with
`WalletHasLiveExit`, Send neither prepares nor confirms and Receive draws no code (`exitHold.ts`),
reading on each focus and again at the press, and `spark.ts` refuses every spend, every receive (Buy
included) and every lightning address made, claimed or read for that wallet before the SDK is called.
No connection of it runs automatic leaf optimization or a stable balance, whatever path opened it, and
a pass transmits only after `sparkStopSpendsOnItsOwn`. Home and the asset screen draw the SDK's own
figure, never as the available balance, under a line saying the wallet is held and part of the figure may be
leaving, since the binding gives no status per leaf and the SDK takes a branch's leaves out on its
own; every exit figure is what arrives (`exitArriving`). An unreadable plan holds as a live one does. Starting over names the same
leaves with the funding kept in the plan, never `All`. `EMERGENCY_EXIT_LIVE` is on since the real
SDK (0.28.0, release build) connected and quoted with the operators down, and a real package was
accepted by a host and confirmed. `Done` and `recoverFunds` with
the operators down are not measured yet. Only Jest can force the switch, and a bundle keeps the value
it ships with. See [docs/emergency-exit.md](emergency-exit.md).

## 26. `parse` answers the same for an address that does not exist and for a network that is down

The SDK swallows the reason, and `sparkClassify` returns `other` for both. Anything that would call
an address wrong checks first: the send field speaks of the connection when the wallet has no sync
behind it, and `verifyLightningAddress` takes a refusal to the URL the SDK asked, where a 400, 404
or 410 denies the address and any other answer, or silence, is no verdict. Text with an `@` goes
over the network as soon as it reaches `parse`, so the send field holds it back until
`couldBeAddress` passes, which is as wide as the SDK's parser rather than the rule for a name the
app registers.

## 27. A token batch has no idempotency key, so only a proven refusal clears it

Paying the same list
again after an unknown outcome may pay everyone twice. `sparkSendBatch` writes the record in
`batchInDoubt.ts` before `sendBatch`, and clears it on a failure only when nothing reached the SDK or
the error is an `SdkError.InvalidInput` with exactly one of `to_token_recipients`'s two sentences.
Every other error, other `InvalidInput`s included (a storage `NotFound` maps to one after the
transaction left) and a `NetworkError` too (an operator that went silent can have taken the batch),
throws `BatchOutcomeUnknown` and keeps the record, and `BatchScreen` shows the doubt
with See History and Start over, never a retry. While the send has not answered, only the send clears its
record (`clearBatch` takes its ticket) and nothing else is prepared or paid from the wallet. See
[docs/batch-send.md](batch-send.md).

## 28. A charge is Paid only by a Lightning receive of its own invoice, so its invoice carries no Spark route hint

With the hint, a Spark payer pays by a plain transfer whose record is `spark` and names
no invoice, and the charge screen never learns it was paid. `spark.ts` pins `preferSparkOverLightning`
to false in the config it connects with, which `__tests__/sparkCharge.test.ts` holds. While the mode
is on, App mounts the charge screen in place of the navigator, so no route has to be guarded. See
[docs/merchant-mode.md](merchant-mode.md).

## 29. A spend above the street limit goes out only with an approval made for it

Every SDK call in
`spark.ts` that takes money out passes `passStreet` and notes the spend in the ledger before the call,
and a refusal throws `StreetCheckNeeded` with the prepared send kept. A new spend call outside that
fails `__tests__/streetGateSource.test.ts`. Under the protection the security wait runs 24 hours. See
[docs/street-protection.md](street-protection.md).

## 30. The wallet list a screen reads is the session's

While the decoy PIN's session is open,
`loadRegistry` and `getActiveWalletId` answer the decoy wallet alone, and everything that adds,
removes, reorders or switches wallets refuses. `loadAllWallets` reads every wallet and has a closed
list of importers, which `__tests__/decoyRegistrySource.test.ts` holds; a screen never imports it.
Only the real PIN, or a biometric unlock in the full session, clears the PIN failure count, which
both PINs share. See [docs/decoy-pin.md](decoy-pin.md).

## 31. Words reach a screen only through `readWordsFor`

Once biometric unlock has been on, a watched
PIN must not show them, so `src/wallet/wordsGuard.ts` decides at the read of the seed from a pass the
screen proved, with the mark, the entry and the security wait read again, and a read that fails shows
nothing. A screen that imports `loadSeedFor` or `loadPassphraseFor` fails
`__tests__/wordsGuardSource.test.ts`. The wait ends only on the boot clock (`securityWait.ts`). Where
the platform names its boots, the wall clock may only throw a record from another boot away. Where it
names none, a wall clock set to within ten seconds of an earlier boot's instant keeps that boot's
record, which opens no sooner than an hour after the restart and can reopen a window that closed
unread. See [docs/app-lock.md](app-lock.md).

## 32. An empty contact list is proof of nothing until the read answered

The SDK refuses no duplicate,
so a read that failed must not look like an address that is new; `useContacts` says whether the
newest read answered. A contact made on another device lands on a later `Synced`, which
`onSparkSynced` does not report, so `ContactsScreen` reads again on any SDK event, and its empty
line waits for a sync.

## 33. Token amounts are in the token's base units, fees included

USDB has 6 decimals and DePix 8.
`SparkSendQuote.amount` and `.fee` are sats when `tokenIdentifier` is undefined and base units
otherwise. In `SparkCrossChainQuote`, `amountIn` is in the unit its `source` names, sats or USDB
base units, `feeSat` is sats, and `estimatedOut` and `feeAmount` are base units of the destination
asset. History reads
`details.tag === 'Token'`, or 10 USDB renders as 10 sats. See
[docs/stablecoin-usdb.md](stablecoin-usdb.md).

## 34. A Spark token is identified by its identifier, never its name

Anyone can issue a token called
DePix. `KNOWN_TOKENS` in `tokens.ts` is what the app recognises by identifier (peg, mark, the
lookalike warning in `AddAssetScreen`), and `DEFAULT_TOKENS` is what every wallet lists at zero
balance. A held token always shows, and only a zero-balance catalog row can be hidden. What a person
adds or hides belongs to the wallet in front (`tokenPrefs.ts`, keyed by wallet id), and removing a
wallet drops its lists. A payment notice names a token only through `KNOWN_TOKENS`; any other goes
unnamed, with a line saying the app does not recognise it (`paymentNotice.ts`), which the arriving
pill, too narrow for it, only speaks to a screen reader.

## 35. Spark has no browsable token registry

A token is added only by its identifier, which
`sparkResolveToken` looks up through `getTokensMetadata`, so there is no search by name.
`TokenMetadata` carries no icon, so a token's logo is bundled with the app and keyed by identifier
in `AssetIcon`, and any other token shows a letter badge.

## 36. The wallet signs one statement under `satsfaction-widget:`, compact, and nothing else under it

Satsfaction's purchase page checks a link against the identity key its Spark address carries, so
`sparkSatsfactionLink` signs only the template of `satsfactionWidget.ts` and `sparkSignMessage`
refuses the prefix. Buy lists Satsfaction only once `SATSFACTION_PARTNER_ID` in `src/config.ts` is
set, and the app never calls Satsfaction's API. See [docs/satsfaction-widget.md](satsfaction-widget.md).

## 37. The SDK refuses to sign a message that starts with `breez-lnurl:`

That namespace is reserved,
and `signMessage` fails with `InvalidInput` before any request is made. Every statement the app
signs uses its own `voltz-<purpose>:v<n>` prefix (`voltz-domain:v1`, `voltz-push:v4`), which also
keeps those signatures from being replayed against the LNURL server, except Satsfaction's one
statement, whose prefix is Satsfaction's. See
[docs/breez-sdk-binding.md](breez-sdk-binding.md).

## 38. The SDK gives the current price, not a history

`listFiatRates()` returns one rate per
currency. The chart takes its shape from Kraken's keyless OHLC endpoint and is rescaled to end on
the SDK rate, and it lives on the asset screen rather than on Home. See
[docs/price-chart.md](price-chart.md).

## 39. An update banner cannot be told apart from a scam by its words, so the file has none

The
notice carries versions only: `updateNotice.ts` reads one signed file, whose banner strings and
store link are fixed in the app, and whatever else the file holds is ignored. Anything short of a
signed, readable answer shows nothing, nothing about the answer is stored, and neither the boot nor
the navigator imports it, so at no level can it stand between a person and their funds. The read
waits for Home's first frame and `@noble/curves` loads on first use through Metro's `inlineRequires`,
because the signature check is pure JS on the JS thread. A release moves `APP_VERSION` together with
`versionName` and `MARKETING_VERSION`, and `__tests__/appVersion.test.ts` holds them equal.

## 40. The age signal stops a new wallet and a purchase, never a wallet that exists

A minor's verdict
from `src/wallet/ageSignal.ts` refuses `addFirstWallet`, `addAndActivateWallet` and `buyInStore`,
and nothing else reads it, which `__tests__/ageSignal.test.ts` holds; any failure or absent answer
counts as nothing known. The verdict lives in memory for the launch and is never logged, written or
sent. See [docs/age-signal.md](age-signal.md).

## 41. The store link is a store app's own scheme, never https

An https link would add
`apps.apple.com` and `play.google.com` to the hosts the app calls. A simulator has no App Store, so
there the tap does nothing, and it needs a real device to prove.

## 42. Hermes has no `Intl.PluralRules`

Without it i18next picks `_one` for 1 and `_other` for
anything else in every language, while Jest on Node picks the CLDR category, so a plural form can
pass the suite and never show on a device. `src/i18n/pluralRules.ts` installs CLDR's rules for the
shipped languages, held to ICU by its test, and each locale carries a form for every category its
language uses. See [docs/i18n.md](i18n.md).

## 43. `.env` is compiled into the bundle

Metro caches the transformed module, so after editing
`.env` restart it with `npm start -- --reset-cache`, or the app keeps the old value.

## 44. A charge of unknown outcome is never prepared again before its deadline

Charging an authorization is a
pull the operator takes from the payer's balance. Sent again with the same prepared answer, byte for
byte, it is charged once, so a resume is safe. A new `preparePullPayment` for the same payer and token
is a different pull and can be charged beside the first. So `sparkCharge` writes the whole answer to
`pullInDoubt.ts` before the call, a write that fails sends nothing, and every resume sends the stored
record. While a pair has a record, or the file cannot be read, that pair is not prepared again.

A record ends when the answer settles the charge, and in no other case before the deadline. The
answers that settle it are `Completed` (received), `PreparedPullStale` (the operator never took the
pull), a refusal on the first call that nothing later changes (not enabled, not found, revoked,
expired, recipient not allowed, over the per charge limit), and a call that never reached the operator
(an exit hold, or a connection replaced before the call). Any other answer, and every refusal on a
resume, keeps the record until the deadline (`expiryTime` plus the SDK's 600 seconds plus 120 for the
phone's clock), read on the wall clock and, in the boot that prepared it, on the boot clock too, so
setting the clock forward does not shorten it. After the deadline an answered call with no end is the
final "Couldn't confirm", and Start over is offered there and nowhere earlier, except for a torn record,
which can be set aside at any time and is never cleared. A passed deadline alone frees nothing, and the
record stays until an answer settles it or the person starts over. On a resume the words say Not charged only
for `PreparedPullStale`, since a refusal there proves nothing about the first call.

The cases behind it: a refusal on a resume (the feature switch is checked before the stored transaction is
looked up, and a grant revoked after the first call is refused at signing) read as "not charged" would
let a second charge through; a clock refusal tested before `PreparedPullStale` hid a proof of not
charged; and a second `pullPayment` on one answer at the same time is held to one call in flight per wallet.
`__tests__/sparkPull.test.ts`, `__tests__/pullDeadline.test.ts` and `__tests__/allowance.test.ts` hold it.
See [docs/allowances.md](allowances.md).

## 45. React starts once per process, the cover clears on the app notification, and the notification center's delegate is set inside didFinishLaunching

With a scene manifest UIKit connects the window scene only after `didFinishLaunching` returns, and it
can release a scene while the process stays and connect another later. So three things live in
different places.

React Native's factory and the root it makes belong to the process: `AppDelegate` holds
`reactRoot`, and `SceneDelegate` starts React only when there is none. A scene that connects later
takes the same root, so a second start never runs a second JS app beside the first, and a link that
brings the scene back takes the warm way (`openURLContexts`).

The cover's away flag clears on `UIApplication.didBecomeActiveNotification`, observed from
`VoltzPrivacyCover.start()`, because React Native's `'active'` comes from that post and nothing orders
`sceneDidBecomeActive` before it. Cleared only in the scene callback, a return could read as a new
leave and leave the cover up. A scene that connects while a leave is pending calls `coverIfAway()`
before it is visible, and `detach()` lets a released scene's cover go while `away` and the stamp stay.

RNFB's `observe()` sets the notification center's delegate inside `didFinishLaunching`. Apple asks for
the delegate before launch finishes, or the tap that launched the app may not reach it, and RNFB's own
hook on `UIApplicationDidFinishLaunchingNotification` is not ordered against a scene's delivery.
`__tests__/sceneLifecycle.test.ts` holds all three. See [docs/app-lock.md](app-lock.md) and
[docs/push-notifications.md](push-notifications.md).

## 46. A card's OK is not a payment, its ERROR is not a refusal, and its server is a host the card's writer chose

A Lightning card touched to a charge is a link (`lnurlw`, LUD-03) to a server that pays whatever invoice
it is sent. Its OK comes before it pays, so it never shows Paid, which stays with the Lightning receive of
the charge's own invoice (trap 28). Its ERROR can come after a payment left or while one is in flight. The
LNbits Bolt Card extension answers "Payment failed or is still pending." and its withdraw extension
answers one ERROR for the payment and for every step after it, and no answer says which server wrote it.
So from the moment the invoice is sent the code is handed out. It takes no other card, whatever the server
answers, and only a failure before that moment lets the next card in.

The charge's own invoice is what the server is sent. The SDK's `lnurlWithdraw` takes no invoice and mints
a second one, which leaves two payable invoices for one sale.

An answer belongs to the tap that asked for it and to the code that tap was made for. After Cancel and a
new charge there is a code on screen again, so checking that some code is up lets the first card's answer
send the second sale's invoice. `cardStep` in `src/wallet/cardTap.ts` compares the tap itself, the code's
number and its invoice before it reads the answer, and the invoice sent is the one the tap was made with.

The SDK's `parse` files a server's refusal under `InvalidInput`, in the words "Lnurl error: endpoint
error:", and not under the `LnurlError` an LNURL payment throws, so `cardReadFailure` in
`src/wallet/errors.ts` reads the words. It takes a card only as its `lnurlw://` text, since a bare https
URL is no destination to it.

The host is the card writer's choice, so the app judges the whole URL with its own pattern (React
Native's `URL` finds a host in almost any text), asks https names only and keeps the second request on the
card's own host. The link and its `k1` let whoever holds them ask that server for money, so neither is
ever logged. `__tests__/cardTap.test.ts`, `__tests__/cardTapSource.test.ts` and
`__tests__/sparkCard.test.ts` hold it, and `__tests__/merchantCard.test.tsx` lands each answer late on the
real screen. See [docs/trust-model.md](trust-model.md).

## 47. A side inset is a physical side and a style's start is not

`useSafeAreaInsets()` answers in left and right, which are the sides of the glass. A style in `start` and
`end` follows the language. An inset passed straight to a start is right in English and lands on the
other side in Arabic and Hebrew, over a strip that needed nothing, while the content stays under the one
that did. `readingSides` in `src/hooks/useWindowLayout.ts` turns the pair over, and nothing else reads
`insets.left` or `insets.right`.

The two spellings do not live in one style either. Right to left, React Native writes `paddingLeft` over
`paddingStart`, `marginLeft` over `marginStart` and `left` over `start`, and clears the physical one
(`swapLeftAndRightInYogaStyleProps`), so a style with `paddingLeft: 24` and an inset in `paddingStart`
keeps the inset in English and loses it in Arabic. The helper reads the padding a style already asks for
and adds the inset to it, and it reads the start, end, horizontal and plain spellings alone.

The suite draws left to right unless a case asks otherwise, and a phone held upright has no side inset, so
neither half shows by itself.
`__tests__/windowLayout.test.tsx` holds the closed list of the files that pad by left or right, and of
those that read a window's width or a side inset by themselves.

## 48. The font scale is not how large a text is drawn

iOS, and Android before 14, multiply every size by the one scale. From Android 14 the system reads each size
off a table that grows small type more than large type and that changes between releases. At 200%, 14 is drawn
at 26, 16 at 28 and 40 at 47. From 105% to 150% type of 14 grows more than the scale itself, to 22 at 150%, so
`leading * fontScale` is wrong both ways: at 200% it holds 96 for a money figure that takes 56, and at 150% it
holds 30 for a caption that takes 31.4, whose line then pushes what stands under it.

A height, a width or a threshold that depends on a text comes from `useTextSizes` (`components/Text.tsx`),
which names the size of the text and its cap: `line` for a leading, `drawn` for the type, `growth` for what is
divided by the text size. A text on the leading of a larger one counts by the larger. The numbers come from
the device (`src/textSize.ts`), never from a table in the app, since Android 16 changed the one of Android 14.

A box as tall as its line has a second edge. React Native rounds a line up to a whole pixel, and a figure that
shrinks to fit is measured against the box in height too. The line does not shrink with the type, so one a
fraction of a pixel over its box takes an amount of money down to 4pt. `EntryFigure` asks for its line a pixel
short for that.

A suite sees none of this in the default window, where one multiplier says it all, so a room is tested under
the tables of `__tests__/support/textSizeTables.ts` against numbers worked out by hand.
`__tests__/textRoom.test.tsx` holds the rooms, `__tests__/entryFigure.test.tsx` the pixel, and the lint
refuses the scale outside the two files that read it.
