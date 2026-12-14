/** Message-file inspection and same-directory atomic write. */

import { randomBytes } from "node:crypto";
import {
  accessSync,
  constants,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
  chmodSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";
import { type RunContext } from "./signals";

/** `grep -qE '^[^#[:space:]]'` — any non-comment, non-blank line. */
export function hasContent(text: string): boolean {
  return /^[^#\t\n\v\f\r ]/m.test(text);
}

export function isReadableRegularFile(path: string): boolean {
  try {
    const st = statSync(path);
    if (!st.isFile()) return false;
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function isWritableDir(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function messageDir(path: string): string {
  return dirname(path);
}

/** mktemp's `XXXXXX`: six characters from a crypto RNG, not `Math.random`. */
const SUFFIX_LENGTH = 6;
const SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/** Largest byte range divisible by the alphabet (62 * 4 = 248), so rejection sampling is uniform. */
const SUFFIX_LIMIT = Math.floor(256 / SUFFIX_ALPHABET.length) * SUFFIX_ALPHABET.length;
/** mktemp retries on collision; a handful of draws is ample at ~36 bits of entropy. */
const MAX_SIBLING_ATTEMPTS = 16;

/**
 * Six alphabet characters from a crypto-random source. Bytes above `SUFFIX_LIMIT`
 * are redrawn so every symbol stays equally likely, and `randomBytes` is
 * unpredictable where `Math.random` is not.
 */
export function randomSuffix(): string {
  let out = "";
  while (out.length < SUFFIX_LENGTH) {
    for (const byte of randomBytes(SUFFIX_LENGTH)) {
      if (byte >= SUFFIX_LIMIT) continue;
      out += SUFFIX_ALPHABET[byte % SUFFIX_ALPHABET.length];
      if (out.length === SUFFIX_LENGTH) break;
    }
  }
  return out;
}

function isAlreadyExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "EEXIST";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function discardSibling(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* already gone */
  }
}

/**
 * `mktemp <file>.ai-commit.XXXXXX` + chmod 0644 + write + `mv -f`.
 *
 * The sibling is created with `wx` (O_CREAT|O_EXCL), so a file or a planted
 * symlink already occupying the drawn name is neither clobbered nor followed:
 * the create fails with EEXIST and a fresh name is drawn, as mktemp retries.
 * Records the sibling path in the run context before writing so an interrupt
 * can unlink the half-written file; on write failure the sibling is removed
 * here and false is returned.
 *
 * `suffix` is a test seam for the collision and symlink cases; production
 * callers use the crypto-random default.
 */
export function writeDraft(
  messagePath: string,
  rendered: string,
  original: string,
  ctx: RunContext,
  suffix: () => string = randomSuffix,
): { ok: true } | { ok: false; error: string } {
  const payload = `${rendered}\n\n${original}`;
  let sibling = "";
  let created = false;

  for (let attempt = 0; attempt < MAX_SIBLING_ATTEMPTS; attempt += 1) {
    sibling = `${messagePath}.ai-commit.${suffix()}`;
    ctx.sibling = sibling;
    try {
      writeFileSync(sibling, payload, { mode: 0o644, flag: "wx" });
      created = true;
      break;
    } catch (error) {
      ctx.sibling = "";
      if (!isAlreadyExists(error)) {
        discardSibling(sibling);
        return { ok: false, error: errorMessage(error) };
      }
      // Another file owns this name: leave it untouched and draw again.
    }
  }

  if (!created) {
    return { ok: false, error: `could not create a unique sibling for '${messagePath}'` };
  }

  try {
    chmodSync(sibling, 0o644);
    renameSync(sibling, messagePath);
    ctx.sibling = "";
    return { ok: true };
  } catch (error) {
    discardSibling(sibling);
    return { ok: false, error: errorMessage(error) };
  }
}

export function readMessage(path: string): string {
  return readFileSync(path, "utf8");
}
