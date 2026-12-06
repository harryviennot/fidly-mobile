/**
 * The phone's connection state for the session controller, over NetInfo.
 *
 * NetInfo is a native module: loaded optionally so a binary without it reports
 * an unknown connection (the controller then relies on how long the session
 * restore takes) instead of failing every route.
 */
import { loadOptionalModule } from "../optional-native";
import type { NetworkProbe, NetworkWatch } from "./offline-session";

interface NetInfoState {
  isConnected: boolean | null;
  isInternetReachable: boolean | null | undefined;
}
interface NetInfoModule {
  fetch: () => Promise<NetInfoState>;
  addEventListener: (listener: (state: NetInfoState) => void) => () => void;
}

const netInfo = loadOptionalModule<NetInfoModule>(
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  () => require("@react-native-community/netinfo").default,
  (m) => typeof m?.fetch === "function" && typeof m?.addEventListener === "function"
);

const probe = (state: NetInfoState): NetworkProbe => ({
  isConnected: state.isConnected,
  isInternetReachable: state.isInternetReachable ?? null,
});

export const nativeNetwork: NetworkWatch = {
  fetch: async () =>
    netInfo.module ? probe(await netInfo.module.fetch()) : { isConnected: null, isInternetReachable: null },
  subscribe: (listener) => netInfo.module?.addEventListener((state) => listener(probe(state))) ?? (() => {}),
};
