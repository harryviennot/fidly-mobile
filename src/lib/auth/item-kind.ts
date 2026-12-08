/**
 * What a stored item protects. An item's own name holds an employee id, so
 * only its kind is ever logged or reported.
 */

export type ItemKind = "session" | "identity" | "queue" | "other";

export function itemKindOf(name: string): ItemKind {
  const item = name.replace(/^secure_key_/, "");
  if (item.startsWith("sb-")) return "session";
  if (item.includes("offline-identity")) return "identity";
  if (item.includes("offline-scan-queue")) return "queue";
  return "other";
}

/**
 * What may be logged about a failure: its code, else its class. A native error's
 * message can carry the item's name (an employee id on Android), and the
 * console output travels to error reports as breadcrumbs.
 */
export function describeError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" || typeof code === "number") return String(code);
  return error instanceof Error ? error.name : typeof error;
}
