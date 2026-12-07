import { describe, expect, it } from "bun:test";

import { ApiError, NETWORK_UNREACHABLE, timeoutError, unreachableError } from "../../../api/errors";
import { refused } from "../fake-phone";
import { classifySend, type SendVerdict } from "./classify-send";

const failed = (error: unknown) => classifySend({ ok: false, error });

describe("what a send answer means for a waiting scan", () => {
  it("counts any 2xx as sent, a replay included", () => {
    expect(classifySend({ ok: true })).toEqual({ kind: "sent" });
  });

  it.each<[string, unknown, SendVerdict]>([
    ["card not found", refused(404), { kind: "not_added", reason: "card_not_found" }],
    ["key conflict", refused(409, "CLIENT_KEY_CONFLICT"), { kind: "not_added", reason: "key_conflict" }],
    ["earning cap reached", refused(409, "EARNING_CAP_REACHED"), { kind: "not_added", reason: "limit_reached" }],
    ["scan too old", refused(422, "SCAN_TOO_OLD"), { kind: "not_added", reason: "too_old" }],
    ["scan time invalid", refused(422, "SCANNED_AT_INVALID"), { kind: "not_added", reason: "time_invalid" }],
    ["offline scanning turned off", refused(422, "OFFLINE_SCANS_OFF"), { kind: "not_added", reason: "offline_off" }],
    ["program switched to points", refused(400, "AMOUNT_REQUIRED"), { kind: "not_added", reason: "program_changed" }],
    ["program switched to stamps", refused(422, "PROGRAM_TYPE_CHANGED"), { kind: "not_added", reason: "program_changed" }],
    ["location required", refused(400, "LOCATION_REQUIRED"), { kind: "not_added", reason: "location_not_allowed" }],
    ["location not permitted", refused(403, "LOCATION_NOT_PERMITTED"), { kind: "not_added", reason: "location_not_allowed" }],
    ["location not found", refused(404, "LOCATION_NOT_FOUND"), { kind: "not_added", reason: "location_not_allowed" }],
    ["a refusal this build has never heard of", refused(400, "SOMETHING_NEW"), { kind: "not_added", reason: "rejected" }],
    ["a body the server will not parse", refused(422), { kind: "not_added", reason: "rejected" }],
  ])("drops %s from the queue as not added", (_label, error, verdict) => {
    expect(failed(error)).toEqual(verdict);
  });

  it.each<[string, unknown, SendVerdict]>([
    ["a server error", refused(500), { kind: "retry_later", note: "server" }],
    ["a gateway error", refused(502), { kind: "retry_later", note: "server" }],
    ["the database being busy", refused(503, "BUSY_RETRY"), { kind: "retry_later", note: "server" }],
    ["a timeout", timeoutError(), { kind: "retry_later", note: "timeout" }],
    ["a refused sign-in", refused(401), { kind: "retry_later", note: "session" }],
    ["a paused member", refused(403, "MEMBER_PAUSED"), { kind: "retry_later", note: "member_paused" }],
    ["a paused subscription", refused(403, "BILLING_REQUIRED"), { kind: "retry_later", note: "billing" }],
    ["a subscription that still needs checkout", refused(402, "CHECKOUT_REQUIRED"), { kind: "retry_later", note: "billing" }],
    ["a removed membership", refused(403), { kind: "retry_later", note: "access" }],
    ["something that is not an API error at all", new TypeError("boom"), { kind: "retry_later", note: "unexpected" }],
  ])("keeps the scan waiting after %s", (_label, error, verdict) => {
    expect(failed(error)).toEqual(verdict);
  });

  it("stops the whole send when nothing leaves the phone", () => {
    expect(failed(unreachableError())).toEqual({ kind: "stop" });
    expect(failed(new ApiError(NETWORK_UNREACHABLE, 0, NETWORK_UNREACHABLE))).toEqual({ kind: "stop" });
  });

  describe("a rate limit", () => {
    it("pauses for the Retry-After the server sent", () => {
      expect(failed(refused(429, undefined, 12_000))).toEqual({ kind: "pause", ms: 12_000 });
    });

    it("pauses for 60 seconds when the server named no time", () => {
      expect(failed(refused(429))).toEqual({ kind: "pause", ms: 60_000 });
    });

    it("never pauses for less than a second", () => {
      expect(failed(refused(429, undefined, 0))).toEqual({ kind: "pause", ms: 1_000 });
    });
  });
});
