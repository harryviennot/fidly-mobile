import { describe, expect, it } from "bun:test";
import { ApiError, parseRetryAfter, toApiError } from "./errors";

describe("toApiError", () => {
  it("keeps a plain-string detail as the message", () => {
    const err = toApiError({ detail: "Business not found" }, 404, "fallback");
    expect(err.message).toBe("Business not found");
    expect(err.status).toBe(404);
    expect(err.code).toBeUndefined();
  });

  it("reads the message and code out of a structured detail", () => {
    // This is the shape that used to render as "[object Object]".
    const err = toApiError(
      {
        detail: {
          code: "CHECKOUT_REQUIRED",
          message: "Finish setting up your subscription to use this feature.",
          checkout_required: true,
          reason: "usage_cap",
        },
      },
      402,
      "fallback",
    );
    expect(err.message).toBe(
      "Finish setting up your subscription to use this feature.",
    );
    expect(err.code).toBe("CHECKOUT_REQUIRED");
    expect(err.status).toBe(402);
    expect(err.detail?.reason).toBe("usage_cap");
  });

  it("never stringifies an object into the message", () => {
    const err = toApiError({ detail: { code: "BILLING_REQUIRED" } }, 403, "fallback");
    expect(err.message).not.toContain("[object Object]");
    expect(err.message).toBe("BILLING_REQUIRED");
  });

  it("falls back when the body has no detail", () => {
    expect(toApiError({}, 500, "API error: 500").message).toBe("API error: 500");
    expect(toApiError(null, 500, "API error: 500").message).toBe("API error: 500");
    expect(toApiError(undefined, 500, "API error: 500").message).toBe("API error: 500");
  });

  it("falls back on an empty-string detail", () => {
    expect(toApiError({ detail: "" }, 500, "API error: 500").message).toBe(
      "API error: 500",
    );
  });

  it("ignores a non-string code", () => {
    const err = toApiError({ detail: { code: 42, message: "boom" } }, 400, "fallback");
    expect(err.code).toBeUndefined();
    expect(err.message).toBe("boom");
  });

  it("is an Error, so existing catch blocks keep working", () => {
    const err = toApiError({ detail: { code: "X" } }, 400, "fallback");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ApiError);
  });
});

describe("Retry-After", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");

  it.each([
    ["seconds", "30", 30_000],
    ["zero seconds", "0", 0],
    ["an HTTP date", "Thu, 10 Dec 2026 12:01:30 GMT", 90_000],
    ["an HTTP date already past", "Thu, 10 Dec 2026 11:00:00 GMT", 0],
  ])("reads %s", (_label, header, expected) => {
    expect(parseRetryAfter(header, now)).toBe(expected);
  });

  it.each([["nothing", null], ["undefined", undefined], ["an empty string", ""], ["words", "soon"], ["a negative number", "-5"]])(
    "reads %s as no answer",
    (_label, header) => {
      expect(parseRetryAfter(header, now)).toBeUndefined();
    },
  );

  it("is carried on the error a refused request raises", () => {
    const err = toApiError({ detail: "Too many requests" }, 429, "fallback", "12");
    expect(err.retryAfterMs).toBe(12_000);
  });

  it("leaves other errors without one", () => {
    expect(toApiError({ detail: "x" }, 500, "fallback").retryAfterMs).toBeUndefined();
    expect(new ApiError("x", 500).retryAfterMs).toBeUndefined();
  });
});
