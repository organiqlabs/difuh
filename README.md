# difuh

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

One Gemini request drafts a Conventional Commits message from your staged diff and
pre-fills the commit editor. It never blocks a commit: every failure path falls
back to the normal empty message. (Sole exception: Ctrl-C/kill aborts the commit
— and cleans up its temp files — as any interrupt would.)

difuh is written in [Blood](https://github.com/anomalyco/blood). The published
artifacts are native binaries — `prepare-commit-msg-<platform>` for the hook and
`installer-<platform>` for the installer — plus the `install.sh` bootstrap and
`checksums.txt`. There is no JavaScript runtime dependency at install or commit
time.

| Platform     | Artifact suffix |
| ------------ | --------------- |
| Linux x86-64 | `linux-x86_64`  |
| Linux arm64  | `linux-arm64`   |
| macOS arm64  | `macos-arm64`   |

System requirements follow the Blood toolchain's own: Linux (glibc 2.27+) on
x86-64-v3 or arm64 hosts, and macOS 15+ on arm64.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/organiqlabs/difuh/v2.0.0/install.sh | bash
```

That installs the `prepare-commit-msg` hook into your **global git hooks
directory** — `~/.config/git/hooks` by default, or the directory your global
`core.hooksPath` points at — so it runs in every repository. If
`core.hooksPath` isn't set yet, the installer creates `~/.config/git/hooks`,
sets `core.hooksPath` globally to point at it, and warns loudly: **a global
`core.hooksPath` makes Git ignore every repository's `.git/hooks` directory,
so any pre-existing repo-local hooks stop running.** Use `--dir PATH` or
`--all ROOT` to avoid that. Other modes: `--dir PATH` (one repo at PATH;
repeatable), `--all ~/src` (every repo under a root), `--global` (explicit
form of the default), `--uninstall` (removes only if it matches the published
checksum; add `--force` to override), `--print-tag` (prints the release tag
and exits).

The bootstrap detects your platform, downloads `checksums.txt` and the
matching `installer-<platform>` binary from the release tag, verifies the
binary's sha256 against the published checksum, and only then runs it. The
installer in turn downloads `prepare-commit-msg-<platform>`, verifies it
against the same `checksums.txt`, and refuses to install unverified code.
`--print-tag` is the stable reader for the tag: it prints `TAG` and exits 0
before any dependency check or config write, so tooling never has to parse
the assignment out of the script. `tools/check-version.sh` and the version
tests consume it.

On a platform with no published binary, the bootstrap exits with a clear
error. Build from source instead: clone the repo, install the Blood toolchain
(Clang 16+ required; 18+ on non-Windows arm64, Apple Clang 17+ on macOS), run `sh tools/build.sh`, then run the built
`./installer-<platform>` (or `sh tools/install.sh` from the checkout, which
builds it for you when the prebuilt binary is absent).

Installer download overrides (test seams): `DIFUH_RAW_URL` (or its legacy alias
`DIFUH_RAW`) replaces the base URL from which `install.sh` fetches
`checksums.txt` and the installer binary; `DIFUH_TAG` replaces the tag in the
default base when the installer runs directly. `install.sh` exports `DIFUH_TAG`
and `DIFUH_RAW` itself, so setting those by hand does not change a
bootstrap-driven install. **Warning:** these variables choose the source of
the checksums and of the executable the installer verifies and runs. They
exist for the offline installer test suite; do not set them in production,
because a redirected base can install code you did not audit. When the base
is not `https://`, the bootstrap also permits plain `http://` for the fetch
(the production default is always https). A base may also be a local
directory path: the installer then reads `checksums.txt` and the binaries
from that directory, applying the same sha256 verification. Checkout
installs (`sh install.sh` inside a clone, with neither override set) do this
automatically against the clone itself, so they work before any tag is
published.

Then verify:

```sh
test -x "$(git config --global core.hooksPath)/prepare-commit-msg" && echo hook-installed
```

Prefer no curl-pipe? The manual equivalent (adjust the suffix):

```sh
mkdir -p "$HOME/.config/git/hooks"
[ -n "$(git config --global core.hooksPath)" ] || git config --global core.hooksPath "$HOME/.config/git/hooks"
curl -fsSL -o "$(git config --global core.hooksPath)/prepare-commit-msg" \
  https://raw.githubusercontent.com/organiqlabs/difuh/v2.0.0/prepare-commit-msg-linux-x86_64
chmod 0755 "$(git config --global core.hooksPath)/prepare-commit-msg"
```

Per-repo instead of global? Swap `$(git config --global core.hooksPath)` for
`$(git rev-parse --git-path hooks)` and skip the config line. To go back,
`git config --global --unset core.hooksPath` restores per-repo hooks.
`--uninstall` does that automatically when difuh set the path and no other
hooks share the directory; it never removes a `core.hooksPath` you configured
yourself.

The default/global install resolves the global hooks directory from
`core.hooksPath` if it is set. Otherwise it uses
`$XDG_CONFIG_HOME/git/hooks` when `XDG_CONFIG_HOME` is set to an absolute
path, and `~/.config/git/hooks` (resolved from `HOME`) otherwise; a relative
`XDG_CONFIG_HOME` is ignored with a warning. If `HOME` is unset it exits with
a clear error telling you to set it or use `--dir`/`--all`. Per-repo installs
do not need `HOME`.

The file is named `prepare-commit-msg`, and that's what it installs as — Git's
`prepare-commit-msg` hook. It is not the `pre-commit.com` framework. For
dogfooding, refresh the hook in the directory Git actually resolves for this
repo. When `core.hooksPath` is set — the installer sets it globally by
default — a copy in `.git/hooks` is shadowed and never runs:

```sh
install -m755 prepare-commit-msg-linux-x86_64 "$(git rev-parse --git-path hooks)/prepare-commit-msg"
```

`git rev-parse --git-path hooks` resolves correctly with or without
`core.hooksPath`.

## Use

```sh
git commit                  # editor opens pre-filled with an AI draft
SKIP_AI_COMMIT=1 git commit # bypass entirely
prepare-commit-msg --print-draft  # print the generated draft to stdout
```

Set `GEMINI_API_KEY` first. On the warning paths — e.g. a missing tool, an
unreadable or fifo message file, an unparseable or oversized API response, an
unwritable message directory, a git failure, an unsafe or unset key — the
hook prints a one-line reason to stderr and exits 0 without modifying your
message. On `SKIP_AI_COMMIT=1`, `-m`/merge/squash/amend, a message file that
already has content, or an empty staged diff it exits 0 silently. Either way,
the commit behaves exactly as if the hook weren't installed.

<!-- BEGIN GENERATED KNOBS -->

The draft is post-processed once: trailing dangling connector words (e.g. a response ending in
"and the") are dropped, and the body is re-wrapped to 82 columns while the subject line is left
as the model wrote it.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | Required. Sent in the request header, never argv |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model ID |
| `GEMINI_MAX_INPUT_TOKENS` | `8000` | Input token budget; derives the diff cap |
| `GEMINI_MAX_DIFF_CHARS` | (derived: `18000`) | Manual cap override; may only narrow the budget |
| `GEMINI_TIMEOUT` | `20` | Seconds before the request gives up |
| `GEMINI_DETAIL_LEVEL` | `minimal` | Detail tier: `minimal` \| `standard` \| `detailed` |

Knob fallbacks: values that are non-numeric, zero-style (e.g. `00`), or oversized fall back to the
default (`>9`-digit token budget, `>15`-digit diff, `>2`-digit timeout). An invalid
`GEMINI_MODEL` id warns and falls back to `gemini-3.5-flash-lite`.

The diff cap is derived from the input token budget rather than fixed, so it tracks your plan
tier: `cap = GEMINI_MAX_INPUT_TOKENS * 3 - 6000`, floored at 2000 characters. The default 8000
tokens yields an 18000-character cap. **This is a heuristic, not exact token accounting:** the
`3` chars/token ratio and the `6000`-character overhead are conservative rules of thumb that
have never been measured against Gemini's tokenizer or a real per-minute quota. The formula
deliberately truncates early (code tokenizes denser than prose, and the cushion reserves room
for the prompt and model output) rather than risk a request the API rejects. Treat the default
as a safe starting point and tune `GEMINI_MAX_INPUT_TOKENS` empirically: **on a free tier,
lower it; on a paid tier, raise it.**
Setting `GEMINI_MAX_DIFF_CHARS` explicitly overrides the derived value but can only narrow it — a
larger value is clamped down, because the token budget is the hard ceiling. If the cap falls
mid-line, the raw slice is used and the truncation note says so; the note also names the token
budget that caused the cut. API responses over 10 MiB are refused by the transport.

<!-- END GENERATED KNOBS -->

### Endpoint overrides (test seams, not production settings)

`GEMINI_API_URL` replaces the Gemini endpoint used by the hook. **Warning:**
the full staged diff is sent to that URL and `GEMINI_API_KEY` is still
attached in the `x-goog-api-key` header. It exists so the local test suites
can point the hook at a stub server. Do not set it in a real commit
environment and never point it at an endpoint you do not control. It is not
part of the generated knob table above; the public endpoint is
`https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`.
The HTTP client is provided fail-closed — the real endpoint is reached over
HTTPS to public addresses — and cleartext or private-address targets unlock
only when `GEMINI_API_URL` is set (this seam), never by default.

Staged secret/credential material is excluded from the diff sent to the API,
matched at any depth (root and nested), case-insensitively. The generated
deny-list is:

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

The exclude list deliberately errs on the safe side: a legitimate file whose
name matches an exclude pattern (e.g. `*secrets.*`) is kept out of the
payload — that is intentional. `.git` history and hook files are not part of
the payload, and the API key is never exposed in `ps` output. The registry is
the single source of truth; edit it and run `sh tools/generate-excludes.sh`,
never the generated blocks.

## Development

Every local gate runs through one script:

```sh
sh tools/test.sh              # check, lint, unit suites, generated drift, version, bundles, checksums, e2e
sh tools/build.sh             # build hook + installer binaries for this platform
sh tools/checksums.sh         # regenerate checksums.txt after an artifact edit (--check verifies)
sh tools/generate-excludes.sh # regenerate deny-list copies from the registry
sh tools/generate-knobs.sh    # regenerate knob docs from hook constants
sh tools/check-version.sh     # verify release references match TAG
sh tools/check-installed-hook.sh # dogfooding: does the installed hook match checksums.txt?
sh tools/help.sh              # all entry points
```

`blood test` runs the Blood unit suites; `tests/e2e/` holds shell suites that
drive the built binaries against a local Blood stub server (no network).
After pushing a release tag, run `sh tools/check-release.sh` (network): it
fetches `checksums.txt`, `install.sh`, and the platform binaries from `TAG`,
verifies the published hashes, and performs a throwaway `--dir` install in a
scratch repo. [RELEASING.md](RELEASING.md) requires it; it is deliberately
outside `sh tools/test.sh`, which stays offline.

From a checkout, `sh tools/install.sh` runs the installer (global by
default); pass args after the script for a narrower scope, e.g.
`sh tools/install.sh --dir PATH`. The plain `curl … | bash` command above
remains the way to install without a checkout.

Deps: **Blood** (toolchain matching `package.blood`; `blood` on `PATH`) and
**Clang 16+** (`$BLOOD_CC`; 18+ for non-Windows arm64 targets) for builds; `git` at commit/install time; `curl`
and `sha256sum` (or `shasum`) for the piped bootstrap; POSIX `sh` for the
bootstrap and gate scripts. The hook and installer are single native,
self-contained binaries — no runtime dependencies beyond the OS. The API key
goes in the request header, never in process arguments.

Note on transport security: the hook's HTTPS client comes from Blood's
`pkg/http`/`pkg/tls`, which its own documentation marks pre-alpha and
unaudited. The draft is advisory and the hook fails open (no draft) on any
transport error, but do not point `GEMINI_API_KEY` at this hook in
environments requiring audited TLS.

Release procedure (bumping the tag, building the platform binaries,
checksums, and docs): [RELEASING.md](RELEASING.md). `TAG` in `install.sh` is
the single source of truth for the version; read it through
`sh install.sh --print-tag` rather than parsing the assignment. Repo
conventions for agents: [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE). © 2026 Abdulwahab
