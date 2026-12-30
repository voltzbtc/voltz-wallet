#!/usr/bin/env bash
# Puts a variant's bundle into an app that is already built, so a walk of JavaScript alone waits for no native build.
# The app is signed again with the debug key it was built with, so one variant installs over the other.
#
#   layout-walk/android/repack.sh <built apk> <folder of the variant's android bundle> <new apk>
set -euo pipefail

apk=$1
bundle=$2
out=$3
root=$(cd "$(dirname "$0")/../.." && pwd)
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
tools=$(find "$sdk/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The images stay the ones the app was built with, so every one the bundle asks for has to be among them.
held=$(unzip -Z1 "$apk")
while IFS= read -r image; do
  name=$(basename "$image")
  grep -q "/${name%.*}\." <<< "$held" || { echo "the built app has no $image" >&2; exit 1; }
done < <(cd "$bundle/assets" && find . -type f)

cp "$apk" "$work/app.apk"
mkdir "$work/assets"
cp "$bundle/main.jsbundle" "$work/assets/index.android.bundle"
(cd "$work" && zip -q -0 app.apk assets/index.android.bundle)
"$tools/zipalign" -P 16 -f 4 "$work/app.apk" "$out"
"$tools/apksigner" sign --ks "$root/android/app/debug.keystore" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android "$out"
"$tools/apksigner" verify "$out"
"$tools/zipalign" -c -P 16 4 "$out"
# What the app runs is this variant's bundle and not the one it was built with.
unzip -p "$out" assets/index.android.bundle | cmp - "$bundle/main.jsbundle"
