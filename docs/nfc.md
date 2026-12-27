# NFC

A **Tap** chip on the Send screen reads an NFC tag carrying a destination (a `bitcoin:` or
`lightning:` URI, or an invoice or address as text), fills the field and moves the screen to review.
Receive has no NFC. On Android a card written as a `lightning:` link also opens the app from outside
Send, described under "A card touched outside Send".

## Code

- `wallet/nfc.ts`, `nfcState()`, `openNfcSettings()`, `readNfcDestination()`, `cancelNfcRead()`,
  `isNfcSheetTimeout()` and `listenForCards()`, isolating `react-native-nfc-manager` the way
  `wallet/spark.ts` isolates the SDK. `isNfcSheetTimeout()` tells the iPhone's sheet closing on its own
  time from a read that failed. Tests in `__tests__/nfc.test.ts`.
- `SendSpark.tsx` hides the chip where the phone has no NFC or the check fails. With NFC switched
  off (Android only, since the library answers enabled on iOS) the chip says to turn it on and a tap
  opens the system NFC setting (`goToNfcSetting`) instead of reading. The state is asked again on
  every focus, on every return to the app and when the quick settings over the app hand focus back,
  so NFC switched on shows the reading chip without reopening Send. A cancelled read is silent. The
  chip has its own row, since a fourth chip in the row of three spills its label on a 360dp phone.
- `hooks/useNfcRead.ts` runs a read as a person sees it, and `components/NfcReadSheet.tsx` is the
  sheet Android shows while it waits for a tag, since Android gives a waiting read no interface of
  its own. iOS draws its own system sheet. Cancel, the back gesture and leaving the screen all end the
  read (`__tests__/nfcReadSheet.test.tsx`).
- An `nfc` icon in `TabIcon`, and the `send.nfc`, `send.nfcOff`, `send.nfcSettingsFailed` and
  `send.nfcFailed` strings.
- On Android, `AndroidManifest.xml` carries `uses-permission NFC` and `uses-feature nfc
  required=false`.
- On iOS, `Info.plist` carries `NFCReaderUsageDescription`, and
  `ios/VoltzWallet/VoltzWallet.entitlements` carries `com.apple.developer.nfc.readersession.formats`
  set to `["TAG"]`. `TAG` and not `NDEF`, because the library reads NDEF through an
  `NFCTagReaderSession`, and App Store uploads that ask for `NDEF` have been refused with "NDEF is
  disallowed" (Apple Developer Forums, thread 781403). A device build needs the NFC capability in its
  provisioning profile, which automatic signing adds from the entitlement as **Near Field
  Communication Tag Reading**.
- `Info.plist` also lists the two application identifiers of the NFC Forum Type 4 NDEF application
  under `com.apple.developer.nfc.readersession.iso7816.select-identifiers`. Apple's page for
  `NFCISO7816Tag` asks for the list before it delivers an ISO 7816 tag, such as an NTAG 424 DNA card.
  Its page for `NFCMiFareTag` says a DESFire card left out of the list arrives as MIFARE, and nothing
  found says which of the two an unlisted NTAG 424 DNA gets. `D2760000850101` (mapping version 2)
  comes before `D2760000850100` (version 1) because one person in Apple Developer Forums thread 651506
  saw no tag with the two the other way round. Type 2 stickers (NTAG213, 215, 216) need no entry.
  `__tests__/nfcPlist.test.ts` holds the list and the entitlement.

## The library is loaded only when its native module is linked

`react-native-nfc-manager` runs `new NativeEventEmitter(NativeModules.NfcManager)` as it loads.
Without the pod installed, `NativeModules.NfcManager` is `undefined` and `new NativeEventEmitter()`
requires a non-null argument. A try/catch does not hold this, because Metro's dev loader
(`guardedLoadModule`) reports the init throw straight to LogBox, a red screen, before the catch is
reached. So `wallet/nfc.ts` checks `NativeModules.NfcManager` before requiring, and without the native
module the library is never loaded, so NFC reads as unavailable, the chip disappears, and no screen
crashes. Linking it takes `npx pod-install ios` and a rebuild, since a Metro reload is not enough.

## A card touched outside Send

On Android, `MainActivity` takes `NDEF_DISCOVERED` for the `lightning` scheme, so touching such a card
to the unlocked phone offers Voltz among the apps that can open it. The link then goes where a tapped
`lightning:` link goes. React Native's Linking reads both actions (`IntentModule.kt`,
`ReactHostImpl.kt`), and `wallet/deeplink.ts` holds it until the unlock and hands it to Send, which
pays nothing on its own. `__tests__/androidActivity.test.ts` holds the filter to that one scheme.

- A card written as **text** is not offered. Text reaches an app through a `text/plain` filter, which
  would list Voltz for every text tag there is, and it carries no link for Linking to read. It is
  read from Send only.
- From Android 16 the person can stop an app from opening by NFC, under Settings, Apps, Special app
  access, Launch via NFC.
- From Android 17 an app that targets an SDK above 36 receives the intent only through an activity that
  requires `android.permission.DISPATCH_NFC_MESSAGE`. `MainActivity` cannot require it, since the
  launcher opens the same activity, so raising the target SDK past 36 moves this filter to an
  `activity-alias` of its own.
- iOS reads a card outside the app only when it carries an `https` link the app is associated with,
  so nothing opens there.

## Listening in charge mode

`listenForCards(onTag)` in `wallet/nfc.ts` keeps the Android reader on, so a card touched to the phone
is read with nothing pressed first. Its one caller is `hooks/useChargeCard.ts`, on the charge screen
([merchant-mode.md](merchant-mode.md), "A card at the counter"). `onTag` gets the first address on each
tag, picked by the rule Send's read uses, or null for a tag with none, such as a bank card.

It registers the library in reader mode, not in the foreground dispatch Send's read uses. Foreground
dispatch pauses the activity on every tag, and the app covers its screen on a pause it did not start
([app-lock.md](app-lock.md)), so each card would raise the cover over the code. Reader mode also keeps
Android from opening another app for the same card.

- `listenForCards` answers at once with a session of two parts. `ready` answers true once the reader
  listens and false when it never will, and never rejects. `stop()` ends it.
- The library turns the reader off when the activity pauses and on again when it resumes, for as long
  as it is registered. A trip away needs nothing from the caller, and a session nobody stops outlives
  its screen, so the screen that starts one stops it as it leaves.
- One session at a time, and never beside a read. While a session is held `readNfcDestination` answers
  `busy`, and a session asked for during a read or another session registers nothing and answers false.
- Every change of the library's registration runs in one queue, a read's release included. A stop that
  lands before, during or after the registration ends unregistered, and what comes next waits for the
  change before it. Android takes a second to release a read.
- A tag reported after `stop()` reaches nobody, whether or not the library has unregistered by then.
- A registration that fails frees the reader, so the caller can ask again.

It is for Android only. On iOS the same library call opens an `NFCNDEFReaderSession`, which needs the
`NDEF` format the entitlement above leaves out, and Core NFC reads only inside a sheet the app opens.
An iPhone reads a card with `readNfcDestination`, one press for each card, and `useChargeCard` never
registers there.

## Trying it on a device

The iOS simulator has no NFC and the Android emulator does not read a tag, so a read needs a physical
phone with NFC on, an iPhone 7 or newer on iOS.

- Write an NDEF tag with `lightning:<invoice>` or `bitcoin:<address>`, using something like NFC
  Tools.
- Touch it to the phone with Send open. The destination field fills and review opens. Cancelling the
  read shows no error.

Jest covers the module, the hooks and the sheet. On Send a Galaxy S23 and an iPhone have each read a text
record from an NTAG 424 DNA card. No card has been read in charge mode on a device yet.
