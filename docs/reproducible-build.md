# Rebuilding the Android release

This page says how to rebuild the Android release from this repository in a pinned container and
compare it, entry by entry, with the APK published on GitHub and with the APKs Google Play
installs, and lists what differs and why. The results below are measurements, each with the date
and the checksums it was made with, and they come from one machine: every build so far ran on the
machine release 1.0.3 was built on. Whether a build on another machine, CPU or path gives the same
bytes has not been measured yet, and a release not listed here has not been measured at all. If
you rebuild a release, please report the result (see the end of this page).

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
GitHub, npm, nodejs.org, services.gradle.org, Google's Maven and SDK repositories and Maven Central. A build took 47 to 49 minutes
on the 4 CPUs the container is given, most of it in the native builds of the four ABIs. Releases
after 1.0.8 ship two ABIs, arm64-v8a and armeabi-v7a, which a rebuild of one of them reads from
`releaseArchitectures` in that commit's `android/gradle.properties`; their rebuild time has not
been measured.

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
| Android platform-tools | 37.0.3 | revision checked after install; `sdkmanager` has no versioned name for it, so a newer revision stops the image build until the `Dockerfile` is bumped |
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
`build/voltz-app` and the SDK at `build/tools/android-sdk` under that home, in UTC, with the locale
set to `C` and umask 022. These are the paths of the machine release 1.0.3 was built on, which matter (the locale of that
build was not recorded, so `C` is a choice that keeps the build from depending on yours): the native libraries carry absolute paths of the C++ sources they were compiled
from, both under the project's `node_modules` and under the Gradle cache (`libappmodules.so` and
several `libreact_codegen_*.so` hold them as strings), so a build from another path is expected to
differ in those libraries. No build from another path has been measured.

Building the image accepts the Android SDK license (`sdkmanager --licenses`), as installing the
same packages any other way does.

## Steps, in order

1. Build the image (below).
2. Download the release APK and extract the two build inputs from it.
3. Build with the inputs.
4. Compare.

## Build the image

```bash
git clone https://github.com/voltzbtc/voltz-wallet.git
cd voltz-wallet
docker build --load --platform linux/amd64 -t voltz-repro:local scripts/repro
```

This builds the environment above and nothing else. `build.sh` builds the same image when it
finds none under its own tag (`voltz-repro:` and twelve hex digits taken from the scripts), and
reuses every layer of this one, so building it first costs nothing twice. The steps below name the
image `voltz-repro:local`.

## The inputs the repository does not carry

Two files are compiled into a release and are not in the repository:

- `.env`, whose values react-native-dotenv inlines into the JavaScript bundle
  (`src/config.ts` reads them)
- `android/app/google-services.json`, which the google-services Gradle plugin turns into string
  resources in `resources.arsc`

A build without them uses no `.env` and the Firebase placeholder, so its
`assets/index.android.bundle` and `resources.arsc` carry other values than the release's. Since
both are in the published APK, `extract-inputs.py` takes them back out of it. Download the APK
with its checksum first:

```bash
gh release download v1.0.3 -R voltzbtc/voltz-wallet -p 'voltz-wallet-1.0.3.apk' -p 'SHA256SUMS*' -D download
(cd download && sha256sum -c SHA256SUMS)
mkdir inputs && chmod 0777 inputs   # the container user is uid 1000; the files it writes are 0600
docker run --rm -v "$PWD/download:/in:ro" -v "$PWD/inputs:/out" voltz-repro:local \
  python3 -I tools/repro/extract-inputs.py --aapt2 tools/android-sdk/build-tools/36.0.0/aapt2 \
  /in/voltz-wallet-1.0.3.apk /out
```

where `inputs` is an empty directory writable by uid 1000, the container user. It writes
`inputs/env` and `inputs/google-services.json` with mode 0600 and prints only the names of what it
found.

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
- **SPARK_READER_PUBKEY.** The public key of the reader the notice for Spark payments names
  ([spark-notice](spark-notice.md)). An Android release appends it to its `.env` from a variable of
  the release environment, and the bundle holds it as the one entry of its string table that is a
  compressed public key in lower-case hex (`0[23]` and 64 hex digits). The script writes it when it
  finds exactly one such entry, and leaves it out when it finds none, as for every release before the
  notice, since an unset key compiles differently from a set one. It refuses two. Release 1.0.13
  holds none in its 90121 entries, so a second would be something other than the reader. The bundle of
  `64022d0b`, made with Metro and `hermesc` and the key in its `.env`, holds exactly one, the key.
  `python3 scripts/repro/test_extract_inputs.py` runs the tests of this part, on string tables written
  by hand with none, one and two keys.
- **google-services.json.** `aapt2 dump resources` prints the string resources the plugin
  generated (`google_app_id`, `gcm_defaultSenderId`, `google_api_key`,
  `google_crash_reporting_api_key`, `google_storage_bucket`, `project_id`), and the script writes
  them back into the layout of `android/app/google-services.example.json`.

A wrong `.env` value shows in the comparison, since `assets/index.android.bundle` is compared byte
for byte and Google Play does not change it. A wrong Firebase field does not show that way against
the GitHub release, because `resources.arsc` differs from Google Play's in 18 bytes whatever the
fields are (see [What Google Play changes](#what-google-play-changes)). The check for it is aapt2's
reading of `resources.arsc`, which `compare.py` makes when it finds aapt2 (see Compare with the GitHub release, below).

## Build

```bash
scripts/repro/build.sh v1.0.3 out/v1.0.3 inputs
```

The last argument is optional; without it the build uses no `.env` and the Firebase placeholder
(see the previous section). Each run starts from an empty
container: a fresh clone of the tag from GitHub, `npm run setup` (that is `npm ci`, the SDK's
native artifacts and the Firebase placeholder), an empty Gradle cache, and
`./gradlew assembleRelease bundleRelease`, with `-PreactNativeArchitectures` set to
`releaseArchitectures` when the commit's `android/gradle.properties` names it. `out/v1.0.3`
receives:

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

## Compare with the GitHub release

The APK on the GitHub release is the universal APK Google Play generates from the bundle, signed
with the app signing key, so it is compared with the universal APK bundletool makes from the
rebuilt bundle (with `download` from the previous steps), not with the APK Gradle builds. The Gradle APK shortens resource paths
(`res/-1.xml` and the like) and the bundle keeps the original ones, so those two differ in every
resource file by design.

```bash
docker run --rm -v "$PWD/download:/in:ro" -v "$PWD/out/v1.0.3:/out:ro" voltz-repro:local \
  python3 -I tools/repro/compare.py --aapt2 tools/android-sdk/build-tools/36.0.0/aapt2 \
  /in/voltz-wallet-1.0.3.apk /out/universal-from-aab-unsigned.apk
```

The last command runs `compare.py` inside the image, where aapt2 is. Outside it, `compare.py`
finds aapt2 through `--aapt2`, `$AAPT2`, the `PATH` or the newest build tools under
`$ANDROID_HOME`, and without one it says the aapt2 check was skipped.

Two things are signature data, and `compare.py` leaves only these out of the comparison, listing
each with its size and SHA-256:

- **JAR signature files.** `META-INF/<NAME>.SF` when its first line is a `Signature-Version`
  attribute and its main section holds a digest of `MANIFEST.MF` (`<ALGORITHM>-Digest-Manifest`,
  a base64 value of the length the algorithm gives), and `META-INF/<NAME>.RSA`, `.DSA` or `.EC`
  when such an `.SF` of the same name is on the same side and the file starts as a DER sequence. A file with such a name that fails these tests is
  compared like any other. In `META-INF/MANIFEST.MF`, the digest attributes (`SHA-256-Digest` and
  the other digest names) of each per-entry section whose `Name` is an entry of the same file,
  when the value is base64 of the length the algorithm gives and the section holds no other digest
  of that algorithm, and such a section whole once only its `Name` is left; every other byte of
  `MANIFEST.MF` is compared. A `MANIFEST.MF` on one side only is left out when that side carries a
  JAR signature and the file holds nothing but those digests and a main section of
  `Manifest-Version`, `Created-By` and `Built-By`, which the report prints.
- **The APK Signing Block**, whole, whatever it holds: the block that ends where the central
  directory starts, with the magic `APK Sig Block 42` and its two size fields equal.

Every other byte of both files is compared: the content of each entry, its compressed bytes, every
field of its local header, data descriptor and central directory record (comments, extra fields,
timestamps, file modes and flags among them, but not the offset of its local header, which follows
from what comes before it), the entries on one side only, the order of the local records and of
the central directory, the bytes before, between and after the entries, and the end of central
directory record with the archive comment. The script exits 0 only when nothing but signature data
differs, 1 when anything else differs, and 2 on a file it cannot account for byte by byte (ZIP64,
more than one disk, encryption, overlapping records). It also says whether the two files are byte
for byte equal once their APK Signing Blocks are taken out, the check `apksigcopier compare` makes.
`python3 scripts/repro/test_compare.py` runs its tests, which build pairs of files that differ in
one of these places each.

With aapt2, `compare.py` also reads both APKs the way aapt2 does: `resources.arsc` through
`aapt2 dump resources` and `AndroidManifest.xml` through
`aapt2 dump xmltree --file AndroidManifest.xml`, and prints any difference between the two
readings. For the manifest it says whether the readings differ only in Google Play's source stamp,
the two elements listed under [What Google Play changes](#what-google-play-changes). This reading
explains a byte difference in those two entries and never changes the exit status, which stays 1
against an APK from Google Play.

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
makes from a rebuilt bundle, Play's APK differs in these places and no other:

- `stamp-cert-sha256`, an entry on Play's side only: the certificate digest of Play's source stamp,
  32 bytes.
- `AndroidManifest.xml`, whose aapt2 reading gains exactly these two elements under
  `<application>`, and nothing else:

  ```
  E: meta-data (line=0)
    A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.android.stamp.source" (Raw: "com.android.stamp.source")
    A: http://schemas.android.com/apk/res/android:value(0x01010024)="https://play.google.com/store" (Raw: "https://play.google.com/store")
  E: meta-data (line=0)
    A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.android.stamp.type" (Raw: "com.android.stamp.type")
    A: http://schemas.android.com/apk/res/android:value(0x01010024)="STAMP_TYPE_STANDALONE_APK" (Raw: "STAMP_TYPE_STANDALONE_APK")
  ```

- `resources.arsc`, the same size, with 18 bytes that are zero in bundletool's output and not in
  Play's, while `aapt2 dump resources` prints the same table for both. What those bytes are has not
  been traced, and Play's bundletool version is not published.
- Zero bytes after the last entry, 2621 of them in 1.0.3, which put the APK Signing Block at a
  multiple of 4096 bytes.
- How the ZIP stores the other entries: Play gives every entry the file mode 0644 where
  bundletool 1.18.3 writes 0666, and pads the local header of two entries differently.
- The APK Signing Block, which holds Play's signature.

The other 1079 entries, the DEX, every native library, the JavaScript bundle and every resource
file among them, have the same content and the same compressed bytes. Anything else in
`AndroidManifest.xml` or `resources.arsc`, that is any line of their aapt2 readings beyond the two
elements above, is a real difference between the release and the source, and so is any difference
outside the places this list names. The aapt2 reading covers what aapt2 prints and not the raw
bytes, so the 18 bytes of `resources.arsc` stay unexplained.

## Measured

All three builds ran on 2026-11-29 on one x86_64 Linux machine, the machine release 1.0.3 was
built on, in the container this page describes with the scripts at commit `f7e33fe` (later commits
change comments, the comparison and `build.sh`'s output, not the build), each from an empty
container, with `--cpus 4`, 8 GB of memory and 2 Gradle workers. The image did not yet install
platform-tools then: the Android Gradle Plugin installed 37.0.3 during each build (the Gradle log
says so), which is the revision the image now installs. No build on any other machine has
been measured.

### The 1.0.3 release, rebuilt

Tag `v1.0.3` (`96f3d6f0`), built with the same `.env` and `google-services.json` the release used.
The release itself was built on 2026-11-20 on that same machine, outside the container, at the
paths the container copies, with the same JDK (Temurin 21.0.13+9), Node (22.23.4) and SDK
packages, and with 4 Gradle workers instead of 2.

| rebuilt | compared with | result |
|---|---|---|
| `app-release-unsigned.apk`, sha256 `5117f368ca21e3a824f684c5aedc73f42eacd37cc26075af59dbaaad3769d1c9` | the APK the release build made, signed with the upload key (not published), whose sha256 without its APK Signing Block is the same `5117f368...` | byte for byte identical once the signing block is taken out |
| `app-release.aab`, sha256 `de2dedc3...` | the bundle uploaded to Google Play (not published), sha256 `ce255a31...` | one entry differs: `BUNDLE-METADATA/com.android.tools/r8.json`, 1595 bytes on both sides, whose `buildTimeNs` field records how long R8 ran. Nothing installs it: it is metadata for Play and never reaches an APK. Apart from it and the JAR signatures, every entry has the same content and is stored the same way |
| `universal-from-aab-unsigned.apk`, sha256 `bbcf5a62...` | the GitHub release APK `voltz-wallet-1.0.3.apk`, sha256 `c8648424...`, which Google Play generated | the Play differences listed above, and nothing else |
| `mapping.txt`, sha256 `a08b659f...` | the release's R8 mapping | identical |

These comparisons were made with `compare.py` as it was at commit `9d66a31d`, which compared each
entry's content and stored form but not the bytes between entries, the comments or the remaining
header fields. For the APK compared with the release's own APK that makes no difference, since the
two are equal byte for byte without the signing block. The rebuilt bundle has been deleted since,
so for the bundles those other fields were not compared. The comparison with the GitHub release APK
was made again with the current `compare.py` on 2026-11-29: bundletool 1.18.3 made the universal
APK once more from the bundle uploaded to Google Play, and the result has the sha256 of the
rebuild's universal APK, `bbcf5a6263ff87e78e142bb714b91494ebe73aa191d2cd64e8e3521d2db39886`, so it
is the same file. Against the GitHub release APK it differs in the places listed under
[What Google Play changes](#what-google-play-changes) and in no other, the zero bytes before the
signing block included, which the earlier `compare.py` did not look at. With aapt2 36.0.0,
`resources.arsc` reads the same on both sides, though 18 of its bytes differ, and the manifests
differ only in the two source stamp elements. As a control, the release's own Gradle APK compared
with itself without its signing block exits 0.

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

So on this one machine, two builds in this container gave the same APKs byte for byte, and
bundles that differ only in the time R8 records having taken. That field is written by the Android
Gradle Plugin and goes to Play only; no APK carries it. Whether another machine gives the same
bytes is the next thing to measure.

### Not measured

- The split APKs Google Play installs on a phone, compared with bundletool's splits for the same
  device. The universal APK above is Play's own output from the same bundle, so the same
  differences are expected there, but that is an expectation, and the source stamp type Play
  writes into a split APK is not known, so the aapt2 check reports any other type as a difference
  to look at.
- A build on another machine, another CPU or at another path than the one above. Every
  measurement on this page comes from one machine, so this is the next step.
- Any release other than 1.0.3.
- What the 18 bytes of `resources.arsc` that differ from Google Play's are.
- For the bundles, the bytes between entries, the comments and the header fields the current
  `compare.py` compares, because the rebuilt bundles were deleted before it compared them.

## Releasing so that the next release reproduces

1.0.3 was built outside the container, and a rebuild in the container on the same machine gave
its APK byte for byte without the signing block; the release build used 4 Gradle workers and the
rebuild 2. That shows the container matches that machine's build, not that it gives the same bytes
anywhere else, which has not been measured. A change to the release machine's toolchain or paths
goes into the `Dockerfile` in the same commit, so that the two stay alike.

## Reporting a result

A rebuild on another machine is the measurement this page lacks most. If you run one, please open
an issue with the machine's CPU and operating system, the `toolchain.txt` and `SHA256SUMS` of the
output directory, and the `compare.py` report, whether the result matches or not.
