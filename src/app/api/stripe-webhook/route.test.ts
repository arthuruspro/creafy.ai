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

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function touchesVideos(calls: FetchCall[]) {
  return calls.some((call) => call.url.includes("/rest/v1/videos") || call.url.includes("/storage/v1/"));
}

function storageDelete(calls: FetchCall[]) {
  const call = calls.find((item) => item.method === "DELETE" && item.url.includes(`/storage/v1/object/creafy-uploads`));
  const prefixes = (call?.body as { prefixes?: string[] } | undefined)?.prefixes;
  return prefixes || [];
}

function subscriptionEvent(
  type: string,
  object: Record<string, unknown>,
  previous?: Record<string, unknown>,
) {
  return {
    id: `evt_${type}`,
    type,
    data: {
      object: { id: "sub_1", customer: "cus_1", ...object },
      ...(previous ? { previous_attributes: previous } : {}),
    },
  };
}

function installVideos() {
  const installed = installFetch((call: FetchCall) => {
    if (call.url.includes("/rest/v1/profiles") && call.method === "GET") {
      return { body: [{ ...profile(), id: USER }] };
    }
    if (call.url.includes("/rest/v1/profiles") && call.method === "PATCH") return { body: {} };
    if (call.url.includes("/rest/v1/videos") && call.method === "GET") {
      return {
        body: [{
          source_video_path: `${USER}/video-a.mp4`,
          face_image_path: `${USER}/face_image-a.jpg`,
          swapped_audio_path: `${USER}/../admin-swaps/secret.mp4`,
          video_url: "https://files.heygen.ai/out.mp4",
          thumbnail_url: `https://example.supabase.co/storage/v1/object/sign/creafy-uploads/${OTHER}/thumb.png?token=abc`,
          face_swapped_video_url: `https://example.supabase.co/storage/v1/object/sign/creafy-uploads/${encodeURIComponent(USER)}/voice-swap-1.mp3?token=abc`,
        }],
      };
    }
    if (call.url.includes("/rest/v1/videos") && call.method === "DELETE") return { body: {} };
    if (call.url.includes("/storage/v1/object/list/creafy-uploads")) {
      const prefix = (call.body as { prefix?: string }).prefix;
      if (prefix === USER) {
        return {
          body: [
            { name: "video-a.mp4", id: "obj-1" },
            { name: "product_image-b.png", id: "obj-2" },
            { name: "nested", id: null },
          ],
        };
      }
      if (prefix === `${USER}/nested`) return { body: [{ name: "clip.mp4", id: "obj-3" }] };
      return { status: 500, body: { error: "unexpected prefix" } };
    }
    if (call.method === "DELETE" && call.url.includes("/storage/v1/object/creafy-uploads")) return { body: [] };
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;
  return installed;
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
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("a customer confirming cancel-at-period-end deletes videos and stored files", async () => {
    const installed = installVideos();
    const requestedAt = 1_700_000_000;
    const periodEnd = requestedAt + 20 * 24 * 60 * 60;
    const res = await POST(signed(subscriptionEvent("customer.subscription.updated", {
      status: "active",
      cancel_at_period_end: true,
      cancel_at: periodEnd,
      canceled_at: requestedAt,
      cancellation_details: { reason: "cancellation_requested" },
    }, {
      cancel_at_period_end: false,
      cancel_at: null,
      canceled_at: null,
    })));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as { subscription_status: string; cancel_at_period_end: boolean };
    assert.equal(patch.subscription_status, "active");
    assert.equal(patch.cancel_at_period_end, true);
    const removed = storageDelete(installed.calls);
    assert.deepEqual(removed.sort(), [
      `${USER}/face_image-a.jpg`,
      `${USER}/nested/clip.mp4`,
      `${USER}/product_image-b.png`,
      `${USER}/video-a.mp4`,
      `${USER}/voice-swap-1.mp3`,
    ]);
    assert.equal(removed.some((path) => path.includes("admin-swaps") || path.includes("heygen") || path.startsWith(`${OTHER}/`)), false);
    const rowDelete = installed.calls.find((call) => call.method === "DELETE" && call.url.includes("/rest/v1/videos"));
    assert.equal(rowDelete?.url.includes(`user_id=eq.${encodeURIComponent(USER)}`), true);
    const listed = installed.calls.filter((call) => call.url.includes("/storage/v1/object/list/"));
    assert.deepEqual(listed.map((call) => (call.body as { prefix: string }).prefix), [USER, `${USER}/nested`]);
    const patchAt = installed.calls.findIndex((call) => call.method === "PATCH" && call.url.includes("/profiles"));
    const deleteAt = installed.calls.findIndex((call) => call.method === "DELETE" && call.url.includes("/storage/v1/object/"));
    assert.ok(patchAt !== -1 && patchAt < deleteAt);
  });

  test("an immediate customer cancellation deletes videos and keeps the canceled billing update", async () => {
    const installed = installVideos();
    const now = 1_700_000_000;
    const res = await POST(signed(subscriptionEvent("customer.subscription.deleted", {
      status: "canceled",
      cancel_at_period_end: false,
      cancel_at: null,
      canceled_at: now,
      ended_at: now,
      cancellation_details: { reason: "cancellation_requested" },
    })));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as {
      subscription_status: string;
      cancel_at_period_end: boolean;
      videos_limit: number;
      credits_limit: number;
    };
    assert.equal(patch.subscription_status, "canceled");
    assert.equal(patch.cancel_at_period_end, false);
    assert.equal(patch.videos_limit, 0);
    assert.equal(patch.credits_limit, 0);
    assert.equal(storageDelete(installed.calls).length > 0, true);
    assert.equal(installed.calls.some((call) => call.method === "DELETE" && call.url.includes("/rest/v1/videos")), true);
  });

  test("cancel_at_period_end from a payment failure does not delete videos", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const res = await POST(signed(subscriptionEvent("customer.subscription.updated", {
      status: "active",
      cancel_at_period_end: true,
      cancellation_details: { reason: "payment_failed" },
    }, {
      cancel_at_period_end: false,
    })));
    assert.equal(res.status, 200);
    assert.equal((profilePatches(installed.calls)[0]?.body as { cancel_at_period_end: boolean }).cancel_at_period_end, true);
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("a payment-failure cancellation does not delete videos", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const now = 1_700_000_000;
    const res = await POST(signed(subscriptionEvent("customer.subscription.deleted", {
      status: "canceled",
      cancel_at_period_end: false,
      canceled_at: now,
      ended_at: now,
      cancellation_details: { reason: "payment_failed" },
    })));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as {
      subscription_status: string;
      videos_limit: number;
      credits_limit: number;
    };
    assert.equal(patch.subscription_status, "canceled");
    assert.equal(patch.videos_limit, 0);
    assert.equal(patch.credits_limit, 0);
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("a cancellation without a customer request reason does not delete videos", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const res = await POST(signed(subscriptionEvent("customer.subscription.deleted", {
      status: "canceled",
      cancel_at_period_end: false,
      cancellation_details: { reason: null },
    })));
    assert.equal(res.status, 200);
    assert.equal((profilePatches(installed.calls)[0]?.body as { subscription_status: string }).subscription_status, "canceled");
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("the later end of a scheduled cancellation does not delete videos", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const requestedAt = 1_700_000_000;
    const periodEnd = requestedAt + 20 * 24 * 60 * 60;
    const res = await POST(signed(subscriptionEvent("customer.subscription.deleted", {
      status: "canceled",
      cancel_at_period_end: false,
      cancel_at: periodEnd,
      canceled_at: requestedAt,
      ended_at: periodEnd,
      cancellation_details: { reason: "cancellation_requested" },
    })));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as { subscription_status: string; videos_limit: number };
    assert.equal(patch.subscription_status, "canceled");
    assert.equal(patch.videos_limit, 0);
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("cancel_at_period_end without a new customer confirmation does not delete videos", async () => {
    const installed = install(PRO_MONTHLY_PRICE_ID);
    const res = await POST(signed(subscriptionEvent("customer.subscription.updated", {
      status: "active",
      cancel_at_period_end: true,
      cancellation_details: { reason: "cancellation_requested" },
    })));
    assert.equal(res.status, 200);
    assert.equal((profilePatches(installed.calls)[0]?.body as { cancel_at_period_end: boolean }).cancel_at_period_end, true);
    assert.equal(touchesVideos(installed.calls), false);
  });

  test("a pause_collection update does not delete videos or stored files", async () => {
    const installed = installVideos();
    const resumesAt = 1_700_000_000 + 8 * 7 * 24 * 60 * 60;
    const res = await POST(signed(subscriptionEvent("customer.subscription.updated", {
      status: "active",
      cancel_at_period_end: false,
      pause_collection: { behavior: "void", resumes_at: resumesAt },
    }, {
      pause_collection: null,
    })));
    assert.equal(res.status, 200);
    const patch = profilePatches(installed.calls)[0]?.body as { subscription_status: string; cancel_at_period_end: boolean };
    assert.equal(patch.subscription_status, "active");
    assert.equal(patch.cancel_at_period_end, false);
    assert.equal(touchesVideos(installed.calls), false);
    assert.equal(storageDelete(installed.calls).length, 0);
  });
});
