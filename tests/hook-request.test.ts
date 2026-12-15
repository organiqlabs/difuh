import { describe, expect, test } from "bun:test";
import { DEFAULTS, resolveKnobs } from "../src/hook/knobs";
import { buildPrompt, buildRequestBody } from "../src/hook/prompt";
import { defaultProvider, geminiProvider, type ProviderAdapter } from "../src/hook/provider";
import {
  callApi,
  parseResponse,
  stripControls,
  dropLeadingBlankLinesSed,
} from "../src/hook/response";
import type { DiffContext } from "../src/hook/diff";

const ctx: DiffContext = {
  diff: "diff --git a/x b/x\n+x\n",
  note: "",
  stat: " x | 1 +\n",
  branch: "main",
  recent: "init",
};

describe("request assembly", () => {
  test("prompt keeps the reference section order and detail tier", () => {
    const prompt = buildPrompt(resolveKnobs({}).knobs, ctx);
    expect(prompt.startsWith("A commit message is permanent technical documentation.")).toBe(true);
    expect(prompt).toContain("Subject~60 line & Body~82");
    expect(prompt).toContain("Required detail level (minimal): Minimal:");
    expect(prompt.indexOf("Branch: main")).toBeLessThan(prompt.indexOf("Diff stat:"));
    expect(prompt.indexOf("Diff stat:")).toBeLessThan(prompt.indexOf("Staged diff:"));
  });

  test("request body is the jq-equivalent shape", () => {
    const body = JSON.parse(buildRequestBody("hello")) as {
      contents: { parts: { text: string }[] }[];
    };
    expect(body).toEqual({ contents: [{ parts: [{ text: "hello" }] }] });
  });

  test("response extraction joins candidate parts and prefers error.message", () => {
    expect(
      parseResponse('{"candidates":[{"content":{"parts":[{"text":"a"},{"text":"b"}]}}]}').msg,
    ).toBe("ab");
    expect(parseResponse('{"error":{"message":"nope"}}').error).toBe("nope");
    expect(parseResponse("not json").msg).toBe("");
  });

  test("control characters and fence-only lines are removed", () => {
    expect(stripControls("a\u0007b\tc")).toBe("ab c");
    expect(dropLeadingBlankLinesSed("\n\n  \nmsg\n")).toBe("msg\n");
  });
});

describe("provider adapter", () => {
  test("default adapter is the Gemini adapter and matches byte-for-byte", () => {
    expect(defaultProvider).toBe(geminiProvider);
    expect(geminiProvider.buildRequestBody("hello")).toBe(
      '{"contents":[{"parts":[{"text":"hello"}]}]}',
    );
    expect(buildRequestBody("hello")).toBe(geminiProvider.buildRequestBody("hello"));
    expect(geminiProvider.authHeaders("secret")).toEqual({ "x-goog-api-key": "secret" });
    expect(geminiProvider.buildUrl("gemini-test-model")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent",
    );
    expect(geminiProvider.buildUrl(DEFAULTS.DEFAULT_MODEL)).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    );
    expect(resolveKnobs({}).knobs.apiUrl).toBeUndefined();
    expect(resolveKnobs({ GEMINI_API_URL: "http://localhost/seam" }).knobs.apiUrl).toBe(
      "http://localhost/seam",
    );
  });

  test("default adapter parses exactly like the delegating parseResponse", () => {
    const joined = '{"candidates":[{"content":{"parts":[{"text":"a"},{"text":"b"}]}}]}';
    expect(geminiProvider.parseResponse(joined)).toEqual(parseResponse(joined));
    expect(geminiProvider.parseResponse(joined).msg).toBe("ab");
    expect(geminiProvider.parseResponse('{"error":{"message":"nope"}}')).toEqual(
      parseResponse('{"error":{"message":"nope"}}'),
    );
    expect(geminiProvider.parseResponse("not json", "boom")).toEqual({
      msg: "",
      error: "boom",
    });
    expect(geminiProvider.parseResponse("{}", "fallback").error).toBe("fallback");
  });

  test("a fake adapter drives the transport through its own shapes", async () => {
    const fake: ProviderAdapter = {
      name: "fake",
      buildUrl: (model) => `http://localhost/${model}`,
      buildRequestBody: (prompt) => JSON.stringify({ prompt }),
      authHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
      parseResponse: (text) => ({ msg: text, error: "" }),
    };
    let seenAuth: string | null = null;
    let seenBody = "";
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        seenAuth = req.headers.get("authorization");
        seenBody = await req.text();
        return new Response('{"ok":true}');
      },
    });
    try {
      const result = await callApi({
        url: `http://localhost:${server.port}/v1/chat`,
        headers: fake.authHeaders("k"),
        body: fake.buildRequestBody("hello"),
        timeout: 5,
      });
      expect(result.ok).toBe(true);
      expect(seenAuth ?? "").toBe("Bearer k");
      expect(seenBody).toBe('{"prompt":"hello"}');
      if (result.ok) expect(fake.parseResponse(result.text).msg).toBe('{"ok":true}');
    } finally {
      server.stop();
    }
  });
});
