import { describe, expect, it } from "bun:test";

import { CARD_X, NOW, isoAt, newScan } from "../fake-phone";
import { buildQueuedScanRequest } from "./scan-request";
import type { QueuedScan } from "../queue/types";

const waiting = (overrides: Partial<QueuedScan> = {}): QueuedScan => ({
  ...newScan({ clientKey: "key-1", businessId: "biz-1", qrId: CARD_X }),
  status: "waiting",
  attempts: 0,
  ...overrides,
});

describe("the request a saved scan is replayed as", () => {
  it("posts a stamp to the live route with its original key and scan time", () => {
    const { endpoint, init } = buildQueuedScanRequest(waiting({ scannedAt: isoAt(NOW) }));

    expect(endpoint).toBe(`/stamps/biz-1/${CARD_X}`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ client_key: "key-1", scanned_at: isoAt(NOW) });
  });

  it("encodes both path segments, so an id from a link cannot reach another route", () => {
    const { endpoint } = buildQueuedScanRequest(waiting({ businessId: "biz/../admin?x=1", qrId: "a b/c#d" }));

    expect(endpoint).toBe("/stamps/biz%2F..%2Fadmin%3Fx%3D1/a%20b%2Fc%23d");
  });

  it("carries the stepper quantity and the location the employee chose", () => {
    const { init } = buildQueuedScanRequest(waiting({ quantity: 3, locationId: "loc-7" }));

    expect(JSON.parse(init.body as string)).toMatchObject({ quantity: 3, location_id: "loc-7" });
  });

  it("sends a ticket amount for a points scan", () => {
    const { init } = buildQueuedScanRequest(waiting({ action: "points", amount: 18.5 }));

    expect(JSON.parse(init.body as string)).toMatchObject({ amount: 18.5, client_key: "key-1" });
  });

  it("never asks to push past a reached earning cap", () => {
    const stamp = buildQueuedScanRequest(waiting({ quantity: 2 })).init.body as string;
    const points = buildQueuedScanRequest(waiting({ action: "points", amount: 5 })).init.body as string;

    expect(stamp).not.toContain("cap_override");
    expect(points).not.toContain("cap_override");
  });
});
