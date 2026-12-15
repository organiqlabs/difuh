/** Local stub for the Gemini endpoint, recording request bodies and headers. */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha256File } from "../../src/installer/checksum";
import { ROOT } from "./repo";

export type Stub = {
  url: string;
  bodies: string[];
  keys: (string | null)[];
  stop: () => void;
};

export function stubApi(
  response: unknown = {
    candidates: [{ content: { parts: [{ text: "feat: add a thing\n\nA short body." }] } }],
  },
): Stub {
  const bodies: string[] = [];
  const keys: (string | null)[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      bodies.push(await req.text());
      keys.push(req.headers.get("x-goog-api-key"));
      return Response.json(response);
    },
  });
  return {
    url: `http://localhost:${server.port}/generateContent`,
    bodies,
    keys,
    stop: () => server.stop(),
  };
}

export type ArtifactStub = {
  url: string;
  port: number;
  stop: () => void;
};

function artifactSums(names: string[]): string {
  return names.map((name) => `${sha256File(join(ROOT, name))}  ${name}\n`).join("");
}

/** Serve `checksums.txt` and the named repo-root artifacts from a local port. */
export function stubArtifacts(names: string[] = ["prepare-commit-msg"]): ArtifactStub {
  const files = new Map<string, string>();
  for (const name of names) files.set(name, readFileSync(join(ROOT, name), "utf8"));
  const sums = artifactSums(names);
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.url.endsWith("checksums.txt")) return new Response(sums);
      for (const [name, text] of files) {
        if (req.url.endsWith(name)) return new Response(text);
      }
      return new Response("not found", { status: 404 });
    },
  });
  const port = server.port ?? 0;
  return {
    url: `http://localhost:${port}`,
    port,
    stop: () => server.stop(),
  };
}

export type CurlStubSpec = {
  /** Repo-root artifacts served on URL suffix, with synthesized checksums.txt. */
  artifacts?: string[];
  /** Emulate the reference hook: copy `-d @file` here, then print `response`. */
  captureBody?: { path: string; response: unknown };
};

/** Write an executable `curl` fake into `binDir` and return its path. */
export function installCurlStub(binDir: string, spec: CurlStubSpec = {}): string {
  mkdirSync(binDir, { recursive: true });
  const lines = [
    "#!/usr/bin/env bash",
    'out=""',
    'url=""',
    'body=""',
    'prev=""',
    'for a in "$@"; do',
    '  [ "$prev" = "-o" ] && out="$a"',
    '  [ "$prev" = "-d" ] && body="${a#@}"',
    '  case "$a" in http*|https*) url="$a" ;; esac',
    '  prev="$a"',
    "done",
  ];
  if (spec.captureBody) {
    const { path, response } = spec.captureBody;
    lines.push(
      `if [ -n "$body" ]; then cp "$body" '${path}' 2>/dev/null || true; fi`,
      "cat <<'JSON'",
      JSON.stringify(response),
      "JSON",
      "exit 0",
    );
  } else {
    const artifacts = spec.artifacts ?? ["prepare-commit-msg"];
    lines.push(
      'case "$url" in',
      `  */checksums.txt) printf '%s' '${artifactSums(artifacts)}' ;;`,
      ...artifacts.map((name) => `  */${name}) cat '${ROOT}/${name}' ;;`),
      "  *) exit 22 ;;",
      'esac > "${out:-/dev/stdout}"',
    );
  }
  const path = join(binDir, "curl");
  writeFileSync(path, `${lines.join("\n")}\n`);
  chmodSync(path, 0o755);
  return path;
}
