/** Print the gate/install entry points (package.json scripts delegating to tools/*.ts). */
type PackageJson = { scripts?: Record<string, string> };

const pkg = (await Bun.file(new URL("../package.json", import.meta.url)).json()) as PackageJson;
const scripts = Object.keys(pkg.scripts ?? {});

/** Human descriptions keyed by script name; unknown scripts still appear with a fallback. */
const descriptions: Record<string, string> = {
  help: "this text",
  build: "rebuild hook and installer bundles",
  "bump-release":
    "bump TAG/repo literals in the four release files, then build + checksums (pass `-- --check` to verify only)",
  test: "run every local gate",
  "check-syntax": "syntax check the TypeScript sources",
  "check-generated": "verify generated blocks are current",
  "generate-excludes": "regenerate deny-list copies from secret-excludes.registry",
  "generate-knobs": "regenerate knob docs from hook constants",
  "check-version": "verify release references match TAG",
  "check-version-test": "run the version checker test suite",
  "check-hook": "run the hook gate checks",
  "check-install": "run the installer gate checks",
  "check-parity": "run the parity suites",
  "check-checksums": "verify checksums.txt matches the published artifacts",
  "check-bundles": "verify published bundles match a fresh rebuild from src/",
  "check-installed-hook": "verify the installed hook matches checksums.txt",
  "check-release": "verify the published TAG (network; requires a pushed tag)",
  checksums: "regenerate checksums.txt after an artifact edit",
  install: "run install.sh (global by default; pass args after `--`)",
  uninstall: "run install.sh --uninstall (e.g. `-- --dir PATH`)",
  fmt: "format source, tools, and tests with Bun",
  check: "typecheck all TypeScript files",
};

const rows = scripts.map((name) => {
  const note = descriptions[name] ?? "(no description)";
  return `  bun run ${name}`.padEnd(36) + note;
});

process.stdout.write(
  `quad commands (package.json scripts are the single source of truth):\n\n${rows.join("\n")}\n`,
);
