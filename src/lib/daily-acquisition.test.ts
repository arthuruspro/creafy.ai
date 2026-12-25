import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregatePaidInvoices,
  brtDayBounds,
  buildDailyAcquisitionRow,
  computeAcquisitionMetrics,
  isValidAcquisitionDate,
  parseInsightSpend,
  DAILY_ACQUISITION_CSV_HEADER,
  formatDailyAcquisitionCsv,
  redactSecrets,
  resolveAcquisitionDate,
  round2,
  sumMetaSpend,
  syncErrorStatus,
  todayInSaoPaulo,
} from "./daily-acquisition.ts";

test("BRT day bounds cover 00:00:00 through 23:59:59 America/Sao_Paulo", () => {
  const bounds = brtDayBounds("2026-12-25");
  assert.equal(bounds.startTs, Math.floor(new Date("2026-12-25T00:00:00-03:00").getTime() / 1000));
  assert.equal(bounds.endTs, Math.floor(new Date("2026-12-25T23:59:59-03:00").getTime() / 1000));
  assert.equal(bounds.endTsExclusive, bounds.startTs + 86400);
  assert.equal(bounds.endTs, bounds.endTsExclusive - 1);
  assert.equal(new Date(bounds.startTs * 1000).toISOString(), "2026-12-25T03:00:00.000Z");
  assert.equal(new Date(bounds.endTsExclusive * 1000).toISOString(), "2026-12-26T03:00:00.000Z");
});

test("date query validation and Sao Paulo default", () => {
  assert.equal(isValidAcquisitionDate("2026-12-25"), true);
  assert.equal(isValidAcquisitionDate("2026-13-01"), false);
  assert.equal(isValidAcquisitionDate("12-25-2026"), false);
  assert.equal(isValidAcquisitionDate("2026-02-30"), false);

  const resolved = resolveAcquisitionDate(null, new Date("2026-12-26T02:30:00.000Z"));
  assert.equal(resolved.ok, true);
  if (resolved.ok) assert.equal(resolved.date, "2026-12-25");

  const invalid = resolveAcquisitionDate("25/12/2026");
  assert.equal(invalid.ok, false);

  assert.equal(todayInSaoPaulo(new Date("2026-12-26T02:59:59.000Z")), "2026-12-25");
  assert.equal(todayInSaoPaulo(new Date("2026-12-26T03:00:00.000Z")), "2026-12-26");
});

test("subscription_create and subscription_cycle stay in separate buckets", () => {
  const totals = aggregatePaidInvoices([
    { id: "in_new", amount_paid: 2900, billing_reason: "subscription_create", currency: "usd" },
    { id: "in_new_annual", amount_paid: 23880, billing_reason: "subscription_create", currency: "usd" },
    { id: "in_renew", amount_paid: 7900, billing_reason: "subscription_cycle", currency: "usd" },
    { id: "in_zero", amount_paid: 0, billing_reason: "subscription_create", currency: "usd" },
    { id: "in_update", amount_paid: 1500, billing_reason: "subscription_update", currency: "usd" },
    { id: "in_brl", amount_paid: 1000, billing_reason: "subscription_create", currency: "brl" },
  ]);

  assert.equal(totals.new_subscriptions_count, 3);
  assert.equal(totals.new_subscriptions_revenue_usd, 277.8);
  assert.equal(totals.renewals_count, 1);
  assert.equal(totals.renewals_revenue_usd, 79);
});

test("CAC is null with zero new subscriptions and ROAS is null with zero spend", () => {
  assert.deepEqual(computeAcquisitionMetrics(120, 0, 0), { cac_usd: null, roas_day0: 0 });
  assert.deepEqual(computeAcquisitionMetrics(0, 0, 0), { cac_usd: null, roas_day0: null });
  assert.deepEqual(computeAcquisitionMetrics(0, 2, 58), { cac_usd: 0, roas_day0: null });
  assert.deepEqual(computeAcquisitionMetrics(100, 4, 80), { cac_usd: 25, roas_day0: 0.8 });
  assert.equal(round2(10 / 3), 3.33);
});

test("empty Meta insights default spend to 0 and account totals round to 2 decimals", () => {
  assert.deepEqual(parseInsightSpend({ data: [] }, "USD"), { spend: 0, currency: "USD" });
  assert.deepEqual(parseInsightSpend({ data: [{ spend: "12.345", account_currency: "usd" }] }, "BRL"), {
    spend: 12.345,
    currency: "USD",
  });
  assert.equal(
    sumMetaSpend({
      act_1: { name: "A", spend_usd: 10.126, currency: "USD" },
      act_2: { name: "B", spend_usd: 1.111, currency: "USD" },
    }),
    11.24,
  );
});

test("row builder keeps renewals out of CAC and ROAS Day-0", () => {
  const row = buildDailyAcquisitionRow({
    date: "2026-12-25",
    metaSpendUsd: 50,
    metaSpendByAccount: { act_1674681317734389: { name: "Conta 1", spend_usd: 50, currency: "USD" } },
    invoices: {
      new_subscriptions_count: 2,
      new_subscriptions_revenue_usd: 58,
      renewals_count: 3,
      renewals_revenue_usd: 237,
    },
    metaSyncStatus: "ok",
    stripeSyncStatus: "ok",
    updatedAt: "2026-12-26T02:55:00.000Z",
  });

  assert.equal(row.cac_usd, 25);
  assert.equal(row.roas_day0, 1.16);
  assert.equal(row.renewals_revenue_usd, 237);
  assert.equal(row.new_subscriptions_revenue_usd, 58);
});

test("CSV serializer escapes commas/quotes and leaves null CAC/ROAS empty", () => {
  const csv = formatDailyAcquisitionCsv([
    {
      date: "2026-12-25",
      meta_spend_usd: 12.3,
      new_subscriptions_count: 2,
      new_subscriptions_revenue_usd: 58,
      cac_usd: 6.15,
      roas_day0: 1.85,
      renewals_count: 1,
      renewals_revenue_usd: 29,
      meta_sync_status: "ok",
      stripe_sync_status: "ok",
    },
    {
      date: "2026-12-24",
      meta_spend_usd: "0",
      new_subscriptions_count: 0,
      new_subscriptions_revenue_usd: 0,
      cac_usd: null,
      roas_day0: null,
      renewals_count: 0,
      renewals_revenue_usd: 0,
      meta_sync_status: 'error: token, "expired"',
      stripe_sync_status: "ok",
    },
  ]);

  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines[0], DAILY_ACQUISITION_CSV_HEADER);
  assert.equal(lines[1], "2026-12-25,12.30,2,58.00,6.15,1.85,1,29.00,ok,ok");
  assert.equal(lines[2], '2026-12-24,0.00,0,0.00,,,0,0.00,"error: token, ""expired""",ok');
});

test("token redaction strips access_token query values and Stripe secrets", () => {
  const redacted = redactSecrets(
    "GET https://graph.facebook.com/v21.0/me/adaccounts?access_token=EAAsupersecrettoken123&limit=100 failed with sk_live_abc123XYZ",
  );
  assert.match(redacted, /access_token=\[redacted\]/);
  assert.doesNotMatch(redacted, /EAAsupersecrettoken123/);
  assert.doesNotMatch(redacted, /sk_live_abc123XYZ/);
  assert.equal(
    syncErrorStatus(new Error("Invalid token access_token=EAAabc123"), "Meta API failed"),
    "error: Invalid token access_token=[redacted]",
  );
});
