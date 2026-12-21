import assert from "node:assert/strict";
import test from "node:test";
import { failVideoAndRefundCredits, refundCredits } from "./credit-ledger.ts";

test("failVideoAndRefundCredits refunds once even when two polls claim the same failure", async () => {
  const row = {
    id: "video-1",
    user_id: "user-1",
    credits_charged: 40,
    credits_refunded: false,
    status: "processing",
  };
  const refunds: unknown[] = [];

  const supabaseFetch = async (path: string, options: RequestInit = {}) => {
    const body = options.body ? JSON.parse(String(options.body)) : null;
    if (path.includes("credits_refunded=eq.false")) {
      if (row.credits_refunded || row.credits_charged <= 0) return Response.json([]);
      Object.assign(row, body, { credits_refunded: true });
      return Response.json([{ ...row }]);
    }
    if (path.includes("/rpc/refund_credits")) {
      refunds.push(body);
      return Response.json({ success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 });
    }
    if (path.includes("/rest/v1/videos")) {
      Object.assign(row, body);
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: "unmocked" }, { status: 500 });
  };

  const first = await failVideoAndRefundCredits(supabaseFetch, "video-1", {
    status: "failed",
    error_message: "provider failed",
  });
  const second = await failVideoAndRefundCredits(supabaseFetch, "video-1", {
    status: "failed",
    error_message: "provider failed",
  });

  assert.equal(first, true);
  assert.equal(second, true);
  assert.equal(row.credits_refunded, true);
  assert.equal(refunds.length, 1);
  assert.deepEqual(refunds[0], { p_user_id: "user-1", p_amount: 40 });
});

test("refundCredits does not retry a successful RPC", async () => {
  let calls = 0;
  const result = await refundCredits(async () => {
    calls += 1;
    return Response.json({ success: true, credits_used: 0, credits_limit: 1000, credits_remaining: 1000 });
  }, "user-1", 12);
  assert.equal(result, "applied");
  assert.equal(calls, 1);
});
