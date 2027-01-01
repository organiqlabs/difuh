#!/bin/sh
# E2E: the native hook binary against the Blood stub server (no network).
set -u
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
HOOK="${DIFUH_HOOK_BIN:?DIFUH_HOOK_BIN not set}"
STUB="${DIFUH_STUB_BIN:?DIFUH_STUB_BIN not set}"

TMPD="$(mktemp -d)"
STUB_PID=""
cleanup() {
  [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null
  rm -rf "$TMPD"
}
trap cleanup EXIT

export GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL="$TMPD/gitconfig"
export HOME="$TMPD/home"
mkdir -p "$HOME"

PASS=0
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { PASS=$((PASS + 1)); printf 'ok %d - %s\n' "$PASS" "$*"; }

start_stub() {
  # $1=response file, $2=request out, $3=count, $4=delay secs -> sets STUB_PORT
  STUB_LOG="$TMPD/stub.log"
  port=18231
  while [ $port -lt 18331 ]; do
    : > "$STUB_LOG"
    "$STUB" fixed "$port" "$1" "$2" "$3" "$4" > "$STUB_LOG" 2>&1 &
    STUB_PID=$!
    sleep 1
    if grep -q "listening $port" "$STUB_LOG" 2>/dev/null; then
      STUB_PORT=$port
      return 0
    fi
    kill "$STUB_PID" 2>/dev/null
    wait "$STUB_PID" 2>/dev/null
    port=$((port + 1))
  done
  fail "could not start stub server"
}

stop_stub() {
  [ -n "$STUB_PID" ] && kill "$STUB_PID" 2>/dev/null
  [ -n "$STUB_PID" ] && wait "$STUB_PID" 2>/dev/null
  STUB_PID=""
}

resp_file() {
  # $1=body -> writes a raw HTTP response file to $2
  len=$(printf '%s' "$1" | wc -c | tr -d ' ')
  printf 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' "$len" "$1" > "$2"
}

setup_repo() {
  rm -rf "$1"
  mkdir -p "$1"
  git -C "$1" init -q || fail "git init"
  git -C "$1" config user.email t@t
  git -C "$1" config user.name t
  git -C "$1" commit --allow-empty -qm init || fail "git commit init"
}

run_hook() {
  # $1=repo $2=msg, rest=extra args to hook; env already exported by caller
  repo="$1"
  msg="$2"
  shift 2
  (CDPATH= cd -- "$repo" && "$HOOK" "$msg" "$@")
}

resp_status() {
  # $1=status line text (e.g. "400 Bad Request"), $2=body, $3=file
  len=$(printf '%s' "$2" | wc -c | tr -d ' ')
  printf 'HTTP/1.1 %s\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' "$1" "$len" "$2" > "$3"
}

# 1. --print-knobs golden output
cat > "$TMPD/knobs.expected" <<'EOF'
DEFAULT_MODEL	gemini-3.5-flash-lite
DEFAULT_MAX_INPUT_TOKENS	8000
DEFAULT_TIMEOUT	20
CHARS_PER_TOKEN	3
PROMPT_OVERHEAD_CHARS	6000
MIN_DIFF_CHARS	2000
BODY_WRAP_WIDTH	82
SUBJECT_WRAP_WIDTH	60
DETAIL_TEXT_MINIMAL	Minimal:  Subject line + single paragraph of technical reasoning.
DETAIL_TEXT_STANDARD	Standard: Multi-paragraph technical justification: problem and solution.
DETAIL_TEXT_DETAILED	Detailed: Exhaustive docs: before/after state, logic flow, architectural implications.
EOF
"$HOOK" --print-knobs > "$TMPD/knobs.actual" || fail "print-knobs exit"
diff "$TMPD/knobs.expected" "$TMPD/knobs.actual" >/dev/null || fail "--print-knobs output drifted"
ok "--print-knobs prints canonical constants"

# 2. successful draft written above the comment block
REPO="$TMPD/repo2"
setup_repo "$REPO"
printf 'hello\n' > "$REPO/f.txt"
git -C "$REPO" add f.txt
printf '# Please enter the commit message\n' > "$REPO/msg.txt"
resp_file '{"candidates":[{"content":{"parts":[{"text":"feat: staged change\n\nbody here"}]}}]}' "$TMPD/resp.json"
start_stub "$TMPD/resp.json" "$TMPD/request.txt" 1 0
GEMINI_API_KEY=testkey GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/v1beta/models/gemini-3.5-flash-lite:generateContent" \
  run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "hook exit nonzero"
stop_stub
[ -s "$TMPD/out.txt" ] && fail "hook wrote to stdout on success path"
head -1 "$REPO/msg.txt" | grep -q '^feat: staged change$' || fail "draft not prepended: $(cat "$REPO/msg.txt")"
grep -q '^# Please enter' "$REPO/msg.txt" || fail "original comment block lost"
grep -qi 'x-goog-api-key: testkey' "$TMPD/request.txt" || fail "api key header missing from request: $(cat "$TMPD/request.txt")"
grep -q 'hello' "$TMPD/request.txt" || fail "staged diff missing from request"
ok "draft written above comment block; key in header, diff in body"

# 3. unset key warns and leaves the file untouched
REPO="$TMPD/repo3"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
printf '# c\n' > "$REPO/msg.txt"
(cd "$REPO" && env -u GEMINI_API_KEY "$HOOK" msg.txt > "$TMPD/out.txt" 2> "$TMPD/err.txt") || fail "exit nonzero without key"
grep -q 'GEMINI_API_KEY not set; skipping' "$TMPD/err.txt" || fail "missing-key warning absent: $(cat "$TMPD/err.txt")"
[ "$(cat "$REPO/msg.txt")" = '# c' ] || fail "message modified without key"
ok "unset key warns, exits 0, leaves file untouched"

# 4. SKIP_AI_COMMIT is a silent no-op
SKIP_AI_COMMIT=1 GEMINI_API_KEY=k run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "skip exit"
[ ! -s "$TMPD/err.txt" ] || fail "SKIP_AI_COMMIT not silent: $(cat "$TMPD/err.txt")"
ok "SKIP_AI_COMMIT=1 bypasses silently"

# 5. commit source -m is a silent no-op
GEMINI_API_KEY=k run_hook "$REPO" "$REPO/msg.txt" "message" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "source exit"
[ ! -s "$TMPD/err.txt" ] || fail "-m source not silent"
ok "commit source 'message' (. -m/merge/squash/amend) bypasses silently"

# 6. existing non-comment content is left untouched
printf 'my own subject\n' > "$REPO/msg.txt"
GEMINI_API_KEY=k run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "existing exit"
[ "$(cat "$REPO/msg.txt")" = 'my own subject' ] || fail "existing message modified"
ok "existing message content preserved"

# 7. empty staged diff exits silently
REPO="$TMPD/repo7"
setup_repo "$REPO"
printf '# c\n' > "$REPO/msg.txt"
GEMINI_API_KEY=k run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "empty exit"
[ ! -s "$TMPD/err.txt" ] || fail "empty diff not silent: $(cat "$TMPD/err.txt")"
ok "empty staged diff is silent"

# 8. malformed API response warns without blocking
REPO="$TMPD/repo8"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
printf '# c\n' > "$REPO/msg.txt"
printf 'HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nnot json' > "$TMPD/resp-bad.txt"
start_stub "$TMPD/resp-bad.txt" "$TMPD/request.txt" 1 0
GEMINI_API_KEY=k GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/x" run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "malformed exit"
stop_stub
grep -q 'no message generated' "$TMPD/err.txt" || fail "malformed warning absent: $(cat "$TMPD/err.txt")"
[ "$(cat "$REPO/msg.txt")" = '# c' ] || fail "message modified on malformed response"
ok "malformed response warns and exits 0"

# 9. API error message surfaces in the warning
resp_status "400 Bad Request" '{"error":{"message":"bad key provided"}}' "$TMPD/resp-err.txt"
start_stub "$TMPD/resp-err.txt" "$TMPD/request.txt" 1 0
GEMINI_API_KEY=k GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/x" run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "api-error exit"
stop_stub
grep -q 'no message generated: bad key provided' "$TMPD/err.txt" || fail "api error warning absent: $(cat "$TMPD/err.txt")"
ok "API error.message surfaces in the warning"

# 10. fifo message file warns without blocking (no hang)
REPO="$TMPD/repo10"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
mkfifo "$REPO/msgfifo"
timeout 5 sh -c "cd '$REPO' && GEMINI_API_KEY=k '$HOOK' msgfifo" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "fifo hook hung or exited nonzero"
grep -q 'not readable' "$TMPD/err.txt" || fail "fifo warning absent: $(cat "$TMPD/err.txt")"
ok "fifo message file warns, exits 0 promptly"

# 11. unwritable message directory warns without blocking
REPO="$TMPD/repo11"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
mkdir "$REPO/ro"
printf '# c\n' > "$REPO/ro/msg.txt"
chmod 0555 "$REPO/ro"
GEMINI_API_KEY=k run_hook "$REPO" "$REPO/ro/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "ro exit"
chmod 0755 "$REPO/ro"
grep -q 'is not writable' "$TMPD/err.txt" || fail "unwritable warning absent: $(cat "$TMPD/err.txt")"
ok "unwritable message directory warns and exits 0"

# 12. staged secret never reaches the API body
REPO="$TMPD/repo12"
setup_repo "$REPO"
printf 'SEN-PEM-1 top secret\n' > "$REPO/secret.pem"
printf 'visible line\n' > "$REPO/ok.txt"
git -C "$REPO" add secret.pem ok.txt
printf '# c\n' > "$REPO/msg.txt"
resp_file '{"candidates":[{"content":{"parts":[{"text":"feat: ok"}]}}]}' "$TMPD/resp.json"
start_stub "$TMPD/resp.json" "$TMPD/request12.txt" 1 0
GEMINI_API_KEY=k GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/x" run_hook "$REPO" "$REPO/msg.txt" "" > "$TMPD/out.txt" 2> "$TMPD/err.txt" || fail "secret exit"
stop_stub
grep -q 'SEN-PEM-1' "$TMPD/request12.txt" && fail "secret sentinel leaked into API request"
grep -q 'visible line' "$TMPD/request12.txt" || fail "visible content missing from request"
ok "staged secret excluded from the API payload"

# 13. SIGTERM during the API call exits 143 and leaves the message unchanged
REPO="$TMPD/repo13"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
printf '# keep me\n' > "$REPO/msg.txt"
resp_file '{"candidates":[{"content":{"parts":[{"text":"feat: late"}]}}]}' "$TMPD/resp.json"
start_stub "$TMPD/resp.json" "$TMPD/request.txt" 1 30
(cd "$REPO" && GEMINI_API_KEY=k GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/x" "$HOOK" msg.txt > "$TMPD/out.txt" 2> "$TMPD/err.txt") &
HOOK_PID=$!
sleep 2
kill -TERM "$HOOK_PID" 2>/dev/null || fail "hook pid gone before SIGTERM"
wait "$HOOK_PID"; rc=$?
stop_stub
[ "$rc" = 143 ] || fail "SIGTERM exit code $rc (want 143)"
[ "$(cat "$REPO/msg.txt")" = '# keep me' ] || fail "message modified after SIGTERM"
ok "SIGTERM exits 143, message unchanged"

# 14. --print-draft writes the rendered draft to stdout
REPO="$TMPD/repo14"
setup_repo "$REPO"
printf 'x\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt
resp_file '{"candidates":[{"content":{"parts":[{"text":"feat: printed"}]}}]}' "$TMPD/resp.json"
start_stub "$TMPD/resp.json" "$TMPD/request.txt" 1 0
(cd "$REPO" && GEMINI_API_KEY=k GEMINI_API_URL="http://127.0.0.1:$STUB_PORT/x" "$HOOK" --print-draft > "$TMPD/out.txt" 2> "$TMPD/err.txt") || fail "print-draft exit"
stop_stub
[ "$(cat "$TMPD/out.txt")" = 'feat: printed' ] || fail "print-draft output wrong: $(cat "$TMPD/out.txt")"
ok "--print-draft writes the rendered draft to stdout"

printf 'hook e2e: %d checks passed\n' "$PASS"
