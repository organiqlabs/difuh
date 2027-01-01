#!/bin/sh
# Build the published native binaries for this platform into the repo root:
# prepare-commit-msg-<platform> and installer-<platform>. Pass a target
# triple as $1 to cross-build (needs a matching Clang sysroot).
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) SUFFIX=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) SUFFIX=linux-arm64 ;;
  Darwin-arm64) SUFFIX=macos-arm64 ;;
  *) echo "build: unsupported platform $(uname -s)-$(uname -m); supported: linux-x86_64, linux-arm64, macos-arm64" >&2; exit 1 ;;
esac

TARGET_ARGS=""
if [ $# -gt 0 ]; then
  TARGET_ARGS="--target $1"
fi

# shellcheck disable=SC2086
blood build difuh.main $TARGET_ARGS -o "prepare-commit-msg-$SUFFIX"
# shellcheck disable=SC2086
blood build difuh.installer.main $TARGET_ARGS -o "installer-$SUFFIX"
chmod 0755 "prepare-commit-msg-$SUFFIX" "installer-$SUFFIX"
printf 'built prepare-commit-msg-%s and installer-%s\n' "$SUFFIX" "$SUFFIX"
