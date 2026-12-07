/**
 * The encrypted store the app keeps secrets in on the phone: AES keys in the
 * keychain (after first unlock, this device only, so background work can read
 * them), ciphertext in AsyncStorage. The session, the remembered identity and the offline scan
 * queue all go through this one instance.
 */
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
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
});
