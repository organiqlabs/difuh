#!/bin/sh
# E2E: install.sh bootstrap + native installer binary against a local static
# stub server serving this checkout (no external network).
set -u
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
HOOK_BIN="${DIFUH_HOOK_BIN:?DIFUH_HOOK_BIN not set}"
INSTALLER_BIN="${DIFUH_INSTALLER_BIN:?DIFUH_INSTALLER_BIN not set}"
STUB="${DIFUH_STUB_BIN:?DIFUH_STUB_BIN not set}"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) SUFFIX=linux-x86_64 ;;
  Linux-aarch64|Linux-arm64) SUFFIX=linux-arm64 ;;
  Darwin-arm64) SUFFIX=macos-arm64 ;;
  *) echo "installer e2e: unsupported platform" >&2; exit 1 ;;
esac

TMPD="$(mktemp -d)"
STUB_PID=""
cleanup() {
  [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null
  rm -rf "$TMPD"
}
trap cleanup EXIT

export HOME="$TMPD/home"
export XDG_CONFIG_HOME="$TMPD/home/.config"
export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL="$TMPD/gitconfig"
mkdir -p "$HOME"

PASS=0
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { PASS=$((PASS + 1)); printf 'ok %d - %s\n' "$PASS" "$*"; }

# Static stub serving the checkout root.
STUB_LOG="$TMPD/stub.log"
port=18341
while [ $port -lt 18441 ]; do
  : > "$STUB_LOG"
  "$STUB" static "$port" "$ROOT" 80 > "$STUB_LOG" 2>&1 &
  STUB_PID=$!
  sleep 1
  if grep -q "listening $port" "$STUB_LOG" 2>/dev/null; then
    STUB_PORT=$port
    break
  fi
  kill "$STUB_PID" 2>/dev/null
  wait "$STUB_PID" 2>/dev/null
  port=$((port + 1))
done
[ -n "${STUB_PORT:-}" ] || fail "could not start static stub"
RAW_URL="http://127.0.0.1:$STUB_PORT"

setup_repo() {
  rm -rf "$1"
  mkdir -p "$1"
  git -C "$1" init -q || fail "git init"
}

# 1. --print-tag works with no dependencies on PATH
tag=$(/bin/sh "$ROOT/install.sh" --print-tag) || fail "print-tag exit"
[ "$tag" = "v2.0.0" ] || fail "print-tag printed '$tag'"
tag2=$(env -i PATH=/nonexistent /bin/sh "$ROOT/install.sh" --print-tag) || fail "print-tag nodeps exit"
[ "$tag2" = "v2.0.0" ] || fail "print-tag nodeps printed '$tag2'"
ok "--print-tag works before any dependency check"

# 2. installer binary --print-tag/--help/bogus
[ "$("$INSTALLER_BIN" --print-tag)" = "v2.0.0" ] || fail "installer --print-tag"
"$INSTALLER_BIN" --help | grep -q 'usage: install.sh' || fail "installer --help"
"$INSTALLER_BIN" --bogus >/dev/null 2>&1
[ $? = 2 ] || fail "installer --bogus should exit 2"
ok "installer binary print-tag/help/error codes"

# 3. bootstrap (piped form) downloads, verifies, installs --dir
mkdir -p "$TMPD/boot"
cp "$ROOT/install.sh" "$TMPD/boot/install.sh"
REPO1="$TMPD/repo1"
setup_repo "$REPO1"
DIFUH_RAW_URL="$RAW_URL" sh "$TMPD/boot/install.sh" --dir "$REPO1" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "bootstrap exit: $(cat "$TMPD/err.txt")"
[ -x "$REPO1/.git/hooks/prepare-commit-msg" ] || fail "hook not placed executable"
cmp "$REPO1/.git/hooks/prepare-commit-msg" "$HOOK_BIN" || fail "placed hook bytes differ from published binary"
ok "bootstrap verifies installer and installs the published hook byte-for-byte"

# 4. foreign hook refused without --force, backed up and replaced with it
REPO2="$TMPD/repo2"
setup_repo "$REPO2"
printf '#!/bin/sh\necho foreign\n' > "$REPO2/.git/hooks/prepare-commit-msg"
chmod 0755 "$REPO2/.git/hooks/prepare-commit-msg"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --dir "$REPO2" > "$TMPD/out.txt" 2> "$TMPD/err.txt"
rc=$?
[ $rc = 1 ] || fail "foreign refusal exit $rc (want 1): $(cat "$TMPD/err.txt")"
grep -q 'refusing to overwrite without --force' "$TMPD/err.txt" || fail "foreign refusal message: $(cat "$TMPD/err.txt")"
grep -q foreign "$REPO2/.git/hooks/prepare-commit-msg" || fail "foreign hook clobbered"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --dir "$REPO2" --force > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "force install exit: $(cat "$TMPD/err.txt")"
cmp "$REPO2/.git/hooks/prepare-commit-msg" "$HOOK_BIN" || fail "forced install bytes differ"
ls "$REPO2/.git/hooks"/prepare-commit-msg.bak.* >/dev/null 2>&1 || fail "foreign hook backup missing"
ok "foreign hook refused without --force; --force backs up and installs"

# 5. older difuh hook upgrades without --force and is backed up
printf '// difuh-hook-signature: managed\nold\n' > "$REPO1/.git/hooks/prepare-commit-msg"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --dir "$REPO1" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "upgrade exit: $(cat "$TMPD/err.txt")"
cmp "$REPO1/.git/hooks/prepare-commit-msg" "$HOOK_BIN" || fail "upgrade bytes differ"
ls "$REPO1/.git/hooks"/prepare-commit-msg.bak.* >/dev/null 2>&1 || fail "upgrade backup missing"
ok "older difuh hook upgrades without --force (backup kept)"

# 5b. pre-rebrand quad hook still upgrades without --force
printf '// quad-hook-signature: managed\nold\n' > "$REPO1/.git/hooks/prepare-commit-msg"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --dir "$REPO1" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "pre-rebrand upgrade exit: $(cat "$TMPD/err.txt")"
cmp "$REPO1/.git/hooks/prepare-commit-msg" "$HOOK_BIN" || fail "pre-rebrand upgrade bytes differ"
ok "pre-rebrand quad hook upgrades without --force"

# 6. --uninstall moves the hook aside
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --uninstall --dir "$REPO1" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "uninstall exit: $(cat "$TMPD/err.txt")"
[ ! -f "$REPO1/.git/hooks/prepare-commit-msg" ] || fail "hook still present after uninstall"
ls "$REPO1/.git/hooks"/prepare-commit-msg.uninstalled.* >/dev/null 2>&1 || fail "uninstalled aside copy missing"
ok "--uninstall moves the hook aside"

# 7. global install claims core.hooksPath; global uninstall releases it
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "global install exit: $(cat "$TMPD/err.txt")"
[ "$(git config --global core.hooksPath)" = "$HOME/.config/git/hooks" ] || fail "core.hooksPath not claimed: $(git config --global core.hooksPath)"
[ -x "$HOME/.config/git/hooks/prepare-commit-msg" ] || fail "global hook missing"
grep -q 'WARNING: global core.hooksPath makes Git ignore' "$TMPD/err.txt" || fail "global warning absent: $(cat "$TMPD/err.txt")"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --uninstall > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "global uninstall exit: $(cat "$TMPD/err.txt")"
if git config --global core.hooksPath >/dev/null 2>&1; then
  fail "core.hooksPath not released on global uninstall"
fi
[ ! -f "$HOME/.config/git/hooks/prepare-commit-msg" ] || fail "global hook still present after uninstall"
ok "global install claims hooksPath; global uninstall releases it"

# 8. --all installs into every repo under a root
ALLROOT="$TMPD/allroot"
mkdir -p "$ALLROOT/sub"
setup_repo "$ALLROOT/a"
setup_repo "$ALLROOT/sub/b"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --all "$ALLROOT" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "--all exit: $(cat "$TMPD/err.txt")"
[ -x "$ALLROOT/a/.git/hooks/prepare-commit-msg" ] || fail "--all missed repo a"
[ -x "$ALLROOT/sub/b/.git/hooks/prepare-commit-msg" ] || fail "--all missed repo b"
ok "--all installs into every repository under the root"

# 9. no repositories found is an error
EMPTY="$TMPD/empty"
mkdir -p "$EMPTY"
DIFUH_RAW_URL="$RAW_URL" "$INSTALLER_BIN" --all "$EMPTY" > "$TMPD/out.txt" 2> "$TMPD/err.txt"
rc=$?
[ $rc = 1 ] || fail "empty --all exit $rc (want 1)"
grep -q 'no git repositories found' "$TMPD/err.txt" || fail "empty message absent: $(cat "$TMPD/err.txt")"
ok "--all with no repositories errors cleanly"

# 10. checkout install (no DIFUH_RAW_URL) reads artifacts from this tree
REPO10="$TMPD/repo10"
setup_repo "$REPO10"
env -u DIFUH_RAW_URL -u DIFUH_RAW sh "$ROOT/install.sh" --dir "$REPO10" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "checkout install exit: $(cat "$TMPD/err.txt")"
[ -x "$REPO10/.git/hooks/prepare-commit-msg" ] || fail "checkout install did not place the hook"
cmp "$REPO10/.git/hooks/prepare-commit-msg" "$HOOK_BIN" || fail "checkout-installed hook bytes differ"
ok "checkout install verifies against the tree's own checksums.txt (no tag needed)"

printf 'installer e2e: %d checks passed\n' "$PASS"
