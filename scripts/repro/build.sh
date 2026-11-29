#!/bin/bash
# Builds the Android release of one tag, branch or commit in the pinned container and writes the
# unsigned APK, the bundle, bundletool's universal APK and their checksums to <out-dir>.
# docs/reproducible-build.md says how to compare them with a published APK.
#
# Run it as scripts/repro/build.sh <tag, branch or commit> <out-dir> [<inputs-dir>].
#
#   inputs-dir  optional; holds `env` and `google-services.json`, the two build inputs a release
#               compiles in and the repository does not carry. extract-inputs.py writes both from a
#               published APK. The directory is mounted read-only and the files are linked, never
#               copied into the container.
#
# Env:
#   REPO_URL           the repository to clone (default: the public GitHub repository)
#   REPRO_SOURCE       a local clone to build from instead, mounted read-only
#   REPRO_DOCKER_ARGS  extra arguments for docker run, for example "--cpuset-cpus 24-27"
#   GRADLE_WORKERS     Gradle's --max-workers (default 2)
#   GRADLE_XMX         Gradle's heap (default 3g)
#
# Every run starts from an empty container: a fresh clone, npm ci, an empty Gradle cache. The
# container is limited to 4 CPUs and 8 GB, and is removed when the build ends, failed or not.
set -euo pipefail

[ $# -ge 2 ] && [ $# -le 3 ] || { sed -n '5,20p' "$0" >&2; exit 64; }
REF=$1
OUT=$2
INPUTS=${3:-}
# No leading "-", so the ref can never reach git as an option.
[[ $REF =~ ^[A-Za-z0-9._/][A-Za-z0-9._/-]*$ ]] || {
  echo "ref: letters, digits and ._/- only, not starting with -" >&2; exit 64; }
HERE=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
[ -z "$(ls -A "$OUT")" ] || { echo "$OUT is not empty" >&2; exit 1; }
# The container builds as uid 1000. For any other host user it writes into a world-writable
# directory inside a private one (0700), so no other local user can reach it, and the files are
# moved to $OUT when the script ends, failed or not.
MOUNT_OUT=$OUT
if [ "$(id -u)" != 1000 ]; then
  STAGE=$(mktemp -d "$OUT.stage.XXXXXX")
  MOUNT_OUT=$STAGE/out
  mkdir "$MOUNT_OUT"
  chmod 0777 "$MOUNT_OUT"
  trap 'mv "$MOUNT_OUT"/* "$OUT"/ 2>/dev/null; rm -rf "$STAGE"' EXIT
fi

TAG=voltz-repro:$(cat "$HERE"/Dockerfile "$HERE"/build-in-container.sh "$HERE"/compare.py \
  "$HERE"/hbc-strings.py "$HERE"/extract-inputs.py | sha256sum | cut -c1-12)
echo "image $TAG"
if ! docker image inspect "$TAG" > /dev/null 2>&1; then
  docker build --load --platform linux/amd64 -t "$TAG" "$HERE"
fi

MOUNTS=(-v "$MOUNT_OUT:/out")
if [ -n "$INPUTS" ]; then
  INPUTS=$(cd "$INPUTS" && pwd)
  for f in env google-services.json; do
    [ -f "$INPUTS/$f" ] || { echo "$INPUTS/$f is missing" >&2; exit 1; }
  done
  MOUNTS+=(-v "$INPUTS:/inputs:ro")
fi
if [ -n "${REPRO_SOURCE:-}" ]; then
  MOUNTS+=(-v "$(cd "$REPRO_SOURCE" && pwd):/source:ro")
fi

NAME=voltz-repro-$$-$RANDOM
# shellcheck disable=SC2086
docker run --rm --name "$NAME" --platform linux/amd64 \
  --cpus 4 --memory 8g --memory-swap 8g \
  --tmpfs /tmp:exec,size=3g \
  -e REPO_URL="${REPO_URL:-https://github.com/voltzbtc/voltz-wallet.git}" \
  -e GRADLE_WORKERS="${GRADLE_WORKERS:-2}" -e GRADLE_XMX="${GRADLE_XMX:-3g}" \
  "${MOUNTS[@]}" ${REPRO_DOCKER_ARGS:-} \
  "$TAG" bash tools/repro/build-in-container.sh "$REF"
