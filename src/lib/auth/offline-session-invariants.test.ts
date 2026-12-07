/**
 * Guards on how the session is wired, checked against the source: the
 * providers and screens have no component tests in this repo, and each of these
 * rules is one deleted line away from freezing the auth client, spending a
 * refresh token twice, or leaving a signed-out employee's reminders running.
 *
 * Behaviour that a test can drive is tested in `offline-session.test.ts`,
 * `reconnect-refresh.test.ts` and `keychain-key-store.test.ts`; only wiring
 * those cannot reach is pinned here, and every assertion is scoped to the
 * construct it names.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const HERE = import.meta.dir;
const SRC = join(HERE, "../..");
const read = (relative: string) => readFileSync(join(HERE, relative), "utf8");

const offlineSession = read("offline-session.ts");
const authListener = read("auth-listener.ts");
const authContext = read("../../contexts/auth-context.tsx");
const businessesScreen = read("../../app/(protected)/businesses.tsx");
const largeSecureStore = read("large-secure-store.ts");

/**
 * The `{ ... }` block that follows a marker (or that the marker ends with),
 * brace-matched. Throws when the marker is gone.
 */
function blockAfter(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  const open = marker.endsWith("{") ? start + marker.length - 1 : source.indexOf("{", start + marker.length);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unbalanced block after "${marker}"`);
}

/** Source with its comments removed, so a sentence about a call is not taken for the call. */
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

/** Every non-test source file under `src`, as paths relative to it. */
function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(SRC, path)] : [];
  });
}

describe("auth listeners stay synchronous", () => {
  test.each([
    ["auth-listener.ts", authListener],
    ["offline-session.ts", offlineSession],
    ["auth-context.tsx", authContext],
  ])("%s registers no async listener", (_file, source) => {
    expect(source).not.toMatch(/onAuthStateChange\(\s*async/);
  });

  test("the session controller's listener neither is async nor awaits", () => {
    expect(offlineSession).toMatch(/\bfunction onAuthEvent\(/);
    expect(offlineSession).not.toMatch(/async function onAuthEvent/);
    expect(blockAfter(offlineSession, "function onAuthEvent(")).not.toContain("await");
    expect(blockAfter(offlineSession, "start() {")).toContain("onAuthStateChange(onAuthEvent)");
  });

  test("the shared listener mirrors events without awaiting", () => {
    expect(blockAfter(authListener, "client.auth.onAuthStateChange(")).not.toContain("await");
  });
});

describe("the session is refreshed in one place", () => {
  test("nothing but the shared refresh calls refreshSession", () => {
    const callers = sourceFiles().filter((file) =>
      /\.auth\.refreshSession\(/.test(withoutComments(readFileSync(join(SRC, file), "utf8")))
    );

    expect(callers).toEqual(["lib/auth/session-refresh.ts"]);
  });

  test("the API client and the session controller both use it", () => {
    expect(blockAfter(read("../../api/client.ts"), "const deps: FetchCoreDeps = {")).toContain(
      "sessionRefresher.refresh(rejectedToken)"
    );
    expect(blockAfter(authContext, "createSessionController(")).toContain("sessionRefresher.refresh()");
  });
});

describe("AuthProvider", () => {
  test("runs the offline session on native only", () => {
    expect(blockAfter(authContext, "createSessionController(")).toContain('offlineCapable: Platform.OS !== "web"');
  });

  test("signing out forgets the remembered employee before the revoke call", () => {
    const signOut = blockAfter(authContext, "const signOut = useCallback(");
    const forgets = signOut.indexOf("forgetEmployee(");
    expect(forgets).toBeGreaterThan(-1);
    expect(forgets).toBeLessThan(signOut.indexOf("signOutOfThisDevice()"));
  });

  test("a sign-out the server forces stops the reminders and the background task, and leaves the queue alone", () => {
    const onSignedOut = blockAfter(authContext, "onSignedOut: () => {");

    expect(onSignedOut).toContain("cancelReminders()");
    expect(onSignedOut).toContain("syncBackgroundTask(false)");
    expect(onSignedOut).not.toMatch(/clear|remove|delete/i);
  });
});

describe("what the screens and storage are wired to", () => {
  test("the shop picker never prints the error value", () => {
    expect(businessesScreen).not.toMatch(/\{error\}/);
    expect(blockAfter(businessesScreen, "if (error) {")).toContain('error === "network"');
  });

  test("the session store shares the one encrypted store with everything else secret", () => {
    expect(largeSecureStore).toContain('from "./native-encrypted-store"');
    expect(largeSecureStore).not.toContain("createEncryptedStore(");
  });
});
