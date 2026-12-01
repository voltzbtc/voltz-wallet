#!/bin/sh
# Usage: prelink.sh <libvoltz_dnssec.a of one architecture> <ios|ios-simulator> <output .a>
#
# Relinks one architecture of the crate's static library, its std included, into a single object whose
# only global symbols are the functions of include/voltz_dnssec.h, and archives that object.
#
# The Breez SDK's binding is a static Rust library too, with its own std. Linked into one app, the two
# both define the unmangled _rust_eh_personality and the link fails; built with the same toolchain,
# every std symbol would meet its twin as well. Inside the relinked object everything but the interface
# is local, so nothing the crate carries can collide with another library. A dynamic framework would
# also keep them apart, at the cost of a second image the app embeds, signs and loads at launch; this
# keeps the static xcframework that ios/VoltzDnssec/VoltzDnssec.podspec vendors.
set -eu

in=$1
platform=$2
out=$3
here=$(cd "$(dirname "$0")" && pwd)

case $platform in
  ios) sdk=iphoneos ;;
  ios-simulator) sdk=iphonesimulator ;;
  *) echo "prelink: unknown platform $platform" >&2; exit 2 ;;
esac

arch=$(xcrun lipo -archs "$in")
case $arch in
  *' '*) echo "prelink: $in holds more than one architecture ($arch)" >&2; exit 2 ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The interface is whatever the header declares, so the two cannot drift.
grep -o 'voltz_dnssec_[a-z_]*(' "$here/../include/voltz_dnssec.h" | sed 's/^/_/; s/($//' | sort > "$work/exports"

xcrun ld -r -arch "$arch" \
  -platform_version "$platform" "${IPHONEOS_DEPLOYMENT_TARGET:?set IPHONEOS_DEPLOYMENT_TARGET}" \
  "$(xcrun --sdk "$sdk" --show-sdk-version)" \
  -exported_symbols_list "$work/exports" \
  -force_load "$in" -o "$work/voltz_dnssec.o"

# Apple's nm reads the embedded bitcode by default, which is newer than its LLVM.
xcrun nm --no-llvm-bc -gU "$work/voltz_dnssec.o" | awk '{ print $3 }' | sort > "$work/global"
if ! cmp -s "$work/exports" "$work/global"; then
  echo "prelink: the global symbols are not the interface:" >&2
  diff "$work/exports" "$work/global" >&2 || true
  exit 1
fi

rm -f "$out"
xcrun libtool -static -o "$out" "$work/voltz_dnssec.o"
