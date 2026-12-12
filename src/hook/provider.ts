/**
 * Provider adapter seam. The provider-agnostic core (diff collection, prompt
 * assembly, post-processing) talks to an endpoint only through this shape;
 * the default Gemini adapter reproduces the reference request body, auth
 * header, endpoint URL, and response parsing byte-for-byte.
 */

export type ParsedResponse = { msg: string; error: string };

export type ProviderAdapter = {
  name: string;
  buildUrl: (model: string) => string;
  buildRequestBody: (prompt: string) => string;
  authHeaders: (apiKey: string) => Record<string, string>;
  parseResponse: (text: string, transportError?: string) => ParsedResponse;
};

export const geminiProvider: ProviderAdapter = {
  name: "gemini",
  buildUrl: (model) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
  buildRequestBody: (prompt) => JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
  authHeaders: (apiKey) => ({ "x-goog-api-key": apiKey }),
  parseResponse: (text, transportError = "") => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { msg: "", error: transportError };
    }
    const root = parsed as Record<string, unknown> | null;
    const parts = (root?.candidates as unknown[] | undefined)?.[0];
    const list = (
      (parts as Record<string, unknown> | undefined)?.content as Record<string, unknown> | undefined
    )?.parts;
    const msg = Array.isArray(list)
      ? list.map((p) => (p as Record<string, unknown>)?.text ?? "").join("")
      : "";
    if (msg) return { msg, error: "" };
    const err = (root?.error as Record<string, unknown> | undefined)?.message;
    return {
      msg: "",
      error: typeof err === "string" && err ? err : transportError,
    };
  },
};

/** The adapter the hook uses until a second provider is selectable. */
export const defaultProvider: ProviderAdapter = geminiProvider;
