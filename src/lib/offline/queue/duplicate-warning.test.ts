import { describe, expect, it } from "bun:test";

import { timeoutError, unreachableError } from "../../../api/errors";
import { NOW, createFakePhone } from "../fake-phone";
import { createQueueController } from "./queue-controller";
import { buildOfflineScan } from "./offline-scan";
import { createQueueStore } from "./queue-store";

/**
 * A phone as the simulator had it: the connection reads as up, the API is
 * unreachable, a scan was saved for a card, and the same card comes up again.
 */
function phoneWithUnreachableApi(failure: () => Error = unreachableError) {
  const clock = { now: NOW };
  const store = createQueueStore({ storage: createFakePhone().storage });
  const controller = createQueueController({
    store,
    userId: crypto.randomUUID(),
    send: async () => {
      throw failure();
    },
    now: () => clock.now,
    sleep: async () => {},
    after: () => () => {},
  });
  return { clock, controller };
}

describe("the same card scanned again after a scan was saved for it", () => {
  it.each([
    ["unreachable", unreachableError],
    ["timed out", timeoutError],
  ])("is found by the offline screen's lookup, for a random card id and shop, a minute later (%s)", async (_name, failure) => {
    const { clock, controller } = phoneWithUnreachableApi(failure);
    const businessId = crypto.randomUUID();
    const cardId = crypto.randomUUID();
    await controller.save(
      buildOfflineScan({
        program: "stamp",
        businessId,
        qrId: cardId,
        quantity: 1,
        amount: 0,
        clientKey: crypto.randomUUID(),
        now: clock.now,
      }),
    );

    // The strip and the list show it as waiting; the send run cannot reach the server.
    await controller.run();
    expect(controller.getState().waiting).toHaveLength(1);
    clock.now += 60_000;

    const found = await controller.findRecentForCard(businessId, cardId);

    expect(found?.qrId).toBe(cardId);
  });

  it("is found by the online screen's lookup too", async () => {
    const { clock, controller } = phoneWithUnreachableApi();
    const businessId = crypto.randomUUID();
    const cardId = crypto.randomUUID();
    await controller.save(
      buildOfflineScan({
        program: "stamp",
        businessId,
        qrId: cardId,
        quantity: 1,
        amount: 0,
        clientKey: crypto.randomUUID(),
        now: clock.now,
      }),
    );
    await controller.run();
    clock.now += 60_000;

    expect((await controller.findWaitingForCard(businessId, cardId))?.qrId).toBe(cardId);
  });
});
