import * as Sentry from "@sentry/react-native";
import { nativeEncryptedStore } from "../../auth/native-encrypted-store";
import { createQueueStore, type QueueStorageEvent, type QueueStore } from "./queue-store";

function report(event: QueueStorageEvent) {
  console.warn("[offline] queue storage problem:", event.kind);
  try {
    // No employee id: the report says what broke, not whose queue it was.
    Sentry.captureMessage(`offline queue ${event.kind}`, {
      level: "warning",
      extra: { dropped: event.kind === "corrupt" ? event.dropped : undefined },
    });
  } catch {
    // Telemetry never gets in the way of a scan.
  }
}

let store: QueueStore | null = null;

/**
 * The one queue store on this phone: one list per employee, in the same
 * encrypted store as the session (keys in the after-first-unlock keychain
 * class, so a background run on a locked phone can read them). Native only.
 */
export function getPhoneQueueStore(): QueueStore {
  if (!store) store = createQueueStore({ storage: nativeEncryptedStore, report });
  return store;
}
