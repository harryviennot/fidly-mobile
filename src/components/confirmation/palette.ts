/**
 * Success-state colors shared by the stamp and points confirmation screens.
 *
 * Soft tinted circles with a colored glyph rather than solid saturated discs:
 * these screens show up dozens of times a day, so the only fully saturated
 * element on them is the action button. The one exception is the give-it-now
 * banner, a solid amber slab: that reward must be handed over right now.
 */
export const SUCCESS_GREEN = "#16a34a";
export const SUCCESS_TINT = "rgba(34, 197, 94, 0.14)";

/** The louder pair, reserved for the moment a scan unlocks a reward. */
export const UNLOCK_AMBER = "#d97706";
export const UNLOCK_TINT = "rgba(245, 158, 11, 0.16)";
