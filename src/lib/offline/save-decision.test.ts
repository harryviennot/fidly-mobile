import { describe, expect, it } from "bun:test";

import { NOW, isoAt } from "./fake-phone";
import {
  newScanFromAttempt,
  offlineSaveDecision,
  opensOfflineScreen,
  rewardsGate,
  scanLoadErrorKey,
} from "./save-decision";
import { ApiError, timeoutError, unreachableError } from "../../api/errors";

describe("rewards while the connection drops under an open scan screen", () => {
  it("are available online", () => {
    expect(rewardsGate({ online: true })).toEqual({ canRedeem: true, showNote: false });
  });

  it("cannot be redeemed offline, and the screen says why", () => {
    // The phone cannot know what the customer holds, so no redeem control may be live.
    expect(rewardsGate({ online: false })).toEqual({ canRedeem: false, showNote: true });
  });
});

describe("when a scanned card opens the offline screen instead of an error", () => {
  it.each([
    ["the phone is offline, before any request", { online: false, loadError: null }, true],
    ["the customer load never reached the server", { online: true, loadError: unreachableError() }, true],
    ["the customer load timed out", { online: true, loadError: timeoutError() }, true],
    // A captive portal says online and then fails on the request itself.
    ["the phone says online but the load is unreachable", { online: true, loadError: unreachableError() }, true],
    ["the server said the card is unknown", { online: true, loadError: new ApiError("x", 404) }, false],
    ["the server refused access", { online: true, loadError: new ApiError("x", 403, "ACCESS_DENIED") }, false],
    ["the server failed", { online: true, loadError: new ApiError("x", 500) }, false],
    ["nothing went wrong", { online: true, loadError: null }, false],
  ] as const)("%s: %p", (_name, input, expected) => {
    expect(opensOfflineScreen(input)).toBe(expected);
  });
});

describe("which failed scan requests are saved on the phone", () => {
  it.each([
    ["stamp", "offline", undefined, false, "save"],
    ["points", "offline", undefined, false, "save"],
    // Sent, no answer, and the follow-up read failed too: the employee decides.
    ["stamp", "timeout", "unknown", false, "offer"],
    ["points", "timeout", "unknown", false, "offer"],
    // We looked and nothing landed, or it did land: the existing screens handle those.
    ["stamp", "timeout", "unchanged", false, "never"],
    ["stamp", "timeout", "credited", false, "never"],
    // The server answered: saving would only repeat a refusal.
    ["stamp", "gate", undefined, false, "never"],
    ["points", "conflict", undefined, false, "never"],
    ["stamp", "server", undefined, false, "never"],
    // Nobody can waive a cap offline, so a scan that needed the waiver is not saved.
    ["stamp", "offline", undefined, true, "never"],
    ["points", "timeout", "unknown", true, "never"],
    // A reward is never handed over offline, whatever went wrong.
    ["redeem", "offline", undefined, false, "never"],
    ["redeem", "timeout", "unknown", false, "never"],
  ] as const)("%s that failed as %s (check: %s, cap waived: %s) is: %s", (action, failure, verdict, capOverride, expected) => {
    expect(offlineSaveDecision({ action, failure, verdict, capOverride })).toBe(expected);
  });
});

describe("a shop that turned offline scanning off", () => {
  it.each([
    ["the phone is offline", { online: false, loadError: null }],
    ["the customer load never reached the server", { online: true, loadError: unreachableError() }],
    ["the customer load timed out", { online: true, loadError: timeoutError() }],
  ] as const)("shows no offline screen when %s", (_name, input) => {
    expect(opensOfflineScreen({ ...input, offlineAllowed: false })).toBe(false);
    expect(opensOfflineScreen({ ...input, offlineAllowed: true })).toBe(true);
  });

  it.each([
    ["stamp", "offline", undefined, "save"],
    ["points", "offline", undefined, "save"],
    ["stamp", "timeout", "unknown", "offer"],
    ["points", "timeout", "unknown", "offer"],
  ] as const)("saves nothing and offers no Save for later: %s that failed as %s (check: %s)", (action, failure, verdict, whenOn) => {
    expect(offlineSaveDecision({ action, failure, verdict, offlineAllowed: true })).toBe(whenOn);
    expect(offlineSaveDecision({ action, failure, verdict, offlineAllowed: false })).toBe("never");
  });

  it("treats a call that does not say as a shop with the setting on", () => {
    expect(offlineSaveDecision({ action: "stamp", failure: "offline" })).toBe("save");
    expect(opensOfflineScreen({ online: false, loadError: null })).toBe(true);
  });

  it.each([
    ["nothing could be sent", unreachableError()],
    ["no answer came in time", timeoutError()],
  ])("says why the scan cannot go on when %s", (_name, error) => {
    expect(scanLoadErrorKey(error, { offlineOff: true })).toBe("errors.offlineOff");
  });

  it.each([
    ["the card is unknown", new ApiError("x", 404), "errors.cardNotRecognised"],
    ["access was refused", new ApiError("x", 403, "ACCESS_DENIED"), "errors.accessDenied"],
    ["the server failed", new ApiError("x", 500), "errors.loadFailed"],
  ] as const)("keeps its usual error when %s", (_name, error, key) => {
    expect(scanLoadErrorKey(error, { offlineOff: true })).toBe(key);
  });

  it("keeps the usual load error when the shop allows offline scanning", () => {
    expect(scanLoadErrorKey(unreachableError(), { offlineOff: false })).toBe("errors.loadFailed");
    expect(scanLoadErrorKey(timeoutError(), { offlineOff: false })).toBe("errors.loadFailed");
  });
});

describe("the scan saved from a failed request", () => {
  const attempt = {
    clientKey: "key-from-ledger",
    businessId: "biz-1",
    qrId: "card-1",
    locationId: "loc-1",
    startedAt: NOW,
  };

  it("carries the key the request was sent under and the moment the employee pressed the button", () => {
    const scan = newScanFromAttempt({ ...attempt, action: "stamp", quantity: 3 });

    expect(scan).toEqual({
      clientKey: "key-from-ledger",
      businessId: "biz-1",
      qrId: "card-1",
      action: "stamp",
      quantity: 3,
      locationId: "loc-1",
      scannedAt: isoAt(NOW),
    });
  });

  it("carries the ticket amount for a points scan, and no stamp quantity", () => {
    const scan = newScanFromAttempt({ ...attempt, action: "points", amount: 12.5 });

    expect(scan).toMatchObject({ action: "points", amount: 12.5 });
    expect(scan).not.toHaveProperty("quantity");
  });

  it("leaves the location out when the shop has none", () => {
    const scan = newScanFromAttempt({ ...attempt, locationId: undefined, action: "stamp", quantity: 1 });

    expect(scan).not.toHaveProperty("locationId");
  });
});
