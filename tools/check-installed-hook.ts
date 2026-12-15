/** Gate: the installed (hooksPath-resolved) hook matches the published checksum. */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { publishedSum, sha256File } from "../src/installer/checksum";
import { HOOK_NAME, hooksPathContext, repoHooksDir } from "../src/installer/hooks-path";

const root = resolve(import.meta.dir, "..");
const hooksDir = repoHooksDir(root, hooksPathContext());
const installed = hooksDir ? join(hooksDir, HOOK_NAME) : null;

if (!installed || !existsSync(installed)) {
  process.stderr.write(
    `check-installed-hook: no hook at ${installed ?? "resolved hooks directory"}\n`,
  );
  process.exit(1);
}
const want = publishedSum(readFileSync(join(root, "checksums.txt"), "utf8"), HOOK_NAME);
const got = sha256File(installed);
if (want === got) {
  process.stdout.write("check-installed-hook: installed hook matches published checksum\n");
} else {
  process.stderr.write(`check-installed-hook: STALE installed hook (want ${want}, got ${got})\n`);
  process.exit(1);
}
