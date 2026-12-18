import assert from "node:assert/strict";
import test from "node:test";
import {
  GROWTH_ANNUAL_PRICE_ID,
  GROWTH_MONTHLY_PRICE_ID,
  LEGACY_PRICE_IDS,
  PRO_ANNUAL_PRICE_ID,
  PRO_MONTHLY_PRICE_ID,
  SCALE_ANNUAL_PRICE_ID,
  SCALE_MONTHLY_PRICE_ID,
  dueCreditPeriodStart,
  formatUsd,
  isPlanChangePurchase,
  listPriceDollars,
  planForPriceId,
  planIdForCheckout,
  priceIdFor,
  purchaseValue,
  resolvePlanSelection,
  usageAfterPlanChange,
} from "./plans.ts";

const env = {} as Record<string, string | undefined>;

test("missing plan and interval stay on Pro monthly", () => {
  const selected = resolvePlanSelection(undefined, undefined);
  assert.equal(selected.ok, true);
  if (!selected.ok) return;
  assert.equal(selected.plan.id, "pro");
  assert.equal(selected.plan.interval, "month");
  assert.equal(priceIdFor(selected.plan, env), PRO_MONTHLY_PRICE_ID);
  assert.equal(listPriceDollars(selected.plan), 29);
});

test("live prices resolve when env overrides are unset", () => {
  const cases = [
    ["pro", "year", PRO_ANNUAL_PRICE_ID, 238.8, 1000, 20],
    ["growth", "month", GROWTH_MONTHLY_PRICE_ID, 79, 3000, 60],
    ["growth", "annual", GROWTH_ANNUAL_PRICE_ID, 718.8, 3000, 60],
    ["scale", "monthly", SCALE_MONTHLY_PRICE_ID, 199, 8000, 160],
    ["scale", "year", SCALE_ANNUAL_PRICE_ID, 1788, 9000, 160],
  ] as const;
  for (const [plan, interval, priceId, dollars, credits, videos] of cases) {
    const selected = resolvePlanSelection(plan, interval);
    assert.equal(selected.ok, true);
    if (!selected.ok) continue;
    assert.equal(priceIdFor(selected.plan, env), priceId);
    assert.equal(planForPriceId(priceId, env)?.id, selected.plan.id);
    assert.equal(planForPriceId(priceId, env)?.interval, selected.plan.interval);
    assert.equal(listPriceDollars(selected.plan), dollars);
    assert.equal(selected.plan.creditsPerMonth, credits);
    assert.equal(selected.plan.videosPerMonth, videos);
  }
});

test("a legacy price override is ignored and the live price is charged", () => {
  const selected = resolvePlanSelection("pro", "month");
  assert.equal(selected.ok, true);
  if (!selected.ok) return;
  const legacy = "price_1TB5IiINXbaHuzvb5n2ABPv6";
  assert.equal(LEGACY_PRICE_IDS.has(legacy), true);
  assert.equal(priceIdFor(selected.plan, { STRIPE_PRICE_ID: legacy }), PRO_MONTHLY_PRICE_ID);
  assert.equal(priceIdFor(selected.plan, { STRIPE_PRICE_ID: "price_override_pro" }), "price_override_pro");
  assert.equal(planForPriceId(legacy, env)?.id, "pro");
  assert.equal(planForPriceId(legacy, env)?.creditsPerMonth, 1000);
});

test("an unknown plan does not fall through to Pro", () => {
  const selected = resolvePlanSelection("enterprise", "month");
  assert.equal(selected.ok, false);
  if (selected.ok) return;
  assert.match(selected.error, /Unknown plan/);
  assert.equal(planForPriceId("price_unknown", env), null);
  assert.equal(planIdForCheckout({ metadataPlanId: null, priceId: "price_unknown", mode: "subscription" }, env), null);
  assert.equal(planIdForCheckout({ priceId: null, mode: "subscription" }, env), "pro");
  assert.equal(planIdForCheckout({ metadataPlanId: "scale", priceId: PRO_MONTHLY_PRICE_ID }, env), "scale");
});

test("upgrade keeps credits used and downgrade clamps at the new limit", () => {
  assert.equal(usageAfterPlanChange(400, 1000, 3000), 400);
  assert.equal(usageAfterPlanChange(2500, 3000, 1000), 1000);
  assert.equal(usageAfterPlanChange(1000, 1000, 1000), 1000);
  assert.equal(usageAfterPlanChange(-5, 3000, 1000), 0);
});

test("annual credit periods advance by calendar months and monthly callers are not implied", () => {
  assert.equal(dueCreditPeriodStart("2026-01-15T00:00:00.000Z", new Date("2026-02-14T00:00:00.000Z")), null);
  assert.equal(
    dueCreditPeriodStart("2026-01-15T00:00:00.000Z", new Date("2026-02-15T00:00:00.000Z")),
    "2026-02-15T00:00:00.000Z",
  );
  assert.equal(
    dueCreditPeriodStart("2026-01-31T08:30:00.000Z", new Date("2026-03-01T00:00:00.000Z")),
    "2026-02-28T08:30:00.000Z",
  );
  assert.equal(
    dueCreditPeriodStart("2026-01-15T00:00:00.000Z", new Date("2026-04-20T00:00:00.000Z")),
    "2026-04-15T00:00:00.000Z",
  );
});

test("plan-change purchases use the collected amount and renewals do not", () => {
  assert.equal(isPlanChangePurchase("subscription_update", 5000), true);
  assert.equal(isPlanChangePurchase("subscription_update", 0), false);
  assert.equal(isPlanChangePurchase("subscription_cycle", 2900), false);
  assert.equal(isPlanChangePurchase("subscription_create", 7900), false);
  assert.equal(purchaseValue(23880), 238.8);
  assert.equal(purchaseValue(178800), 1788);
  assert.equal(formatUsd(1990), "$19.90");
  assert.equal(formatUsd(178800), "$1,788");
  assert.equal(formatUsd(2900), "$29");
});
