import { describe, expect, test } from "bun:test";
import { SHOWCASE_BASE_URL } from "@/lib/onboarding-url";
import {
  buildPasswordResetUrl,
  isPlausibleEmail,
  resetRequestOutcome,
  type ResetRequestOutcome,
} from "./password-reset";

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

describe("resetRequestOutcome", () => {
  const perAddressMessage = "For security purposes, you can only request this after 52 seconds.";

  const cases: [string, Parameters<typeof resetRequestOutcome>[0], ResetRequestOutcome][] = [
    ["no error", null, "sent"],
    // A link went to this address under a minute ago. Saying "too many
    // attempts" here would make a second tap a check for whether it has an account.
    [
      "the per-address limit, by code",
      { code: "over_email_send_rate_limit", message: perAddressMessage },
      "sent",
    ],
    ["the per-address limit, by code alone", { code: "over_email_send_rate_limit" }, "sent"],
    ["the per-address limit, by its message alone", { message: perAddressMessage }, "sent"],
    [
      "a request limit on the connection",
      { code: "over_request_rate_limit", message: "Request rate limit reached" },
      "tooManyRequests",
    ],
    [
      "the project-wide email cap, which sent nothing",
      { code: "over_email_send_rate_limit", message: "email rate limit exceeded" },
      "tooManyRequests",
    ],
    ["a network failure", { message: "Network request failed" }, "networkError"],
    ["anything unrecognised", { message: "kaboom" }, "generic"],
  ];

  test.each(cases)("%s", (_name, error, outcome) => {
    expect(resetRequestOutcome(error)).toBe(outcome);
  });
});
