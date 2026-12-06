/**
 * Guards on how the offline session is wired, checked against the source: the
 * providers have no component tests in this repo, and each of these rules is
 * one deleted line away from signing an employee out, keeping a signed-out
 * employee's data, or freezing the auth client.
 *
 * Every assertion is scoped to the construct it names (one function body, one
 * call), never to the whole file.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dir;
const read = (relative: string) => readFileSync(join(HERE, relative), "utf8");

const offlineSession = read("offline-session.ts");
const authListener = read("auth-listener.ts");
const authContext = read("../../contexts/auth-context.tsx");
const businessContext = read("../../contexts/business-context.tsx");
const locationContext = read("../../contexts/location-context.tsx");
const businessesScreen = read("../../app/(protected)/businesses.tsx");
const largeSecureStore = read("large-secure-store.ts");
const nativeEncryptedStore = read("native-encrypted-store.ts");
const nativeIdentity = read("native-identity.ts");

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

describe("a failed refresh never deletes the stored session", () => {
  test("the controller has no way to remove or sign out the session itself", () => {
    expect(offlineSession).not.toMatch(/removeItem\(/);
    expect(offlineSession).not.toMatch(/\.signOut\(/);
    expect(offlineSession).not.toMatch(/_removeSession/);
  });

  test("only a sign-out event, never an empty initial session, ends the offline session", () => {
    const listener = blockAfter(offlineSession, "function onAuthEvent(");
    expect(listener).toContain('event === "SIGNED_OUT"');
    expect(listener).not.toContain("INITIAL_SESSION");
  });
});

describe("AuthProvider", () => {
  test("runs the offline session on native only", () => {
    expect(blockAfter(authContext, "createSessionController(")).toContain('offline: Platform.OS !== "web"');
  });

  test("shows the remembered employee only while supabase-js holds no user", () => {
    expect(authContext).toContain("const user = authUser ?? offlineUser;");
    expect(authContext).toContain("const isOfflineSession = !authUser && !!offlineUser;");
    expect(blockAfter(authContext, "<AuthContext.Provider")).toContain("isOfflineSession");
  });

  test("signing out forgets the remembered employee before the revoke call", () => {
    const signOut = blockAfter(authContext, "const signOut = useCallback(");
    const forgets = signOut.indexOf("forgetEmployee(");
    expect(forgets).toBeGreaterThan(-1);
    expect(forgets).toBeLessThan(signOut.indexOf("signOutOfThisDevice()"));
  });
});

describe("the remembered shops and locations", () => {
  test("the shop list is loaded through the cache fallback, and its failure is a kind, not a message", () => {
    const refresh = blockAfter(businessContext, "const refreshMemberships = useCallback(async (options?: { silent?: boolean }) => {");
    expect(refresh).toContain("loadMemberships(");
    expect(refresh).not.toMatch(/setError\(\s*err/);
    expect(refresh).not.toMatch(/\.message/);
  });

  test("the locations are loaded through the cache fallback, and their failure is a kind, not a message", () => {
    expect(locationContext).toContain("loadScannableLocations(");
    expect(locationContext).not.toMatch(/setError\(\s*err/);
    expect(locationContext).not.toMatch(/err\.message|error\.message/);
  });

  test("the shop picker never prints the error value", () => {
    expect(businessesScreen).not.toMatch(/\{error\}/);
    expect(blockAfter(businessesScreen, "if (error) {")).toContain('error === "network"');
  });

  test("nothing is remembered on web", () => {
    expect(nativeIdentity).toContain('Platform.OS === "web" ? nothingRemembered');
  });
});

describe("the session key", () => {
  test("the session store and everything else secret share one encrypted store", () => {
    expect(largeSecureStore).toContain('from "./native-encrypted-store"');
    expect(largeSecureStore).not.toContain("createEncryptedStore(");
  });

  test("its keys are written after first unlock", () => {
    expect(blockAfter(nativeEncryptedStore, "createKeychainKeyStore(")).toContain(
      "afterFirstUnlock: SecureStore.AFTER_FIRST_UNLOCK"
    );
  });
});
