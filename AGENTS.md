# AGENTS.md

Native Blood commit-message drafting hook. Published files: per-platform hook
binaries `prepare-commit-msg-<platform>` and installer binaries
`installer-<platform>` (`linux-x86_64`, `linux-arm64`, `macos-arm64`), the
POSIX sh bootstrap `install.sh` (curl installer; default target is the global
git hooks directory — sets `core.hooksPath` to `~/.config/git/hooks` globally
after a successful global install when unset; `--dir`/`--all` target specific
repos; `--global` is the explicit form of the default), plus `package.blood` /
`package.lock`, `native/trap.c` (async-signal-safe SIGINT/SIGTERM handler),
`src/` (Blood hook, installer, tools, stub server), `tests/e2e/` (shell
suites driving the built binaries), `tools/*.sh` (gate wrappers delegating to
`blood run`/`blood build`), `README.md`, `.gitignore`, `.gitattributes`,
`LICENSE` (MIT), and `checksums.txt` (published sha256 of `install.sh` and
every published binary present; regenerate after any edit to any of them with
`sh tools/checksums.sh`). Local quality findings live in the gitignored
`.specify/extensions/pomona/tasks.md` queue — local state, not shipped. Git
repo, branch `main`; no CI — every gate is a `tools/*.sh` script.

This repo is published as `organiqlabs/difuh` — `install.sh` downloads the
release tag defined by `TAG` in `install.sh`, not the worktree. See
`RELEASING.md` for the release procedure; `TAG` is the single source of truth
and `sh tools/check-version.sh` verifies the release-bearing files
(`install.sh`, `README.md`, `src/installer/checksum.blood`) match it. Read the
tag through `sh install.sh --print-tag`; `tools/check-version.sh` and its
suite consume that stable reader instead of parsing the assignment. Unrelated
docs may quote historical versions without blocking a bump. There is no
Bun/npm/TypeScript anywhere in this repo anymore: the hook and installer are
native Blood binaries, the bootstrap and gates are POSIX sh.

## Identity

- The installed file is named `prepare-commit-msg`; install the platform hook
  binary as Git's `prepare-commit-msg` hook:
  `install -m755 prepare-commit-msg-<platform> /path/to/repo/<hooks>/prepare-commit-msg`.
  Dogfooding: `core.hooksPath` set anywhere (e.g. the installer's own global
  default, `~/.config/git/hooks`) shadows `$GIT_DIR/hooks` entirely — a
  repo-local copy then never runs. On hooksPath machines, dogfood by
  refreshing the hooksPath-resolved copy instead:
  `install -m755 prepare-commit-msg-<platform> "$(git rev-parse --git-path hooks)/prepare-commit-msg"`
  (`--git-path hooks` resolves correctly either way).
- Not the pre-commit framework (pre-commit.com): no `.pre-commit-config.yaml`.
- Not the same as `../hooks/` (sibling project). This hook is a self-contained
  native Blood binary (plus a small C signal-trap helper in `native/trap.c`);
  don't port code between them.

## Behavior contract (preserve when editing)

- Never blocks a commit: every failure path warns on stderr and `exit 0`.
  Sole exception: SIGINT/SIGTERM — the native trap unlinks the half-written
  draft sibling and exits 130/143 (the commit aborts anyway).
- Silent no-op when: no message-file argument; `SKIP_AI_COMMIT=1` (checked
  before any git/network call); commit source is `message|merge|squash|commit`
  (i.e. `-m`, merge, squash, amend); the message file already has non-comment
  content; the staged diff is empty.
- Warns and exits 0 (message/file untouched) when: the message file is not
  readable, a directory, or a fifo; `git` missing; the message file cannot be
  inspected; the message directory is not writable; `GEMINI_API_KEY` unset or
  contains characters unsafe for the request header (`"`, `\`, CR, LF); the
  response is unparseable, empty after fence-stripping, or over 10 MiB.
- Diff excludes (case-insensitive, matched at any depth — root and nested;
  `*`-prefixed patterns apply everywhere):
  <!-- BEGIN GENERATED DENY-LIST -->

  - Environment files: `*.env`, `*.env.*`, `*.envrc*`.
  - Credential and config files: `*.npmrc`, `*.pypirc`, `*.netrc`, `*.git-credentials`, `*credentials*.json`, `*secrets.*`, `*.pgpass`, `*.htpasswd`, `*.docker/config.json`, `*.kube/config`, `*.aws/credentials`, `*.m2/settings.xml`, `*.dockercfg`, `*_netrc`, `*.cargo/credentials*`, `*.gem/credentials`.
  - Private keys and certificates: `*id_rsa*`, `*id_dsa*`, `*id_ecdsa*`, `*id_ed25519*`, `*.ppk`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `*.pem`, `*.key`, `*.asc`, `*.gpg`.
  - Terraform material: `*.tfstate*`.
  - Vault material: `*.vault-token`, `*.vault_pass`, `*vault-password*`, `*vault_password*`.
  - Kerberos material: `*.keytab`.
  - Apple keys: `*.p8`.
  - Yarnrc auth: `*.yarnrc*`.
  - Lockfiles: `*.lock`, `*package-lock.json`, `*npm-shrinkwrap.json`, `*pnpm-lock.yaml`, `*bun.lockb`.
  - Minified assets: `*.min.js`, `*.min.css`, `*.map`.

  <!-- END GENERATED DENY-LIST -->

  The deny-list errs on the safe side by design: a legitimate source file
  whose name matches an exclude pattern (e.g. `*secrets.*`) is kept out of
  the payload; tightening it risks leaking a real credential. Keep these
  intact — they exist so secrets never reach the API.
  `src/registry_tests.blood` has the generated sentinel matrix. The list and
  the sentinel matrix are generated from `secret-excludes.registry` by
  `sh tools/generate-excludes.sh`; edit only the registry, never the
  generated blocks.

- API key goes in the request header, never argv (keeps it out of `ps`).
  Don't "simplify" this.

<!-- BEGIN GENERATED KNOB CONTRACT -->

- Diff cap is derived from an **input-token budget**, not a blind constant:
  `cap_chars = GEMINI_MAX_INPUT_TOKENS * 3 - 6000` (floored at 2000), because the diff has to fit
  the plan tier's input quota — a fixed 30000 chars can blow a free-tier per-minute budget and
  surface as a silent `no message generated`. `GEMINI_MAX_INPUT_TOKENS` default 8000 (⇒ 18000-char
  cap); the 3 chars/token ratio is deliberately conservative (code tokenizes denser than prose, so
  under-estimating truncates early rather than risking a rejected request). Raise it for a paid
  tier; the NOTE names the budget so a truncated payload is self-explaining. The `3` chars/token
  ratio and `6000`-char overhead are **unmeasured heuristics**, not tokenizer/quota measurements;
  keep describing them that way in docs and tune the budget empirically rather than claiming
  exact accounting.
  `GEMINI_MAX_DIFF_CHARS`, when set, is a manual override that may only **narrow**: a value above
  the derived cap is clamped down to it (the token budget is a hard ceiling), so a stale large
  value cannot silently push the request past the quota. Truncation itself is unchanged: cut at a
  line boundary, or a raw slice with different NOTE wording when no newline exists in the cut.
  `GEMINI_MODEL` default `gemini-3.5-flash-lite` (validated against `A-Za-z0-9._-`; anything else
  warns and falls back); `GEMINI_TIMEOUT` default 20s (over 2 digits ⇒ 20).
  Env-var fallback rules (all zero-style values such as `00` count as zero, which
  also falls back): `GEMINI_MAX_INPUT_TOKENS` non-numeric, ≤0, or >9 digits → 8000;
  `GEMINI_MAX_DIFF_CHARS` non-numeric, ≤0, or >15 digits → the token-derived cap;
  `GEMINI_TIMEOUT` non-numeric, ≤0, or >2 digits → 20. `git diff` runs with `--no-ext-diff --no-textconv`
  so user config/textconv drivers can't alter or leak the payload; `--stat` is capped at
  4000 bytes (byte-accurate precheck; a possibly partial first tail line is dropped on cut;
  a single >4000-byte stat line with no newline is kept as the raw 4000-byte slice).
- Output: Conventional Commits is requested in the prompt; there is no configurable subject or
  body knob. After fence/control-char stripping, the response goes through one post-processing
  pipeline: `clean_dangling_words` drops trailing connector words from the last non-empty line,
  then `wrap_text` re-wraps the body to a fixed 82 columns (`BODY_WRAP_WIDTH`), reassembling it
  under the untouched subject. Prepends the draft above git's existing comment block (written
  via same-dir temp file + rename).
- `GEMINI_DETAIL_LEVEL` picks the detail tier sent in the prompt: `minimal` (default) | `standard`
  | `detailed` (case-insensitive); anything unrecognized warns and falls back to minimal. It does
  not alter the message text.

<!-- END GENERATED KNOB CONTRACT -->

## Verify

- `sh tools/test.sh` is the single source of truth for all local gates
  (`blood check`/`blood lint`/`blood test`, generated-block drift, version
  literals, shell syntax, bundle drift against a fresh rebuild, checksum
  verification, and the e2e shell suites). `sh tools/help.sh` lists the
  install/uninstall/checksums/generate/check-release commands. Don't add a
  new install or test command to the docs without adding its `tools/*.sh`
  script (and, for Blood tools, its `src/tools/*.blood` main) first.
- `sh tools/check-installed-hook.sh` is the dogfooding drift guard: it
  compares the hooksPath-resolved installed hook against the published hash
  in `checksums.txt`. `sh tools/test.sh` runs it whenever an installed hook
  exists at the hooksPath-resolved path (and skips with a note when none
  does), so rebuilding without refreshing the dogfood copy fails the gate
  instead of silently drifting. If it reports STALE, refresh the local
  copy with
  `install -m755 prepare-commit-msg-<platform> "$(git rev-parse --git-path hooks)/prepare-commit-msg"`
  and re-run.
- `sh tools/check-release.sh` is the network release gate: it reads `TAG` via
  `sh install.sh --print-tag`, fetches `checksums.txt`, `install.sh`, and the
  platform binaries from that tag, verifies the published hashes, and
  performs a throwaway `--dir` install in a scratch repo. It requires network
  access and `curl`/`git` subprocesses. Run it after pushing a tag; it is
  required by `RELEASING.md` and deliberately outside `sh tools/test.sh`
  (offline).
- The secret deny-list has four generated copies: hook `EXCLUDES`, the README
  and AGENTS lists, and the sentinel fixture. `secret-excludes.registry` is
  the only source of truth; `sh tools/generate-excludes.sh` rewrites all
  four and `sh tools/generate-excludes.sh --check` (part of
  `sh tools/test.sh`) fails on a stale block. Never hand-edit a generated
  block. The hook stays self-contained, so the release has no runtime
  dependency on the registry.
- The knob reference in README.md and AGENTS.md is generated from the
  constants in `src/knobs.blood` by `sh tools/generate-knobs.sh`;
  `sh tools/generate-knobs.sh --check` (part of `sh tools/test.sh`) fails on
  a stale block. Edit the Blood constants, never the generated blocks.
- Deps: POSIX `sh` for the bootstrap/gates, **Blood** (see `package.blood`
  for the pinned dependency set) and **Clang 16+** (18+ for non-Windows
  arm64 targets) for builds. The hook and
  installer are single native binaries; the hook only shells out to git. The
  bootstrap needs `curl`, `git`, `awk` and `sha256sum`/`shasum` for piped
  installs; a checkout only needs `git` (plus Blood to rebuild).
- `blood-lint.json` allows only `unwired_export`: `draftFromContext` and the
  registry matcher (`globMatch`/`isExcluded`) are deliberate public APIs
  exercised directly by tests but not wired into the binaries (the hook
  excludes via git pathspecs at diff time). Everything else lints clean.
- `sh tools/test.sh` runs `blood check`, `blood lint`, `blood test`, both
  generators in check mode, the version checker (`check-version` +
  `bump-release --check`), a checksum verification, a bundle-drift check
  (rebuild both published binaries for this platform into a scratch dir and
  byte-compare), and the e2e suites in `tests/e2e/` (built binaries against
  the Blood stub server `difuh.stubserver.main`; no network). The unit suites
  use `http.Client.Stub` for the draft API and sandboxed temp git repos, so
  they never touch the network, the real home, or global config.

## Rule table

Each rule pairs with what enforces it. A rule with no enforcement is a
wish; when a mistake recurs despite a row here, strengthen the enforcement
in the same change instead of re-stating the rule.

| Rule | Enforced by |
| --- | --- |
| Release TAG/repo literals live only in the release-bearing files and agree with `install.sh`'s `TAG` (read via `sh install.sh --print-tag`, never by parsing the assignment) | `check-version` + `bump-release --check` in `sh tools/test.sh`; single `RELEASE_FILES` list in `src/tools/shared.blood` |
| Generated blocks (deny-list, knob docs) are never hand-edited; edit `secret-excludes.registry` / `src/knobs.blood` and regenerate | `generate-excludes --check` + `generate-knobs --check` in `sh tools/test.sh` |
| Published binaries and `checksums.txt` match `src/` | bundle-drift byte-compare + `checksums --check` in `sh tools/test.sh` |
| After rebuilding, the installed dogfood hook is refreshed to the published binary | conditional `check-installed-hook` step in `sh tools/test.sh` (runs iff a hook is installed at the hooksPath-resolved path) |
| Blood toolchain pin and `package.lock` refs match (`source: .Blood` locks to the compiler's tag) | `toolchain:` pin in `package.blood`; checker rejects lock refs that exceed the manifest edge |
| One child-env serializer and one env carrier in installer/tools: `difuh.envEntries` in `src/git.blood` builds every child env; `InstallerCtx.env` is the only environment `run()` reads | type-enforced: `run()` takes no env parameter, and the duplicate builders in `hooks_path.blood`/`tools/shared.blood` are deleted |
| Failures are not swallowed: cleanup results propagate into the reported error, unreadable directories warn, and test setup failures fail the test | grep gate in `sh tools/test.sh` bans `let _discard =` / `let _removed =` under `src/` and `Malformed => return` in `*_tests.blood` files (production guards returning a value stay legal); `discardAndFail` in `src/message.blood` carries the honest result |
