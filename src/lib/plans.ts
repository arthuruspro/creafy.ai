/*
  Live recurring prices on the Creafy Stripe account.

  Do not charge a product's default_price. The Pro product
  (prod_U9O4pSJuBzRIGd) defaults to the legacy $39/month price
  price_1TB5IiINXbaHuzvb5n2ABPv6.

  Env vars may override a live price. When the var is unset, or set to a
  legacy price, checkout uses the live price below.
*/

export const PRO_MONTHLY_PRICE_ID = "price_1UmhYSINXbaHuzvbjIcwyQe2";
export const PRO_ANNUAL_PRICE_ID = "price_1Uo5gnINXbaHuzvbLavUaJEk";
export const GROWTH_MONTHLY_PRICE_ID = "price_1Uo5iIINXbaHuzvbLZg46Bci";
export const GROWTH_ANNUAL_PRICE_ID = "price_1Uo5iIINXbaHuzvb7Nhoftmo";
export const SCALE_MONTHLY_PRICE_ID = "price_1Uo5jOINXbaHuzvbPrd2Z7Fl";
export const SCALE_ANNUAL_PRICE_ID = "price_1Uo5jOINXbaHuzvbc585Witb";

export const LEGACY_PRICE_IDS = new Set([
  "price_1TEBvOINXbaHuzvbZNH6DUCB",
  "price_1TB5IiINXbaHuzvb5n2ABPv6",
  "price_1Umfx1INXbaHuzvboPEQOvF5",
]);

export const PLAN_IDS = ["pro", "growth", "scale"] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export type BillingInterval = "month" | "year";

export type BillingPlan = {
  id: PlanId;
  name: string;
  interval: BillingInterval;
  priceId: string;
  envVar: string;
  amountCents: number;
  displayMonthlyCents: number;
  creditsPerMonth: number;
  videosPerMonth: number;
};

export const BILLING_PLANS: readonly BillingPlan[] = [
  {
    id: "pro",
    name: "Pro",
    interval: "month",
    priceId: PRO_MONTHLY_PRICE_ID,
    envVar: "STRIPE_PRICE_ID",
    amountCents: 2900,
    displayMonthlyCents: 2900,
    creditsPerMonth: 1000,
    videosPerMonth: 20,
  },
  {
    id: "pro",
    name: "Pro",
    interval: "year",
    priceId: PRO_ANNUAL_PRICE_ID,
    envVar: "STRIPE_PRICE_PRO_ANNUAL",
    amountCents: 23880,
    displayMonthlyCents: 1990,
    creditsPerMonth: 1000,
    videosPerMonth: 20,
  },
  {
    id: "growth",
    name: "Growth",
    interval: "month",
    priceId: GROWTH_MONTHLY_PRICE_ID,
    envVar: "STRIPE_PRICE_GROWTH_MONTHLY",
    amountCents: 7900,
    displayMonthlyCents: 7900,
    creditsPerMonth: 3000,
    videosPerMonth: 60,
  },
  {
    id: "growth",
    name: "Growth",
    interval: "year",
    priceId: GROWTH_ANNUAL_PRICE_ID,
    envVar: "STRIPE_PRICE_GROWTH_ANNUAL",
    amountCents: 71880,
    displayMonthlyCents: 5990,
    creditsPerMonth: 3000,
    videosPerMonth: 60,
  },
  {
    id: "scale",
    name: "Scale",
    interval: "month",
    priceId: SCALE_MONTHLY_PRICE_ID,
    envVar: "STRIPE_PRICE_SCALE_MONTHLY",
    amountCents: 19900,
    displayMonthlyCents: 19900,
    creditsPerMonth: 8000,
    videosPerMonth: 160,
  },
  {
    id: "scale",
    name: "Scale",
    interval: "year",
    priceId: SCALE_ANNUAL_PRICE_ID,
    envVar: "STRIPE_PRICE_SCALE_ANNUAL",
    amountCents: 178800,
    displayMonthlyCents: 14900,
    creditsPerMonth: 9000,
    videosPerMonth: 160,
  },
];

const PRO_MONTHLY = BILLING_PLANS[0];

type Env = Record<string, string | undefined>;

export function isPlanId(value: string): value is PlanId {
  return (PLAN_IDS as readonly string[]).includes(value);
}

export function parseBillingInterval(value: unknown): BillingInterval | null {
  if (typeof value !== "string") return null;
  const interval = value.trim().toLowerCase();
  if (interval === "month" || interval === "monthly") return "month";
  if (interval === "year" || interval === "yearly" || interval === "annual" || interval === "annually") {
    return "year";
  }
  return null;
}

export function resolvePlanSelection(
  plan: unknown,
  interval: unknown
): { ok: true; plan: BillingPlan } | { ok: false; error: string } {
  const planMissing = plan == null || plan === "";
  const intervalMissing = interval == null || interval === "";
  const planId = planMissing ? "pro" : String(plan).trim().toLowerCase();
  const billingInterval = intervalMissing ? "month" : parseBillingInterval(interval);

  if (!isPlanId(planId)) {
    return { ok: false, error: `Unknown plan "${String(plan)}". Use pro, growth, or scale.` };
  }
  if (!billingInterval) {
    return { ok: false, error: `Unknown billing interval "${String(interval)}". Use month or year.` };
  }
  const match = BILLING_PLANS.find((item) => item.id === planId && item.interval === billingInterval);
  if (!match) return { ok: false, error: "Unknown plan." };
  return { ok: true, plan: match };
}

// A usable override is a Stripe price id that is not one of the legacy prices.
export function priceIdFor(plan: BillingPlan, env: Env = process.env): string {
  const override = (env[plan.envVar] || "").trim();
  if (override.startsWith("price_") && !LEGACY_PRICE_IDS.has(override)) return override;
  return plan.priceId;
}

export function planForPriceId(priceId: string | null | undefined, env: Env = process.env): BillingPlan | null {
  const id = (priceId || "").trim();
  if (!id) return null;
  if (LEGACY_PRICE_IDS.has(id)) return PRO_MONTHLY;
  for (const plan of BILLING_PLANS) {
    if (id === plan.priceId || id === priceIdFor(plan, env)) return plan;
  }
  return null;
}

export function planIdForCheckout(input: {
  metadataPlanId?: string | null;
  priceId?: string | null;
  mode?: string | null;
}, env: Env = process.env): PlanId | null {
  const explicit = (input.metadataPlanId || "").trim().toLowerCase();
  if (isPlanId(explicit)) return explicit;
  const fromPrice = planForPriceId(input.priceId, env);
  if (fromPrice) return fromPrice.id;
  // Old Checkout Sessions often have no expanded price. Those were Pro.
  if (!(input.priceId || "").trim() && input.mode === "subscription") return "pro";
  return null;
}

export function listPriceDollars(plan: BillingPlan): number {
  return plan.amountCents / 100;
}

export function formatUsd(cents: number): string {
  const dollars = cents / 100;
  const whole = Number.isInteger(dollars);
  return dollars.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

// Upgrade keeps credits already used. Downgrade lowers the limit and clamps
// usage to that limit so remaining credits are 0 rather than negative.
export function usageAfterPlanChange(used: number, previousLimit: number, nextLimit: number): number {
  const safeUsed = Number.isFinite(used) && used > 0 ? Math.round(used) : 0;
  if (nextLimit >= previousLimit) return safeUsed;
  return Math.min(safeUsed, Math.max(0, nextLimit));
}

export function addUtcMonths(date: Date, months: number): Date {
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth() + months,
    Math.min(date.getUTCDate(), lastDay),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  ));
}

// Returns the new period start when at least one calendar month has elapsed.
// Monthly subscribers are not passed here. Credits do not accumulate, so a
// missed cron advances the anchor by whole months and resets once.
export function nextCreditPeriodStart(start: Date, now: Date): Date | null {
  if (Number.isNaN(start.getTime()) || Number.isNaN(now.getTime())) return null;
  let cursor = start;
  let moved = false;
  for (let i = 0; i < 36; i++) {
    const next = addUtcMonths(cursor, 1);
    if (next.getTime() > now.getTime()) break;
    cursor = next;
    moved = true;
  }
  return moved ? cursor : null;
}

export function dueCreditPeriodStart(startIso: string | null | undefined, now: Date): string | null {
  if (!startIso) return null;
  const next = nextCreditPeriodStart(new Date(startIso), now);
  return next ? next.toISOString() : null;
}

export function priceIdFromStripe(value: unknown): string {
  if (typeof value === "string" && value.startsWith("price_")) return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "string" && id.startsWith("price_")) return id;
  }
  return "";
}

export function subscriptionPriceId(subscription: unknown): string {
  const items = (subscription as { items?: { data?: { price?: unknown }[] } } | null)?.items?.data;
  if (!Array.isArray(items)) return "";
  for (const item of items) {
    const id = priceIdFromStripe(item?.price);
    if (id) return id;
  }
  return "";
}

export function invoicePriceIds(invoice: unknown): string[] {
  const lines = (invoice as { lines?: { data?: unknown[] } } | null)?.lines?.data;
  if (!Array.isArray(lines)) return [];
  const ids: string[] = [];
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const record = line as {
      price?: unknown;
      pricing?: { price_details?: { price?: unknown } };
    };
    const id = priceIdFromStripe(record.price) || priceIdFromStripe(record.pricing?.price_details?.price);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Renewals are not purchases. A plan change that collects money is.
export function isPlanChangePurchase(billingReason: unknown, amountPaidCents: unknown): boolean {
  const amount = typeof amountPaidCents === "number" ? amountPaidCents : Number(amountPaidCents);
  return billingReason === "subscription_update" && Number.isFinite(amount) && amount > 0;
}

export function purchaseValue(amountCents: number): number {
  return amountCents / 100;
}

export const UPDATABLE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due", "unpaid"]);
