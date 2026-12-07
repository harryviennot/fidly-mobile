/**
 * Guards that every place which offers offline saving reads the setting through
 * the one rule (`offlineAllowed`, via `useOfflineAllowed`), checked against the
 * source because the app has no component test runner (the rule and the
 * decisions it feeds are tested as behaviour in `lib/offline/`).
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

const ROUTE = read("app/(protected)/stamp/[id].tsx");
const SAVE_HOOK = read("components/offline/useOfflineSave.tsx");
const STRIP = read("components/offline/OfflineStatusStrip.tsx");
const BUSINESS = read("contexts/business-context.tsx");
const ALLOWED_HOOK = read("hooks/useOfflineAllowed.ts");
const SENDING = [
  "lib/offline/send/drain.ts",
  "lib/offline/send/background-run.ts",
  "lib/offline/send/send-request.ts",
  "lib/offline/queue/queue-controller.ts",
  "lib/offline/queue/triggers.ts",
  "contexts/offline-queue-context.tsx",
];

/** The `{ ... }` block that follows a marker, brace-matched. Throws when the marker is gone. */
function blockAfter(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unterminated block after "${marker}"`);
}

/** The text from one marker up to the next. */
function between(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  if (start === -1 || end === -1) throw new Error(`"${from}" or "${to}" is not in the source any more`);
  return source.slice(start, end);
}

/** The statement a marker starts, up to its semicolon. */
function statementAt(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  return source.slice(start, source.indexOf(";", start) + 1);
}

describe("both switches, the shop's and the employee's, are read in one place", () => {
  test("the rule gets the current shop and the current membership", () => {
    expect(ALLOWED_HOOK).toContain("offlineAllowed(currentBusiness, currentMembership)");
  });

  test.each([
    ["the scan route", ROUTE],
    ["saving for later", SAVE_HOOK],
    ["the status strip", STRIP],
  ])("%s asks through it and never reads either switch itself", (_where, source) => {
    expect(source).toContain("useOfflineAllowed()");
    expect(source).not.toMatch(/offlineAllowed\(|offline_scans_enabled/);
  });
});

describe("the scan route reads the setting", () => {
  test("the offline screen opens only when offline scanning is allowed", () => {
    expect(ROUTE).toContain("const offlineOn = useOfflineAllowed();");
    const decision = statementAt(ROUTE, "const goesOffline =");
    expect(decision).toContain("opensOfflineScreen(");
    expect(decision).toContain("offlineAllowed:");
  });

  test("the customer load is not skipped for an offline phone when offline scanning is off for the employee", () => {
    const load = blockAfter(ROUTE, "const loadCustomer = useCallback(");
    const skip = load.slice(0, load.indexOf("getCustomer("));
    expect(skip).toMatch(/offlineQueue\.enabled && offlineOn && !isOnline/);
  });

  test("a load that fails says why nothing is saved, through the one error-key rule", () => {
    const load = blockAfter(ROUTE, "const loadCustomer = useCallback(");
    const caught = load.slice(load.indexOf("catch (err)"));
    expect(caught).toContain("scanLoadErrorKey(err");
    expect(caught).toContain("offlineOff: offlineQueue.enabled && !offlineOn");
  });
});

describe("saving for later reads the setting", () => {
  test("a failed request is saved or offered only when offline scanning is allowed", () => {
    expect(SAVE_HOOK).toContain("const allowed = useOfflineAllowed();");
    const failure = blockAfter(SAVE_HOOK, "const onFailure = useCallback(");
    expect(failure).toContain("offlineSaveDecision({");
    expect(failure.slice(failure.indexOf("offlineSaveDecision({"), failure.indexOf("});"))).toContain(
      "offlineAllowed: allowed",
    );
  });

  test("an offer made before the setting changed is not shown or saved", () => {
    expect(SAVE_HOOK).toMatch(/offer: pending !== null && allowed/);
    const saveOffered = blockAfter(SAVE_HOOK, "const saveOffered = useCallback(");
    expect(saveOffered).toContain("!allowed");
  });
});

describe("the status strip reads the setting", () => {
  test("it only promises that scans save when saving is allowed", () => {
    expect(STRIP).toContain("const canSave = useOfflineAllowed();");
    const input = blockAfter(STRIP, "stripState({");
    expect(input).toMatch(/\bcanSave\b/);
  });
});

describe("scans already saved on the phone", () => {
  test.each(SENDING)("%s sends them whatever the setting says", (file) => {
    expect(read(file)).not.toMatch(/[oO]fflineAllowed|offline_scans_enabled/);
  });
});

describe("remembering every shop's locations", () => {
  test("happens only after a load that reached the server, and never fails the load", () => {
    const refresh = between(BUSINESS, "const refreshMemberships = useCallback(", "// Fetch memberships when user changes");
    expect(refresh).toContain("prefetchScannableLocations(");
    const guard = refresh.slice(0, refresh.indexOf("prefetchScannableLocations("));
    expect(guard.slice(guard.lastIndexOf("if ("))).toContain('result.source === "network"');
    // Fire and forget: awaiting it would hold the shop list behind a slow shop.
    expect(refresh).toMatch(/void prefetchScannableLocations\(/);
  });

  test("leaves out the shop the location screen loads itself, and drops the answers of an employee who left", () => {
    const refresh = between(BUSINESS, "const refreshMemberships = useCallback(", "// Fetch memberships when user changes");
    const call = refresh.slice(refresh.indexOf("prefetchScannableLocations("));
    expect(call.slice(0, call.indexOf("});"))).toContain("except:");
    expect(call.slice(0, call.indexOf("});"))).toContain("canRecord: () => latest.current.userId === userId");
  });
});
