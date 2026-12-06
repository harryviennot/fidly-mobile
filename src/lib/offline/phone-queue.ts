import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Sentry from "@sentry/react-native";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { createEncryptedStore } from "../auth/encrypted-store";
import { createQueueStore, type QueueStorageEvent, type QueueStore } from "./queue-store";

// "After first unlock" so a background run on a locked phone can read the queue key.
const KEY_OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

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

/** The one queue store on this phone: encrypted at rest, one list per employee. Native only. */
export function getPhoneQueueStore(): QueueStore {
  if (!store) {
    store = createQueueStore({
      storage: createEncryptedStore({
        keys: {
          getItemAsync: (key) => SecureStore.getItemAsync(key, KEY_OPTIONS),
          setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, KEY_OPTIONS),
          deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, KEY_OPTIONS),
        },
        data: AsyncStorage,
        randomBytes: Crypto.getRandomBytes,
      }),
      report,
    });
  }
  return store;
}
