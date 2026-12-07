/**
 * Guards on how the offline modules are wired, in the style of
 * `api/transport-invariants.test.ts`.
 *
 * The queue, classifier, send loop and schedules must stay loadable under
 * `bun test`, which cannot parse react-native. The few modules that touch the
 * API client or a native module are listed in `NATIVE_FILES`; their logic lives
 * in a pure module next to them, and the wiring is pinned by source (this file
 * for the sender, `components/offline/offline-wiring-invariants.test.ts` for the rest).
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const DIR = import.meta.dir;
const read = (file: string) => readFileSync(join(DIR, file), "utf8");

/** The modules allowed to import the API client or a native module. */
const NATIVE_FILES = [
  "send/send-request.ts",
  "queue/phone-queue.ts",
  "reminders/reminders.ts",
  "send/background-task.ts",
];

/** Every `.ts` file under `dir`, as a path relative to the offline folder. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : [relative(DIR, join(dir, entry.name))],
  );
}

const LOGIC_FILES = sourceFiles(DIR).filter(
  (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !NATIVE_FILES.includes(file),
);

describe("the offline logic modules", () => {
  test("there are logic modules to guard", () => {
    expect(LOGIC_FILES).toContain("send/drain.ts");
    expect(LOGIC_FILES).toContain("queue/queue-store.ts");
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
  const source = read("send/send-request.ts");

  test("goes through the API client on the mutation budget, never a bare fetch", () => {
    expect(source).toMatch(/apiFetch<unknown>\(endpoint, init, \{ timeoutMs: MUTATION_TIMEOUT_MS \}\)/);
    expect(source.replace(/apiFetch\(/g, "")).not.toMatch(/\bfetch\(/);
  });

  test("builds the request with the shared scan request builder", () => {
    expect(source).toContain("buildQueuedScanRequest(scan)");
  });
});
