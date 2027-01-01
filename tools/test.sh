#!/bin/sh
# Full local gate suite (`sh tools/test.sh`): every check in dependency
# order, stopping at the first failure. Offline: no network access.
# check-release (network) is deliberately outside this gate.
# check-installed-hook runs below only when a hook is actually installed,
# so a machine that dogfoods a stale hook fails here instead of silently.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) SUFFIX=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) SUFFIX=linux-arm64 ;;
  Darwin-arm64) SUFFIX=macos-arm64 ;;
  *) echo "test: unsupported platform" >&2; exit 1 ;;
esac

echo "== blood check =="
blood check

echo "== blood lint =="
blood lint

echo "== blood test (unit suites) =="
blood test

echo "== generated blocks (deny-list, knobs) =="
sh tools/generate-excludes.sh --check
sh tools/generate-knobs.sh --check

echo "== failure honesty (no swallowed results) =="
if grep -rnE 'let _discard =|let _removed =' src/; then
  echo "test: swallowed cleanup result; propagate it (discardAndFail in src/message.blood, break removed in isWritableDir)" >&2
  exit 1
fi
TEST_SETUP_SWALLOW="$(find src -name '*_tests.blood' -exec grep -nF 'std.Malformed { .. } => return' {} + || true)"
if [ -n "$TEST_SETUP_SWALLOW" ]; then
  printf '%s\n' "$TEST_SETUP_SWALLOW"
  echo "test: test setup failure swallowed; propagate Malformed with ? so the test fails instead of passing vacuously" >&2
  exit 1
fi

echo "== version literals =="
sh tools/check-version.sh
sh tools/bump-release.sh --check

echo "== shell syntax =="
sh -n install.sh
for f in tools/*.sh; do sh -n "$f"; done

echo "== bundle drift (fresh rebuild vs published binaries) =="
HOOK="prepare-commit-msg-$SUFFIX"
INSTALLER="installer-$SUFFIX"
if [ ! -f "$HOOK" ] || [ ! -f "$INSTALLER" ]; then
  echo "test: published binaries missing ($HOOK / $INSTALLER); run: sh tools/build.sh && sh tools/checksums.sh" >&2
  exit 1
fi
PROBE="$(mktemp -d)"
trap 'rm -rf "$PROBE"' EXIT
blood build difuh.main -o "$PROBE/$HOOK"
blood build difuh.installer.main -o "$PROBE/$INSTALLER"
cmp "$HOOK" "$PROBE/$HOOK" || { echo "test: $HOOK is stale relative to src/; run: sh tools/build.sh && sh tools/checksums.sh" >&2; exit 1; }
cmp "$INSTALLER" "$PROBE/$INSTALLER" || { echo "test: $INSTALLER is stale relative to src/; run: sh tools/build.sh && sh tools/checksums.sh" >&2; exit 1; }

echo "== checksums =="
sh tools/checksums.sh --check

echo "== installed hook (dogfood drift) =="
INSTALLED_HOOK="$(git rev-parse --git-path hooks)/prepare-commit-msg"
if [ -f "$INSTALLED_HOOK" ]; then
  sh tools/check-installed-hook.sh
else
  echo "check-installed-hook: no installed hook at $INSTALLED_HOOK; skipped"
fi

echo "== e2e (hook) =="
blood build difuh.stubserver.main -o "$PROBE/stubserver"
DIFUH_HOOK_BIN="$PWD/$HOOK" DIFUH_INSTALLER_BIN="$PWD/$INSTALLER" DIFUH_STUB_BIN="$PROBE/stubserver" sh tests/e2e/hook.sh
echo "== e2e (installer) =="
DIFUH_HOOK_BIN="$PWD/$HOOK" DIFUH_INSTALLER_BIN="$PWD/$INSTALLER" DIFUH_STUB_BIN="$PROBE/stubserver" sh tests/e2e/installer.sh

echo "test: all gates passed"
