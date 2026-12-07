import { describe, expect, it } from "bun:test";

import { formatMoney } from "./formatMoney";

describe("a ticket amount as the counter reads it", () => {
  it("shows two decimals and puts the euro after the number for a French phone", () => {
    expect(formatMoney(12.5, { languageTag: "fr-FR", currencyCode: "EUR", symbol: "€", separator: "," })).toMatch(
      /^12,50\s?€$/,
    );
  });

  it("shows whole amounts with two decimals too", () => {
    expect(formatMoney(12, { languageTag: "fr-FR", currencyCode: "EUR", symbol: "€", separator: "," })).toMatch(
      /^12,00\s?€$/,
    );
  });

  it("puts the symbol where the phone's own locale puts it", () => {
    expect(formatMoney(12.5, { languageTag: "en-US", currencyCode: "USD", symbol: "$", separator: "." })).toBe(
      "$12.50",
    );
  });

  it("falls back to the keypad's separator and a trailing symbol when the phone gives no usable currency code", () => {
    expect(formatMoney(12.5, { languageTag: "fr-FR", currencyCode: null, symbol: "€", separator: "," })).toBe(
      "12,50 €",
    );
    expect(formatMoney(3, { languageTag: "xx-NOPE", currencyCode: "NOT-A-CODE", symbol: "$", separator: "." })).toBe(
      "3.00 $",
    );
  });
});
