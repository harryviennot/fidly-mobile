/**
 * The phone's remembered employee identity, kept in the encrypted store.
 * On web nothing is remembered: the browser scanner has no offline session.
 */
import { Platform } from "react-native";
import { createIdentityStore } from "../offline/identity/identity-store";
import { nativeEncryptedStore } from "./native-encrypted-store";

const nothingRemembered = {
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
};

export const identityStore = createIdentityStore({
  storage: Platform.OS === "web" ? nothingRemembered : nativeEncryptedStore,
  now: Date.now,
  report: (event) => console.warn("[identity-cache]", event.kind),
});
