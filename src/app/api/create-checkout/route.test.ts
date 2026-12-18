import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";
import {
  GROWTH_MONTHLY_PRICE_ID,
  PRO_ANNUAL_PRICE_ID,
  PRO_MONTHLY_PRICE_ID,
  SCALE_ANNUAL_PRICE_ID,
} from "../../../lib/plans.ts";

process.env.STRIPE_SECRET_KEY = "sk_test_checkout";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { POST } = await import("./route.ts");

let restore = () => {};
const originalEnv = {
  STRIPE_PRICE_ID: process.env.STRIPE_PRICE_ID,
  STRIPE_PRICE_PRO_ANNUAL: process.env.STRIPE_PRICE_PRO_ANNUAL,
  STRIPE_PRICE_GROWTH_MONTHLY: process.env.STRIPE_PRICE_GROWTH_MONTHLY,
};

afterEach(() => {
  restore();
  if (originalEnv.STRIPE_PRICE_ID == null) delete process.env.STRIPE_PRICE_ID;
  else process.env.STRIPE_PRICE_ID = originalEnv.STRIPE_PRICE_ID;
  delete process.env.STRIPE_PRICE_PRO_ANNUAL;
  delete process.env.STRIPE_PRICE_GROWTH_MONTHLY;
});

function post(body: unknown, token?: string) {
  return new NextRequest("http://localhost/api/create-checkout", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
}

function checkoutCalls(calls: FetchCall[]) {
  return calls.filter((call) => call.url.includes("/checkout/sessions"));
}

describe("POST /api/create-checkout", { concurrency: 1 }, () => {
  test("defaults to the live Pro monthly price and never the legacy $39 price", async () => {
    delete process.env.STRIPE_PRICE_ID;
    const installed = installFetch(() => ({ body: { url: "https://checkout.stripe.com/c/pay/cs_test" } }));
    restore = installed.restore;

    const res = await POST(post({}));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.url, "https://checkout.stripe.com/c/pay/cs_test");
    const sent = String(checkoutCalls(installed.calls)[0]?.body);
    assert.match(sent, new RegExp(`line_items\\[0\\]\\[price\\]=${PRO_MONTHLY_PRICE_ID}`));
    assert.doesNotMatch(sent, /price_1TB5IiINXbaHuzvb5n2ABPv6/);
    assert.doesNotMatch(sent, /default_price/);
    assert.match(sent, /metadata%5Bplan_id%5D=pro|metadata\[plan_id\]=pro/);
  });

  test("uses the live annual price when its env var is unset", async () => {
    delete process.env.STRIPE_PRICE_PRO_ANNUAL;
    const installed = installFetch(() => ({ body: { url: "https://checkout.stripe.com/c/pay/cs_annual" } }));
    restore = installed.restore;

    const res = await POST(post({ plan: "pro", interval: "year" }));
    assert.equal(res.status, 200);
    const sent = String(checkoutCalls(installed.calls)[0]?.body);
    assert.match(sent, new RegExp(PRO_ANNUAL_PRICE_ID));
    assert.doesNotMatch(sent, new RegExp(PRO_MONTHLY_PRICE_ID));
  });

  test("rejects an unknown plan instead of charging Pro", async () => {
    const installed = installFetch(() => ({ body: { url: "https://checkout.stripe.com/should-not" } }));
    restore = installed.restore;
    const res = await POST(post({ plan: "enterprise", interval: "month" }));
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.match(body.error, /Unknown plan/);
    assert.equal(checkoutCalls(installed.calls).length, 0);
  });

  test("an env override replaces the live price, and a legacy override does not", async () => {
    process.env.STRIPE_PRICE_GROWTH_MONTHLY = "price_override_growth";
    const installed = installFetch(() => ({ body: { url: "https://checkout.stripe.com/c/pay/cs_growth" } }));
    restore = installed.restore;
    const res = await POST(post({ plan: "growth", interval: "month" }));
    assert.equal(res.status, 200);
    assert.match(String(checkoutCalls(installed.calls)[0]?.body), /price_override_growth/);

    restore();
    process.env.STRIPE_PRICE_GROWTH_MONTHLY = "price_1TB5IiINXbaHuzvb5n2ABPv6";
    const legacy = installFetch(() => ({ body: { url: "https://checkout.stripe.com/c/pay/cs_growth" } }));
    restore = legacy.restore;
    const again = await POST(post({ plan: "growth", interval: "monthly" }));
    assert.equal(again.status, 200);
    const sent = String(checkoutCalls(legacy.calls)[0]?.body);
    assert.match(sent, new RegExp(GROWTH_MONTHLY_PRICE_ID));
    assert.doesNotMatch(sent, /price_1TB5IiINXbaHuzvb5n2ABPv6/);
  });

  test("a signed-in subscriber changes the current subscription instead of opening another", async () => {
    delete process.env.STRIPE_PRICE_ID;
    const installed = installFetch((call) => {
      if (call.url.endsWith("/auth/v1/user")) return { body: { id: "user-1" } };
      if (call.url.includes("/rest/v1/profiles")) {
        if (call.method === "GET") {
          return {
            body: [{
              id: "user-1",
              stripe_customer_id: "cus_1",
              stripe_subscription_id: "sub_1",
              subscription_status: "active",
              credits_used: 400,
              credits_limit: 1000,
              videos_used: 4,
              videos_limit: 20,
            }],
          };
        }
        return { body: {} };
      }
      if (call.method === "GET" && call.url.includes("/subscriptions/sub_1")) {
        return { body: { id: "sub_1", status: "active", items: { data: [{ id: "si_1", price: PRO_MONTHLY_PRICE_ID }] } } };
      }
      if (call.method === "POST" && call.url.includes("/subscriptions/sub_1")) {
        return { body: { id: "sub_1", status: "active", latest_invoice: { amount_paid: 0 } } };
      }
      return { status: 500, body: { error: { message: "unexpected" } } };
    });
    restore = installed.restore;

    const res = await POST(post({ plan: "scale", interval: "year" }, "jwt"));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.updated, true);
    assert.equal(body.plan, "scale");
    assert.equal(body.interval, "year");
    assert.equal(checkoutCalls(installed.calls).length, 0);
    const update = installed.calls.find((call) => call.method === "POST" && call.url.includes("/subscriptions/sub_1"));
    const sent = String(update?.body);
    assert.match(sent, new RegExp(SCALE_ANNUAL_PRICE_ID));
    assert.match(sent, /proration_behavior=always_invoice/);
    assert.doesNotMatch(sent, /default_price/);
    const profilePatch = installed.calls.find((call) => call.method === "PATCH" && call.url.includes("/profiles"));
    const patched = profilePatch?.body as { credits_used: number; credits_limit: number; videos_limit: number; billing_interval: string };
    assert.equal(patched.credits_used, 400);
    assert.equal(patched.credits_limit, 9000);
    assert.equal(patched.videos_limit, 160);
    assert.equal(patched.billing_interval, "year");
  });

  test("a downgrade clamps used credits at the new limit", async () => {
    const installed = installFetch((call) => {
      if (call.url.endsWith("/auth/v1/user")) return { body: { id: "user-1" } };
      if (call.url.includes("/rest/v1/profiles") && call.method === "GET") {
        return {
          body: [{
            id: "user-1",
            stripe_subscription_id: "sub_1",
            subscription_status: "active",
            credits_used: 2500,
            credits_limit: 3000,
            videos_used: 40,
            videos_limit: 60,
          }],
        };
      }
      if (call.method === "GET" && call.url.includes("/subscriptions/")) {
        return { body: { id: "sub_1", status: "active", items: { data: [{ id: "si_1", price: { id: GROWTH_MONTHLY_PRICE_ID } }] } } };
      }
      if (call.method === "POST" && call.url.includes("/subscriptions/")) return { body: { status: "active" } };
      if (call.method === "PATCH") return { body: {} };
      return { status: 500, body: { error: { message: "unexpected" } } };
    });
    restore = installed.restore;

    const res = await POST(post({ plan: "pro", interval: "month" }, "jwt"));
    assert.equal((await res.json()).updated, true);
    const patched = installed.calls.find((call) => call.method === "PATCH")?.body as {
      credits_used: number;
      credits_limit: number;
      videos_used: number;
    };
    assert.equal(patched.credits_limit, 1000);
    assert.equal(patched.credits_used, 1000);
    assert.equal(patched.videos_used, 20);
  });
});
