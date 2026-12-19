import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { NextRequest } from "next/server";
import { installFetch, type FetchCall } from "../../../test/fetch-mock.ts";

process.env.STRIPE_SECRET_KEY = "sk_test_retention";
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";

const { GET, OPTIONS, POST } = await import("./route.ts");

const USER = "11111111-1111-4111-8111-111111111111";
const WEEK_SECONDS = 7 * 24 * 60 * 60;
const NOW = 1_800_000_000;
const PERIOD_END = NOW + 10 * 24 * 60 * 60;

let restore = () => {};
const originalNow = Date.now;
afterEach(() => {
  restore();
  Date.now = originalNow;
});

function freezeNow(unix = NOW) {
  Date.now = () => unix * 1000;
}

function get(token?: string) {
  return new NextRequest("http://localhost/api/subscription-retention", {
    method: "GET",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function post(body: unknown, token = "session-token") {
  return new NextRequest("http://localhost/api/subscription-retention", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function activeSub(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    status: "active",
    current_period_end: PERIOD_END,
    pause_collection: null,
    metadata: { plan_id: "pro" },
    items: { data: [{ price: { recurring: { interval: "month" } } }] },
    ...overrides,
  };
}

function install(options: {
  profile?: Record<string, unknown> | null;
  subscription?: Record<string, unknown> | null;
  listed?: Record<string, unknown>[];
  coupon?: "present" | "missing";
  unauthorized?: boolean;
} = {}) {
  const profile = options.profile === undefined
    ? { stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" }
    : options.profile;
  const subscription = options.subscription === undefined ? activeSub() : options.subscription;
  const installed = installFetch((call: FetchCall) => {
    if (call.url.includes("/auth/v1/user")) {
      if (options.unauthorized) return { status: 401, body: { error: "invalid" } };
      return { body: { id: USER } };
    }
    if (call.url.includes("/rest/v1/profiles")) {
      return { body: profile ? [profile] : [] };
    }
    if (call.method === "GET" && call.url.includes("/v1/subscriptions/sub_1")) {
      if (!subscription) return { status: 404, body: { error: { code: "resource_missing" } } };
      return { body: subscription };
    }
    if (call.method === "GET" && call.url.includes("/v1/subscriptions?")) {
      const status = new URL(call.url).searchParams.get("status");
      const rows = (options.listed || []).filter((row) => !status || row.status === status);
      return { body: { data: rows } };
    }
    if (call.method === "POST" && call.url.includes("/v1/subscriptions/")) {
      return { body: { id: "sub_1", status: "active" } };
    }
    if (call.method === "GET" && call.url.includes("/v1/coupons/creafy_retention_50_once")) {
      if (options.coupon === "missing") {
        return { status: 404, body: { error: { code: "resource_missing" } } };
      }
      return { body: { id: "creafy_retention_50_once", percent_off: 50, duration: "once" } };
    }
    if (call.method === "POST" && call.url.endsWith("/v1/coupons")) {
      return { body: { id: "creafy_retention_50_once", percent_off: 50, duration: "once" } };
    }
    return { status: 500, body: { error: "unexpected" } };
  });
  restore = installed.restore;
  return installed;
}

function stripePosts(calls: FetchCall[]) {
  return calls.filter((call) => call.method === "POST" && call.url.includes("api.stripe.com"));
}

describe("GET /api/subscription-retention", { concurrency: 1 }, () => {
  test("OPTIONS allows the app origin", async () => {
    const res = await OPTIONS();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.match(res.headers.get("access-control-allow-methods") || "", /GET/);
  });

  test("returns the active subscription snapshot", async () => {
    install();
    const res = await GET(get("session-token"));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://app.creafy.ai");
    assert.deepEqual(body, {
      hasSubscription: true,
      status: "active",
      currentPeriodEnd: new Date(PERIOD_END * 1000).toISOString(),
      isPaused: false,
      resumesAt: null,
      canOfferDiscount: true,
      planInterval: "month",
    });
  });

  test("reports a paused subscription and its resume time", async () => {
    const resumesAt = PERIOD_END + 4 * WEEK_SECONDS;
    install({
      subscription: activeSub({
        pause_collection: { behavior: "void", resumes_at: resumesAt },
        items: { data: [{ price: { recurring: { interval: "year" } } }] },
      }),
    });
    const body = await (await GET(get("session-token"))).json();
    assert.equal(body.hasSubscription, true);
    assert.equal(body.isPaused, true);
    assert.equal(body.resumesAt, resumesAt);
    assert.equal(body.planInterval, "year");
    assert.equal(body.canOfferDiscount, true);
  });

  test("hides the discount after it has already been used", async () => {
    install({
      subscription: activeSub({ metadata: { retention_50_used: "true", plan_id: "growth" } }),
    });
    const body = await (await GET(get("session-token"))).json();
    assert.equal(body.canOfferDiscount, false);
  });

  test("returns hasSubscription false when the user has no active subscription", async () => {
    install({
      profile: { stripe_customer_id: "cus_1", stripe_subscription_id: null },
      subscription: null,
      listed: [],
    });
    const res = await GET(get("session-token"));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, {
      hasSubscription: false,
      status: null,
      currentPeriodEnd: null,
      isPaused: false,
      resumesAt: null,
      canOfferDiscount: false,
      planInterval: "month",
    });
  });

  test("falls back to listing customer subscriptions when the stored id is missing", async () => {
    const installed = install({
      profile: { stripe_customer_id: "cus_1", stripe_subscription_id: null },
      subscription: null,
      listed: [activeSub({ status: "trialing" })],
    });
    const body = await (await GET(get("session-token"))).json();
    assert.equal(body.hasSubscription, true);
    assert.equal(body.status, "trialing");
    assert.equal(
      installed.calls.some((call) => call.url.includes("/v1/subscriptions?") && call.url.includes("customer=cus_1")),
      true,
    );
  });

  test("rejects a missing or invalid bearer token", async () => {
    const missing = install();
    const noAuth = await GET(get());
    assert.equal(noAuth.status, 401);
    assert.equal((await noAuth.json()).error, "Unauthorized");
    assert.equal(missing.calls.length, 0);

    install({ unauthorized: true });
    const invalid = await GET(get("bad-token"));
    assert.equal(invalid.status, 401);
    assert.equal((await invalid.json()).error, "Invalid token");
  });
});

describe("POST /api/subscription-retention pause", { concurrency: 1 }, () => {
  for (const weeks of [2, 4, 8] as const) {
    test(`pauses for ${weeks} weeks after the paid period ends`, async () => {
      freezeNow();
      const installed = install();
      const res = await POST(post({ action: "pause", weeks }));
      const body = await res.json();
      const resumesAt = PERIOD_END + weeks * WEEK_SECONDS;
      assert.equal(res.status, 200);
      assert.deepEqual(body, {
        ok: true,
        action: "pause",
        weeks,
        resumesAt,
        resumeDate: new Date(resumesAt * 1000).toISOString(),
      });
      const update = stripePosts(installed.calls).find((call) => call.url.includes("/subscriptions/sub_1"));
      const sent = String(update?.body);
      assert.match(sent, /pause_collection\[behavior\]=void/);
      assert.match(sent, new RegExp(`pause_collection\\[resumes_at\\]=${resumesAt}`));
    });
  }

  test("starts the pause from now when the paid period has already ended", async () => {
    freezeNow();
    const installed = install({
      subscription: activeSub({ current_period_end: NOW - 60 }),
    });
    const res = await POST(post({ action: "pause", weeks: 2 }));
    const body = await res.json();
    const resumesAt = NOW + 2 * WEEK_SECONDS;
    assert.equal(res.status, 200);
    assert.equal(body.resumesAt, resumesAt);
    const sent = String(stripePosts(installed.calls)[0]?.body);
    assert.match(sent, new RegExp(`pause_collection\\[resumes_at\\]=${resumesAt}`));
  });

  test("rejects pause lengths other than 2, 4, or 8 weeks", async () => {
    for (const weeks of [1, 3, 6, 12, "4", null]) {
      const installed = install();
      const res = await POST(post({ action: "pause", weeks }));
      assert.equal(res.status, 400, String(weeks));
      assert.equal((await res.json()).error, "weeks must be 2, 4, or 8");
      assert.equal(stripePosts(installed.calls).length, 0);
    }
  });

  test("rejects pause when the caller is unauthorized", async () => {
    const installed = install();
    const res = await POST(new NextRequest("http://localhost/api/subscription-retention", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "pause", weeks: 2 }),
    }));
    assert.equal(res.status, 401);
    assert.equal(installed.calls.length, 0);
  });
});

describe("POST /api/subscription-retention apply_discount", { concurrency: 1 }, () => {
  test("creates the deterministic coupon when it is missing and marks the subscription", async () => {
    const installed = install({ coupon: "missing" });
    const res = await POST(post({ action: "apply_discount" }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, { ok: true, action: "apply_discount", percentOff: 50 });

    const created = stripePosts(installed.calls).find((call) => call.url.endsWith("/v1/coupons"));
    const createdBody = String(created?.body);
    assert.match(createdBody, /id=creafy_retention_50_once/);
    assert.match(createdBody, /percent_off=50/);
    assert.match(createdBody, /duration=once/);
    assert.match(createdBody, /name=Creafy(?:%20|\+)50%25(?:%20|\+)Off(?:%20|\+)Retention/);

    const update = stripePosts(installed.calls).find((call) => call.url.includes("/subscriptions/sub_1"));
    const sent = String(update?.body);
    assert.match(sent, /discounts\[0\]\[coupon\]=creafy_retention_50_once/);
    assert.match(sent, /metadata\[retention_50_used\]=true/);
    assert.match(sent, /metadata\[plan_id\]=pro/);
  });

  test("reuses the coupon when it already exists", async () => {
    const installed = install({ coupon: "present" });
    const res = await POST(post({ action: "apply_discount" }));
    assert.equal(res.status, 200);
    assert.equal(
      stripePosts(installed.calls).some((call) => call.url.endsWith("/v1/coupons")),
      false,
    );
    const update = stripePosts(installed.calls).find((call) => call.url.includes("/subscriptions/sub_1"));
    assert.match(String(update?.body), /discounts\[0\]\[coupon\]=creafy_retention_50_once/);
    assert.match(String(update?.body), /metadata\[retention_50_used\]=true/);
  });

  test("returns 409 when the retention discount was already used", async () => {
    const installed = install({
      subscription: activeSub({ metadata: { retention_50_used: "true" } }),
    });
    const res = await POST(post({ action: "apply_discount" }));
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: "Retention discount already used on this subscription" });
    assert.equal(stripePosts(installed.calls).length, 0);
  });
});
