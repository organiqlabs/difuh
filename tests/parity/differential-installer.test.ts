/** Differential installer parity: frozen bash installer vs Bun installer, --dir mode. */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, scratchRepo } from "../helpers/repo";
import { installCurlStub, stubArtifacts } from "../helpers/server";

const OLD_INSTALLER = join(ROOT, "tests/parity/reference/install.sh");

function oldInstall(repo: string, url: string, env: NodeJS.ProcessEnv) {
  const bin = join(repo, "stubbin");
  installCurlStub(bin, { artifacts: ["prepare-commit-msg"] });
  return spawnSync("bash", [OLD_INSTALLER, "--dir", repo], {
    cwd: repo,
    env: { ...env, QUAD_RAW_URL: url, PATH: `${bin}:${env.PATH ?? ""}` } as Record<string, string>,
    encoding: "utf8",
  });
}

describe("differential installer parity", () => {
  test("--dir places the same hook bytes and exits 0 in both implementations", async () => {
    const server = stubArtifacts(["prepare-commit-msg"]);
    const oldRepo = scratchRepo("parity-install-old");
    const newRepo = scratchRepo("parity-install-new");
    try {
      const url = server.url;
      const old = oldInstall(oldRepo.dir, url, oldRepo.env);
      if (old.status !== 0) throw new Error(`old installer failed: ${old.stderr}`);
      const proc = Bun.spawn(["bash", join(ROOT, "install.sh"), "--dir", newRepo.dir], {
        cwd: newRepo.dir,
        env: { ...newRepo.env, QUAD_RAW_URL: url } as Record<string, string>,
        stdout: "pipe",
        stderr: "pipe",
      });
      const newCode = await proc.exited;
      expect(newCode).toBe(old.status ?? -1);
      const oldDest = join(oldRepo.dir, ".git/hooks/prepare-commit-msg");
      const newDest = join(newRepo.dir, ".git/hooks/prepare-commit-msg");
      expect(existsSync(oldDest)).toBe(true);
      expect(existsSync(newDest)).toBe(true);
      expect(readFileSync(newDest, "utf8")).toBe(readFileSync(oldDest, "utf8"));
    } finally {
      server.stop();
      oldRepo.cleanup();
      newRepo.cleanup();
    }
  });
});
