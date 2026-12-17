/** One reward on the program ladder (stamp checkpoint or points-priced item). */
export interface ProgramReward {
  id: string;
  /** Stamps to reach (stamp) or point price (points). */
  threshold: number;
  name: string;
  /** True when primary_value already reached this threshold. */
  reached: boolean;
  /** How long it stays valid once saved: "days" for `expires_days`, "keep" (or absent) until used. */
  use?: "days" | "keep";
  /** Days a "days" reward stays valid. */
  expires_days?: number | null;
}

/** When a stamp card gives its rewards: with the visit that adds the stamp, or on a later one. */
export type RewardTiming = "on_stamp" | "next_visit";

/** A reward the card's next stamp comes with (backend `next_stamp_rewards`). */
export interface NextStampReward {
  /** The ladder entry it comes from. */
  reward_id: string;
  name: string;
}

/** A loyalty level as the scan response names it (backend `_brief`). */
export interface LevelBrief {
  id: string;
  /** Localized to the business's language. */
  name: string;
  rank: number;
}

/**
 * The customer's loyalty level (backend `level_snapshot`). On a stamp program
 * `total_stamps` is the size of THIS level's card, and the snapshot's `rewards`
 * ladder describes that card too.
 */
export interface ProgramLevel extends LevelBrief {
  /** Perk lines the employee applies at the till, already localized. */
  perks: string[];
  /** Stamps on this level's card (stamp programs), else null. */
  total_stamps: number | null;
  design_id: string | null;
  /** What the customer earned since entering the level. */
  units_on_level: number;
  /** The next level, or null on the top one. */
  next_id: string | null;
  next_name: string | null;
  units_to_next: number | null;
  /** Cards still to fill to move up (stamps only). */
  cards_to_next: number | null;
}

/**
 * Type-aware view of an enrollment's standing (backend `ProgramSnapshot`,
 * attached to GET /customers by get_customer_info). The scanner reads this to
 * render the points keypad (rate + live preview) and the reward picker without
 * branching on the stamp-named `stamps` field.
 */
export interface ProgramSnapshot {
  type: "stamp" | "points";
  /** Stamp count OR points balance. */
  primary_value: number;
  /** "7 / 10" | "130 pts". */
  display: string;
  /** Can redeem ≥1 reward right now. */
  reward_ready: boolean;
  is_complete: boolean;
  /** Next reward target above primary_value, or null when all reached. */
  next_threshold: number | null;
  threshold_after: number | null;
  /** Points balance cap (config.max_balance), or null. */
  max_limit: number | null;
  /** Lifetime points total (points only), else null. */
  lifetime: number | null;
  /** Banked unredeemed rewards (stamps only). */
  rewards_banked: number;
  /** The ladder, sorted ascending — the redeem menu / milestone list. */
  rewards: ProgramReward[];
  /** Ticket-price → points rate (points only), for the live keypad preview. */
  points_per_currency_unit: number | null;
  /**
   * The merchant's per-customer earning cap standing for THIS customer, or
   * null when no cap is configured (or the plan isn't entitled). Lets the
   * screen pre-cap its stepper and explain a blocked scan before the employee
   * tries one.
   */
  earning_cap: EarningCapSnapshot | null;
  /**
   * Basket boosters (points only): the spend thresholds that earn extra
   * points, already clamped by the backend to what the merchant's plan
   * applies. null when no boost is configured. Lets the keypad preview the
   * boosted total live and name the threshold still to come.
   */
  basket_boost?: { tiers: BoostTier[] } | null;
  /**
   * The named rewards this customer HOLDS right now, soonest-expiring first
   * (STA-264). Distinct from `rewards` above, which is the ladder of what
   * COULD be earned: these are real, already-earned or granted rewards, and a
   * granted item ("free cake" on sign-up) sits on no ladder at all.
   *
   * Always claimable regardless of balance or stamp count — the customer
   * already has them. Redeem one by passing its `id` as `customer_reward_id`.
   * Optional because older backends do not send it.
   */
  banked_rewards?: BankedReward[];
  /**
   * The customer's loyalty level, or null when the business runs no levels.
   * Optional because older backends do not send it.
   */
  level?: ProgramLevel | null;
  /**
   * When this card gives its rewards, as it applies right now (`next_visit`
   * while levels are on). Absent on older backends, which read as `next_visit`.
   */
  reward_timing?: RewardTiming;
  /**
   * The rewards the card's next single stamp comes with. Only sent on
   * `on_stamp`, with levels off, when that stamp lands on a reward; empty or
   * absent otherwise.
   */
  next_stamp_rewards?: NextStampReward[];
}

/** One reward instance the customer holds (backend `customer_rewards` row). */
export interface BankedReward {
  /** The customer_rewards row id — pass this to redeem THIS reward. */
  id: string;
  /** Ladder reward id, or null for a free-text grant. */
  reward_id: string | null;
  /** Snapshot of the name at grant time; never re-translated. */
  name: string;
  source: "signup_bonus" | "checkpoint" | "points_redemption" | "manual" | "level_gift" | "birthday";
  /** ISO timestamp, or null when it never expires. */
  expires_at: string | null;
}

/** One rung of a basket booster, as the scanner receives it. */
export interface BoostTier {
  /** Basket amount, in the business currency, that unlocks this tier. */
  threshold: number;
  kind: "multiplier" | "flat";
  /** The multiplier (2 = double) or the flat bonus in points (100). */
  value: number;
}

/** Per-customer earning cap: what is left, and when it frees up. */
export interface EarningCapSnapshot {
  per_day: number | null;
  per_week: number | null;
  week_mode: "calendar" | "rolling";
  /** Which window is binding right now. */
  scope: "day" | "week";
  limit: number;
  earned: number;
  /** Stamps/points this customer may still earn. 0 = blocked. */
  remaining: number;
  /** ISO-8601 instant when the binding window rolls over. */
  resets_at: string;
}

export interface Customer {
  id: string;
  business_id: string;
  name: string;
  email: string;
  stamps: number;
  /** Banked (earned, unredeemed) rewards — stackable rewards. */
  rewards?: number;
  /** Program config snapshot so the stamp screen can branch between the
   *  classic redeem/skip flow and the stackable stamp+redeem flow. */
  stackable_rewards?: boolean;
  max_stacked_rewards?: number | null;
  total_stamps?: number;
  /** Type-aware snapshot (points balance, rewards ladder, rate). Present when
   *  the QR resolved to an enrollment with a program. */
  program?: ProgramSnapshot;
  pass_url?: string;
}

/** A reward the server redeemed during the scan (the card gives its rewards on the stamp). */
export interface AppliedReward {
  /** The redeemed `customer_rewards` id, or the ladder id when rebuilt from the card after a lost answer. */
  id: string;
  /** The ladder entry it came from. */
  reward_id: string | null;
  name: string;
}

export interface StampResponse {
  customer_id: string;
  name: string;
  /** Legacy primary counter: stamp count OR points balance (== value_after). */
  stamps: number;
  /** Unambiguous type-aware primary value after the action. */
  value_after?: number;
  /**
   * Stamps/points this action actually credited. Not derivable from
   * `value_after`: a multi-stamp scan that rolls the card over ends BELOW where
   * it started. Drives the "N stamps added" copy + the staggered dot animation.
   */
  delta?: number;
  program_type?: "stamp" | "points";
  /** Banked rewards after the action. */
  rewards?: number;
  message: string;
  /**
   * This request wrote nothing: an earlier one with the same `client_key`
   * already did (STA-337). `stamps` / `value_after` are the enrollment's
   * CURRENT standing, `delta` is what the original request credited, and
   * `reward_earned` is deliberately false because that request already
   * announced it. The scanner renders its own "already counted" copy and
   * reads the balance rather than celebrating a second time.
   */
  replayed?: boolean;
  transaction_id?: string;
  location_id?: string | null;
  location_name?: string | null;
  /**
   * True when the per-customer earning cap is what held this scan back, so the
   * screen says "2 of 5 added" instead of a plain, misleading success.
   */
  cap_applied?: boolean;
  cap_scope?: "day" | "week";
  /** What the scan would have credited with no cap in play. */
  cap_requested?: number;
  cap_remaining?: number;
  cap_resets_at?: string;
  /**
   * True when a basket booster paid out on this scan, so the screen can show
   * the bonus broken out instead of a silently bigger number. base/bonus are
   * PRE-clamp: an earning cap can still hold part of it back, and `delta` is
   * what actually landed.
   */
  boost_applied?: boolean;
  boost_kind?: "multiplier" | "flat";
  boost_threshold?: number;
  boost_value?: number;
  boost_base?: number;
  boost_bonus?: number;
  /**
   * The customer's level before and after this scan. Equal when nobody moved,
   * null when the business runs no levels, absent on older backends.
   */
  level_before?: LevelBrief | null;
  level_after?: LevelBrief | null;
  /**
   * Rewards the server already redeemed during this scan, to be handed over at
   * the counter now. Empty or absent when none; absent on older backends.
   */
  applied_rewards?: AppliedReward[] | null;
}

// Server-built 3:2 card chip: a finished image plus its fill colour.
export interface BusinessLogoChip {
  image_url: string;
  background: string;
}

export interface Business {
  id: string;
  name: string;
  url_slug: string;
  logo_url: string | null;
  // Notification icon, the last image a business chip falls back to.
  icon_original_url?: string | null;
  icon_url?: string | null;
  // Null or absent when no chip has been built.
  logo_chip?: BusinessLogoChip | null;
  subscription_tier: string;
  settings: Record<string, unknown>;
  // Billing fields the backend already sends inside `membership.business`.
  billing_status?: string;
  requires_card_upfront?: boolean;
  trial_ends_at?: string | null;
  /**
   * True when the free trial ended and no card was ever added: the only signal
   * for the blocked screen. Absent on backends that predate it, which reads as
   * false. A payer who missed a payment is false here too.
   */
  trial_expired?: boolean;
  trial_mode?: "no_card" | "card_upfront" | null;
  created_at?: string;
  updated_at?: string;
}

export interface Membership {
  id: string;
  user_id: string;
  business_id: string;
  role: "owner" | "admin" | "scanner";
  is_paused?: boolean;
  invited_by?: string;
  created_at?: string;
  updated_at?: string;
  last_active_at?: string;
  scans_count?: number;
  business?: Business;
}

export interface ScannerLocation {
  id: string;
  business_id: string;
  name: string;
  slug: string;
  address?: string;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number;
  is_primary: boolean;
}

export interface ScannableLocationsResponse {
  locations: ScannerLocation[];
  // True only on a Pro tier with >1 active location → the scanner MUST send a
  // location_id when stamping. Mirrors POST /stamps validation server-side.
  requires_location: boolean;
  scope: "all" | "assigned";
  /** Who to ask, when this scanner has no location and needs one. Null
   *  whenever there is nothing to ask about. */
  manager_name?: string | null;
}

export interface LocationQRResponse {
  enrollment_url: string;
  qr_png_base64: string | null;
  location_id: string;
  location_slug: string;
  business_slug: string;
}

export interface CardDesign {
  id: string;
  business_id: string;
  name: string;
  is_active: boolean;
  total_stamps: number;
  /** Program type signal — lets the scanner route to the points keypad
   *  instantly (the active design is cached per-business). */
  card_type?: "stamp" | "points";
  /** Ticket-price → points rate, set on the active-design response for points
   *  programs. Optional convenience for an instant preview before the
   *  per-customer snapshot lands. */
  points_per_currency_unit?: number | null;
  // Color fields (RGB strings like "rgb(139, 90, 43)")
  background_color?: string;
  foreground_color?: string;
  label_color?: string;
  stamp_filled_color?: string;
  stamp_empty_color?: string;
  stamp_border_color?: string;
  // Icon configuration
  stamp_icon?: string;
  reward_icon?: string;
  icon_color?: string;
}
