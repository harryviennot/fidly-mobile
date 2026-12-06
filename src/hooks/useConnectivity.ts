import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { isOnline } from "@/lib/offline/connectivity";

// One NetInfo subscription for the whole app, started on first use. The value is
// kept at module scope so a screen opened offline reads the right answer on its
// first render instead of flashing "online" while NetInfo answers.
let online = true;
let started = false;
const listeners = new Set<() => void>();

function start() {
  if (started || Platform.OS === "web") return;
  started = true;
  const apply = (state: Parameters<typeof isOnline>[0]) => {
    const next = isOnline(state);
    if (next === online) return;
    online = next;
    listeners.forEach((listener) => listener());
  };
  NetInfo.addEventListener(apply);
  NetInfo.fetch().then(apply, () => {});
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The last known connectivity, for code that is not a component. */
export function getIsOnline(): boolean {
  start();
  return online;
}

/**
 * Whether the phone is online. An unknown state counts as online, so a captive
 * portal falls back to the request's own failure. The web build is always online.
 */
export function useConnectivity(): { isOnline: boolean } {
  const value = useSyncExternalStore(
    subscribe,
    () => online,
    () => true,
  );
  return { isOnline: Platform.OS === "web" ? true : value };
}
