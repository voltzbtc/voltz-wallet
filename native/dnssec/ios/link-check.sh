#!/bin/sh
# link-check.sh <VoltzDnssec.xcframework> <RnBreezSdkSpark.xcframework> <the crate's target directory>
#               <output directory>
#
# Links probe.m and probe-cxx.cpp, which carry the ObjC and C++ personality routines as the app does,
# with the whole of the Breez SDK's static library (-force_load) and the VoltzDnssec framework, for the
# device and for each simulator architecture, and fails on the first link that fails. The probe's call
# into the SDK already brings in the SDK's Rust personality; -force_load adds every other member of the
# library to the link, as the app's use of the SDK does.
#
# The control links the same probe, for the same three, with the crate's staticlib from the same build,
# relinked into one object whose only global symbols are the interface. That is the static form the app
# could not link: its std cannot collide with the SDK's by name, so only the count of personality
# routines is left to fail on (build-xcframework.sh says why). The check fails unless every control link
# fails on that count, since a probe that no longer carries the app's personality routines would pass
# with a static verifier too, and its passing link would prove nothing.
#
# Leaves the binaries in the output directory, named probe-<slice>-<arch>, beside
# Frameworks/VoltzDnssec.framework of the simulator, for a run on a simulator.
set -eu

voltz=$1
breez=$2
target_dir=$3
out=$4
here=$(cd "$(dirname "$0")" && pwd)
deployment=${IPHONEOS_DEPLOYMENT_TARGET:?set IPHONEOS_DEPLOYMENT_TARGET}
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

grep -o 'voltz_dnssec_[a-z_]*(' "$here/../include/voltz_dnssec.h" | sed 's/^/_/; s/($//' | sort > "$work/exports"

# The one static library in the SDK's slice directory.
breez_library() {
  set -- "$breez/$1"/*.a
  if [ $# -ne 1 ] || [ ! -f "$1" ]; then
    echo "link-check: no single library in $(dirname "$1")" >&2
    exit 1
  fi
  echo "$1"
}

# link <sdk> <clang target> <output> <how the verifier links>...
# The linker's output goes to <output>.log. The SDK's objects name a newer minimum iOS than the app's,
# which the linker warns about once per object; those lines are left out of what is shown.
link() {
  sdk=$1 target=$2 output=$3
  shift 3
  status=0
  xcrun --sdk "$sdk" clang -target "$target" -O1 -I "$here/../include" \
    "$here/probe.m" "$here/probe-cxx.cpp" \
    -Wl,-force_load,"$sdk_library" "$@" \
    -framework Foundation -framework Security -framework SystemConfiguration -framework CoreFoundation \
    -lc++ -lresolv -lz \
    -o "$output" > "$output.log" 2>&1 || status=$?
  grep -v 'was built for newer' "$output.log" >&2 || true
  return $status
}

check() {
  slice=$1 sdk=$2 arch=$3 target=$4 rust_target=$5 platform=$6
  sdk_library=$(breez_library "$slice")

  echo "link-check: $slice $arch, the framework"
  link "$sdk" "$target" "$out/probe-$slice-$arch" \
    -F "$voltz/$slice" -framework VoltzDnssec -Wl,-rpath,@executable_path/Frameworks
  linked=$(xcrun otool -L "$out/probe-$slice-$arch" | awk 'NR > 1 { print $1 }')
  echo "$linked" | grep -qx '@rpath/VoltzDnssec.framework/VoltzDnssec' || {
    echo "link-check: probe-$slice-$arch does not load the framework:" >&2
    echo "$linked" >&2
    exit 1
  }

  echo "link-check: $slice $arch, the staticlib control"
  static="$target_dir/$rust_target/release/libvoltz_dnssec.a"
  [ -f "$static" ] || { echo "link-check: no $static for the control" >&2; exit 1; }
  xcrun ld -r -arch "$arch" \
    -platform_version "$platform" "$deployment" "$(xcrun --sdk "$sdk" --show-sdk-version)" \
    -exported_symbols_list "$work/exports" -force_load "$static" -o "$work/control-$slice-$arch.o"
  if link "$sdk" "$target" "$out/control-$slice-$arch" "$work/control-$slice-$arch.o" 2> /dev/null; then
    echo "link-check: the probe links with the static verifier too, so it no longer carries what the app does" >&2
    exit 1
  fi
  if ! grep 'Too many personality routines for compact unwind' "$out/control-$slice-$arch.log"; then
    echo "link-check: the control failed, but not on the count of personality routines:" >&2
    grep -v 'was built for newer' "$out/control-$slice-$arch.log" >&2
    exit 1
  fi
}

check ios-arm64 iphoneos arm64 "arm64-apple-ios$deployment" aarch64-apple-ios ios
check ios-arm64_x86_64-simulator iphonesimulator arm64 "arm64-apple-ios$deployment-simulator" \
  aarch64-apple-ios-sim ios-simulator
check ios-arm64_x86_64-simulator iphonesimulator x86_64 "x86_64-apple-ios$deployment-simulator" \
  x86_64-apple-ios ios-simulator

mkdir -p "$out/Frameworks"
rm -rf "$out/Frameworks/VoltzDnssec.framework"
cp -R "$voltz/ios-arm64_x86_64-simulator/VoltzDnssec.framework" "$out/Frameworks/"
echo "link-check: every slice links with the whole SDK through the framework, and fails with the staticlib"
