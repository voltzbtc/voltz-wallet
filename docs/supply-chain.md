# Supply chain and dependency installation

The rules below answer the kind of attack the **keyv worm** carried out. A hijacked maintainer
account republishes packages with a `preinstall` hook that steals cloud and CI credentials, and the
payload republishes itself through any npm token it finds, reaching hundreds of packages in hours. A
lockfile pinned to earlier versions keeps a project out of reach only if nobody installs while the
poisoned versions are live, which is luck rather than design. This file is the design.

## The two files, and which one actually pins

| File | Role |
|------|------|
| `package.json` | the *intent*, where `"i18next": "^26.3.6"` means any `26.x` at or above `26.3.6` |
| `package-lock.json` | the *fact*, the exact version and integrity hash of every package in the tree |

A caret range is not the danger. The danger is the command:

- `npm ci` installs **exactly** the lockfile. It never moves a version.
- `npm install`, bare, is free to move versions inside their ranges and rewrite the lockfile.

**Use `npm ci`. Use `npm install` only when deliberately changing a dependency.**

## What `.npmrc` enforces

```ini
min-release-age=7
ignore-scripts=true
```

**`min-release-age=7`** refuses any version published less than 7 days ago. This is the single
control that would have stopped the keyv worm on its own, because hijacked releases are detected
and unpublished within hours, so a 7-day quarantine means a poisoned version is gone from the registry
before this project can ever resolve it. Verified working, npm rejects with
`No matching version found for keyv@6.0.0 with a date before ...`.

**`ignore-scripts=true`** blocks dependency lifecycle hooks. A payload like keyv's runs from
`preinstall`, during `npm install`, before a single line of app code executes, so importing the
package is never required. `npm run <script>` is unaffected, so `npm test` and `npm run lint` still
work.

> **`npm ci` ignores `min-release-age`.** Reproduced with npm 11.17.0. In a clean directory,
> `npm install left-pad@1.3.0 --min-release-age=3650` fails with
> `ETARGET ... no matching version ... with a date before`, while `npm ci --min-release-age=3650`
> against a lockfile that already contains that version **installs normally**. `npm ci` reifies the
> lockfile without consulting registry dates.
>
> So `npm run setup`, which is `npm ci`, and CI are **not** protected by the quarantine. The
> quarantine protects the one moment it needs to, when a dependency enters or moves version through
> `npm install`, and the lockfile protects everything else. That makes **reading the
> `package-lock.json` diff** more than good practice, since it is the control that remains.

## The one script this project genuinely needs

`@breeztech/breez-sdk-spark-react-native` uses `postinstall` to download its prebuilt native
artifacts (`android/src/main/jniLibs`, `build/RnBreezSdkSpark.xcframework`) from GitHub Releases and
verify them against SHA-256 checksums in its own `package.json`. Without it the iOS and Android
builds fail while the JS tests still pass, which makes the breakage easy to miss.

With `ignore-scripts=true` that hook no longer runs automatically, so it is invoked explicitly:

```bash
npm run setup        # npm ci --ignore-scripts && npm run native:fetch
```

After any `npm ci`, run `npm run native:fetch`, or just use `npm run setup`.

The script exits early when both artifact directories already exist, whatever version they came
from, so a bump of the SDK can leave the previous native artifacts in place. See
`docs/breez-sdk-binding.md`.

## The native artifacts, a chain npm does not cover

The npm lockfile covers nothing CocoaPods or Gradle downloads.

| Artifact | How it is verified |
|----------|--------------------|
| Spark (`RnBreezSdkSpark.xcframework`, `jniLibs`) | SHA-256 in the package's own `postinstall.sh`, with `exit 1` on a mismatch |
| The record verifier (`VoltzDnssec.xcframework`, `libvoltz_dnssec.so`) | SHA-256 pinned in `native/dnssec/artifacts.json`, checked by `scripts/dnssec-artifacts.mjs` on every setup. See below |
| The Gradle distribution | `distributionSha256Sum` in `gradle-wrapper.properties` |
| Play Billing and the two modules it brings (`billing`, `play-services-location`, `play-services-places-placereport`), Play's `age-signals` and `review` | SHA-256 of each POM and AAR in `android/gradle/verification-metadata.xml` |
| Every other Maven dependency | **nothing.** The same file trusts every other component |

`play-services-mlkit-barcode-scanning` reaches the APK through VisionCamera. The app also names it
`compileOnly` in `android/app/build.gradle`, for the still image QR reader, which adds nothing to what
ships. `scanGallery.test.tsx` fails when the two versions differ, so a VisionCamera bump that moves it
has to move this line too.

The Android build declares `google()` and `mavenCentral()` and nothing else. A repository that
serves bare artifacts with no POM and no checksum (an ivy repository with
`metadataSources { artifact() }`) does not stay in the build, even when nothing currently resolves
from it.

A repository in `allprojects.repositories` is consulted for **every** coordinate in every module, so
a host that only needs to serve one artifact can answer for any group, ahead of mavenCentral. If a
Breez Maven artifact is ever needed, scope it with a `content { includeGroup ... }` filter.

`android/gradle/verification-metadata.xml` pins only the five modules above and trusts the rest
through three regex rules: every group but `com.android.billingclient`, `com.google.android.gms` and
`com.google.android.play`; every module of the second but `play-services-location` and
`play-services-places-placereport`; and every module of the third but `age-signals` and `review`. A
bump of any of the five fails the build until its checksums are in the file. Read each new value from `dl.google.com`, compare it
with the `.sha256` Google publishes beside the file (placereport publishes only a `.sha1`, so compare
that), and before trusting it, confirm that a wrong digit fails `./gradlew :app:checkDebugAarMetadata`.

Pinning the checksum of **every** Maven dependency is still open. It is the complete version of this,
and it is left out deliberately, since the file then breaks the build on every dependency bump and
can only be validated with a full Android build. See the end of `docs/release-signing.md`.

## Checklist before touching a dependency

1. **Read the `package-lock.json` diff in the commit.** Asked to bump one package and the lock moved
   300 lines? Something transitive came along, so look at what.

   For example, `@react-native-community/cli` 20.2.0, which clears a `fast-xml-parser` advisory,
   moves that library from 4.5.7, which has no dependencies, to 5.10.1, which has six:
   `@nodable/entities`, `fast-xml-builder`, `is-unsafe`, `path-expression-matcher`, `strnum` and
   `xml-naming`. All six are the same author's own modularization (the NaturalIntelligence org, same
   as `fast-xml-parser`), which is what makes the bump acceptable. It also means one npm account
   controls seven packages in this build chain, and a worm like keyv's needs exactly one hijacked
   account.
2. **`npm audit signatures`** checks registry provenance. It is useful but not decisive, since a
   hijacked release like keyv's carries *valid* provenance when it is built by the project's real
   GitHub Actions workflow. The quarantine is what actually protects the build.
3. **Never `npm install` in a rush before a build or a release.** That is the exact moment poison
   gets pulled in.
4. **Before adding a new package**, check download counts, the last publish date, and how many
   transitive dependencies it drags in. A three line helper pulling 40 packages is 40 maintainer
   accounts that can be hijacked.

## What the audit gate clears on the bundle's word

`scripts/audit-gate.mjs` clears two `domutils` advisories because `metro.config.js` resolves react-native-qrcode-svg's
`LogoSVG` to an empty module, which leaves css-select and domutils out of both release bundles. A QR code therefore never
takes `logoSVG`, and `__tests__/metroConfig.test.tsx` fails when a dependency bump opens another way in.

## Skipping the quarantine, on purpose

The quarantine is time for someone else to notice a hijacked release. Skipping it means doing by
hand what that time would have done, and writing down that it was skipped. The override is per
command (`--min-release-age=0`); `.npmrc` never changes.

Four checks stand in for the seven days. The figures below are from applying them to
`@breeztech/breez-sdk-spark-react-native` 0.26.0 a day after its release.

1. **Diff the package against the previous version, not against expectations.** `npm pack` both
   with `--ignore-scripts`, unpack, compare `package.json` (scripts, dependencies) and every file
   outside the generated bindings. Between 0.25.0 and 0.26.0 the only differences are the version
   and the two native artifact checksums, and `scripts/postinstall.sh` is byte-identical.
2. **Same publisher and same release shape as the version already trusted.** 0.25.0 and 0.26.0 are
   both published by the same npm account, both with a `gitHead` that is the "Update React Native
   bindings" commit in `breez/breez-sdk-spark-react-native`, and both with the native release
   created by the same GitHub account seconds after it.
3. **Hash the native artifacts yourself.** The postinstall script checks sha256 against
   `package.json`, which only helps if `package.json` is honest. Download both zips from the GitHub
   release and compare against the declared checksums, with a negative control (one zip against the
   other's checksum must differ), so a comparison of two empty strings cannot read as a match.
4. **Read the lock diff** as in the checklist above. For 0.26.0 it is 8 lines for the one package,
   with an integrity hash that matches the tarball checked in step 1, and the iOS lock moves 2 lines,
   the pod version and its checksum.

A passing check here says the release is what Breez published. It says nothing about whether Breez's
own accounts were compromised in the last day, which is the one thing only time answers.

Skips so far:

- **0.26.0**, one day after its release, with the four checks above.
- **0.29.0**, three days after its release (27/11/2026), for its fixes to leaf handling on a cancel and
  to iOS passkey ceremonies. The package differs from 0.28.6 only in its version, the two native
  checksums, the generated bindings and `ios/PasskeyAssertionCore.swift`, which matches the source at
  the tag; `postinstall.sh` and the podspec are unchanged. It has the same publisher as 0.28.6, both
  native archives match their declared checksums against a negative control, and the lock's
  integrity matches the tarball that was diffed. Its tag commit is unsigned and has no GitHub release,
  which the diff read above stands in for.
- **0.32.0**, five days after its release (16/12/2026), because it moves token conversions from the Flashnet AMM, which no
  longer answers, to Orchestra, and no earlier version converts. Against 0.29.0 the package differs in its version, the two native
  checksums, the pinned `uniffi-bindgen-react-native` commit, the generated bindings, the passkey sources and
  `scripts/post-ubrn.js`, which runs only when Breez generates the bindings. The passkey sources match the SDK at the tag, and
  `postinstall.sh` is byte identical. It has the same publisher as 0.29.0, both native archives match their declared checksums
  against a negative control, the lock's integrity matches the tarball that was diffed, and its tag commit is signed and verified
  by GitHub. 0.31.0, published two hours earlier, is the same commit.
- **cross-spawn 7.1.2**, three days after 7.1.0 (28/11/2026), for GHSA-ghv9-86vm-4v8m and the two Windows advisories
  published with it (GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). It reaches the tree only through Node tooling
  (`@react-native/debugger-shell`, `execa`, `eslint`), nothing that ships in the app. Against 7.0.6 the code differs only in
  how arguments are escaped for `cmd.exe`, which runs behind `process.platform === 'win32'`, plus a file descriptor now closed
  in `finally` and `PATHEXT` passed to `which`. Its dependencies are unchanged, and the one new script (`prepare: husky`) runs
  only from a git checkout of the package. Same npm publisher as 7.0.6; the `gitHead` of 7.1.0 and 7.1.2 are the release commits
  in `moxystudio/node-cross-spawn`, which also published the three advisories. Pinned through `overrides`.

## Incident response for a worm of this kind

1. `grep` every lockfile for the affected `name-version` strings.
2. Hunt IOCs on disk: `setup.mjs`, `math_init.js`, `router_runtime.js`, `gh-token-monitor*`,
   `bun-dl-*`, a `SessionStart` hook in `.claude/settings.json`, a `folderOpen` task in
   `.vscode/tasks.json`.
3. Check the GitHub organisation that hosts this repository, and every account with push access to
   it, for repositories the worm creates (description `Shai-Hulud: Here We Go Again`) and for
   workflow runs dated after the compromise.
4. If anything is found, rotate npm, GitHub and cloud credentials **before** cleaning up, since the
   payload's purpose is credential theft.

## The record verifier, native/dnssec

`native/dnssec` is a Rust crate that proves a BIP-353 payment record on the device with
`dnssec-prover`, the verifier the Breez SDK runs, behind a C interface
(`native/dnssec/include/voltz_dnssec.h`) and the JNI names `VoltzDnssecLib` calls. It reaches the
app as prebuilt files, and no machine that builds the app needs Rust.

**Where the files come from.** `.github/workflows/dnssec-artifacts.yml` runs `cargo test` and builds
from `Cargo.lock` with `--locked` and a pinned toolchain (`RUST_TOOLCHAIN`): the xcframework on macOS
(device, and a simulator slice for arm64 and x86_64, each a dynamic framework) and `libvoltz_dnssec.so` for the four ABIs of
`reactNativeArchitectures` on Linux, with the NDK of `android/build.gradle`. A release ships two of
them, arm64-v8a and armeabi-v7a (`releaseArchitectures`), and leaves the x86 libraries out of the
bundle; debug builds and the x86_64 emulator of `device-smoke` still load them, so the workflow keeps
building four. It fails when an Android
library is not aligned to 16 KB pages, which Google Play asks of apps targeting Android 15, or does
not export the JNI entry point of every `external fun` in `VoltzDnssecLib.kt`, which the JVM looks up
only at the first call. Every run uploads the files with their SHA-256; only a push to `main` that
changes `native/dnssec` or the workflow publishes them, as the release
`dnssec-<crate version>-<short sha>`.

**Beside the SDK on iOS.** The Breez SDK's binding is a static Rust library, so the app's image
already holds its personality routine (`_rust_eh_personality`) beside the C++ and ObjC ones, and
compact unwind encodes at most three per image. A second static Rust library makes four, and the app
does not link, whatever its symbols are made. So `native/dnssec/ios/build-xcframework.sh` builds the
crate's `cdylib` into `VoltzDnssec.framework` for the device and for the simulator (arm64 and x86_64),
an image of its own with the install name `@rpath/VoltzDnssec.framework/VoltzDnssec`, whose only
exported symbols are the functions of `voltz_dnssec.h`, or the build fails. The pod's
`[CP] Embed Pods Frameworks` phase copies it into the app's `Frameworks` and signs it, and the app
loads it at launch. The workflow then runs `native/dnssec/ios/link-check.sh`: it links
`native/dnssec/ios/probe.m`, which holds an ObjC `@try` and a C++ `try` as the app does, with the whole
of the SDK's library, the version `package-lock.json` pins, fetched and checked by the lock's hash and
the package's own, and with the framework, for the device and both simulator architectures. As its
control it links the same probe with the crate's staticlib from the same build, and fails unless each
of those links fails on the personality routines, so a probe that stops looking like the app fails the
run instead of passing it. A framework stripped by Rust older than 1.98 can fail the first link, since its
string table can start off an 8-byte boundary, which the linker of Xcode 27 refuses in an image built with the
iOS 27 SDK (rust-lang/rust#157750). The pinned release has that table and links, since it was built with
the iOS 26.5 SDK. The job runs with the Xcode the app is built with (`DEVELOPER_DIR`, held to
the one `ios-check.yml` names by `__tests__/dnssecArtifacts.test.ts`), since Xcode 16's linker links the
static form that the linkers of Xcode 26.6 and 27.3 refuse, and on it the control would link. The probe
then runs on a simulator. Android needs none of this, since each
`.so` is a shared library with its own symbols. A change of `package-lock.json` runs the workflow too,
so a bump of the SDK checks the link before it merges; on `main` such a change alone publishes
nothing. A run by hand (`workflow_dispatch`) builds and checks without publishing.

**How they are checked.** `npm run setup` ends with `scripts/dnssec-artifacts.mjs`, which installs
what `native/dnssec/artifacts.json` pins and nothing else:

- each file is downloaded beside its place, hashed, and moved in only when the SHA-256 matches;
- a copy already in place is hashed again on every run and replaced when the pin moves, so the trap of
  the SDK's fetch, a directory that exists skipping the download, does not apply here;
- the xcframework is unpacked aside and moved in whole, and only then is its archive kept, so a setup
  cut short leaves no archive and the next run installs it again rather than keep a partial framework;
- a mismatch or a release that is not there installs nothing for that file, removes any older copy and
  fails setup;
- a manifest that cannot be read, or that names a place outside the checkout or a release that is no
  `dnssec-` tag, removes every copy where a build would find one (the xcframework, its archive and
  `libvoltz_dnssec.so` in every ABI directory) and fails setup, since it vouches for none of them;
- with `release` set to `null`, the artifacts are removed and setup goes on.

A build without the files is a supported state. Android refuses every call with `E_UNAVAILABLE` when
`System.loadLibrary` finds no library, and iOS compiles the calls in only when the local pod
`ios/VoltzDnssec` is installed, which the Podfile does only when the xcframework is there. The app then
reads names as it did before the verifier. Installing the pod adds `VoltzDnssec` to
`ios/Podfile.lock`, so the commit that first pins a release runs `pod install` and carries that change.

**Pinning a release.** After the workflow publishes a release from `main`, check that the commit it
was built from is on `main`: read it with `gh release view <tag> --json targetCommitish` (the tag ends
in its short sha) and run `git fetch origin main && git merge-base --is-ancestor <sha> origin/main`,
since a release made from any other commit did not come from the reviewed source. Then compare its
`SHA256SUMS` with the hashes the same run printed and uploaded, write the tag and the five hashes into
`artifacts.json`, and run `npm run setup`. The pin is a reviewed commit like any other dependency
change; a release nobody pinned reaches no build.

**Moving with the SDK.** The crate runs the `dnssec-prover` the Breez SDK pins, so the two accept the
same records, trust anchors and algorithms. On a bump of the SDK, read `dnssec-prover` in the
`Cargo.lock` of the SDK's tag; if it moved, set the same version in `native/dnssec/Cargo.toml` (pinned
with `=`), run `cargo update -p dnssec-prover --precise <version>`, and check that the checksum
`Cargo.lock` records equals the SDK's, as for its dependencies (`bitcoin_hashes`,
`hex-conservative`, `arrayvec`, also pinned to the SDK's versions). Then `cargo test`, the release from
`main`, and the new pin. A change of the root's key-signing key reaches the app the same way, since
the trust anchors live in `dnssec-prover`.

On Android the crate also depends on `jni-sys` 0.3.0, pinned with `=`: it declares the JNI types and
nothing else, while 0.3.1 and later bring a proc-macro crate and its dependencies into the build.

## The SDK and its LNURL server

Breez requires the LNURL server to be updated before the SDK of the apps that use it
(`crates/breez-sdk/lnurl/README.md`). The server is a separate deployment that nothing in this
repository can see, so `__tests__/sdkServerVersion.test.ts` pins the server version the app runs
against and fails when the SDK version in `package.json` or the lockfile is above it. A bump of the
SDK updates the server first and moves the pin after it.

## Beyond this repository

A user-level `~/.npmrc` with `min-release-age=7` extends the same quarantine to a freshly cloned
repository, a one-off `npx`, or any project without its own `.npmrc`. Override it per command when a
genuinely fresh release is needed (`npm install <pkg> --min-release-age=0`). `ignore-scripts` belongs
in each project rather than there, since set globally it silently breaks unrelated projects that
build native binaries at install time.
