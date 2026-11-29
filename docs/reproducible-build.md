# Reproducible Android build

The Android release can be rebuilt from this repository in a pinned container and compared, entry
by entry, with the APK published on GitHub and with the APKs Google Play installs. This page says
how, and lists what still differs and why. The results below are measurements, each with the date
and the checksums it was made with; a release not listed here has not been measured.

The scripts are in [scripts/repro](../scripts/repro):

| file | what it does |
|---|---|
| `Dockerfile` | the build environment, every input pinned |
| `build.sh` | builds one tag, branch or commit in a fresh container |
| `build-in-container.sh` | the build itself, run by `build.sh` inside the container |
| `compare.py` | compares two APKs or two bundles and reports every differing entry |
| `extract-inputs.py` | takes the build inputs the repository does not carry out of a published APK |
| `hbc-strings.py` | lists the string table of the Hermes bytecode bundle |

## What you need

Docker on an x86_64 Linux machine, about 20 GB of free disk (the image is about 4 GB and a build
grows its container to 7 GB or more), 8 GB of memory for the container, and network access to
GitHub, npm, Google's Maven and SDK repositories and Maven Central. A build took 47 to 49 minutes
on the 4 CPUs the container is given, most of it in the native builds of the four ABIs.

## The build environment

`scripts/repro/Dockerfile` pins:

| input | version | pinned by |
|---|---|---|
| base image | Eclipse Temurin 21.0.13+9 JDK on Ubuntu 24.04 | image index digest |
| Android command line tools | 23.0 (`commandlinetools-linux-16111833`) | SHA-1 from Google's repository index, and SHA-256 |
| Android SDK platforms | android-36 revision 2, android-35 revision 2 | revision checked after install |
| Android build tools | 36.0.0 and 35.0.0 | revision checked after install |
| NDK | 27.1.12297006 | revision checked after install |
| CMake | 3.22.1 | revision checked after install |
| Node | 22.23.4 | SHA-256 from nodejs.org |
| bundletool | 1.18.3 | SHA-256 |

The rest comes from the repository at the commit being built: Gradle 9.3.1 through the wrapper,
whose distribution is checked against `distributionSha256Sum`; the Android Gradle Plugin 8.12.0,
Kotlin 2.1.20 and every other Gradle dependency, checked against
`android/gradle/verification-metadata.xml`; every npm package, checked against the integrity hashes
in `package-lock.json` by `npm ci`; the Hermes compiler, which is an npm package; and the Breez
SDK's native libraries, which `npm run setup` downloads and checks against the checksums in the
SDK package's `package.json`. The apt packages in the image (git, curl, unzip and the like) only
fetch and unpack sources, and are not pinned.

The build runs as the user `admin` with its home at `/home/admin`, the project at
`build/voltz-app` and the SDK at `build/tools/android-sdk` under that home, in UTC, with no locale
set and umask 022. These are the paths and settings of the machine release 1.0.3 was built on,
and they matter: the native libraries carry absolute paths of the C++ sources they were compiled
from, both under the project's `node_modules` and under the Gradle cache (`libappmodules.so` and
several `libreact_codegen_*.so` hold them as strings), so a build from another path is expected to
differ in those libraries. No build from another path has been measured.

Building the image accepts the Android SDK license (`sdkmanager --licenses`), as installing the
same packages any other way does.

## Build

```bash
git clone https://github.com/voltzbtc/voltz-wallet.git
cd voltz-wallet
scripts/repro/build.sh v1.0.3 out/v1.0.3 inputs
```

The last argument is optional and is described in the next section. Each run starts from an empty
container: a fresh clone of the tag from GitHub, `npm run setup` (that is `npm ci`, the SDK's
native artifacts and the Firebase placeholder), an empty Gradle cache, and
`./gradlew assembleRelease bundleRelease`. `out/v1.0.3` receives:

| file | what it is |
|---|---|
| `app-release-unsigned.apk` | the release APK Gradle builds, without its signature |
| `app-release.aab` | the bundle Gradle builds, which is what Google Play receives |
| `universal-from-aab-unsigned.apk` | the universal APK bundletool makes from that bundle |
| `mapping.txt` | the R8 mapping |
| `SHA256SUMS`, `toolchain.txt`, `setup.log`, `gradle.log` | checksums, versions and logs |

The release build type refuses to run without `android/keystore.properties`, so that a release is
never signed with the debug key ([release-signing.md](release-signing.md)). The container keeps
that rule: it signs with a key generated for the run inside a tmpfs and discarded with the
container, and writes the APK with its APK Signing Block taken out. With minSdk 24 the release has
no JAR signature files, only that block, so what remains is exactly the unsigned APK. The bundle
keeps the throwaway JAR signature, which `compare.py` excludes.

`build.sh` limits the container to 4 CPUs and 8 GB and runs Gradle with 2 workers and a 3 GB heap.
`REPRO_DOCKER_ARGS`, `GRADLE_WORKERS` and `GRADLE_XMX` change that; see the top of the script.

## The inputs the repository does not carry

Two files are compiled into a release and are not in the repository:

- `.env`, whose values react-native-dotenv inlines into the JavaScript bundle
  (`src/config.ts` reads them)
- `android/app/google-services.json`, which the google-services Gradle plugin turns into string
  resources in `resources.arsc`

A build without them uses no `.env` and the Firebase placeholder, so its
`assets/index.android.bundle` and `resources.arsc` carry other values than the release's. Since
both are in the published APK, `extract-inputs.py` takes them back out of it:

```bash
docker run --rm -v "$PWD/download:/in:ro" -v "$PWD/inputs:/out" <image> \
  python3 -I tools/repro/extract-inputs.py --aapt2 tools/android-sdk/build-tools/36.0.0/aapt2 \
  /in/voltz-wallet-1.0.3.apk /out
```

where `<image>` is the `voltz-repro:...` tag `build.sh` prints first, `download` holds the APK and
`inputs` is an empty directory writable by uid 1000. It writes `inputs/env` and
`inputs/google-services.json` with mode 0600 and prints only the names of what it found.

- **.env.** The bundle is Hermes bytecode, and `hbc-strings.py` reads its string table entry by
  entry (Hermes packs its string storage, so `strings` would glue entries together). The Breez API
  key is the one entry that is a base64 DER structure. `BREEZ_LNURL_DOMAIN` is the domain of the
  lightning addresses the app gives, `usevoltz.app`, which the script only checks to be an entry of
  the table. The key names matter as much as the values, because `src/config.ts` falls back from
  one key to another and an unset key compiles differently from a set one. Release 1.0.3 was built
  with `BREEZ_API_KEY` and `BREEZ_LNURL_DOMAIN` set and `BREEZ_SPARK_API_KEY` and
  `VOLTZ_DISTRIBUTION` unset, which is what the script writes. Two other keys in that `.env`
  (`FALLBACK_BITCOIN_EXPLORER`, `FALLBACK_LIQUID_EXPLORER`) are imported by no module and reach no
  output.
- **google-services.json.** `aapt2 dump resources` prints the string resources the plugin
  generated (`google_app_id`, `gcm_defaultSenderId`, `google_api_key`,
  `google_crash_reporting_api_key`, `google_storage_bucket`, `project_id`), and the script writes
  them back into the layout of `android/app/google-services.example.json`.

If the extraction is wrong in any way, the rebuilt `assets/index.android.bundle` or
`resources.arsc` differs from the published one, so the comparison itself checks it.

## Compare with the GitHub release

The APK on the GitHub release is the universal APK Google Play generates from the bundle, signed
with the app signing key, so it is compared with the universal APK bundletool makes from the
rebuilt bundle, not with the APK Gradle builds. The Gradle APK shortens resource paths
(`res/-1.xml` and the like) and the bundle keeps the original ones, so those two differ in every
resource file by design.

```bash
gh release download v1.0.3 -R voltzbtc/voltz-wallet -p 'voltz-wallet-1.0.3.apk' -p 'SHA256SUMS*' -D download
(cd download && sha256sum -c SHA256SUMS)
python3 -I scripts/repro/compare.py download/voltz-wallet-1.0.3.apk out/v1.0.3/universal-from-aab-unsigned.apk
```

`compare.py` excludes JAR signature files (`META-INF/*.SF`, `*.RSA`, `*.DSA`, `*.EC`), the digest
sections of `META-INF/MANIFEST.MF` and the APK Signing Block, lists what it excluded, and reports
every other entry that differs, is on one side only, is compressed with another method, or has
the same content stored differently (compressed bytes, extra fields, timestamp, file mode, flags),
with sizes and SHA-256, and whether the order of the entries differs. It exits 0 only when nothing but signature
data differs. It also says whether the two files are byte for byte equal once their APK Signing
Blocks are taken out, the check `apksigcopier compare` makes.

## Compare with the APKs Google Play installs

Google Play installs split APKs generated for the device: a base APK and one split each for the
ABI, the screen density and the languages. Pull them from a phone that installed the app from
Play, and have bundletool generate the same splits from the rebuilt bundle for that device:

```bash
adb shell pm path app.usevoltz            # lists base.apk and the split_config.*.apk files
adb pull <each path> download/play/
java -jar bundletool.jar get-device-spec --output=device.json
java -jar bundletool.jar build-apks --bundle=out/v1.0.3/app-release.aab --device-spec=device.json \
  --output=splits.apks
unzip splits.apks -d splits
python3 -I scripts/repro/compare.py download/play/base.apk splits/splits/base-master.apk
```

and so on for each split (`splits/splits/base-arm64_v8a.apk` against `split_config.arm64_v8a.apk`).

## What Google Play changes

Google Play makes the APKs it serves from the bundle and signs them with the app signing key,
which only Play holds. Measured on the 1.0.3 release APK against the universal APK bundletool 1.18.3
makes from a rebuilt bundle, Play's APK differs only in:

- `stamp-cert-sha256`, an entry of its own: the certificate digest of Play's source stamp
- `AndroidManifest.xml`, which gains two `meta-data` entries, `com.android.stamp.source`
  (`https://play.google.com/store`) and `com.android.stamp.type` (`STAMP_TYPE_STANDALONE_APK`)
- `resources.arsc`, same size, with 18 bytes that are zero in bundletool's output and not in
  Play's; `aapt2 dump resources` prints the same table for both, so no resource or value differs.
  What those bytes are has not been traced, and Play's bundletool version is not published

and in the signature itself. The other 1079 entries, the DEX, every native library, the JavaScript
bundle and every resource file among them, have the same content and the same compressed bytes.
How the ZIP stores them differs: Play gives every entry the file mode 0644 where bundletool 1.18.3
writes 0666, and pads the local header of two entries differently.

## Measured

All three builds ran on 2026-11-29 on an x86_64 Linux machine, in the container this page
describes with the scripts at commit `f7e33fe` (later commits change only comments, `compare.py`'s
report text and `build.sh`'s output, not the build), each from an empty container, with
`--cpus 4`, 8 GB of memory and 2 Gradle workers.

### The 1.0.3 release, rebuilt

Tag `v1.0.3` (`96f3d6f0`), built with the same `.env` and `google-services.json` the release used.
The release itself was built on 2026-11-20 outside the container, on the machine whose paths the
container copies, with the same JDK (Temurin 21.0.13+9), Node (22.23.4) and SDK packages, and with
4 Gradle workers instead of 2.

| rebuilt | compared with | result |
|---|---|---|
| `app-release-unsigned.apk`, sha256 `5117f368ca21e3a824f684c5aedc73f42eacd37cc26075af59dbaaad3769d1c9` | the APK the release build made, signed with the upload key (not published), whose sha256 without its APK Signing Block is the same `5117f368...` | byte for byte identical once the signing block is taken out |
| `app-release.aab`, sha256 `de2dedc3...` | the bundle uploaded to Google Play (not published), sha256 `ce255a31...` | one entry differs: `BUNDLE-METADATA/com.android.tools/r8.json`, 1595 bytes on both sides, whose `buildTimeNs` field records how long R8 ran. Nothing installs it: it is metadata for Play and never reaches an APK. Apart from it and the JAR signatures, the bundles are identical |
| `universal-from-aab-unsigned.apk`, sha256 `bbcf5a62...` | the GitHub release APK `voltz-wallet-1.0.3.apk`, sha256 `c8648424...`, which Google Play generated | the Play differences listed above, and nothing else |
| `mapping.txt`, sha256 `a08b659f...` | the release's R8 mapping | identical |

The `.env` values and the Firebase fields `extract-inputs.py` takes from the GitHub release APK
equal the files the release was built with, compared by SHA-256: each `.env` value, and
`google-services.json` as canonical JSON. A rebuild from the extracted files themselves has not
been run; the two `.env` keys they leave out are imported by no module.

### Two builds of one commit

Commit `6c58977c` of `main`, without `.env` or `google-services.json`, built twice, each time in
a new container with an empty Gradle cache.

| output | sha256, both builds | result |
|---|---|---|
| `app-release-unsigned.apk` | `7c38a264c5bca5536ad0d5f8b9aeaea9449842adc74ff017ed9ad8d2595f7713` | byte for byte identical |
| `universal-from-aab-unsigned.apk` | `41b77e12bd28e934c0e2aeeff3979e2072f5d35e47fabe46a81f9d478eff8f41` | byte for byte identical |
| `mapping.txt` | `528b2b8e3cf305f2aa30db0def8f0196c0bd6a6032ec071c4f6fa8932b5c7c68` | identical |
| `app-release.aab` | `d1493b79...` and `f987738d...` | one entry differs, `BUNDLE-METADATA/com.android.tools/r8.json`, in its `buildTimeNs` field alone (164928334905 and 165486857018); the JAR signatures differ because each build signs with its own throwaway key |

So the APK is deterministic in this container, and the bundle is deterministic except for the
time R8 records having taken. That field is written by the Android Gradle Plugin and goes to Play
only; no APK carries it.

### Not measured

- The split APKs Google Play installs on a phone, compared with bundletool's splits for the same
  device. The universal APK above is Play's own output from the same bundle, so the same
  differences are expected there, but that is an expectation.
- A build on another machine or CPU than the one above.
- Any release other than 1.0.3.

## Releasing so that the next release reproduces

1.0.3 was built outside the container and still reproduces, because its machine has the same JDK,
Node, SDK packages and paths; the number of Gradle workers (4 there, 2 here) did not change the
output. A release built in this container from a clean checkout of its tag can be rebuilt by
anyone with the same container. A release built anywhere else reproduces only as far as its
toolchain and paths match the ones above, so a change to any of them goes into the `Dockerfile` in
the same commit.
