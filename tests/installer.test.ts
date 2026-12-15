import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  claimGlobalHooksPath,
  globalHooksDir,
  looksLikeQuadHook,
  managedHooksDir,
  releaseGlobalHooksPath,
  type HooksPathContext,
} from "../src/installer/hooks-path";
import { discoverRepos, parseArgs, prepareDestination } from "../src/installer/main";
import { ROOT, scratchRepo } from "./helpers/repo";
import { installCurlStub, stubArtifacts } from "./helpers/server";

/** In-memory `git config --global` fake injected into hooks-path as its runner. */
function fakeGitConfig(
  initial: Record<string, string>,
  opts: { failSet?: Set<string>; failUnset?: Set<string>; failGet?: Set<string> } = {},
) {
  const store = new Map(Object.entries(initial));
  const calls: string[][] = [];
  const errors: string[] = [];
  const ctx: HooksPathContext = {
    env: { HOME: "/home/test" },
    err: (message) => {
      errors.push(message);
    },
    runGit: (args) => {
      calls.push(args);
      const rest = args.slice(2); // strip "config", "--global"
      const [a, b] = rest as [string, string];
      if (a === "--unset") {
        if (opts.failUnset?.has(b)) return { ok: false, status: 128, stdout: "" };
        store.delete(b);
        return { ok: true, status: 0, stdout: "" };
      }
      if (rest.length === 1) {
        if (opts.failGet?.has(a)) return { ok: false, status: 128, stdout: "" };
        const value = store.get(a);
        return value === undefined
          ? { ok: false, status: 1, stdout: "" }
          : { ok: true, status: 0, stdout: value };
      }
      if (opts.failSet?.has(a)) return { ok: false, status: 128, stdout: "" };
      store.set(a, b);
      return { ok: true, status: 0, stdout: "" };
    },
  };
  return { ctx, store, calls, errors };
}

async function runInstaller(
  s: ReturnType<typeof scratchRepo>,
  url: string,
  args: string[],
): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn(["bash", join(ROOT, "install.sh"), ...args], {
    cwd: s.dir,
    env: { ...s.env, QUAD_RAW_URL: url } as Record<string, string>,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out, err };
}

describe("parseArgs", () => {
  test("returns options for --dir/--all/--force combinations", () => {
    expect(parseArgs(["--dir", "/tmp/x", "--dir", "/tmp/y", "--force"])).toEqual({
      type: "options",
      options: {
        dirs: ["/tmp/x", "/tmp/y"],
        allRoot: "",
        global: false,
        uninstall: false,
        force: true,
      },
    });
    expect(parseArgs(["--all", "/tmp/root"])).toEqual({
      type: "options",
      options: { dirs: [], allRoot: "/tmp/root", global: false, uninstall: false, force: false },
    });
    expect(parseArgs([])).toEqual({
      type: "options",
      options: { dirs: [], allRoot: "", global: false, uninstall: false, force: false },
    });
  });

  test("returns actions instead of exiting for --print-tag/--help", () => {
    expect(parseArgs(["--print-tag"])).toEqual({ type: "print-tag" });
    expect(parseArgs(["--print-tag", "--unknown"])).toEqual({ type: "print-tag" });
    expect(parseArgs(["--help"])).toEqual({ type: "help" });
    expect(parseArgs(["-h"])).toEqual({ type: "help" });
  });

  test("returns errors instead of exiting or printing", () => {
    expect(parseArgs(["--dir"])).toEqual({ type: "error", message: "--dir needs a value" });
    expect(parseArgs(["--all"])).toEqual({ type: "error", message: "--all needs a value" });
    expect(parseArgs(["--dir", "--force"])).toEqual({
      type: "error",
      message: "--dir: '--force' looks like a flag, not a path",
    });
    expect(parseArgs(["--all", "-x"])).toEqual({
      type: "error",
      message: "--all: '-x' looks like a flag, not a path",
    });
    expect(parseArgs(["--nope"])).toEqual({
      type: "error",
      message: "unknown flag '--nope' (see --help)",
    });
    expect(parseArgs(["--global", "--dir", "/tmp/x"])).toEqual({
      type: "error",
      message: "--global cannot be combined with --dir/--all",
    });
  });
});

describe("prepareDestination", () => {
  test("missing destination proceeds without backup or note", () => {
    expect(
      prepareDestination(
        { exists: false, matchesPublished: false, isQuadHook: false },
        false,
        "repo",
        "ts",
      ),
    ).toEqual({ proceed: true, backup: false, note: null });
  });

  test("matching checksum without --force proceeds with the refresh note", () => {
    expect(
      prepareDestination(
        { exists: true, matchesPublished: true, isQuadHook: true },
        false,
        "repo",
        "ts",
      ),
    ).toEqual({
      proceed: true,
      backup: false,
      note: "repo: already at v1.0.2; refreshing anyway\n",
    });
  });

  test("existing quad hook backs up and upgrades", () => {
    expect(
      prepareDestination(
        { exists: true, matchesPublished: false, isQuadHook: true },
        false,
        "repo",
        "ts",
      ),
    ).toEqual({
      proceed: true,
      backup: true,
      note: "repo: existing quad hook backed up to prepare-commit-msg.bak.ts; upgrading to v1.0.2\n",
    });
  });

  test("forced non-quad hook backs up without the upgrade note", () => {
    expect(
      prepareDestination(
        { exists: true, matchesPublished: false, isQuadHook: false },
        true,
        "repo",
        "ts",
      ),
    ).toEqual({
      proceed: true,
      backup: true,
      note: "repo: existing hook backed up to prepare-commit-msg.bak.ts\n",
    });
  });

  test("mismatch without --force refuses with the exact error", () => {
    expect(
      prepareDestination(
        { exists: true, matchesPublished: false, isQuadHook: false },
        false,
        "repo",
        "ts",
      ),
    ).toEqual({
      proceed: false,
      error:
        "repo: prepare-commit-msg checksum differs from the published v1.0.2 hook; refusing to overwrite without --force (--force backs up first)",
    });
  });
});

describe("installer", () => {
  test("bootstrap downloads and verifies installer.ts before handing off", async () => {
    const server = stubArtifacts(["prepare-commit-msg", "installer.ts"]);
    const s = scratchRepo("install-bootstrap");
    const boot = mkdtempSync(join(tmpdir(), "quad-boot-"));
    const bin = join(boot, "bin");
    try {
      copyFileSync(join(ROOT, "install.sh"), join(boot, "install.sh"));
      installCurlStub(bin, { artifacts: ["prepare-commit-msg", "installer.ts"] });
      const proc = Bun.spawn(["bash", join(boot, "install.sh"), "--dir", s.dir], {
        cwd: s.dir,
        env: {
          ...s.env,
          PATH: `${bin}:${s.env.PATH ?? ""}`,
          QUAD_RAW_URL: server.url,
        } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      expect(code).toBe(0);
      expect(err).not.toContain("checksum mismatch");
      expect(out).toContain("quad installed");
      const dest = join(s.dir, ".git/hooks/prepare-commit-msg");
      expect(readFileSync(dest, "utf8")).toBe(
        readFileSync(join(ROOT, "prepare-commit-msg"), "utf8"),
      );
    } finally {
      server.stop();
      rmSync(boot, { recursive: true, force: true });
      s.cleanup();
    }
  });

  test("--print-tag works without Bun and before config writes", () => {
    const r = spawnSync("bash", [join(ROOT, "install.sh"), "--print-tag"], {
      cwd: ROOT,
      env: { PATH: "/usr/bin:/bin" } as Record<string, string>,
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    expect((r.stdout ?? "").trim()).toMatch(/^v\d+\.\d+\.\d+$/);
  });

  test("--dir installs the published hook byte-for-byte", async () => {
    const server = stubArtifacts();
    const s = scratchRepo("install-dir");
    try {
      const url = server.url;
      const r = await runInstaller(s, url, ["--dir", s.dir]);
      expect(r.code).toBe(0);
      const dest = join(s.dir, ".git/hooks/prepare-commit-msg");
      expect(existsSync(dest)).toBe(true);
      expect(readFileSync(dest, "utf8")).toBe(
        readFileSync(join(ROOT, "prepare-commit-msg"), "utf8"),
      );
    } finally {
      server.stop();
      s.cleanup();
    }
  });

  test("recognises the published bundle and the quad shell form, not hoosky", () => {
    expect(looksLikeQuadHook(join(ROOT, "prepare-commit-msg"))).toBe(true);
    const s = scratchRepo("install-ownership");
    try {
      const legacy = join(s.dir, "legacy-hook");
      writeFileSync(legacy, "#!/bin/sh\nwarn() { printf 'quad: %s\\n' \"$*\"; }\n");
      expect(looksLikeQuadHook(legacy)).toBe(true);
      const foreign = join(s.dir, "foreign-hook");
      writeFileSync(foreign, "#!/bin/sh\necho foreign\n");
      expect(looksLikeQuadHook(foreign)).toBe(false);
      const hoosky = join(s.dir, "hoosky-hook");
      writeFileSync(hoosky, "#!/bin/sh\nwarn() { printf 'hoosky: %s\\n' \"$*\"; }\n");
      expect(looksLikeQuadHook(hoosky)).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  test("the legacy hoosky ownership key is ignored", () => {
    const fake = fakeGitConfig({ "hoosky.hooksPathManaged": "/tmp/legacy" });
    expect(managedHooksDir(fake.ctx)).toBe("");
    const flat = fake.calls.flat();
    expect(flat).toContain("quad.hooksPathManaged");
    expect(flat).not.toContain("hoosky.hooksPathManaged");
  });

  test("claimGlobalHooksPath reports already-set, claimed, and failed", () => {
    const hd = "/home/test/.config/git/hooks";

    const already = fakeGitConfig({ "core.hooksPath": "/elsewhere" });
    expect(claimGlobalHooksPath(hd, already.ctx)).toBe("already-set");
    expect(already.store.get("core.hooksPath")).toBe("/elsewhere");

    const fresh = fakeGitConfig({});
    expect(claimGlobalHooksPath(hd, fresh.ctx)).toBe("claimed");
    expect(fresh.store.get("core.hooksPath")).toBe(hd);
    expect(fresh.store.get("quad.hooksPathManaged")).toBe(hd);

    const broken = fakeGitConfig({}, { failSet: new Set(["core.hooksPath"]) });
    expect(claimGlobalHooksPath(hd, broken.ctx)).toBe("failed");
    expect(broken.store.has("core.hooksPath")).toBe(false);

    const unreadable = fakeGitConfig(
      { "core.hooksPath": "/elsewhere" },
      { failGet: new Set(["core.hooksPath"]) },
    );
    expect(claimGlobalHooksPath(hd, unreadable.ctx)).toBe("failed");
    expect(unreadable.store.get("core.hooksPath")).toBe("/elsewhere");
  });

  test("releaseGlobalHooksPath reports released, kept-other-hooks, not-managed, and failed", () => {
    const s = scratchRepo("install-release");
    try {
      const hd = s.home;

      const owned = fakeGitConfig({ "core.hooksPath": hd, "quad.hooksPathManaged": hd });
      expect(releaseGlobalHooksPath(hd, owned.ctx)).toBe("released");
      expect(owned.store.has("core.hooksPath")).toBe(false);
      expect(owned.store.has("quad.hooksPathManaged")).toBe(false);

      writeFileSync(join(hd, "other-hook"), "x\n");
      const shared = fakeGitConfig({ "core.hooksPath": hd, "quad.hooksPathManaged": hd });
      expect(releaseGlobalHooksPath(hd, shared.ctx)).toBe("kept-other-hooks");
      expect(shared.store.get("core.hooksPath")).toBe(hd);
      rmSync(join(hd, "other-hook"));

      const foreign = fakeGitConfig({
        "core.hooksPath": hd,
        "quad.hooksPathManaged": "/elsewhere",
      });
      expect(releaseGlobalHooksPath(hd, foreign.ctx)).toBe("not-managed");

      const broken = fakeGitConfig(
        { "core.hooksPath": hd, "quad.hooksPathManaged": hd },
        { failUnset: new Set(["core.hooksPath"]) },
      );
      expect(releaseGlobalHooksPath(hd, broken.ctx)).toBe("failed");
      expect(broken.store.get("core.hooksPath")).toBe(hd);
    } finally {
      s.cleanup();
    }
  });

  test("live installer sources carry no hoosky legacy references", () => {
    for (const file of [
      "src/installer/hooks-path.ts",
      "src/installer/main.ts",
      "src/installer/checksum.ts",
      "installer.ts",
    ]) {
      expect(readFileSync(join(ROOT, file), "utf8").toLowerCase()).not.toContain("hoosky");
    }
  });

  test("upgrades an older quad hook without --force and backs it up", async () => {
    const server = stubArtifacts();
    const s = scratchRepo("install-upgrade");
    try {
      const url = server.url;
      expect((await runInstaller(s, url, ["--dir", s.dir])).code).toBe(0);
      const dest = join(s.dir, ".git/hooks/prepare-commit-msg");
      const published = readFileSync(dest, "utf8");
      writeFileSync(dest, `${published}\n# older release\n`);
      const r = await runInstaller(s, url, ["--dir", s.dir]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("upgrading to");
      expect(readFileSync(dest, "utf8")).toBe(published);
      const backups = readdirSync(dirname(dest)).filter((n) =>
        n.startsWith("prepare-commit-msg.bak."),
      );
      expect(backups.length).toBe(1);
      expect(readFileSync(join(dirname(dest), backups[0]!), "utf8")).toContain("# older release");
    } finally {
      server.stop();
      s.cleanup();
    }
  });

  test("refuses a foreign hook without --force", async () => {
    const server = stubArtifacts();
    const s = scratchRepo("install-foreign");
    try {
      const dest = join(s.dir, ".git/hooks/prepare-commit-msg");
      mkdirSync(join(s.dir, ".git/hooks"), { recursive: true });
      writeFileSync(dest, "#!/bin/sh\necho foreign\n");
      const url = server.url;
      const r = await runInstaller(s, url, ["--dir", s.dir]);
      expect(r.code).toBe(1);
      expect(r.err).toContain("refusing to overwrite");
      expect(readFileSync(dest, "utf8")).toContain("foreign");
    } finally {
      server.stop();
      s.cleanup();
    }
  });

  test("--uninstall moves the hook aside", async () => {
    const server = stubArtifacts();
    const s = scratchRepo("install-uninstall");
    try {
      const url = server.url;
      expect((await runInstaller(s, url, ["--dir", s.dir])).code).toBe(0);
      const r = await runInstaller(s, url, ["--dir", s.dir, "--uninstall"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("uninstalled");
    } finally {
      server.stop();
      s.cleanup();
    }
  });
  test("context warnings go to the injected error sink", () => {
    const fake = fakeGitConfig({});
    expect(claimGlobalHooksPath("/home/test/.config/git/hooks", fake.ctx)).toBe("claimed");
    expect(fake.errors.some((line) => line.includes("WARNING: global core.hooksPath"))).toBe(true);
    expect(fake.errors.some((line) => line.includes("set global core.hooksPath to"))).toBe(true);

    const relative = fakeGitConfig({});
    const dir = globalHooksDir({
      ...relative.ctx,
      env: { HOME: "/home/test", XDG_CONFIG_HOME: "relative" },
    });
    expect(dir).toBe("/home/test/.config/git/hooks");
    expect(relative.errors).toContain("XDG_CONFIG_HOME='relative' is relative; ignoring it");
  });

  test("discoverRepos uses the injected discoverer and filters through git", () => {
    const discovered: string[] = [];
    const ctx: HooksPathContext = {
      env: {},
      err: () => {},
      runGit: (args) => {
        const target = args[1] ?? "";
        if (args.includes("--show-toplevel")) return { ok: true, status: 0, stdout: "/root" };
        if (args.includes("--git-path")) {
          const ok = target !== "/root/not-a-repo";
          return { ok, status: 0, stdout: ok ? ".git/hooks" : "" };
        }
        return { ok: true, status: 0, stdout: "" };
      },
      discoverRepos: (root) => {
        discovered.push(root);
        return ["/root/b", "/root/a", "", "/root/not-a-repo", "/root/a"];
      },
    };
    const opts = { dirs: [], allRoot: "/root", global: false, uninstall: false, force: false };
    expect(discoverRepos(opts, ctx)).toEqual(["/root", "/root/a", "/root/b"]);
    expect(discovered).toEqual(["/root"]);
    expect(discoverRepos({ ...opts, dirs: ["/z", "/a", "/z"] }, ctx)).toEqual(["/a", "/z"]);
    expect(discovered).toEqual(["/root"]);
  });

  test("--all installs into every repository under a root", async () => {
    const server = stubArtifacts();
    const s = scratchRepo("install-all");
    const root = s.dir;
    const second = join(root, "nested", "second");
    mkdirSync(second, { recursive: true });
    spawnSync("git", ["-C", second, "init", "-q"], { env: s.env as Record<string, string> });
    try {
      const url = server.url;
      const r = await runInstaller(s, url, ["--all", root]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("quad installed");
      for (const repo of [s.dir, second]) {
        const dest = join(repo, ".git/hooks/prepare-commit-msg");
        expect(existsSync(dest)).toBe(true);
      }
    } finally {
      server.stop();
      s.cleanup();
    }
  });
});
