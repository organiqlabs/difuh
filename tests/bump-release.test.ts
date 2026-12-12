import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./helpers/repo";

/**
 * The fixture tag/repo come from the same stable readers the tool uses
 * (`install.sh --print-tag` for the tag), never copied literals, so a bump
 * cannot stale the fixture. Release files are copied from the real checkout;
 * the tool runs with --skip-build here because the fixture is not a buildable
 * tree (the build+checksums tail is covered by the main gate).
 */
const CURRENT_TAG = (
  spawnSync("bash", [join(ROOT, "install.sh"), "--print-tag"], { cwd: ROOT, encoding: "utf8" })
    .stdout ?? ""
).trim();
const CURRENT_REPO = readFileSync(join(ROOT, "install.sh"), "utf8").match(
  /^ORG_REPO="([^"]+)"$/m,
)?.[1];

const RELEASE_FILES = [
  "install.sh",
  "README.md",
  "src/installer/main.ts",
  "src/installer/checksum.ts",
];

function fixture(): string {
  const tmp = mkdtempSync(join(tmpdir(), "quad-bump-"));
  mkdirSync(join(tmp, "tools"), { recursive: true });
  mkdirSync(join(tmp, "src/installer"), { recursive: true });
  for (const f of ["tools/bump-release.ts", "tools/shared-run.ts", ...RELEASE_FILES]) {
    copyFileSync(join(ROOT, f), join(tmp, f));
  }
  return tmp;
}

function bump(cwd: string, args: string[]): { code: number; out: string; err: string } {
  const r = spawnSync("bun", ["run", join(cwd, "tools/bump-release.ts"), ...args], {
    cwd,
    encoding: "utf8",
  });
  return { code: r.status ?? -1, out: r.stdout ?? "", err: r.stderr ?? "" };
}

function contents(cwd: string): Map<string, string> {
  return new Map(RELEASE_FILES.map((f) => [f, readFileSync(join(cwd, f), "utf8")]));
}

describe("bump-release", () => {
  test("precondition: fixture literals carry the current tag and repo", () => {
    expect(CURRENT_TAG).toMatch(/^v[0-9]+\.[0-9]+\.[0-9]+$/);
    expect(CURRENT_REPO).toBeTruthy();
    const tmp = fixture();
    try {
      const all = [...contents(tmp).values()].join("\n");
      expect(all).toContain(CURRENT_TAG);
      expect(all).toContain(CURRENT_REPO as string);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("--check passes on a clean fixture and writes nothing", () => {
    const tmp = fixture();
    try {
      const before = contents(tmp);
      const r = bump(tmp, ["--check"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain(`all release references match TAG=${CURRENT_TAG}`);
      expect(contents(tmp)).toEqual(before);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("write mode rewrites TAG and repo in all four files", () => {
    const tmp = fixture();
    try {
      const r = bump(tmp, ["--tag", "v9.9.9", "--repo", "example/quad", "--skip-build"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("TAG=v9.9.9 REPO=example/quad");

      const printed = spawnSync("bash", ["install.sh", "--print-tag"], {
        cwd: tmp,
        encoding: "utf8",
      });
      expect((printed.stdout ?? "").trim()).toBe("v9.9.9");

      const files = contents(tmp);
      const readme = files.get("README.md")!;
      expect(readme).toContain("raw.githubusercontent.com/example/quad/v9.9.9/install.sh");
      expect(readme).toContain("raw.githubusercontent.com/example/quad/v9.9.9/prepare-commit-msg");
      expect(readme).not.toContain(CURRENT_TAG);
      expect(files.get("install.sh")).toContain('ORG_REPO="example/quad"');
      expect(files.get("src/installer/main.ts")).toContain('QUAD_TAG ?? "v9.9.9"');
      expect(files.get("src/installer/main.ts")).toContain('ORG_REPO = "example/quad"');
      expect(files.get("src/installer/checksum.ts")).toContain(
        'raw.githubusercontent.com/example/quad/${env.QUAD_TAG ?? "v9.9.9"}',
      );

      expect(bump(tmp, ["--check"]).code).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("--check fails on a drifted literal", () => {
    const tmp = fixture();
    try {
      const path = join(tmp, "README.md");
      writeFileSync(path, readFileSync(path, "utf8").split(CURRENT_TAG).join("v9.9.9"));
      const r = bump(tmp, ["--check"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain("README.md");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("invalid invocations exit 2", () => {
    const tmp = fixture();
    try {
      expect(bump(tmp, ["--tag", "9.9.9", "--skip-build"]).code).toBe(2);
      expect(bump(tmp, ["--skip-build"]).code).toBe(2);
      expect(bump(tmp, ["--wat"]).code).toBe(2);
      expect(bump(tmp, ["--tag"]).code).toBe(2);
      expect(bump(tmp, ["--repo", "noslash", "--check"]).code).toBe(2);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
