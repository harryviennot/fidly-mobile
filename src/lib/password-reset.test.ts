import { describe, expect, test } from "bun:test";
import { SHOWCASE_BASE_URL } from "./onboarding-url";
import { buildPasswordResetUrl, isPlausibleEmail } from "./password-reset";

describe("buildPasswordResetUrl", () => {
  test.each(["en", "fr", "es", "pl"])(
    "sends the reset email's link to the %s reset page on the showcase",
    (locale) => {
      expect(buildPasswordResetUrl(locale)).toBe(
        `${SHOWCASE_BASE_URL}/${locale}/reset-password`,
      );
    },
  );

  test("resolves a regional tag to the base language", () => {
    expect(buildPasswordResetUrl("pl-PL")).toBe(`${SHOWCASE_BASE_URL}/pl/reset-password`);
  });

  test.each([undefined, null, "", "de", "zz-ZZ"])(
    "falls back to English for %p",
    (language) => {
      expect(buildPasswordResetUrl(language)).toBe(`${SHOWCASE_BASE_URL}/en/reset-password`);
    },
  );

  test.each(["en", "fr", "es", "pl", "de", undefined])(
    "lands on the public site, never the dashboard (%p)",
    (language) => {
      // The backend only trusts a redirect on the showcase's own origin, and
      // app.stampeo.app has no reset page for a scanner employee.
      const url = buildPasswordResetUrl(language);
      expect(url.startsWith("https://stampeo.app/")).toBe(true);
      expect(url).not.toContain("app.stampeo.app");
    },
  );
});

describe("isPlausibleEmail", () => {
  test.each(["marie@example.com", "  marie.dupont+shop@mail.example.co.uk  ", "a@b.co"])(
    "accepts %p",
    (value) => {
      expect(isPlausibleEmail(value)).toBe(true);
    },
  );

  test.each(["", "   ", "marie", "marie@", "@example.com", "marie@example", "ma rie@example.com"])(
    "rejects %p before any request is made",
    (value) => {
      expect(isPlausibleEmail(value)).toBe(false);
    },
  );
});
