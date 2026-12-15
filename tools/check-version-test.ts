/** Gate: check-version and bump-release suites (scratch fixtures; no network). */
import { resolve } from "node:path";
import { mustRun } from "./shared-run";

const root = resolve(import.meta.dir, "..");
mustRun("bun", ["test", "tests/version.test.ts"], { cwd: root });
mustRun("bun", ["test", "tests/bump-release.test.ts"], { cwd: root });
mustRun("bun", ["test", "tests/check-release.test.ts"], { cwd: root });
