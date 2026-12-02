#!/bin/sh
# build-xcframework.sh <output directory>
#
# Builds the crate for the device and both simulator architectures and assembles
# <output directory>/VoltzDnssec.xcframework, a dynamic framework per slice (ios-arm64 and a fat
# ios-arm64_x86_64-simulator), each with the crate's cdylib as its binary, its Info.plist and
# Headers/voltz_dnssec.h.
#
# Dynamic because the app already links the Breez SDK's static Rust library. Compact unwind encodes at
# most three personality routines per image, and an app that adds a second Rust std to the C++ and
# ObjC ones carries four, so a static verifier cannot link into it, whatever its symbols are made. A
# framework is its own image with its own personality, embedded and signed by the
# "[CP] Embed Pods Frameworks" phase that the VoltzDnssec pod brings.
#
# Fails when a binary exports anything but the functions of include/voltz_dnssec.h, or names itself
# other than the path the app loads it from. The crate's staticlib, built in the same run, stays in
# target/ for the control of link-check.sh.
set -eu

out=$1
here=$(cd "$(dirname "$0")" && pwd)
crate=$(cd "$here/.." && pwd)
deployment=${IPHONEOS_DEPLOYMENT_TARGET:?set IPHONEOS_DEPLOYMENT_TARGET}
export IPHONEOS_DEPLOYMENT_TARGET

name=VoltzDnssec
install_name="@rpath/$name.framework/$name"
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$crate/Cargo.toml" | head -1)
[ -n "$version" ] || { echo "build-xcframework: no version in Cargo.toml" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
rm -rf "$out/$name.xcframework"

# The interface is whatever the header declares, so the two cannot drift.
grep -o 'voltz_dnssec_[a-z_]*(' "$crate/include/voltz_dnssec.h" | sed 's/^/_/; s/($//' | sort > "$work/exports"
[ -s "$work/exports" ] || { echo "build-xcframework: no function in the header" >&2; exit 1; }

# The install name is set at link time: rewriting it afterwards would void the linker's signature,
# and a simulator refuses to load an arm64 image without a valid one.
for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  (cd "$crate" && RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=-Wl,-install_name,$install_name" \
    cargo build --locked --release --lib --target "$target")
done

# framework <slice> <platform name of Info.plist> <dylib>...
framework() {
  slice=$1 platform=$2
  shift 2
  dir="$work/$slice/$name.framework"
  mkdir -p "$dir/Headers"
  if [ $# -eq 1 ]; then
    cp "$1" "$dir/$name"
  else
    xcrun lipo -create "$@" -output "$dir/$name"
  fi
  cp "$crate/include/voltz_dnssec.h" "$dir/Headers/"
  cat > "$dir/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>$name</string>
  <key>CFBundleIdentifier</key>
  <string>app.usevoltz.dnssec</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$name</string>
  <key>CFBundlePackageType</key>
  <string>FMWK</string>
  <key>CFBundleShortVersionString</key>
  <string>$version</string>
  <key>CFBundleVersion</key>
  <string>$version</string>
  <key>CFBundleSupportedPlatforms</key>
  <array>
    <string>$platform</string>
  </array>
  <key>MinimumOSVersion</key>
  <string>$deployment</string>
</dict>
</plist>
PLIST
  plutil -lint "$dir/Info.plist" > /dev/null

  for arch in $(xcrun lipo -archs "$dir/$name"); do
    # Apple's nm reads the embedded bitcode by default, which is newer than its LLVM.
    xcrun nm --no-llvm-bc -arch "$arch" -gU "$dir/$name" | awk '{ print $3 }' | sort > "$work/global"
    if ! cmp -s "$work/exports" "$work/global"; then
      echo "build-xcframework: $slice $arch exports more or less than the interface:" >&2
      diff "$work/exports" "$work/global" >&2 || true
      exit 1
    fi
    id=$(xcrun otool -arch "$arch" -D "$dir/$name" | sed -n 2p)
    if [ "$id" != "$install_name" ]; then
      echo "build-xcframework: $slice $arch is named $id, not $install_name" >&2
      exit 1
    fi
  done
}

release="$crate/target/%s/release/libvoltz_dnssec.dylib"
# shellcheck disable=SC2059
framework ios-arm64 iPhoneOS "$(printf "$release" aarch64-apple-ios)"
# shellcheck disable=SC2059
framework simulator iPhoneSimulator "$(printf "$release" aarch64-apple-ios-sim)" \
  "$(printf "$release" x86_64-apple-ios)"

xcodebuild -create-xcframework \
  -framework "$work/ios-arm64/$name.framework" \
  -framework "$work/simulator/$name.framework" \
  -output "$out/$name.xcframework"

for slice in ios-arm64 ios-arm64_x86_64-simulator; do
  [ -f "$out/$name.xcframework/$slice/$name.framework/$name" ] || {
    echo "build-xcframework: no $slice slice in the xcframework" >&2
    exit 1
  }
done
echo "build-xcframework: $out/$name.xcframework, version $version, exports $(tr '\n' ' ' < "$work/exports")"
