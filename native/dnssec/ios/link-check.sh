#!/bin/sh
# Usage: link-check.sh <VoltzDnssec.xcframework> <RnBreezSdkSpark.xcframework> <output directory>
#
# Links probe.c against both static libraries for the device and for each simulator architecture, in
# both orders, the way the app links them, and fails on the first link that fails. Each library links
# on its own, so only a link with both shows a symbol they both define. Leaves the binaries in the
# output directory, named probe-<slice>-<arch>, for a run on a simulator.
set -eu

voltz=$1
breez=$2
out=$3
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"

# The one static library in an xcframework's slice directory.
library() {
  set -- "$1"/*.a
  if [ $# -ne 1 ] || [ ! -f "$1" ]; then
    echo "link-check: no single library in $(dirname "$1")" >&2
    exit 1
  fi
  echo "$1"
}

check() {
  slice=$1 sdk=$2 arch=$3 target=$4
  ours=$(library "$voltz/$slice")
  theirs=$(library "$breez/$slice")
  for order in voltz-first breez-first; do
    if [ "$order" = voltz-first ]; then first=$ours second=$theirs; else first=$theirs second=$ours; fi
    echo "link-check: $slice $arch, $order"
    # The frameworks and libraries the SDK's binding needs; the probe itself needs none.
    xcrun --sdk "$sdk" clang -target "$target" -O1 -I "$here/../include" "$here/probe.c" \
      "$first" "$second" \
      -framework Security -framework SystemConfiguration -framework CoreFoundation \
      -lc++ -lresolv -lz \
      -o "$out/probe-$slice-$arch"
  done
}

deployment=${IPHONEOS_DEPLOYMENT_TARGET:?set IPHONEOS_DEPLOYMENT_TARGET}
check ios-arm64 iphoneos arm64 "arm64-apple-ios$deployment"
check ios-arm64_x86_64-simulator iphonesimulator arm64 "arm64-apple-ios$deployment-simulator"
check ios-arm64_x86_64-simulator iphonesimulator x86_64 "x86_64-apple-ios$deployment-simulator"
echo "link-check: every slice links with the SDK in both orders"
