import { describe, expect, it } from "bun:test";

import { isOnline } from "./connectivity";

describe("whether the phone counts as online", () => {
  it.each([
    [{ isConnected: true, isInternetReachable: true }, true],
    [{ isConnected: false, isInternetReachable: false }, false],
    // Airplane mode, or wifi with the router down.
    [{ isConnected: false, isInternetReachable: null }, false],
    // Wifi that says it is connected but reaches nothing.
    [{ isConnected: true, isInternetReachable: false }, false],
    // Still working it out: a captive portal falls back to the request's own failure.
    [{ isConnected: true, isInternetReachable: null }, true],
    [{ isConnected: null, isInternetReachable: null }, true],
    [{ isConnected: null, isInternetReachable: undefined }, true],
  ] as const)("%j is online: %p", (state, expected) => {
    expect(isOnline(state)).toBe(expected);
  });
});
