/**
 * One-command release bump / fork retarget.
 *
 * Rewrites the TAG and repo literals in the four release-bearing files
 * (install.sh, README.md, src/installer/main.ts, src/installer/checksum.ts),
 * then rebuilds the published bundles and regenerates checksums. The current
 * tag is read through `bash install.sh --print-tag` (the stable reader), never
 * by parsing the assignment, so install.sh stays the single source of truth.
 * Replacements are anchored to assignments, baked fallbacks, and release URLs
 * only: historical version mentions elsewhere are left untouched.
 *
 *   bun run bump-release --check
 *   bun run bump-release --tag v1.1.0 [--repo owner/name] [--skip-build]
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { run } from "./shared-run";

const root = resolve(import.meta.dir, "..");
const TAG_RE = /^v[0-9]+\.[0-9]+\.[0-9]+$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RELEASE_FILES = [
  "install.sh",
  "README.md",
  "src/installer/main.ts",
  "src/installer/checksum.ts",
] as const;

const USAGE = `usage: bump-release [--check] [--tag vX.Y.Z] [--repo owner/name] [--skip-build]

  --check        verify every release literal matches the effective targets; write nothing
  --tag vX.Y.Z   target tag (required unless --check)
  --repo o/n     target repo (default: the ORG_REPO in install.sh)
  --skip-build   rewrite literals only; skip the build + checksums tail`;

function die(message: string, code = 2): never {
  process.stderr.write(`bump-release: ${message}\n`);
  process.exit(code);
}

type Options = { check: boolean; skipBuild: boolean; tag?: string; repo?: string };

function parseArgs(argv: string[]): Options {
  const opts: Options = { check: false, skipBuild: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const flagValue = (name: "--tag" | "--repo"): string => {
      const inline = arg.startsWith(`${name}=`) ? arg.slice(name.length + 1) : undefined;
      if (inline !== undefined && inline !== "") return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) die(`${name} needs a value`);
      i += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--skip-build") {
      opts.skipBuild = true;
    } else if (arg === "--tag" || arg.startsWith("--tag=")) {
      opts.tag = flagValue("--tag");
    } else if (arg === "--repo" || arg.startsWith("--repo=")) {
      opts.repo = flagValue("--repo");
    } else {
      die(`unknown option ${arg}\n${USAGE}`);
    }
  }
  return opts;
}

function currentTag(): string {
  const printed = spawnSync("bash", ["install.sh", "--print-tag"], {
    cwd: root,
    encoding: "utf8",
  });
  const tag = (printed.stdout ?? "").replace(/\n+$/, "");
  if (printed.error || printed.status !== 0 || !TAG_RE.test(tag)) {
    die("install.sh --print-tag did not return a vX.Y.Z tag", 1);
  }
  return tag;
}

function currentRepo(installText: string): string {
  const repo = installText.match(/^ORG_REPO="([^"]+)"$/m)?.[1];
  if (!repo || !REPO_RE.test(repo)) die("install.sh: ORG_REPO assignment not found", 1);
  return repo;
}

/** Replace every match of `re`; a required pattern that is absent is a hard error. */
function sub(
  text: string,
  re: RegExp,
  replacement: string,
  label: string,
  required = true,
): string {
  const count = text.match(re)?.length ?? 0;
  if (required && count === 0)
    throw new Error(`${label}: pattern not found (release literal moved?)`);
  return text.replace(re, replacement);
}

type Target = { tag: string; repo: string };

function rewrite(file: string, text: string, { tag, repo }: Target): string {
  switch (file) {
    case "install.sh":
      return sub(
        sub(text, /^TAG="[^"]+"$/m, `TAG="${tag}"`, file),
        /^ORG_REPO="[^"]+"$/m,
        `ORG_REPO="${repo}"`,
        file,
      );
    case "README.md": {
      const raw = sub(
        text,
        /(https:\/\/raw\.githubusercontent\.com\/)[^/\s]+\/[^/\s]+\/[^/\s]+(\/[^\s"']*)/g,
        `$1${repo}/${tag}$2`,
        file,
      );
      return sub(
        raw,
        /(https:\/\/github\.com\/)[^/\s]+\/[^/\s]+\/releases\/download\/[^/\s]+(\/[^\s"']*)/g,
        `$1${repo}/${tag}$2`,
        file,
        false,
      );
    }
    case "src/installer/main.ts":
      return sub(
        sub(text, /(const TAG = process\.env\.QUAD_TAG \?\? )"[^"]+"/g, `$1"${tag}"`, file),
        /(const ORG_REPO = )"[^"]+"/g,
        `$1"${repo}"`,
        file,
      );
    case "src/installer/checksum.ts":
      return sub(
        text,
        /(https:\/\/raw\.githubusercontent\.com\/)[^/\s`]+\/[^/\s`]+\/(\$\{env\.QUAD_TAG \?\? )"[^"]+"(\})/g,
        `$1${repo}/$2"${tag}"$3`,
        file,
      );
    default:
      throw new Error(`unknown release file ${file}`);
  }
}

function main(): number {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.check && !opts.tag) die(`--tag is required unless --check\n${USAGE}`);
  if (opts.tag && !TAG_RE.test(opts.tag)) die(`invalid --tag '${opts.tag}' (expected vX.Y.Z)`);
  if (opts.repo && !REPO_RE.test(opts.repo))
    die(`invalid --repo '${opts.repo}' (expected owner/name)`);

  const texts = new Map<string, string>();
  for (const file of RELEASE_FILES) {
    try {
      texts.set(file, readFileSync(join(root, file), "utf8"));
    } catch {
      die(`${file}: cannot read (run from a quad checkout)`, 1);
    }
  }
  const target: Target = {
    tag: opts.tag ?? currentTag(),
    repo: opts.repo ?? currentRepo(texts.get("install.sh")!),
  };

  const rewritten = new Map<string, string>();
  try {
    for (const file of RELEASE_FILES) rewritten.set(file, rewrite(file, texts.get(file)!, target));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error), 1);
  }

  if (opts.check) {
    const drifted = RELEASE_FILES.filter((f) => rewritten.get(f) !== texts.get(f));
    if (drifted.length > 0) {
      process.stderr.write(
        `bump-release: release literals disagree with TAG=${target.tag} REPO=${target.repo} in: ${drifted.join(" ")}\n`,
      );
      process.stderr.write(
        "run `bun run bump-release --tag <tag>` to rewrite them; see RELEASING.md\n",
      );
      return 1;
    }
    process.stdout.write(
      `bump-release: all release references match TAG=${target.tag} REPO=${target.repo}\n`,
    );
    return 0;
  }

  for (const file of RELEASE_FILES) writeFileSync(join(root, file), rewritten.get(file)!);
  process.stdout.write(
    `bump-release: updated ${RELEASE_FILES.join(" ")} to TAG=${target.tag} REPO=${target.repo}\n`,
  );

  if (opts.skipBuild) {
    process.stdout.write("bump-release: --skip-build given; bundles/checksums not regenerated\n");
    return 0;
  }
  if (run("bun", ["run", join(root, "tools/build.ts")], { cwd: root }) !== 0) {
    die(
      "build failed after rewriting literals; fix and re-run `bun run build && bun run checksums`",
      1,
    );
  }
  if (run("bun", ["run", join(root, "tools/checksums.ts")], { cwd: root }) !== 0) {
    die("checksums regeneration failed; re-run `bun run checksums`", 1);
  }
  process.stdout.write("bump-release: bundles rebuilt and checksums regenerated\n");
  return 0;
}

process.exit(main());
