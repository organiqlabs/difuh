import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftFromContext, draftMessage, type DiffContext } from "../src/hook/main";
import { ROOT, messageFile, scratchRepo, stage } from "./helpers/repo";
import { stubApi } from "./helpers/server";

const MAIN = join(ROOT, "src/hook/main.ts");

describe("programmatic draft API", () => {
  test("importing the hook entry does not execute the hook", async () => {
    const s = scratchRepo("draft-import");
    const stub = stubApi();
    try {
      stage(s, "a.txt", "x\n");
      const msg = messageFile(s);
      const before = readFileSync(msg, "utf8");
      const importer = join(s.dir, "importer.ts");
      writeFileSync(
        importer,
        `const m = await import(${JSON.stringify(MAIN)});\n` +
          `console.log("draftMessage:" + typeof m.draftMessage);\n`,
      );
      const proc = Bun.spawn(["bun", importer, msg], {
        cwd: s.dir,
        env: {
          ...s.env,
          GEMINI_API_KEY: "k",
          GEMINI_API_URL: stub.url,
        } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = await new Response(proc.stdout).text();
      const code = await proc.exited;
      expect(code).toBe(0);
      expect(stdout).toContain("draftMessage:function");
      expect(stub.bodies.length).toBe(0);
      expect(readFileSync(msg, "utf8")).toBe(before);
    } finally {
      stub.stop();
      s.cleanup();
    }
  });

  test("draftMessage returns the post-processed draft for a staged change", async () => {
    const s = scratchRepo("draft-api");
    const stub = stubApi();
    try {
      stage(s, "a.txt", "x\n");
      const draft = await draftMessage(
        { GEMINI_API_KEY: "k", GEMINI_API_URL: stub.url } as NodeJS.ProcessEnv,
        s.dir,
      );
      expect(draft).not.toBeNull();
      expect(draft!.subject).toBe("feat: add a thing");
      expect(draft!.rendered).toBe("feat: add a thing\n\nA short body.");
      expect(stub.bodies.length).toBe(1);
      expect(stub.keys).toEqual(["k"]);
    } finally {
      stub.stop();
      s.cleanup();
    }
  });

  test("draftFromContext drafts from a caller-supplied diff context", async () => {
    const stub = stubApi();
    try {
      const ctx: DiffContext = {
        diff: "diff --git a/patch.txt b/patch.txt\n+from a patch file\n",
        note: "",
        stat: " patch.txt | 1 +\n",
        branch: "main",
        recent: "init",
      };
      const draft = await draftFromContext(
        { GEMINI_API_KEY: "k", GEMINI_API_URL: stub.url } as NodeJS.ProcessEnv,
        ctx,
      );
      expect(draft).not.toBeNull();
      expect(draft!.rendered).toBe("feat: add a thing\n\nA short body.");
      expect(stub.bodies.length).toBe(1);
      expect(stub.bodies[0]).toContain("from a patch file");
      expect(stub.keys).toEqual(["k"]);
    } finally {
      stub.stop();
    }
  });

  test("draftFromContext returns null without an API key", async () => {
    const ctx: DiffContext = {
      diff: "diff --git a/a.txt b/a.txt\n+x\n",
      note: "",
      stat: " a.txt | 1 +\n",
      branch: "main",
      recent: "init",
    };
    expect(await draftFromContext({} as NodeJS.ProcessEnv, ctx)).toBeNull();
  });

  test("draftMessage warns instead of returning silently when git is missing", async () => {
    const s = scratchRepo("draft-nogit");
    try {
      stage(s, "a.txt", "x\n");
      const probe = join(s.dir, "probe.ts");
      writeFileSync(
        probe,
        `import { draftMessage } from ${JSON.stringify(MAIN)};\n` +
          `const d = await draftMessage({ GEMINI_API_KEY: "k" } as NodeJS.ProcessEnv, ${JSON.stringify(s.dir)});\n` +
          `console.log(d === null ? "null" : "draft");\n`,
      );
      const proc = Bun.spawn([process.execPath, probe], {
        cwd: s.dir,
        env: { ...s.env, PATH: "/nonexistent", GEMINI_API_KEY: "" } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      expect(code).toBe(0);
      expect(stdout.trim()).toBe("null");
      expect(stderr).toContain("'git' not found; skipping");
    } finally {
      s.cleanup();
    }
  });

  test("draftMessage returns null without an API key", async () => {
    const s = scratchRepo("draft-nokey");
    try {
      stage(s, "a.txt", "x\n");
      expect(await draftMessage({} as NodeJS.ProcessEnv, s.dir)).toBeNull();
    } finally {
      s.cleanup();
    }
  });

  test("the entry keeps the print-knobs side door parity tests rely on", async () => {
    const proc = Bun.spawn(["bun", MAIN, "--print-knobs"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(stdout).toContain("DEFAULT_MODEL\tgemini-3.5-flash-lite");
  });

  test("--print-draft writes the rendered draft to stdout", async () => {
    const s = scratchRepo("draft-print");
    const stub = stubApi();
    try {
      stage(s, "a.txt", "x\n");
      const proc = Bun.spawn(["bun", MAIN, "--print-draft"], {
        cwd: s.dir,
        env: {
          ...s.env,
          GEMINI_API_KEY: "k",
          GEMINI_API_URL: stub.url,
        } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      expect(code).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toBe("feat: add a thing\n\nA short body.\n");
    } finally {
      stub.stop();
      s.cleanup();
    }
  });

  test("--print-draft without a key warns on stderr and prints nothing", async () => {
    const s = scratchRepo("draft-print-nokey");
    try {
      stage(s, "a.txt", "x\n");
      const proc = Bun.spawn(["bun", MAIN, "--print-draft"], {
        cwd: s.dir,
        env: { ...s.env, GEMINI_API_KEY: "" } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      expect(code).toBe(0);
      expect(stdout).toBe("");
      expect(stderr).toContain("GEMINI_API_KEY not set");
    } finally {
      s.cleanup();
    }
  });
});
