import assert from "node:assert/strict";
import test from "node:test";
import { buildInternalCosts, resolveVideoCost } from "./internal-costs.ts";

test("credits are tracked beside real API cost, and HeyGen duration bills at $0.05/s", () => {
  const result = buildInternalCosts({
    videos: [
      {
        user_id: "user-1",
        provider: "wavespeed",
        type: "face_swap",
        duration_seconds: 10,
        estimated_cost_usd: 0.1,
        credits_charged: 10,
      },
      {
        user_id: "user-1",
        provider: "heygen",
        type: "talking_photo",
        duration_seconds: 8,
        estimated_cost_usd: 0.99,
        credits_charged: 40,
      },
    ],
    payments: [
      { user_id: "user-1", amount_cents: 2900, refunded_cents: 0, currency: "usd" },
    ],
    emails: new Map([["user-1", "pro@example.com"]]),
    usdBrlRate: 5,
    range: "30d",
    since: "2026-11-18",
    until: "2026-12-18",
  });

  assert.equal(result.totals.videos_count, 2);
  assert.equal(result.totals.credits_charged, 50);
  assert.equal(result.totals.total_cost_usd, 0.5);
  assert.equal(result.totals.total_cost_brl, 2.5);
  assert.equal(result.by_user[0].credits_charged, 50);
  assert.equal(result.by_user[0].revenue_brl, 145);
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.credits_charged, 40);
  assert.equal(result.by_provider.find((row) => row.provider === "heygen")?.cost_usd, 0.4);
  assert.equal(result.by_provider.find((row) => row.provider === "wavespeed")?.credits_charged, 10);
  assert.equal(result.by_user[0].providers.heygen.credits_charged, 40);
});

test("missing costs fall back to credits, then the legacy provider rates", () => {
  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: 12,
      estimated_cost_usd: null,
      credits_charged: 12,
    }),
    { provider: "wavespeed", seconds: 12, costUsd: 0.12 },
  );

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "wavespeed",
      type: "face_swap",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: 0,
    }),
    { provider: "wavespeed", seconds: 30, costUsd: 0.3 },
  );

  assert.deepEqual(
    resolveVideoCost({
      user_id: "user-1",
      provider: "heygen",
      type: "talking_photo",
      duration_seconds: null,
      estimated_cost_usd: null,
      credits_charged: null,
    }),
    { provider: "heygen", seconds: 10, costUsd: 0.5 },
  );
});
