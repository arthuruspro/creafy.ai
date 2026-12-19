import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  budgetNeedsConfirm,
  dollarsToCents,
  hasCampaignBudget,
  parseBudgetAmount,
  parseBudgetSnapshot,
  parseBudgetUpdateBody,
} from "./budget.ts";

describe("Grow budget helpers", () => {
  test("converts dollars to integer cents", () => {
    assert.equal(dollarsToCents(50), 5000);
    assert.equal(dollarsToCents(1), 100);
  });

  test("treats missing or zero campaign budgets as ABO", () => {
    assert.equal(hasCampaignBudget(parseBudgetSnapshot({ daily_budget: "0", lifetime_budget: "0" })), false);
    assert.equal(hasCampaignBudget(parseBudgetSnapshot({ daily_budget: "2500" })), true);
  });

  test("rejects invalid, zero, and sub-dollar amounts", () => {
    assert.equal(parseBudgetAmount("abc"), null);
    assert.match((parseBudgetUpdateBody({
      ad_account_id: "act_1",
      object_id: "123",
      object_type: "campaign",
      budget_kind: "daily_budget",
      amount: 0,
    }) as { error: string }).error, /mínimo/);
    assert.match((parseBudgetUpdateBody({
      ad_account_id: "act_1",
      object_id: "123",
      object_type: "campaign",
      budget_kind: "daily_budget",
      amount: -5,
    }) as { error: string }).error, /mínimo/);
    assert.match((parseBudgetUpdateBody({
      ad_account_id: "act_1",
      object_id: "123",
      object_type: "campaign",
      budget_kind: "daily_budget",
      amount: 0.5,
    }) as { error: string }).error, /mínimo/);
  });

  test("requires confirmation above 2x or the daily ceiling", () => {
    assert.equal(budgetNeedsConfirm({ kind: "daily_budget", currentCents: 5000, nextCents: 9000 }), false);
    assert.equal(budgetNeedsConfirm({ kind: "daily_budget", currentCents: 5000, nextCents: 10001 }), true);
    assert.equal(budgetNeedsConfirm({ kind: "daily_budget", currentCents: 10000, nextCents: 50100 }), true);
    assert.equal(budgetNeedsConfirm({ kind: "lifetime_budget", currentCents: 20000, nextCents: 20000 }), false);
  });
});
