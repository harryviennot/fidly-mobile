/**
 * The "stamping is paused" state for a business whose free trial ended without
 * a card, and the per-scan wording for every other billing refusal.
 *
 * The decision is pure and lives in `billing-paused.ts`. The screens that act
 * on it are components this app has no runner for, so the rules about WHERE
 * the blocked screen appears (lobby, before the camera, the stamp route) and
 * that it never offers a way to pay are pinned by reading the source, the way
 * `navigation-invariants.test.ts` does.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  billingPausedAudience,
  billingRequiredErrorKey,
  shouldShowBillingPaused,
} from "./billing-paused";

const SRC = join(import.meta.dir, "..");
const LOCALES = ["en", "fr", "es", "pl"] as const;

function read(path: string): string {
  return readFileSync(join(SRC, path), "utf8");
}

function catalog(locale: string, namespace: string): Record<string, any> {
  return JSON.parse(read(`locales/${locale}/${namespace}.json`));
}

describe("shouldShowBillingPaused", () => {
  test.each([
    ["a trial that ended without a card", { billing_status: "suspended", trial_expired: true }, true],
    ["an ended trial still flagged trial", { billing_status: "trial", trial_expired: true }, true],
    // A payer who missed a payment keeps today's per-scan error, no new screen.
    ["a payer whose payment failed", { billing_status: "grace", trial_expired: false }, false],
    ["a suspended payer", { billing_status: "suspended", trial_expired: false }, false],
    ["a trial still running", { billing_status: "trial", trial_expired: false }, false],
    // Older backends do not send the flag at all.
    ["a backend that predates the flag", { billing_status: "suspended" }, false],
    ["a business with no billing fields", {}, false],
    ["no business selected", null, false],
    ["a business not loaded yet", undefined, false],
  ])("%s", (_name, business, expected) => {
    expect(shouldShowBillingPaused(business as never)).toBe(expected);
  });
});

describe("what the blocked screen says, by role", () => {
  test.each([
    ["owner", "manager"],
    ["admin", "manager"],
    ["scanner", "scanner"],
    // No membership resolved yet: never tell someone to go and pay.
    [undefined, "scanner"],
    [null, "scanner"],
  ])("%p reads the %s copy", (role, audience) => {
    expect(billingPausedAudience(role as never) as string).toBe(audience);
  });

  test.each(["manager", "scanner"] as const)("the %s copy exists in every language", (audience) => {
    for (const locale of LOCALES) {
      const copy = catalog(locale, "billing").paused[audience];
      expect(typeof copy.title).toBe("string");
      expect(copy.title.length).toBeGreaterThan(0);
      expect(typeof copy.body).toBe("string");
      expect(copy.body.length).toBeGreaterThan(0);
    }
  });

  test("the scanner copy names the business", () => {
    for (const locale of LOCALES) {
      expect(catalog(locale, "billing").paused.scanner.body).toContain("{{business}}");
    }
  });

  test("nothing on the blocked screen is a link or a way to pay", () => {
    // App Store rules on outside purchases: the owner is told where to go, in
    // words, and is never handed the address.
    for (const locale of LOCALES) {
      const text = JSON.stringify(catalog(locale, "billing"));
      expect(text).not.toMatch(/https?:|www\.|stampeo\.app/i);
    }
  });
});

describe("the per-scan BILLING_REQUIRED error", () => {
  test.each([
    ["owner", "errors.billingRequiredManager"],
    ["admin", "errors.billingRequiredManager"],
    ["scanner", "errors.billingRequired"],
    [undefined, "errors.billingRequired"],
  ])("%p gets %s", (role, key) => {
    expect(billingRequiredErrorKey(role as never)).toBe(key);
  });

  test("every language has both wordings, and they differ", () => {
    for (const locale of LOCALES) {
      const errors = catalog(locale, "stamp").errors;
      expect(errors.billingRequired).toBeTruthy();
      expect(errors.billingRequiredManager).toBeTruthy();
      expect(errors.billingRequiredManager).not.toBe(errors.billingRequired);
    }
  });

  test("the owner is never told that the owner has to act", () => {
    expect(catalog("en", "stamp").errors.billingRequiredManager).not.toMatch(/owner/i);
  });
});

describe("where the blocked screen shows", () => {
  const lobby = read("app/(protected)/lobby.tsx");
  const scan = read("app/(protected)/scan.tsx");
  const stamp = read("app/(protected)/stamp/[id].tsx");

  test.each([
    ["the lobby", lobby],
    ["the camera route", scan],
    ["the stamp route", stamp],
  ])("%s renders it from the shared decision", (_name, source) => {
    expect(source).toContain("shouldShowBillingPaused(currentBusiness)");
    expect(source).toContain("<BillingPausedScreen");
  });

  test("the camera route decides before it asks for camera permission", () => {
    const decision = scan.indexOf("shouldShowBillingPaused(currentBusiness)");
    const permissionGate = scan.indexOf("if (!permission)");
    expect(decision).toBeGreaterThan(-1);
    expect(permissionGate).toBeGreaterThan(decision);
  });

  test("the screen offers no link out", () => {
    const screen = read("components/billing/BillingPausedScreen.tsx");
    expect(screen).not.toMatch(/Linking|openURL|WebBrowser|expo-router\/link|https?:/);
  });

  test.each([
    ["StampFlow.tsx"],
    ["PointsFlow.tsx"],
  ])("%s re-reads the business when a scan answers BILLING_REQUIRED", (file) => {
    const source = read(`components/confirmation/${file}`);
    expect(source).toContain("noteBillingRequired()");
  });
});
