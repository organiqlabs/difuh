/** Response parsing, control-character stripping, fence removal, and error text. */

import { emitLines, linesOf } from "./lines";
import { geminiProvider, type ParsedResponse } from "./provider";

export type { ParsedResponse } from "./provider";

export const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export type TransportResult = { ok: true; text: string } | { ok: false; error: string };

export type ApiCall = {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeout: number;
};

/** Call the API. The key travels in a header object, never in process arguments. */
export async function callApi(call: ApiCall): Promise<TransportResult> {
  let response: Response;
  try {
    response = await globalThis.fetch(call.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...call.headers,
      },
      body: call.body,
      signal: AbortSignal.timeout(call.timeout * 1000),
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (bytes.byteLength > MAX_RESPONSE_BYTES) {
    return { ok: false, error: "response larger than 10 MiB" };
  }
  return { ok: true, text: new TextDecoder().decode(bytes) };
}

/** jq equivalent: join all candidate part texts; fall back to error.message. */
export function parseResponse(text: string, transportError = ""): ParsedResponse {
  return geminiProvider.parseResponse(text, transportError);
}

/** `tr -d '\000-\010\013-\037\177' | tr '\t' ' '`. */
export function stripControls(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\t/g, " ");
}

/** First 200 bytes with C0/DEL controls removed (matches `head -c 200`). */
export function formatErrorText(s: string): string {
  return Buffer.from(stripControls(s), "utf8").subarray(0, 200).toString("utf8");
}

/** `sed -E -e '/^[[:space:]]*[`~]{3,}([A-Za-z0-9_.+#-]+)?[[:space:]]*$/d'` */
function dropFenceLines(s: string): string {
  const re = /^[ \t\r\v\f]*[`~]{3,}[A-Za-z0-9_.+#-]*[ \t\r\v\f]*$/;
  return emitLines(linesOf(s).filter((line) => !re.test(line)));
}

/** `sed -e '/[^[:space:]]/,$!d'` — drop leading whitespace-only lines; the sed
 * output convention keeps the trailing newline (cleanResponse strips it after). */
export function dropLeadingBlankLinesSed(s: string): string {
  const lines = linesOf(s);
  const idx = lines.findIndex((line) => /[^ \t\r\v\f]/.test(line));
  return idx < 0 ? "" : emitLines(lines.slice(idx));
}

/** Full response-to-message cleanup before post-processing. */
export function cleanResponse(msg: string): string {
  // The reference assigns this through `$(...)`, which strips trailing newlines.
  return dropLeadingBlankLinesSed(dropFenceLines(stripControls(msg))).replace(/\n+$/, "");
}
