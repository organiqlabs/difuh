#!/bin/sh
# Gate: the installed (hooksPath-resolved) hook matches the published checksum.
# Environment-dependent (dogfooding) and deliberately outside tools/test.sh.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) SUFFIX=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) SUFFIX=linux-arm64 ;;
  Darwin-arm64) SUFFIX=macos-arm64 ;;
  *) echo "check-installed-hook: unsupported platform" >&2; exit 1 ;;
esac

HOOKS_DIR="$(git rev-parse --git-path hooks)"
INSTALLED="$HOOKS_DIR/prepare-commit-msg"
if [ ! -f "$INSTALLED" ]; then
  printf 'check-installed-hook: no hook at %s\n' "$INSTALLED" >&2
  exit 1
fi
want="$(awk -v f="prepare-commit-msg-$SUFFIX" '$2 == f { print $1; exit }' checksums.txt)"
if command -v sha256sum >/dev/null 2>&1; then
  got="$(sha256sum "$INSTALLED" | awk '{ print $1 }')"
else
  got="$(shasum -a 256 "$INSTALLED" | awk '{ print $1 }')"
fi
if [ "$want" = "$got" ]; then
  printf 'check-installed-hook: installed hook matches published checksum\n'
else
  printf 'check-installed-hook: STALE installed hook (want %s, got %s)\n' "$want" "$got" >&2
  exit 1
fi
