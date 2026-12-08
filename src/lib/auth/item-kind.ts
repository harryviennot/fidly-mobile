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
