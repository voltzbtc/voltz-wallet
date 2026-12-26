<p align="center">
  <a href="https://www.usevoltz.app"><img src="docs/images/banner.png" width="100%" alt="Voltz Wallet. Your bitcoin, every day. Self-custody on your own phone. Don't trust. Verify."></a>
</p>

<h1 align="center">Voltz Wallet</h1>

<p align="center">
  A self-custody bitcoin wallet for iOS and Android, built on the Breez SDK Spark.<br>
  The keys are created on your phone and never leave it.
</p>

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=app.usevoltz"><img src="https://img.shields.io/badge/Google%20Play-download-FF7A00?logo=googleplay&logoColor=white" alt="Download on Google Play"></a>
  <a href="https://github.com/voltzbtc/voltz-wallet/releases/latest"><img src="https://img.shields.io/github/v/release/voltzbtc/voltz-wallet?label=APK&color=FF7A00&logo=android&logoColor=white" alt="Latest Android release"></a>
  <a href="https://github.com/voltzbtc/voltz-wallet/actions/workflows/app-check.yml"><img src="https://github.com/voltzbtc/voltz-wallet/actions/workflows/app-check.yml/badge.svg?branch=main" alt="app-check"></a>
  <a href="https://github.com/voltzbtc/voltz-wallet/actions/workflows/app-audit.yml"><img src="https://github.com/voltzbtc/voltz-wallet/actions/workflows/app-audit.yml/badge.svg?branch=main" alt="app-audit"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-231F20" alt="License PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <a href="https://www.usevoltz.app">Website</a> ·
  <a href="#features">Features</a> ·
  <a href="#security-model">Security</a> ·
  <a href="#getting-started">Build it</a> ·
  <a href="#documentation">Documentation</a>
</p>

<br>

<p align="center">
  <img src="docs/images/send.png" width="23%" alt="Send, with the amount, the fee and the total before confirming">
  &nbsp;
  <img src="docs/images/receive.png" width="23%" alt="Receive, with a lightning address and its QR code">
  &nbsp;
  <img src="docs/images/charge.png" width="23%" alt="Charge mode, a QR code for an amount at a counter">
  &nbsp;
  <img src="docs/images/light.png" width="23%" alt="Home in the light theme, with bitcoin and USDB">
</p>

## Get the app

- **Android** is on [Google Play](https://play.google.com/store/apps/details?id=app.usevoltz). The
  same version is a signed APK under [Releases](https://github.com/voltzbtc/voltz-wallet/releases/latest),
  with its checksums.
- **iPhone** is not on the App Store yet. The app runs on iOS from this repository, and
  [Getting started](#getting-started) has the steps.

## Features

### Pay and get paid

- **One balance, three networks.** Send and receive over Spark, Lightning (invoices, LNURL and
  lightning addresses) and on-chain Bitcoin. The scanner reads any of them from the camera or from an
  image, and Send also reads an NFC tag.
- **A lightning address for every wallet**, `name@usevoltz.app`, that receives while the app is closed.
  Other names, and addresses on a domain of your own such as `name@pay.example.com`, are in-app
  purchases.
- **Charge mode for a counter.** The phone only charges, says Paid when the invoice is paid, and needs
  the PIN to leave.
- **Receipts** to share as an image or as text, **private notes** that stay on the phone, and the
  **history as a CSV** for a tax tool.
- **Several people in one payment**, for a Spark token.
- **Sign in to websites** that accept Lightning login, without a password.

### Hold dollars next to bitcoin

- **USDB**, the dollar stablecoin on Spark, sits beside bitcoin. Converting between the two, and USDC
  or USDT from other networks, goes through an outside provider and stops while that provider is down.
- **Any Spark token** can be added by its identifier, with a warning when its name imitates a known one.

### Stay in control

- **Your words or your passkey.** Start from a BIP39 recovery phrase, with an optional passphrase and
  dice rolls for its entropy, or from a passkey on devices that support it. Several wallets can live on
  one phone.
- **A lock that holds.** PIN or biometrics, asked again after two minutes away. The app is covered in
  the app switcher, and the recovery words are hidden while the screen is recorded.
- **Street protection** asks for biometrics above a limit you set, and a **decoy PIN** opens a single
  wallet.
- **An emergency exit.** If the Spark operators stop serving the wallet, its bitcoin can move to the
  Bitcoin chain, with the network fees paid from another wallet. Tokens do not leave this way.

### On Android

- **Buy bitcoin** with a card through MoonPay, or with Pix in Brazil through Satsfaction, delivered
  straight to the wallet's own address.
- **Gift cards and phone top-ups** on Bitrefill's site, paid with Lightning from the wallet.

It speaks 24 languages, shows values in the currency you choose, and has dark and light themes.

## Security model

- **The keys stay on the device.** The recovery phrase is generated on the phone from the platform's
  secure random source, stored in the iOS Keychain or the Android Keystore bound to that device, and
  never sent to any server. Every payment is signed on the phone. A passkey wallet derives its words
  on the device from the passkey. The passkey itself may be synced, end to end encrypted, by the
  person's own Apple or Google account, and the project never receives it.
- **Nothing is held in custody.** No server run by the project holds funds, fiat included. A
  purchase delivers bitcoin to the wallet's own address.
- **The Spark operators cannot spend alone.** Funds on Spark need the wallet's signature to move,
  and the emergency exit takes them to the Bitcoin chain if the operators stop answering. The Spark
  network's own trust model is documented by [Breez](https://sdk-doc-spark.breez.technology/).
- **The lightning address service is optional and cannot spend.** It answers for names and domains
  and relays payment notices, and it never receives a private key or a recovery phrase. What it can
  and cannot do, compromised or not, is set out in [docs/trust-model.md](docs/trust-model.md).
- **The build is guarded.** Dependency install scripts are off and new versions wait before they
  are installed ([docs/supply-chain.md](docs/supply-chain.md)), CI scans for secrets and audits
  dependencies, and a release build refuses to sign with the debug key
  ([docs/release-signing.md](docs/release-signing.md)).
- **What is still open is written down.** [docs/open-risks.md](docs/open-risks.md) lists the risks to
  keys and funds that are not closed.

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Do not open a public issue.

## Architecture

The app is React Native 0.86 on the New Architecture with Hermes, written in TypeScript. The
[Breez SDK Spark](https://sdk-doc-spark.breez.technology/) is its only wallet engine.

```
App.tsx            boot, PIN gate
src/
  wallet/          logic kept out of React and tested directly
    spark.ts       the one module that talks to the Breez SDK (passkey.ts for its passkey provider)
  screens/  components/  navigation/  hooks/
  i18n/            i18next setup and 24 locales
  theme.ts         design tokens for every size and colour
  config.ts        the only reader of the build's .env values
specs/             native module specs (store, capture, privacy cover, durable files, QR images)
ios/  android/     the native projects and the modules behind those specs
__tests__/         the Jest suite
```

- **Screens never talk to the SDK.** `src/wallet/spark.ts` and `src/wallet/passkey.ts` are the only
  importers of the binding, and the rest of the app calls their functions and reads the UI-shaped
  types they return ([docs/breez-sdk-binding.md](docs/breez-sdk-binding.md)).
- **Logic lives in `src/wallet/`**, outside components. Amounts and fiat conversion, history,
  address rules, the emergency exit's plan and the files that must survive a crash are each a module
  with its own tests, negative and edge cases included.
- **Native code stays thin.** Store purchases, screen capture signals, the privacy cover, synced
  file writes and QR codes read from images each go through a small native module with a single
  TypeScript reader.
- **UI follows the design system** in [docs/design-system.md](docs/design-system.md), and every
  string goes through i18next ([docs/i18n.md](docs/i18n.md)).

[AGENTS.md](AGENTS.md) is the full working guide to the code, with its architecture rules, layout
and the traps that break things without breaking the tests.

## Getting started

### Requirements

- Node.js 22.11 or later, with npm
- For iOS, macOS with Xcode, plus Ruby and Bundler for CocoaPods
- For Android, Android Studio with the Android SDK and JDK 17
- A Breez SDK API key, requested from Breez at <https://breez.technology/request-api-key/>

The app runs on iOS 15.1 or later and Android 7.0 (API 24) or later. The Android release ships the
ARM ABIs only, arm64-v8a and armeabi-v7a; a debug build also compiles x86 and x86_64 for emulators.
The React Native environment guide covers the platform tooling:
<https://reactnative.dev/docs/set-up-your-environment>.

### Setup

```bash
git clone https://github.com/voltzbtc/voltz-wallet.git
cd voltz-wallet
npm run setup           # locked dependencies, the SDK's native artifacts, Firebase placeholders
cp .env.example .env    # then set BREEZ_SPARK_API_KEY
```

Use `npm run setup`, never `npm install`. The project's `.npmrc` turns dependency install scripts
off, so the setup script fetches the Breez SDK's native libraries explicitly. Without them the iOS
and Android builds fail even though the tests pass. It also writes placeholder Firebase files, which
keep the build working without push notifications ([docs/firebase.md](docs/firebase.md)).

`.env.example` explains each variable. Only `BREEZ_SPARK_API_KEY` is required. Left empty,
`BREEZ_LNURL_DOMAIN` keeps lightning addresses on the SDK's default LNURL server, with no server of
the project involved.

For iOS, install CocoaPods through Bundler and then the pods, on the first clone and after any
change to native dependencies:

```bash
bundle install
cd ios && bundle exec pod install && cd ..
```

### Run

```bash
npm start               # Metro
npm run ios             # in another terminal, macOS only
npm run android
```

Values from `.env` are compiled into the JavaScript bundle. After editing `.env`, restart Metro with
`npm start -- --reset-cache`, or the app keeps the previous values.

### Check

```bash
npx jest                        # tests
./scripts/typecheck.sh          # types; use this rather than tsc directly
npx eslint .                    # lint
node scripts/check-secrets.mjs  # no seed, key or filled API key in tracked files
node scripts/audit-gate.mjs     # dependency audit
npm run mutate                  # Stryker mutation run over src/wallet, slow
```

CI runs the first three as `app-check`, and the secret scan and the dependency audit as
`app-audit`, on every pull request and on every push to `main`. A separate workflow,
`device-smoke`, builds a debug Android app and checks that it starts on an emulator, on demand.

## Documentation

Start with [docs/principles.md](docs/principles.md) and [docs/trust-model.md](docs/trust-model.md).
[AGENTS.md](AGENTS.md) is the working guide to the code.

<details>
<summary><b>Principles and security</b></summary>

- [principles](docs/principles.md), the three rules every change keeps
- [trust-model](docs/trust-model.md), what the lightning address service, passkeys, the update notice and the exit relay can and cannot do
- [open-risks](docs/open-risks.md), the risks to keys and funds that remain open
- [app-lock](docs/app-lock.md), the PIN asked again after time away
- [street-protection](docs/street-protection.md), the limit above which a payment asks for biometrics
- [decoy-pin](docs/decoy-pin.md), the second PIN that opens one wallet
- [passkey](docs/passkey.md), wallets whose words come from a passkey
- [emergency-exit](docs/emergency-exit.md), moving funds on-chain without the operators

</details>

<details>
<summary><b>Payments</b></summary>

- [breez-sdk-binding](docs/breez-sdk-binding.md), what the SDK's React Native binding does that its documentation does not make obvious
- [merchant-mode](docs/merchant-mode.md), charge mode at a counter
- [receipt](docs/receipt.md), the receipt of a payment, what it states and what it never does
- [payment-notes](docs/payment-notes.md), the private note on a payment
- [history-export](docs/history-export.md), the history as a CSV for a tax tool
- [batch-send](docs/batch-send.md), paying several people in one token payment
- [nfc](docs/nfc.md), reading a payment destination from an NFC tag, on Send and, on Android, outside it
- [lnurl-auth](docs/lnurl-auth.md), signing in to a site with the wallet
- [stablecoin-usdb](docs/stablecoin-usdb.md), Spark tokens, USDB and the stable balance
- [dollar-mode-onchain](docs/dollar-mode-onchain.md), an on-chain send from a wallet held in USDB
- [allowances](docs/allowances.md), authorized charges, in the code and switched off in the app
- [satsfaction-widget](docs/satsfaction-widget.md), buying with Pix on Satsfaction's page, Android only
- [gifts](docs/gifts.md), gift cards and top-ups on Bitrefill's site, Android only

</details>

<details>
<summary><b>Lightning addresses and purchases</b></summary>

- [custom-domain](docs/custom-domain.md), lightning addresses on a domain of your own
- [address-card](docs/address-card.md), sharing the address as an image and as text
- [store-bridge](docs/store-bridge.md), the App Store and Google Play bridge
- [push-notifications](docs/push-notifications.md), notices while the app is closed
- [firebase](docs/firebase.md), the Firebase files kept out of git
- [data-deletion](docs/data-deletion.md), deleting what the address service keeps for a wallet

</details>

<details>
<summary><b>Interface</b></summary>

- [design-system](docs/design-system.md), the visual tokens and rules
- [design-system-migration](docs/design-system-migration.md), what moving onto the design system changed and left out
- [i18n](docs/i18n.md), strings, plurals, numbers and dates in every locale
- [onboarding](docs/onboarding.md), the first-run stages and what going back does in each
- [price-chart](docs/price-chart.md), the bitcoin price and the asset screen
- [explorers](docs/explorers.md), where a transaction link opens
- [age-signal](docs/age-signal.md), the stores' age signal and what it stops
- [store-review](docs/store-review.md), the store's review card and when it shows

</details>

<details>
<summary><b>Engineering</b></summary>

- [source-layout](docs/source-layout.md), what each module holds
- [traps](docs/traps.md), what breaks without breaking the tests
- [testing](docs/testing.md), conventions and known traps of the suite
- [supply-chain](docs/supply-chain.md), how dependencies are installed and changed
- [versioning](docs/versioning.md), which number rises in a release, and the build numbers of the two stores
- [release-signing](docs/release-signing.md), how Android release builds are signed
- [reproducible-build](docs/reproducible-build.md), rebuilding the Android release and comparing it with the published APK

</details>

## Releases

The public history of this repository starts on 2026-11-20, when the source was published. Every
release is tagged here, and from 1.0.2 on its GitHub release carries the Android APK, a `SHA256SUMS`
file and that file's PGP signature (`SHA256SUMS.asc`). How a release gets its number is in
[docs/versioning.md](docs/versioning.md).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. It
lists the checks to run, the rules the tools enforce only in part, and the contributor terms that
every contribution is submitted under. Bug reports and feature requests use the forms under Issues,
and everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

The source is published for transparency and review under the
[PolyForm Strict License 1.0.0](LICENSE), which names the copyright holder. The license lets you read the code and use the software
for noncommercial purposes, such as personal use. It does not allow commercial use, distributing the
software, or making changes or new works based on it. The
[contributor terms](CONTRIBUTING.md#contributor-terms) add only the permission needed to prepare
and submit a contribution to this repository.

Bundled third-party files keep their own licences, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
