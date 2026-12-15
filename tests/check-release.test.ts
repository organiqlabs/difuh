import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./helpers/repo";

/**
 * The gate must fetch the published tag from the repo literal carried by the
 * release-bearing files, so a `bump-release --repo` retarget does not leave the
 * mandatory release check validating upstream. The stub curl records the URL
 * and fails the fetch, keeping the suite offline.
 */
const FIXTURE_FILES = [
  "install.sh",
  "README.md",
  "src/installer/main.ts",
  "src/installer/checksum.ts",
  "tools/check-release.ts",
  "tools/bump-release.ts",
  "tools/release-files.ts",
  "tools/shared-run.ts",
];

function fixture(): { dir: string; bin: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), "quad-release-gate-"));
  for (const file of FIXTURE_FILES) {
    const target = join(dir, file);
    mkdirSync(join(target, ".."), { recursive: true });
    copyFileSync(join(ROOT, file), target);
  }
  const bin = join(dir, "stubbin");
  mkdirSync(bin);
  const log = join(dir, "curl.log");
  writeFileSync(
    join(bin, "curl"),
    `#!/usr/bin/env bash
for a in "$@"; do
  case "$a" in https://*) printf '%s\\n' "$a" >> "$CURL_LOG" ;; esac
done
exit 22
`,
  );
  spawnSync("chmod", ["+x", join(bin, "curl")]);
  return { dir, bin, log };
}

function runTool(
  dir: string,
  bin: string,
  log: string,
  tool: string,
  args: string[],
): { code: number; out: string; err: string } {
  const r = spawnSync("bun", ["run", join(dir, "tools", tool), ...args], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      CURL_LOG: log,
    } as Record<string, string>,
    encoding: "utf8",
  });
  return { code: r.status ?? -1, out: r.stdout ?? "", err: r.stderr ?? "" };
}

describe("check-release fetch base", () => {
  test("follows the repo rewritten by bump-release --repo", () => {
    const { dir, bin, log } = fixture();
    try {
      const bump = runTool(dir, bin, log, "bump-release.ts", [
        "--tag",
        "v9.9.9",
        "--repo",
        "example/quad",
        "--skip-build",
      ]);
      expect(bump.code).toBe(0);

      const gate = runTool(dir, bin, log, "check-release.ts", []);
      expect(gate.code).toBe(1);
      expect(gate.err).toContain("cannot fetch checksums.txt");
      expect(readFileSync(log, "utf8").trim()).toBe(
        "https://raw.githubusercontent.com/example/quad/v9.9.9/checksums.txt",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("uses the canonical repo literal and tag on an unbumped fixture", () => {
    const { dir, bin, log } = fixture();
    try {
      const repo = readFileSync(join(dir, "install.sh"), "utf8").match(
        /^ORG_REPO="([^"]+)"$/m,
      )?.[1];
      const tag = (
        spawnSync("bash", [join(dir, "install.sh"), "--print-tag"], {
          cwd: dir,
          encoding: "utf8",
        }).stdout ?? ""
      ).trim();
      expect(repo).toBeTruthy();

      const gate = runTool(dir, bin, log, "check-release.ts", []);
      expect(gate.code).toBe(1);
      expect(readFileSync(log, "utf8").trim()).toBe(
        `https://raw.githubusercontent.com/${repo}/${tag}/checksums.txt`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
