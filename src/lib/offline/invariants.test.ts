/**
 * Guards on how the offline modules are wired, in the style of
 * `api/transport-invariants.test.ts`.
 *
 * The queue, classifier, send loop and schedules must stay loadable under
 * `bun test`, which cannot parse react-native. `send-request.ts` is the one
 * module that touches the API client, so it is the one pinned by source.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = import.meta.dir;
const read = (file: string) => readFileSync(join(DIR, file), "utf8");

const LOGIC_FILES = readdirSync(DIR).filter(
  (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && file !== "send-request.ts",
);

describe("the offline logic modules", () => {
  test("there are logic modules to guard", () => {
    expect(LOGIC_FILES).toContain("drain.ts");
    expect(LOGIC_FILES).toContain("queue-store.ts");
  });

  test.each(LOGIC_FILES)("%s imports no native module and no API client", (file) => {
    const imports = [...read(file).matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    const native = imports.filter(
      (source) =>
        source.startsWith("react-native") ||
        source.startsWith("expo") ||
        source.startsWith("@react-native") ||
        source.endsWith("api/client") ||
        source.endsWith("lib/supabase"),
    );
    expect(native).toEqual([]);
  });
});

describe("the real sender", () => {
  const source = read("send-request.ts");

  test("goes through the API client on the mutation budget, never a bare fetch", () => {
    expect(source).toMatch(/apiFetch<unknown>\(endpoint, init, \{ timeoutMs: MUTATION_TIMEOUT_MS \}\)/);
    expect(source.replace(/apiFetch\(/g, "")).not.toMatch(/\bfetch\(/);
  });

  test("builds the request with the shared scan request builder", () => {
    expect(source).toContain("buildQueuedScanRequest(scan)");
  });
});
