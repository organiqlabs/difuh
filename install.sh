#!/bin/sh
# difuh installer bootstrap — resolves the release tag, verifies and hands off
# to the native installer binary for this platform.
# The tag is the single source of truth and --print-tag works without any
# dependency, because the version checker and its suite consume that reader.
set -u

TAG="v2.0.0"
ORG_REPO="organiqlabs/difuh"
RAW="https://raw.githubusercontent.com/${ORG_REPO}/${TAG}"

err() { printf 'difuh-install: %s\n' "$*" >&2; }

# Stable reader: runs before any dependency check or config write.
for arg in "$@"; do
  case "$arg" in
    --print-tag) printf '%s\n' "$TAG"; exit 0 ;;
  esac
done

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) SUFFIX=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) SUFFIX=linux-arm64 ;;
  Darwin-arm64) SUFFIX=macos-arm64 ;;
  *) err "unsupported platform $(uname -s)-$(uname -m); difuh publishes linux-x86_64, linux-arm64 and macos-arm64 binaries"; exit 1 ;;
esac

SELF_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
DIFUH_TAG="$TAG"; export DIFUH_TAG

# A checkout install reads checksums.txt and the binaries from this tree (a
# local-directory raw base) instead of the published tag, which may not exist
# yet. An explicit DIFUH_RAW_URL/DIFUH_RAW override still wins, so decide
# before DIFUH_RAW gets its GitHub default below.
if [ -f "$SELF_DIR/src/installer/main.blood" ] && [ -z "${DIFUH_RAW_URL:-}" ] && [ -z "${DIFUH_RAW:-}" ]; then
  DIFUH_RAW_URL="$SELF_DIR"
  export DIFUH_RAW_URL
fi
DIFUH_RAW="${DIFUH_RAW_URL:-$RAW}"; export DIFUH_RAW

# Test seam only (install.sh and the installer consume DIFUH_RAW_URL/DIFUH_RAW):
# it picks the server that supplies checksums.txt and the installer binary
# they verify. Never set it in production.
case "$DIFUH_RAW" in
  https://*) CURL_PROTO='=https' ;;
  *) CURL_PROTO='=https,http' ;;
esac

TMPD=""
cleanup_tmp() { [ -n "$TMPD" ] && rm -rf "$TMPD"; }
trap cleanup_tmp EXIT

# From a checkout, use the local installer binary when present; otherwise
# build it with Blood into a temp dir (this checkout path needs the Blood
# toolchain, unlike the piped install below).
if [ -f "$SELF_DIR/src/installer/main.blood" ]; then
  if [ -x "$SELF_DIR/installer-$SUFFIX" ]; then
    exec "$SELF_DIR/installer-$SUFFIX" "$@"
  fi
  if ! command -v blood >/dev/null 2>&1; then
    err "blood not found and no prebuilt installer-$SUFFIX in this checkout; install Blood (see README) or run bash tools/build.sh"
    exit 1
  fi
  TMPD="$(mktemp -d)" || { err 'mktemp -d failed'; exit 1; }
  (CDPATH= cd -- "$SELF_DIR" && blood build difuh.installer.main -o "$TMPD/installer-$SUFFIX") \
    || { err "blood build of the installer failed"; exit 1; }
  "$TMPD/installer-$SUFFIX" "$@"
  exit $?
fi

# Piped download: fetch checksums.txt and the platform installer binary from
# the same tag, verify the binary against the published checksum, then run it.
TMPD="$(mktemp -d)" || { err 'mktemp -d failed'; exit 1; }
curl -fsSL --proto "$CURL_PROTO" --tlsv1.2 -o "$TMPD/checksums.txt" "$DIFUH_RAW/checksums.txt" \
  || { err "could not fetch checksums.txt from the tag"; exit 1; }
curl -fsSL --proto "$CURL_PROTO" --tlsv1.2 -o "$TMPD/installer-$SUFFIX" "$DIFUH_RAW/installer-$SUFFIX" \
  || { err "download of $DIFUH_RAW/installer-$SUFFIX failed"; exit 1; }
want="$(awk -v f="installer-$SUFFIX" '$2 == f { print $1; exit }' "$TMPD/checksums.txt")"
[ -n "$want" ] || { err "could not find installer-$SUFFIX in checksums.txt; refusing to run unverified code"; exit 1; }
if command -v sha256sum >/dev/null 2>&1; then
  have="$(sha256sum "$TMPD/installer-$SUFFIX" | awk '{ print $1 }')"
else
  have="$(shasum -a 256 "$TMPD/installer-$SUFFIX" | awk '{ print $1 }')"
fi
[ "$want" = "$have" ] || { err "checksum mismatch for installer-$SUFFIX (want $want, got $have); refusing to run"; exit 1; }
chmod 0755 "$TMPD/installer-$SUFFIX" || { err "could not chmod installer-$SUFFIX"; exit 1; }
"$TMPD/installer-$SUFFIX" "$@"
exit $?
