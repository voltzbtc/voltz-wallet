# AGENTS.md

Voltz Wallet is a self-custody Bitcoin wallet for iOS and Android, written in React Native and
TypeScript on the Breez SDK Spark. It holds bitcoin and Spark tokens (USDB, DePix and any token added
by its identifier), and it sends and receives over Spark, Lightning and on-chain Bitcoin. This file is
the working guide for anyone changing the code, person or agent. `CLAUDE.md` imports it.

## Invariants

Three rules outrank convenience, UX and deadlines. They are set out in
[docs/principles.md](docs/principles.md), and what each party can and cannot do is in
[docs/trust-model.md](docs/trust-model.md).

1. The wallet's private key is created on the device and never leaves it. No server run by the
   project receives a mnemonic, a seed, a key, a passkey or a passkey's PRF output, whatever the
   feature. A passkey wallet derives its mnemonic on the device from the user's passkey, which the
   user's own Apple or Google account may sync, end to end encrypted, and which the project never
   receives.
2. The project takes custody of nothing, fiat included. Bitcoin bought through Moonpay (`BuyScreen`,
   a tab on Android only) is delivered straight to the wallet's own address.
3. The app adds no spread to a swap, a conversion or an exchange rate. What it sells has a fixed
   price.

UI copy in every language never uses words that name custody or brokerage, such as bank, deposit and
withdraw as financial acts, trade, exchange or broker. `__tests__/locales.test.ts` holds every locale
to a list for its language.

## Stack

- React Native 0.86 on the New Architecture with Hermes, TypeScript, Node 22.11 or later.
- Breez SDK Spark (`@breeztech/breez-sdk-spark-react-native`) as the only wallet engine.
- React Navigation, i18next with react-i18next, react-native-keychain, react-native-svg.
- Jest with react-test-renderer, and Stryker for mutation runs over `src/wallet`.

## Commands

```bash
npm run setup                 # npm ci, the SDK's native artifacts, Firebase placeholders, the record verifier's
                              # artifacts when native/dnssec/artifacts.json pins them. Never npm install
cp .env.example .env          # then fill in BREEZ_SPARK_API_KEY
bundle install && (cd ios && bundle exec pod install)   # iOS, after native dependency changes

npm start                     # Metro. Add -- --reset-cache after any change to .env
npm run ios                   # macOS with Xcode
npm run android

npx jest                      # the whole suite, or npx jest <files> for a subset
./scripts/typecheck.sh        # the type check. Never run tsc directly
npx eslint .
node scripts/check-secrets.mjs  # no seed, key, filled API key or home path in tracked files
npm run mutate                # Stryker over src/wallet, slow
(cd native/dnssec && cargo test)  # the record verifier crate; CI builds its artifacts, so the app needs no Rust
```

CI runs `./scripts/typecheck.sh`, `npx eslint .` and `npx jest --ci` (`app-check`), and
`node scripts/audit-gate.mjs` and `node scripts/check-secrets.mjs` (`app-audit`), on every pull
request and on every push to `main`. `device-smoke` builds a debug APK and checks that the app starts
on an Android emulator, on manual dispatch only; the same walk runs locally with
`node scripts/device-smoke.mjs --android --boot-only` before a release.

## Source layout

```
App.tsx                 boot, PIN gate, RTL direction check
src/
  config.ts             the only module that reads '@env'
  theme.ts              design tokens (space, radius, colors, font, touch, motion)
  i18n/                 i18next setup, the language list and locales/ with 24 locales
  wallet/               logic kept out of components and tested directly
  hooks/  navigation/  components/  screens/
  assets/               bundled flags, asset and network marks, logos
native/dnssec/          the Rust crate that proves a BIP-353 record on the device
__tests__/  __mocks__/  the suite, and the native and ESM-only modules replaced under Jest
scripts/                type check, audit gate, secret check, design metrics, device smoke
docs/                   engineering notes
```

What each module of `src/wallet` holds is in [docs/source-layout.md](docs/source-layout.md); look there
before adding one. Many are the single reader or single writer of a bridge, host or file, and nothing
else goes around them. `secureRandom.ts` is the one source of random bytes, `chainRelay.ts` the one
reader of the public chain hosts, `exitPlan.ts`, `batchInDoubt.ts`, `merchantMode.ts`,
`securityWait.ts` and `streetGuard.ts` the one writer of their record, and `wordsGuard.ts` the one
reader of words for a screen.

## Architecture rules

- **Screens never talk to the SDK.** `src/wallet/spark.ts` and `src/wallet/passkey.ts` are the two
  modules that import `@breeztech/breez-sdk-spark-react-native`, and `passkey.ts` is the one reader of
  its `passkey-prf-provider` entry, reached from inside a function so that a device below the minimum
  never loads it. Everything else calls their functions and reads the UI-shaped types they return.
- **Logic that can run outside React lives in `src/wallet/*.ts`** and is tested there, not inside a
  component. Backup verification, amount validation and currency formatting are tested this way.
- **One engine.** Each money rail is a thin wrapper that forwards to its Spark screen (`SendScreen`
  renders `SendSpark`, and the same holds for Receive, Redeem and Convert).
- **Store purchases go through `src/wallet/store.ts`.** Names and domain years are sold through the
  App Store and Google Play by one thin native module per store (`specs/NativeVoltzStore.ts`,
  `ios/VoltzWallet/Store/`, `android/app/src/main/java/app/usevoltz/store/`), and `store.ts` is its
  only reader, as `spark.ts` is for the SDK. The gateway opens an order before the store's sheet, asks
  the store itself whether the purchase was paid, and delivers; the device never consumes a Play
  purchase and never finishes an App Store transaction on its own verdict. A build sells in sats only
  when it is a development build whose `.env` says `direct` (`distributionFor` in `src/config.ts`).
  Detail in [docs/store-bridge.md](docs/store-bridge.md).
- **`src/config.ts` is the only reader of `@env`.** The dotenv Babel plugin inlines values at build
  time, so the rest of the code depends on functions that tests can mock.
- **UI takes its sizes and colours from `src/theme.ts`.** Read
  [docs/design-system.md](docs/design-system.md) before touching UI. No component has an outline in
  any state: an outline, a raw colour and a literal number in any `border*Radius` are lint errors, and
  surfaces separate by fill and space. The one line is a row divider, from `dividerBottom` and
  `dividerTop`. Every input is `Field`, every list search `SearchField`, every switch `Toggle`, and a
  title the screen draws is `ScreenTitle`. Loading states use `components/Skeleton.tsx`, never an
  `ActivityIndicator` or a "Loading" string. The one spinner is the pull gesture's own
  (`hooks/usePullRefresh.tsx`), over content that stays on screen, and a pull never shows a skeleton. Glass surfaces use `LiquidGlassView` and fall back to
  a plain fill when `isLiquidGlassSupported` is false (Android, iOS below
  26). "Liquid Glass" is Apple's UI material and is unrelated to any Breez SDK.
- **The theme is chosen at runtime, so a colour is read, never imported.** The person picks Dark,
  Light or the phone's under Appearance, kept per device, Dark until they pick. Styles come from
  `makeStyles` and colours from `useColors()` in `hooks/useTheme.tsx`; importing `palettes` or
  `themes` is a lint error outside the files that pin one (the camera, the address card and
  the receipt pin the dark, and the receipt on paper the light); the splash is pinned by a
  `ThemeScope` in `App.tsx`. Text and icons take the
  accent's ink, and a shape under black content takes its fill (`useAccent()`), since the brand
  orange is too light to read as text on the light ground. The native cover and the Android
  navigation bar follow the night mode the app sets; the launch screens stay black. An Android
  keyboard follows the phone's own mode, which no app setting reaches.
- **Every UI string goes through i18next**, and numbers, currency and dates follow the locale. The
  rules are in [docs/i18n.md](docs/i18n.md).

## Traps

Each of these breaks something without breaking the suite. The line here is the rule; why it holds,
and the cases behind it, are under the same number in [docs/traps.md](docs/traps.md). Read that entry
before changing the code a trap names, and change both files together.

1. **The binding's types outrank the SDK documentation's examples.** Open the `.d.ts` before using a
   new method: `balanceSats` is a `bigint`, and events are tagged unions read through `.tag` and
   `.inner`. [breez-sdk-binding](docs/breez-sdk-binding.md)
2. **The SDK's native artifacts are not checked against the package version.** The download skips
   itself when the directories exist. An Android `checksum mismatch` at startup is diagnosed in
   [breez-sdk-binding](docs/breez-sdk-binding.md).
3. **A second Rust library beside the Breez SDK is a dynamic framework on iOS**, never a static one,
   or the app does not link. [supply-chain](docs/supply-chain.md)
4. **Dependencies install with `npm run setup`**, never a plain install, which skips the native
   artifacts while the JavaScript tests still pass. [supply-chain](docs/supply-chain.md)
5. **A release build is never signed with the debug key.** It fails on purpose without
   `android/keystore.properties`. [release-signing](docs/release-signing.md)
6. **A release ships arm64-v8a and armeabi-v7a only**, passed as `-PreactNativeArchitectures`; any
   other list fails the build.
7. **Storage and entropy hardening needs a real device.** `SECURE_HARDWARE` makes wallet creation
   fail on devices without a TEE, and `seed.ts` refuses a seed whose randomness falls back to
   `Math.random`. Validate any stricter rule on hardware before it lands.
8. **Screens are never frozen.** No `enableFreeze`, no `freezeOnBlur`: with React 19 the JS thread
   loops and every timer stands still.
9. **An animated view's resting value reaches React late** on Reanimated before 4.5.3, so the drawer
   can be drawn closed while its status is open. A test holds the installed version.
10. **iOS reports a capture and cannot stop one.** A screen that draws words goes through
    `useScreenCapture`. Android blocks one only where asked, so a screen that draws or takes words, a
    passphrase or a PIN is wrapped in `SecretScreen`, the secret inside it. Words and passphrases
    never go in a Modal, which Android does not mark as sensitive.
11. **A decoded image is a scanned code.** Its text goes through `submit` in `ScanScreen`, never to
    a confirm, and an image with two different codes answers neither.
12. **iOS offers to save a passphrase as a password**, which puts it in iCloud Keychain. Every
    secure field carries `textContentType="oneTimeCode"`; `none` does not stop it.
13. **Pasting into a controlled `TextInput` does not fire `onChangeText`.** The field needs a Paste
    button that reads the clipboard through the same path as typing. A unit test does not see this.
14. **On iOS the read that shows the paste prompt can return an empty string.** An empty read is
    nothing to do, never an error.
15. **On Android 15 and later `adjustResize` does nothing.** A field or footer stays above the
    keyboard only through `keyboard` on `Screen` or `Sheet`. An emulator on Android 14 or earlier
    hides the problem.
16. **The leave is stamped and covered natively, and JS only decides.** Never draw the cover or time
    the leave from a JS `'background'` handler; on iOS the callback is `sceneDidEnterBackground`, not
    the app delegate's. Every Modal calls `useCloseOnLock`, and a prompt or picker the app starts goes
    through `asOwnActivity`. [app-lock](docs/app-lock.md)
17. **Switching wallets does not reconnect the SDK.** A flow that switches and then calls the SDK
    without navigating uses `switchWalletAndConnect`, or it signs with the previous wallet. The
    pointer moves only through `activate`, never a bare `setActiveWallet`.
18. **A listed wallet can have no seed on the device**, since the registry crosses in an iCloud
    backup and seeds do not. `activate` asks `hasSeedFor` first. A read that throws is not an absent
    seed, and moves nothing. The words of a listed wallet take that wallet's id back.
    [trust-model](docs/trust-model.md)
19. **A file whose loss costs wallets or money is never written in place.** It goes through
    `src/wallet/durableFile.ts`, which throws `UnreadableFile` rather than answer empty. A read the
    platform refuses is not a torn file: it is never set aside or written over, and a screen that
    guards a payment treats it as a record it could not read. An unreadable `wallets.json` is set
    aside, never deleted.
20. **A balance read before the first sync is the last sync's figure, however old.** Show a balance,
    or an empty payment list, as current only when `sparkGetWalletInfo` says `synced`; keep the
    skeleton while `waiting`, mark it when `stale`, and re-read through `useSyncRefresh`.
    `lastSyncedAt` never makes a figure current, an unset `lastSyncError` proves nothing, and
    neither does a pull that resolves. [breez-sdk-binding](docs/breez-sdk-binding.md)
21. **A figure that skips a holding is not the available balance.** Home names its figure the
    available balance only when `walletFiatTotal` values every nonzero holding; otherwise it shows the
    bitcoin balance under its own label. A sats figure that includes tokens carries the approximate mark.
22. **An empty address read is not an empty wallet.** A wallet holds one address, so registering is
    replacing. One that remembers a name never mints over it, and asks the gateway first
    (`src/wallet/nameState.ts`); no answer claims the remembered name back. Every register, transfer
    claim and delete runs inside `inAddressTurn`.
23. **The SDK's passkey provider does not fit its own bridge**, and can take the app down when a
    sheet is closed. Only `bridgedProvider` in `passkey.ts` crosses; never build `PasskeyClient`
    without a provider. [passkey](docs/passkey.md)
24. **`PASSKEY_LIVE` and `VoltzWallet.entitlements` change in one commit.** Changing the relying
    party, its name or the label leaves every passkey without its wallet.
25. **An exit's plan is the one record of it, and preparing the same leaves again starts a rival.**
    The plan goes to disk before the first transmission, only `exitPlan.ts` writes it, and a failed
    write sends nothing. While it is alive, or unreadable, that wallet refuses every spend, receive,
    address change, removal and new exit, and runs no leaf optimization or stable balance. Starting
    over names the same leaves, never `All`. Read [emergency-exit](docs/emergency-exit.md) before
    touching any of it.
26. **`parse` answers the same for an address that does not exist and for a network that is down.**
    Nothing calls an address wrong before checking the connection, and only a 400, 404 or 410 to
    `verifyLightningAddress` denies one. Text with an `@` waits for `couldBeAddress` before it
    reaches `parse`.
27. **A token batch has no idempotency key, so only a proven refusal clears it.** The record in
    `batchInDoubt.ts` is written before `sendBatch`. Any error but the two proven refusals keeps it
    and throws `BatchOutcomeUnknown`, and the screen offers History and Start over, never a retry.
    [batch-send](docs/batch-send.md)
28. **A charge is Paid only by a Lightning receive of its own invoice, so its invoice carries no
    Spark route hint.** `preferSparkOverLightning` stays false.
    [merchant-mode](docs/merchant-mode.md)
29. **A spend above the street limit goes out only with an approval made for it.** Every SDK call in
    `spark.ts` that takes money out passes `passStreet` and notes the ledger before the call.
    [street-protection](docs/street-protection.md)
30. **The wallet list a screen reads is the session's.** A screen never imports `loadAllWallets`,
    which has a closed list of importers. Only the real PIN, or a biometric unlock in the full
    session, clears the shared failure count. [decoy-pin](docs/decoy-pin.md)
31. **Words reach a screen only through `readWordsFor`**, never `loadSeedFor` or
    `loadPassphraseFor`. A read that fails shows nothing, and the security wait ends only on the
    boot clock. [app-lock](docs/app-lock.md)
32. **An empty contact list is proof of nothing until the read answered.** The SDK refuses no
    duplicate, so a failed read must not look like a new address; `useContacts` says whether it
    answered.
33. **Token amounts are in the token's base units, fees included.** USDB has 6 decimals and DePix 8.
    `SparkSendQuote.amount` and `.fee` are sats only when `tokenIdentifier` is undefined. In
    `SparkCrossChainQuote`, `amountIn` is in its `source`'s unit, `feeSat` is sats, `estimatedOut`
    and `feeAmount` are the destination's base units. History reads `details.tag === 'Token'`.
    [stablecoin-usdb](docs/stablecoin-usdb.md)
34. **A Spark token is identified by its identifier, never its name.** Anyone can issue a token
    called DePix. Only `KNOWN_TOKENS` is recognised, a notice leaves any other unnamed, and a held
    token always shows.
35. **Spark has no browsable token registry.** A token is added only by its identifier, and its logo
    is bundled in `AssetIcon`.
36. **The wallet signs one statement under `satsfaction-widget:`, compact, and nothing else under
    it.** `sparkSignMessage` refuses the prefix, and the app never calls Satsfaction's API.
    [satsfaction-widget](docs/satsfaction-widget.md)
37. **The SDK refuses to sign a message that starts with `breez-lnurl:`.** Every statement the app
    signs uses its own `voltz-<purpose>:v<n>` prefix, except Satsfaction's one.
    [breez-sdk-binding](docs/breez-sdk-binding.md)
38. **The SDK gives the current price, not a history.** The chart's shape comes from Kraken and ends
    on the SDK rate. [price-chart](docs/price-chart.md)
39. **An update banner cannot be told apart from a scam by its words, so the file has none.** It
    carries versions only, anything short of a signed, readable answer shows nothing, and neither
    the boot nor the navigator imports it. A release moves `APP_VERSION`, `versionName` and
    `MARKETING_VERSION` together.
40. **The age signal stops a new wallet and a purchase, never a wallet that exists.** A failure
    counts as nothing known, and the verdict is never logged, written or sent.
    [age-signal](docs/age-signal.md)
41. **The store link is a store app's own scheme, never https**, which would add hosts the app
    calls. It needs a real device to prove.
42. **Hermes has no `Intl.PluralRules`**, so a plural can pass Jest and never show on a device.
    `src/i18n/pluralRules.ts` installs the rules, and each locale carries every category its
    language uses. [i18n](docs/i18n.md)
43. **`.env` is compiled into the bundle.** After editing it, restart Metro with `npm start --
    --reset-cache`.
44. **A charge of unknown outcome is never prepared again before its deadline.** A pull sent again with
    the same prepared answer charges once, a new prepare for the same payer and token can charge twice.
    `pullInDoubt.ts` holds the whole answer on disk before `pullPayment`. Only an answer that settles
    the charge frees the pair, or Start over once the deadline has passed. [allowances](docs/allowances.md)
45. **React starts once per process, the cover clears on the app notification, and the notification
    center's delegate is set inside `didFinishLaunching`.** UIKit connects the scene after launch
    returns and can release it and connect another in the same process, so `SceneDelegate` reuses
    `AppDelegate.reactRoot` and never starts React twice. `UIApplication.didBecomeActiveNotification`
    clears the cover's away flag, since nothing orders it against `sceneDidBecomeActive`. RNFB's
    `observe()` runs in `didFinishLaunching` because the tap that launched the app may miss a delegate
    set later. [app-lock](docs/app-lock.md), [push-notifications](docs/push-notifications.md)
46. **A card's OK is not a payment, its ERROR is not a refusal, and its server is a host the card's
    writer chose.** Once a card's server is sent a code's invoice, that code takes no other card. Only
    `cardTap.ts` sends it, and every answer goes through `cardStep`, which drops one whose tap or code is
    no longer there. [trust-model](docs/trust-model.md)
47. **A side inset is a physical side and a style's start is not.** Only `useWindowLayout.ts` turns one
    into the other. An inset is written as a start or an end, never in a style that also has the left or
    right spelling, which right to left replaces it. [design-system](docs/design-system.md)
48. **The font scale is not how large a text is drawn.** From Android 14 small type grows more than large
    type, by a table of the system's, and type of 14 can grow more than the scale itself. A room held for a
    text comes from `useTextSizes`, by the size of that text and its cap, never from a scale read off the
    window. [design-system](docs/design-system.md)

## Tests

- Pure logic in `src/wallet/*.ts` is tested with negative and edge cases, not only the happy path.
- Flow tests drive the real components (the whole onboarding, for example), not isolated functions.
- A fixed bug gets a test that fails without the fix. Break the implementation on purpose and watch
  the test go red before trusting it.
- Jest runs against the mocks in `__mocks__/`. Keychain, entropy, rendering and the SDK connection
  are only exercised on a device or simulator, so a claim that something works on a device needs a
  run there.

Conventions and known traps of the suite are in [docs/testing.md](docs/testing.md).

## Commits and pull requests

A commit message explains why the change exists, naming the defect or need behind it and what was
ruled out.
Checks to run before a pull request are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Further reading

- [docs/traps.md](docs/traps.md), every trap above in full
- [docs/source-layout.md](docs/source-layout.md), what each module holds
- [docs/custom-domain.md](docs/custom-domain.md), lightning addresses on a domain of your own
- [docs/passkey.md](docs/passkey.md), a wallet whose words come from a passkey, and what the bridge
  to the SDK's provider has to fix
- [docs/onboarding.md](docs/onboarding.md), the first-run stages and what going back does in each
- [docs/firebase.md](docs/firebase.md), the Firebase files kept out of git and their placeholders
- [docs/push-notifications.md](docs/push-notifications.md), the notices sent while the app is closed,
  and the provider's payment webhook
- [docs/spark-notice.md](docs/spark-notice.md), the notice for Spark payments, the Voltz reader a wallet
  names for it and how off is made true
- [docs/nfc.md](docs/nfc.md), reading a destination from an NFC tag, on Send and, on Android, outside it
- [docs/onchain-address.md](docs/onchain-address.md), a new on-chain address after each use, and the record of
  those handed out
- [docs/address-card.md](docs/address-card.md), sharing the lightning address as an image card and as text
- [docs/receipt.md](docs/receipt.md), the receipt of a completed payment, what it states and what it never does
- [docs/payment-notes.md](docs/payment-notes.md), the private note on a payment, where it is kept and
  what never reaches it
- [docs/history-export.md](docs/history-export.md), the wallet's history as a CSV for a tax tool, its
  columns and what never happens
- [docs/batch-send.md](docs/batch-send.md), paying several people in one token payment, its rules and
  the doubt that is never retried
- [docs/merchant-mode.md](docs/merchant-mode.md), charge mode at a counter, when it says Paid and how
  it is left
- [docs/allowances.md](docs/allowances.md), authorized charges, the balance for charges in a second account,
  and the charge whose outcome is unknown
- [docs/store-bridge.md](docs/store-bridge.md), the App Store and Google Play bridge and its tests
- [docs/data-deletion.md](docs/data-deletion.md), deleting a wallet's data at Voltz and the mark that holds it
- [docs/emergency-exit.md](docs/emergency-exit.md), moving funds on-chain without the operators
- [docs/lnurl-auth.md](docs/lnurl-auth.md), signing in to a site with the wallet, and why a restored
  wallet meets the same account while another wallet does not
- [docs/app-lock.md](docs/app-lock.md), the PIN asked again after time away, and the native cover before it
- [docs/age-signal.md](docs/age-signal.md), the stores' age signal and the two things a minor's verdict stops
- [docs/satsfaction-widget.md](docs/satsfaction-widget.md), buying with Pix on Satsfaction's page, the link the
  wallet signs and the way back
- [docs/gifts.md](docs/gifts.md), gift cards and top-ups on Bitrefill's site, Android only, paid through
  Send's review
- [docs/store-review.md](docs/store-review.md), the store's review card and the quiet moment it waits for
- [docs/street-protection.md](docs/street-protection.md), the limit above which a spend asks the
  biometric, the gate in spark.ts and its ledger
- [docs/decoy-pin.md](docs/decoy-pin.md), the second PIN that opens one wallet, its session and its
  shared failure count
- [docs/breez-sdk-binding.md](docs/breez-sdk-binding.md), [docs/i18n.md](docs/i18n.md),
  [docs/testing.md](docs/testing.md)
- [docs/versioning.md](docs/versioning.md), which number rises in a release and every place it is written
- [docs/design-system.md](docs/design-system.md), [docs/supply-chain.md](docs/supply-chain.md),
  [docs/release-signing.md](docs/release-signing.md)
