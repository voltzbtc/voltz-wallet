#!/bin/bash
# Builds the Android release of one commit inside the container from scripts/repro/Dockerfile and
# writes the outputs to /out. Run it through scripts/repro/build.sh, which starts the container.
#
# Run it as build-in-container.sh <tag, branch or commit>.
#
# The source is cloned from $REPO_URL, or from /source when a repository is mounted there. The
# build inputs that are not in the repository are read from /inputs when it is mounted: `env`
# becomes .env and `google-services.json` becomes android/app/google-services.json, both as links,
# so neither is copied anywhere. Without them the build uses no .env and the Firebase placeholder.
#
# The release build type refuses to run without android/keystore.properties, and that guard stays
# as it is: the build signs with a key generated for this run in /tmp, a tmpfs, and thrown away
# with the container. With minSdk 24 the release carries only the APK Signing Block, no JAR
# signature, so taking that block out gives the unsigned APK, which is written next to it.
set -euo pipefail

REF=${1:?usage: build-in-container.sh <tag, branch or commit>}
REPO_URL=${REPO_URL:-https://github.com/voltzbtc/voltz-wallet.git}
P=$HOME/build/voltz-app
R=$TOOLS/repro
OUT=/out
step() { printf '\n-- %s  (%ss)\n' "$1" "$SECONDS"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

[[ $REF =~ ^[A-Za-z0-9._/][A-Za-z0-9._/-]*$ ]] || fail "ref: letters, digits and ._/- only, not starting with -"
[ -d "$OUT" ] && [ -w "$OUT" ] || fail "mount a writable directory at /out"
[ ! -e "$P" ] || fail "$P exists; every build starts from an empty container"
umask 022
export TMPDIR=/tmp

step "source"
SRC=$REPO_URL
if [ -d /source ]; then
  # The mounted clone belongs to the host user, which git otherwise refuses to read.
  git config --global --add safe.directory /source
  SRC=/source
fi
git clone --quiet --no-checkout "$SRC" "$P"
cd "$P"
git checkout --quiet --detach "$REF"
SHA=$(git rev-parse HEAD)
[ -z "$(git status --porcelain)" ] || fail "the checkout is not clean"
echo "commit $SHA"

step "build inputs"
if [ -e /inputs/env ]; then
  ln -s /inputs/env .env
  echo ".env linked, keys: $(grep -oE '^[A-Z_]+=' /inputs/env | tr -d = | tr '\n' ' ')"
else
  echo "no .env"
fi
if [ -e /inputs/google-services.json ]; then
  ln -s /inputs/google-services.json android/app/google-services.json
  echo "google-services.json linked"
fi

step "npm run setup"
# npm ci from the lockfile, the Breez SDK's native artifacts checked against the checksums its
# package.json carries, and the Firebase placeholder where no file was given.
npm run setup > "$OUT/setup.log" 2>&1 || { tail -30 "$OUT/setup.log"; fail "npm run setup"; }
tail -3 "$OUT/setup.log"

step "throwaway signing key"
PASS=$(head -c 24 /dev/urandom | base64 | tr -dc A-Za-z0-9)
keytool -genkeypair -keystore /tmp/throwaway.keystore -storetype PKCS12 -storepass "$PASS" \
  -alias throwaway -keyalg RSA -keysize 2048 -validity 2 -dname CN=throwaway > /dev/null 2>&1
printf 'storeFile=/tmp/throwaway.keystore\nstorePassword=%s\nkeyAlias=throwaway\nkeyPassword=%s\n' \
  "$PASS" "$PASS" > /tmp/keystore.properties
ln -s /tmp/keystore.properties android/keystore.properties

step "gradle assembleRelease bundleRelease"
# Kotlin compiles inside Gradle's process, so no compile daemon outlives the build. A commit whose
# gradle.properties names releaseArchitectures is released with only those ABIs, as the release
# workflow builds it; releases up to 1.0.8 have no such line and were built with all four.
ABIS=$(sed -nE 's/^releaseArchitectures=([a-z0-9_,-]+)$/\1/p' android/gradle.properties)
(cd android && ./gradlew --no-daemon --max-workers="${GRADLE_WORKERS:-2}" \
   -Dorg.gradle.jvmargs="-Xmx${GRADLE_XMX:-3g} -XX:MaxMetaspaceSize=512m" \
   -Pkotlin.compiler.execution.strategy=in-process \
   ${ABIS:+"-PreactNativeArchitectures=$ABIS"} \
   assembleRelease bundleRelease) > "$OUT/gradle.log" 2>&1 \
  || { grep -E 'FAILURE|What went wrong|error:' -A3 "$OUT/gradle.log" | head -40; fail "gradle"; }
grep -E '^BUILD SUCCESSFUL' "$OUT/gradle.log"

step "outputs"
APK=android/app/build/outputs/apk/release/app-release.apk
AAB=android/app/build/outputs/bundle/release/app-release.aab
python3 -I "$R/compare.py" --strip "$APK" "$OUT/app-release-unsigned.apk"
cp "$AAB" "$OUT/app-release.aab"
cp android/app/build/outputs/mapping/release/mapping.txt "$OUT/mapping.txt"
unset PASS
rm -f /tmp/throwaway.keystore /tmp/keystore.properties
# The universal APK bundletool makes from the bundle, which is how Google Play makes the APK it
# serves. With no keystore given, and none at ~/.android/debug.keystore, bundletool leaves it
# unsigned.
[ ! -e "$HOME/.android/debug.keystore" ] || fail "a debug keystore exists, and bundletool would sign with it"
java -jar "$TOOLS/bundletool.jar" build-apks --mode=universal --bundle="$AAB" \
  --output=/tmp/universal.apks
unzip -q -o /tmp/universal.apks universal.apk -d /tmp
mv /tmp/universal.apk "$OUT/universal-from-aab-unsigned.apk"
rm -f /tmp/universal.apks

{
  echo "commit $SHA"
  echo "java $(java -version 2>&1 | sed -n 2p)"
  echo "node $(node -v), npm $(npm -v)"
  for p in platforms/android-36 platforms/android-35 build-tools/36.0.0 build-tools/35.0.0 \
           ndk/27.1.12297006 cmake/3.22.1 cmdline-tools/latest; do
    echo "sdk $p $(sed -nE 's/^Pkg.Revision ?= ?//p' "$ANDROID_HOME/$p/source.properties")"
  done
  echo "bundletool $(java -jar "$TOOLS/bundletool.jar" version)"
  echo "gradle $(sed -n 's/^distributionUrl=.*gradle-\(.*\)-bin.zip/\1/p' android/gradle/wrapper/gradle-wrapper.properties)"
  echo "agp $(sed -n 's/^androidGradlePluginVersion=//p' <(unzip -p "$APK" META-INF/com/android/build/gradle/app-metadata.properties))"
  echo "hermes-compiler $(node -p "require('hermes-compiler/package.json').version")"
} > "$OUT/toolchain.txt"
(cd "$OUT" && sha256sum app-release-unsigned.apk app-release.aab universal-from-aab-unsigned.apk mapping.txt) \
  | tee "$OUT/SHA256SUMS"
echo "DONE in ${SECONDS}s"
