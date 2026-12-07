/** What the phone knows about how its owner reads money. */
export interface MoneyFormat {
  /** The phone's locale tag, e.g. `fr-FR`. */
  languageTag: string;
  /** The phone's currency code, e.g. `EUR`, when it has one. */
  currencyCode: string | null;
  /** The currency symbol the keypad shows. */
  symbol: string;
  /** The decimal separator the keypad uses. */
  separator: string;
}

/**
 * A ticket amount as the counter reads it: two decimals, with the symbol where
 * the phone's own locale puts it. Without a usable currency code it falls back
 * to the keypad's separator and a trailing symbol.
 */
export function formatMoney(amount: number, format: MoneyFormat): string {
  if (format.currencyCode) {
    try {
      return new Intl.NumberFormat(format.languageTag, {
        style: "currency",
        currency: format.currencyCode,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      // An unknown code or locale: fall through to the plain form.
    }
  }
  return `${amount.toFixed(2).replace(".", format.separator)} ${format.symbol}`;
}
