/**
 * Guards on how the offline screens, the queue provider, the background task and
 * the sign-out are wired, checked against the source itself (the app has no
 * component test runner, see `components/confirmation/scan-flow-invariants.test.ts`).
 *
 * Every assertion is scoped to the construct it names: one function body, one
 * JSX tag, one ordering. A file-wide `toContain` is satisfied by an import line.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

const ROUTE = read("app/(protected)/stamp/[id].tsx");
const LAYOUT = read("app/_layout.tsx");
const SCAN = read("app/(protected)/scan.tsx");
const LOBBY = read("app/(protected)/lobby.tsx");
const BUSINESSES = read("app/(protected)/businesses.tsx");
const STAMP_FLOW = read("components/confirmation/StampFlow.tsx");
const POINTS_FLOW = read("components/confirmation/PointsFlow.tsx");
const SIGN_OUT = read("hooks/use-sign-out.ts");
const PROVIDER = read("contexts/offline-queue-context.tsx");
const TASK = read("lib/offline/send/background-task.ts");
const REMINDERS = read("lib/offline/reminders/reminders.ts");
const PHONE_QUEUE = read("lib/offline/queue/phone-queue.ts");
const STRIP = read("components/offline/OfflineStatusStrip.tsx");
const SHEET = read("components/offline/PendingScansSheet.tsx");
const OFFLINE_SCREEN = read("components/offline/OfflineScanScreen.tsx");
const SAVED_SCREEN = read("components/offline/OfflineSavedScreen.tsx");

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

/** The opening JSX tag containing `marker`, skipping the `>` of an arrow function. */
function openingTagAround(source: string, marker: string): string {
  const at = source.indexOf(marker);
  if (at === -1) throw new Error(`"${marker}" is not in the source any more`);
  const start = source.lastIndexOf("<", at);
  for (let i = at; i < source.length; i += 1) {
    if (source[i] === ">" && source[i - 1] !== "=") return source.slice(start, i + 1);
  }
  throw new Error(`unterminated tag around "${marker}"`);
}

/** The line a marker starts on. */
function lineAt(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`"${marker}" is not in the source any more`);
  const end = source.indexOf("\n", start);
  return source.slice(start, end === -1 ? undefined : end);
}

const indexOf = (source: string, marker: string) => {
  const at = source.indexOf(marker);
  if (at === -1) throw new Error(`"${marker}" is not in the source any more`);
  return at;
};

describe("the scan route shows the offline screen before its error screen", () => {
  test("the offline check comes first, and the customer load is skipped while offline", () => {
    expect(indexOf(ROUTE, "<OfflineScanScreen")).toBeLessThan(indexOf(ROUTE, "if (error && !customer)"));
    expect(indexOf(ROUTE, "<OfflineScanScreen")).toBeLessThan(indexOf(ROUTE, "<StatusScreen"));
    expect(ROUTE).toContain("opensOfflineScreen(");

    const load = blockAfter(ROUTE, "const loadCustomer = useCallback(");
    // Offline: no request at all, so the screen does not wait on a timeout.
    expect(load.indexOf("isOnline")).toBeGreaterThan(-1);
    expect(load.indexOf("isOnline")).toBeLessThan(load.indexOf("getCustomer("));
  });

  test("an unreachable or timed-out load opens it too", () => {
    const load = blockAfter(ROUTE, "const loadCustomer = useCallback(");
    const caught = load.slice(load.indexOf("catch (err)"));
    expect(caught).toContain("setLoadError(err)");
  });

  test("the route tells the queue a scan screen is open while it is mounted", () => {
    expect(ROUTE).toMatch(/useScanScreenOpen\(\)/);
    expect(PROVIDER).toContain("scanScreenOpened");
  });
});

describe("a failed scan request is saved with the key it was sent under", () => {
  test.each([
    ["StampFlow.tsx", STAMP_FLOW, "async function handleAddFailure("],
    ["PointsFlow.tsx", POINTS_FLOW, "async function handleAddFailure("],
  ])("%s asks the offline hook, with the ledger key", (_file, source, marker) => {
    const body = blockAfter(source, marker);
    expect(body).toContain("offline.onFailure(");
    // The key comes out of the ledger the request claimed it from, never a fresh mint.
    expect(body).toContain("clientKeys.current[fingerprint]");
    expect(body).not.toContain("mintClientKey");
  });

  test.each([
    ["StampFlow.tsx", STAMP_FLOW],
    ["PointsFlow.tsx", POINTS_FLOW],
  ])("%s draws the saved screen before any other state", (_file, source) => {
    expect(source).toContain("offline.saved");
    expect(indexOf(source, "offline.saved")).toBeGreaterThan(indexOf(source, "const styles = useMemo("));
    expect(indexOf(source, "return offline.savedScreen")).toBeLessThan(indexOf(source, "if (isPausedError)"));
  });

  test.each([
    ["StampFlow.tsx", STAMP_FLOW],
    ["PointsFlow.tsx", POINTS_FLOW],
  ])("%s offers Save for later only through the hook", (_file, source) => {
    expect(source).toContain("offline.offer");
    expect(source).toContain("<SaveForLaterButton");
  });
});

describe("a reward is never redeemed offline", () => {
  test.each([
    ["StampFlow.tsx", STAMP_FLOW, ["async function handleRedeemReward(", "async function handleRedeemFailure("]],
    [
      "PointsFlow.tsx",
      POINTS_FLOW,
      ["async function handleRedeem(", "async function handleRedeemHeld(", "async function handleRedeemFailure("],
    ],
  ])("%s: no redeem path reaches the queue", (_file, source, markers) => {
    for (const marker of markers) {
      const body = blockAfter(source, marker);
      expect(body).not.toContain("offline.");
      expect(body).not.toContain("useOfflineQueue");
    }
  });

  test.each([
    ["StampFlow.tsx", STAMP_FLOW],
    ["PointsFlow.tsx", POINTS_FLOW],
  ])("%s takes its reward lock and its waiting-scan warning from the scan guards", (_file, source) => {
    expect(source).toContain("useScanGuards(");
    expect(source).toContain("guards.rewardsLocked");
    expect(source).toContain("{guards.rewardsNote}");
    expect(source).toContain("{guards.waitingWarning}");
  });

  test("the offline components know nothing about rewards or redemption", () => {
    const dir = join(SRC, "components/offline");
    const files = readdirSync(dir).filter((f) => f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source).not.toMatch(/redeemReward|RewardsMenu|HeldRewardsList/);
    }
  });

  test("the queued request builder has no redeem body", () => {
    const builder = readFileSync(join(SRC, "lib/offline/send/scan-request.ts"), "utf8");
    expect(builder).not.toMatch(/redeem/i);
  });
});

describe("the queue provider", () => {
  test("sits inside the auth and business providers", () => {
    const tree = LAYOUT.slice(LAYOUT.indexOf("<SafeAreaProvider>"));
    expect(tree.indexOf("<AuthProvider>")).toBeLessThan(tree.indexOf("<OfflineQueueProvider>"));
    expect(tree.indexOf("<BusinessProvider>")).toBeLessThan(tree.indexOf("<OfflineQueueProvider>"));
    expect(tree.indexOf("<OfflineQueueProvider>")).toBeLessThan(tree.indexOf("<RootNavigator"));
  });

  test("is inert on the web build", () => {
    expect(PROVIDER).toMatch(/Platform\.OS === "web"/);
  });

  test("holds sending until the phone is online and a real session exists", () => {
    const canSend = lineAt(PROVIDER, "canSend:");
    expect(canSend).toContain("getIsOnline()");
    expect(canSend).toContain("ensureLiveSession()");
  });

  test("keeps the queue key where a background run on a locked phone can read it", () => {
    // The shared store keeps its keys in the after-first-unlock keychain service;
    // a second store over plain SecureStore would land them in the default class.
    expect(PHONE_QUEUE).toContain('from "../../auth/native-encrypted-store"');
    expect(PHONE_QUEUE).toContain("storage: nativeEncryptedStore");
    expect(PHONE_QUEUE).not.toMatch(/createEncryptedStore|expo-secure-store/);
  });
});

describe("the background task", () => {
  test("is defined at module scope, not inside a component or function", () => {
    expect(TASK).toMatch(/^TaskManager\.defineTask\(/m);
  });

  test("_layout imports it before any provider is evaluated", () => {
    expect(LAYOUT).toContain('import "@/lib/offline/send/background-task";');
    expect(indexOf(LAYOUT, 'import "@/lib/offline/send/background-task";')).toBeLessThan(
      indexOf(LAYOUT, 'import { AuthProvider'),
    );
  });

  test("reads who is signed in, and waits for a live session, only through the app's shared session flight", () => {
    expect(TASK).toContain("ensureLiveSession()");
    expect(TASK).not.toContain("supabase.auth.getSession");
  });
});

describe("reminders", () => {
  test("are local only: no push token is ever requested", () => {
    expect(REMINDERS).not.toMatch(/getExpoPushTokenAsync|getDevicePushTokenAsync/);
  });

  test("the system question is asked in one place, and only from a tap on the saved screen", () => {
    expect(REMINDERS.match(/requestPermissionsAsync/g)?.length).toBe(1);
    const askedIn = blockAfter(REMINDERS, "export async function requestReminderPermission(");
    expect(askedIn).toContain("requestPermissionsAsync");
    // Nothing that runs by itself (launch, a save, the provider) may ask.
    for (const source of [LAYOUT, PROVIDER, TASK, SIGN_OUT]) {
      expect(source).not.toContain("requestReminderPermission");
      expect(source).not.toContain("requestPermissionsAsync");
    }
    const tap = blockAfter(SAVED_SCREEN, "function turnOnReminders(");
    expect(tap).toContain("requestReminderPermission()");
  });

  test("saving a scan does not ask: the saved screen offers, and the offer follows the permission state", () => {
    expect(PROVIDER).not.toMatch(/Permission|requestPermissions/);
    expect(SAVED_SCREEN).toContain("shouldOfferReminders(");
    expect(SAVED_SCREEN).toContain("getReminderPermission()");
  });

  test("the offer is a quiet text action; the scan-next block stays the only primary one", () => {
    expect(openingTagAround(SAVED_SCREEN, "onPress={turnOnReminders}")).toContain('variant="quiet"');
    expect(SAVED_SCREEN.match(/variant="primary"/g)?.length).toBe(1);
  });

  test("scheduling replaces what is there under fixed identifiers", () => {
    const apply = blockAfter(REMINDERS, "export async function applyReminderPlan(");
    expect(apply.indexOf("cancelScheduledNotificationAsync")).toBeLessThan(apply.indexOf("scheduleNotificationAsync"));
    expect(apply).toContain("identifier: reminder.id");
  });

  test("the Android channel has a plain name and tapping a reminder opens the lobby", () => {
    expect(REMINDERS).toContain("setNotificationChannelAsync(");
    expect(PROVIDER).toContain('"/lobby"');
  });
});

describe("signing out", () => {
  test("the one sign-out hook decides what to ask and clear, and deletes the queue before signing out", () => {
    expect(SIGN_OUT).toContain("signOutSteps(");
    const proceed = blockAfter(SIGN_OUT, "const proceed = () => {");
    expect(proceed.indexOf("clearForSignOut()")).toBeGreaterThan(-1);
    expect(proceed.indexOf("clearForSignOut()")).toBeLessThan(proceed.indexOf("signOutNow()"));
    // On every sign-out, whatever the counts say: an unreadable queue counts as empty.
    expect(proceed).not.toMatch(/\bif\b/);
    // Both questions end in the same step.
    expect(SIGN_OUT.match(/onPress: proceed/g)?.length).toBe(2);
  });

  test("the lobby and the shop picker ask through the hook, not with a question of their own", () => {
    for (const screen of [LOBBY, BUSINESSES]) {
      expect(screen).toContain("useSignOut({ confirm: true })");
      expect(screen).not.toContain("signOutConfirmTitle");
    }
  });
});

describe("the status strip", () => {
  test("sits under the business banner on the camera screen and on the lobby", () => {
    expect(indexOf(SCAN, "<OfflineStatusStrip")).toBeGreaterThan(indexOf(SCAN, "{/* Business Banner */}"));
    expect(indexOf(SCAN, "<OfflineStatusStrip")).toBeLessThan(indexOf(SCAN, "<CameraView"));
    expect(indexOf(LOBBY, "<OfflineStatusStrip")).toBeGreaterThan(indexOf(LOBBY, "{/* Business Banner */}"));
    expect(indexOf(LOBBY, "<OfflineStatusStrip")).toBeLessThan(indexOf(LOBBY, "{/* Main Content */}"));
  });
});

describe("the status strip only opens what it can list", () => {
  test("the row is disabled and shows no caret when there is nothing to list", () => {
    expect(STRIP).toContain("stripCanOpen(");
    expect(openingTagAround(STRIP, "onPress={() => setSheetOpen(true)}")).toContain("disabled={!canOpen}");
    expect(STRIP).toContain("{canOpen && <CaretRightIcon");
  });

  test("the sheet closes whenever its list is empty, not only when the count changes", () => {
    const closing = blockAfter(STRIP, "useEffect(() => {\n    if (nothingToList");
    expect(closing).toContain("setSheetOpen(false)");
    expect(STRIP).toMatch(/\[nothingToList, sheetOpen\]/);
    expect(STRIP).toContain("visible={sheetOpen && !nothingToList}");
  });
});

describe("the offline scan screen's way out", () => {
  test("the X is disabled and dimmed while a save runs", () => {
    const tag = openingTagAround(OFFLINE_SCREEN, "styles.close");
    expect(tag).toContain("disabled={saving}");
    expect(tag).toContain("lockedDim");
  });

  test("the swipe-back and the Android back button are shut too, through the scan lock", () => {
    expect(OFFLINE_SCREEN).toContain("setLocked(saving)");
    const branch = blockAfter(ROUTE, "if (showOfflineScreen && !customer && currentBusiness)");
    expect(branch).toContain("{lockNavigation}");
  });
});

describe("the pending scans sheet", () => {
  test("names the scan a Remove button belongs to", () => {
    expect(SHEET).toContain('accessibilityLabel={t("sheet.removeLabel"');
  });

  test("shows a ticket amount through the app's money formatting", () => {
    expect(SHEET).toContain("formatMoneyForDevice(");
    expect(SHEET).not.toContain("toLocaleString(i18n.language, { maximumFractionDigits");
  });
});
