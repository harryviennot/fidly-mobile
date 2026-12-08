/**
 * The encrypted store the app keeps secrets in on the phone: AES keys in the
 * keychain (after first unlock, this device only, so background work can read
 * them), ciphertext in AsyncStorage. The session, the remembered identity and the offline scan
 * queue all go through this one instance.
 */
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Sentry from "@sentry/react-native";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import { createEncryptedStore } from "./encrypted-store";
import { createKeychainKeyStore } from "./keychain-key-store";

export const nativeEncryptedStore = createEncryptedStore({
  keys: createKeychainKeyStore({
    secureStore: SecureStore,
    platform: Platform.OS,
    afterFirstUnlockThisDeviceOnly: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  }),
  data: AsyncStorage,
  randomBytes: Crypto.getRandomBytes,
  sha256: async (bytes) => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes))),
  // A stored value that could not be used means an employee is signed out or a
  // scan list is unreadable: worth a report, which names no one.
  report: (event) => {
    console.warn("[encrypted-store] stored value not used:", event.item, event.reason);
    try {
      Sentry.captureMessage("Stored value not used", {
        level: "warning",
        tags: { stored_item: event.item, stored_reason: event.reason },
      });
    } catch {
      // Telemetry never breaks storage.
    }
  },
});
