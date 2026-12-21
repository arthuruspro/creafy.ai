import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

test("POST /api/credit-quote returns the exact pre-click cost without charging", async () => {
  const installed = installFetch((call: FetchCall) => {
    if (call.url.endsWith("/auth/v1/user")) return { body: { id: "user-1" } };
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;

  const res = await POST(new NextRequest("http://localhost/api/credit-quote", {
    method: "POST",
    headers: { authorization: "Bearer jwt", "content-type": "application/json" },
    body: JSON.stringify({ feature: "product_ad", script: "a".repeat(15), quality: "ultra" }),
  }));
  assert.deepEqual(await res.json(), {
    feature: "product_ad",
    quality: "ultra",
    billed_seconds: 4,
    credits_required: 36,
    estimated_cost_usd: 0.3596,
  });
  assert.equal(installed.calls.some((call) => call.url.includes("deduct_credits")), false);
});
