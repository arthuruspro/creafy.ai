import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";
import { PRO_ANNUAL_PRICE_ID, PRO_MONTHLY_PRICE_ID, SCALE_ANNUAL_PRICE_ID } from "../../../lib/plans.ts";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.STRIPE_SECRET_KEY = "sk_test_webhook";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
process.env.META_CAPI_PIXEL_ID = "pixel-test";
process.env.META_CAPI_TOKEN = "token-test";

const { POST } = await import("./route.ts");

let restore = () => {};
afterEach(() => restore());

function signed(event: unknown) {
  const payload = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", "whsec_test").update(`${timestamp}.${payload}`).digest("hex");
  return new NextRequest("http://localhost/api/stripe-webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": `t=${timestamp},v1=${signature}`,
    },
    body: payload,
  });
}

function profile() {
  return {
    id: "user-1",
    credits_used: 400,
    credits_limit: 1000,
    videos_used: 2,
    videos_limit: 20,
    credits_period_start: null,
    fbp: "fb.1.browser",
    fbc: "fb.1.click",
  };
}

function install(priceId: string) {
  const installed = installFetch((call: FetchCall) => {
    if (call.url.includes("api.stripe.com/v1/subscriptions/")) {
      return {
        body: {
          id: "sub_1",
          status: "active",
          items: { data: [{ price: { id: priceId } }] },
          metadata: { client_ip: "203.0.113.4", user_agent: "TestAgent" },
        },
      };
    }
    if (call.url.includes("api.stripe.com/v1/customers/")) {
      return { body: { email: "buyer@example.com" } };
    }
    if (call.url.includes("/auth/v1/admin/users")) return { body: { id: "user-1" } };
    if (call.url.includes("/auth/v1/magiclink")) return { body: {} };
    if (call.url.includes("/rest/v1/profiles") && call.method === "GET") return { body: [profile()] };
    if (call.url.includes("/rest/v1/profiles") && call.method === "PATCH") return { body: {} };
    if (call.url.includes("/rest/v1/payments") && call.method === "GET") return { body: [] };
    if (call.url.includes("/rest/v1/payments")) return { body: {} };
    if (call.url.includes("graph.facebook.com")) return { body: { events_received: 1 } };
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;
  return installed;
}

function purchaseEvents(calls: FetchCall[]) {
  return calls
    .filter((call) => call.url.includes("graph.facebook.com"))
    .map((call) => (call.body as { data: { event_name: string; event_id: string; custom_data: { value: number; currency: string; content_name?: string } }[] }).data[0]);
}

function profilePatches(calls: FetchCall[]) {
  return calls.filter((call) => call.method === "PATCH" && call.url.includes("/profiles"));
}

describe("POST /api/stripe-webhook", { concurrency: 1 }, () => {
  test("a new annual checkout purchases at the charged amount and stores Pro", async () => {
    const installed = install(PRO_ANNUAL_PRICE_ID);
    const res = await POST(signed({
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_annual",
          customer_email: "buyer@example.com",
          customer: "cus_1",
          subscription: "sub_1",
          amount_total: 23880,
          currency: "usd",
          metadata: { price_id: PRO_ANNUAL_PRICE_ID, fbp: "fb.1.browser", fbc: "fb.1.click" },
          created: Math.floor(Date.now() / 1000),
        },
      },
    }));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as {
      plan: string;
      billing_interval: string;
      credits_limit: number;
      credits_used: number;
      videos_limit: number;
    };
    assert.equal(patch.plan, "pro");
    assert.equal(patch.billing_interval, "year");
    assert.equal(patch.credits_limit, 1000);
    assert.equal(patch.credits_used, 0);
    assert.equal(patch.videos_limit, 20);
    const payment = installed.calls.find((call) => call.method === "POST" && call.url.includes("/payments"));
    assert.equal((payment?.body as { plan_id?: string }).plan_id, "pro");
    const purchase = purchaseEvents(installed.calls);
    assert.equal(purchase.length, 1);
    assert.equal(purchase[0].event_name, "Purchase");
    assert.equal(purchase[0].event_id, "cs_annual");
    assert.deepEqual(purchase[0].custom_data, { value: 238.8, currency: "USD" });
    assert.equal(purchase[0].custom_data.content_name, undefined);
  });

  test("a renewal resets the purchased allowance and does not send Purchase", async () => {
    const installed = install(SCALE_ANNUAL_PRICE_ID);
    const res = await POST(signed({
      id: "evt_2",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_renewal",
          billing_reason: "subscription_cycle",
          amount_paid: 178800,
          currency: "usd",
          customer: "cus_1",
          subscription: "sub_1",
          created: Math.floor(Date.now() / 1000),
        },
      },
    }));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as {
      plan: string;
      credits_limit: number;
      credits_used: number;
      billing_interval: string;
    };
    assert.equal(patch.plan, "scale");
    assert.equal(patch.billing_interval, "year");
    assert.equal(patch.credits_limit, 9000);
    assert.equal(patch.credits_used, 0);
    assert.equal(purchaseEvents(installed.calls).length, 0);
    const payment = installed.calls.find((call) => call.method === "POST" && call.url.includes("/payments"));
    assert.equal((payment?.body as { plan_id?: string; is_renewal?: boolean }).plan_id, "scale");
    assert.equal((payment?.body as { is_renewal?: boolean }).is_renewal, true);
  });

  test("a paid plan change sends Purchase for the amount collected and keeps used credits", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const res = await POST(signed({
      id: "evt_3",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_change",
          billing_reason: "subscription_update",
          amount_paid: 5000,
          currency: "usd",
          customer_email: "buyer@example.com",
          customer: "cus_1",
          subscription: "sub_1",
          created: Math.floor(Date.now() / 1000),
        },
      },
    }));
    assert.equal(res.status, 200);
    assert.equal(profilePatches(installed.calls).length, 0);
    const purchase = purchaseEvents(installed.calls);
    assert.equal(purchase.length, 1);
    assert.equal(purchase[0].event_name, "Purchase");
    assert.equal(purchase[0].event_id, "in_change");
    assert.deepEqual(purchase[0].custom_data, { value: 50, currency: "USD" });
    const payment = installed.calls.find((call) => call.method === "POST" && call.url.includes("/payments"));
    assert.equal((payment?.body as { plan_id?: string; is_renewal?: boolean }).plan_id, "pro");
    assert.equal((payment?.body as { is_renewal?: boolean }).is_renewal, false);
  });

  test("subscription.updated raises the limit and keeps credits already used", async () => {
    const installed = install("price_1Uo5iIINXbaHuzvbLZg46Bci");
    const res = await POST(signed({
      id: "evt_4",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_1",
          customer: "cus_1",
          status: "active",
          cancel_at_period_end: false,
          items: { data: [{ price: "price_1Uo5iIINXbaHuzvbLZg46Bci" }] },
        },
      },
    }));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as {
      plan: string;
      credits_limit: number;
      credits_used: number;
      videos_limit: number;
    };
    assert.equal(patch.plan, "growth");
    assert.equal(patch.credits_limit, 3000);
    assert.equal(patch.credits_used, 400);
    assert.equal(patch.videos_limit, 60);
    assert.equal(purchaseEvents(installed.calls).length, 0);
  });
});
