#!/bin/sh
":"; //; command -v bun >/dev/null 2>&1 || { printf 'quad: bun not found\n' >&2; exit 0; }; exec bun "$0" "$@"
/**
 * quad prepare-commit-msg hook. Never blocks a commit: every failure warns on stderr
 * and exits 0. SIGINT/SIGTERM clean up temporary files and exit 130/143.
 */
import { collectDiff, type DiffContext } from "./diff";
export type { DiffContext } from "./diff";
import { DEFAULTS, printKnobs, resolveKnobs, type Knobs } from "./knobs";
import { runGit } from "../shared/git";
import { buildPrompt } from "./prompt";
import { defaultProvider } from "./provider";
import { callApi, cleanResponse, formatErrorText } from "./response";
import { postprocess, type Draft } from "./postprocess";

export type { Draft } from "./postprocess";
import {
  hasContent,
  isReadableRegularFile,
  isWritableDir,
  messageDir,
  readMessage,
  writeDraft,
} from "./message";
import { cleanup, installSignalTraps, newRunContext } from "./signals";

const argv = process.argv.slice(2);
const messageFile = argv[0] ?? "";
const commitSource = argv[1] ?? "";
const env = process.env;

function warn(message: string): void {
  process.stderr.write(`quad: ${message}\n`);
}

/**
 * The hook and the programmatic path only shell out to git. The reference guarded
 * nine tools; the rest are no longer used, and guarding a tool the hook never runs
 * would be false: the guard could only ever fire spuriously or mask a real absence.
 */
function gitAvailable(): boolean {
  if (runGit(["--version"]).ok) return true;
  warn("'git' not found; skipping");
  return false;
}

/** The API key from the environment, or null after warning (the hook then skips). */
function readApiKey(env: NodeJS.ProcessEnv): string | null {
  const apiKey = env.GEMINI_API_KEY ?? "";
  if (!apiKey) {
    warn("GEMINI_API_KEY not set; skipping");
    return null;
  }
  if (/["\\\r\n]/.test(apiKey)) {
    warn("GEMINI_API_KEY contains characters unsafe for curl config; skipping");
    return null;
  }
  return apiKey;
}

/** Generate a draft from an already-collected diff context via the default provider. */
async function generateDraftFromContext(
  knobs: Knobs,
  apiKey: string,
  ctx: DiffContext,
): Promise<Draft | null> {
  const prompt = buildPrompt(knobs, ctx);
  const provider = defaultProvider;
  const body = provider.buildRequestBody(prompt);
  const result = await callApi({
    url: knobs.apiUrl ?? provider.buildUrl(knobs.model),
    headers: provider.authHeaders(apiKey),
    body,
    timeout: knobs.timeout,
  });
  const parsed = provider.parseResponse(
    result.ok ? result.text : "",
    result.ok ? "" : result.error,
  );
  if (!parsed.msg) {
    const detail = formatErrorText(parsed.error);
    warn(`no message generated${detail ? `: ${detail}` : ""}`);
    return null;
  }

  const cleaned = cleanResponse(parsed.msg);
  if (!cleaned) {
    warn("response contained only formatting noise; skipping");
    return null;
  }

  return postprocess(cleaned, DEFAULTS.BODY_WRAP_WIDTH);
}

/** Collect the staged diff in `cwd` and generate a draft via the default provider. */
async function generateDraft(knobs: Knobs, apiKey: string, cwd: string): Promise<Draft | null> {
  const ctx = collectDiff(knobs, cwd);
  if (!ctx) return null;
  return generateDraftFromContext(knobs, apiKey, ctx);
}

/**
 * Programmatic entry point for a caller that already has a `DiffContext` (for
 * example a patch file or CI diff). Runs the same prompt/API/post-processing
 * pipeline as `draftMessage`, needs no git call, and writes no files.
 */
export async function draftFromContext(
  env: NodeJS.ProcessEnv,
  ctx: DiffContext,
): Promise<Draft | null> {
  const apiKey = readApiKey(env);
  if (apiKey === null) return null;
  const { knobs, warnings } = resolveKnobs(env);
  for (const w of warnings) warn(w);
  return generateDraftFromContext(knobs, apiKey, ctx);
}

/**
 * Programmatic entry point: generate a commit-message draft for the staged
 * diff in `cwd` without the prepare-commit-msg argv/message-file machinery.
 * Returns null on the same conditions the hook skips on (no usable key,
 * empty staged diff, or no usable response); warnings go to stderr exactly
 * as in the hook path. Installs no signal traps and writes no files.
 */
export async function draftMessage(env: NodeJS.ProcessEnv, cwd: string): Promise<Draft | null> {
  if (!gitAvailable()) return null;
  const apiKey = readApiKey(env);
  if (apiKey === null) return null;
  const { knobs, warnings } = resolveKnobs(env);
  for (const w of warnings) warn(w);
  return generateDraft(knobs, apiKey, cwd);
}

async function run(): Promise<void> {
  if (argv[0] === "--print-knobs") {
    printKnobs((s) => process.stdout.write(s));
    return;
  }
  if (argv[0] === "--print-draft") {
    const draft = await draftMessage(env, process.cwd());
    if (draft) process.stdout.write(`${draft.rendered}\n`);
    return;
  }

  // --- Guards, in the reference order ---
  if (!messageFile) return;
  if (env.SKIP_AI_COMMIT === "1") return;
  if (["message", "merge", "squash", "commit"].includes(commitSource)) return;
  if (!isReadableRegularFile(messageFile)) {
    warn(
      `message file '${messageFile}' not readable (missing, not a regular file, or no permission); skipping`,
    );
    return;
  }

  if (!gitAvailable()) return;

  let original: string;
  try {
    original = readMessage(messageFile);
  } catch {
    warn(`could not inspect message file '${messageFile}'; skipping`);
    return;
  }
  if (hasContent(original)) return;

  if (!isWritableDir(messageDir(messageFile))) {
    warn(`directory '${messageDir(messageFile)}' is not writable; skipping`);
    return;
  }

  const apiKey = readApiKey(env);
  if (apiKey === null) return;

  const { knobs, warnings } = resolveKnobs(env);
  for (const w of warnings) warn(w);

  // Traps let SIGINT/SIGTERM unlink a half-written draft sibling before exit.
  const run = newRunContext();
  installSignalTraps(run);

  const draft = await generateDraft(knobs, apiKey, process.cwd());
  if (!draft) {
    cleanup(run);
    return;
  }

  const written = writeDraft(messageFile, draft.rendered, original, run);
  cleanup(run);
  if (!written.ok) warn("could not write message file; leaving it unchanged");
}

if (import.meta.main) {
  await run();
}
