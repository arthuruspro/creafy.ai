import { NextRequest, NextResponse } from "next/server";
import { pickMetadata, PROFILE_ATTRIBUTION_KEYS, STRIPE_METADATA_KEYS } from "../../../lib/attribution";
import {
  type BillingPlan,
  LEGACY_PRICE_IDS,
  UPDATABLE_SUBSCRIPTION_STATUSES,
  priceIdFor,
  priceIdFromStripe,
  resolvePlanSelection,
  usageAfterPlanChange,
} from "../../../lib/plans";

/*
  Create Checkout Session, or update the signed-in subscriber's current subscription.

  POST /api/create-checkout
  Body: { plan?: "pro" | "growth" | "scale", interval?: "month" | "year", ...attribution }
  Defaults to Pro monthly so the existing pricing button keeps working.

  A Bearer Supabase token with an active subscription updates that subscription
  in place (prorated). It does not open a second subscription.

  Env vars:
  - STRIPE_SECRET_KEY
  - STRIPE_PRICE_ID and STRIPE_PRICE_* optional overrides. Unset vars use the live price ids.
*/

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

type ProfileRow = {
  id?: string;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  subscription_status?: string | null;
  credits_used?: number | null;
  credits_limit?: number | null;
  videos_used?: number | null;
  videos_limit?: number | null;
  credits_period_start?: string | null;
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

function stripeAuthHeader() {
  return `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`;
}

function asCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function appendStripeMetadata(
  parts: string[],
  mode: "subscription" | "payment",
  metadata: Record<string, string>
) {
  const prefixes = ["metadata"];
  if (mode === "subscription") prefixes.push("subscription_data[metadata]");
  if (mode === "payment") prefixes.push("payment_intent_data[metadata]");

  for (const [key, value] of Object.entries(metadata)) {
    if (!value) continue;
    for (const prefix of prefixes) {
      parts.push(`${prefix}[${key}]=${encodeURIComponent(value)}`);
    }
  }
}

async function stripeRequest(path: string, body?: string) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: body == null ? "GET" : "POST",
    headers: {
      Authorization: stripeAuthHeader(),
      ...(body != null ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body,
  });
  const payload = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, payload };
}

function stripeErrorMessage(payload: unknown, fallback: string) {
  const message = (payload as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}

async function supabaseFetch(path: string, options?: RequestInit) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...(options?.headers || {}),
    },
  });
  return res;
}

async function loadProfile(userId: string): Promise<ProfileRow | null> {
  const full = "id,stripe_customer_id,stripe_subscription_id,subscription_status,credits_used,credits_limit,videos_used,videos_limit,credits_period_start";
  const basic = "id,stripe_customer_id,stripe_subscription_id,subscription_status,credits_used,credits_limit,videos_used,videos_limit";
  let res = await supabaseFetch(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=${full}&limit=1`
  );
  if (!res.ok) {
    const err = await res.text();
    if (!err.includes("credits_period_start")) {
      console.error("Profile lookup failed:", err);
      return null;
    }
    console.error("profiles.credits_period_start is missing. Apply the subscription plans migration.");
    res = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=${basic}&limit=1`
    );
    if (!res.ok) {
      console.error("Profile lookup failed:", await res.text());
      return null;
    }
  }
  const rows = await res.json();
  return rows?.[0] || null;
}

async function patchProfile(userId: string, data: Record<string, unknown>) {
  const send = async (body: Record<string, unknown>) => supabaseFetch(
    `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(body),
    }
  );
  const res = await send(data);
  if (res.ok) return;
  const err = await res.text();
  if (!err.includes("billing_interval") && !err.includes("credits_period_start")) {
    console.error("Failed to update profile:", err);
    return;
  }
  console.error("Profile is missing billing columns. Apply the subscription plans migration.");
  const basic = { ...data };
  delete basic.billing_interval;
  delete basic.credits_period_start;
  const retry = await send(basic);
  if (!retry.ok) console.error("Failed to update profile:", await retry.text());
}

async function applyPlanChange(profile: ProfileRow, plan: BillingPlan, status: string) {
  if (!profile.id) return;
  const update: Record<string, unknown> = {
    plan: plan.id,
    billing_interval: plan.interval,
    credits_limit: plan.creditsPerMonth,
    videos_limit: plan.videosPerMonth,
    credits_used: usageAfterPlanChange(
      asCount(profile.credits_used),
      asCount(profile.credits_limit),
      plan.creditsPerMonth
    ),
    videos_used: usageAfterPlanChange(
      asCount(profile.videos_used),
      asCount(profile.videos_limit),
      plan.videosPerMonth
    ),
    subscription_status: status || "active",
    cancel_at_period_end: false,
  };
  if (plan.interval === "year" && !profile.credits_period_start) {
    update.credits_period_start = new Date().toISOString();
  }
  await patchProfile(profile.id, update);
}

async function updateSubscription(
  profile: ProfileRow,
  plan: BillingPlan,
  priceId: string,
  metadata: Record<string, string>
) {
  const subscriptionId = profile.stripe_subscription_id || "";
  const loaded = await stripeRequest(`subscriptions/${encodeURIComponent(subscriptionId)}`);
  if (loaded.status === 404) return null;
  if (!loaded.ok) {
    console.error("Stripe subscription lookup failed:", stripeErrorMessage(loaded.payload, "lookup failed"));
    return json({ error: "Failed to load the current subscription" }, 502);
  }

  const subscription = loaded.payload as {
    status?: string;
    items?: { data?: { id?: string; price?: unknown }[] };
  };
  if (!UPDATABLE_SUBSCRIPTION_STATUSES.has(subscription.status || "")) return null;

  const item = subscription.items?.data?.[0];
  const itemId = item?.id || "";
  const currentPrice = priceIdFromStripe(item?.price);
  if (!itemId) {
    return json({ error: "The current subscription has no item to update" }, 409);
  }
  if (currentPrice === priceId) {
    return json({ updated: true, unchanged: true, plan: plan.id, interval: plan.interval });
  }

  const body = [
    `items[0][id]=${encodeURIComponent(itemId)}`,
    `items[0][price]=${encodeURIComponent(priceId)}`,
    "proration_behavior=always_invoice",
    "payment_behavior=pending_if_incomplete",
    "cancel_at_period_end=false",
    "expand[]=latest_invoice",
  ];
  for (const [key, value] of Object.entries(metadata)) {
    if (!value) continue;
    body.push(`metadata[${key}]=${encodeURIComponent(value)}`);
  }

  const updated = await stripeRequest(`subscriptions/${encodeURIComponent(subscriptionId)}`, body.join("&"));
  if (!updated.ok) {
    console.error("Stripe subscription update failed:", stripeErrorMessage(updated.payload, "update failed"));
    return json({ error: "Failed to change plan" }, 502);
  }

  const next = updated.payload as {
    status?: string;
    pending_update?: unknown;
    latest_invoice?: { hosted_invoice_url?: string; amount_paid?: number } | string | null;
  };
  const invoice = next.latest_invoice && typeof next.latest_invoice === "object" ? next.latest_invoice : null;
  if (next.pending_update) {
    if (invoice?.hosted_invoice_url) return json({ url: invoice.hosted_invoice_url, pending: true });
    return json({ error: "Payment is required to change plans." }, 402);
  }

  await applyPlanChange(profile, plan, next.status || "active");
  return json({ updated: true, plan: plan.id, interval: plan.interval });
}

async function signedInProfile(token: string): Promise<{ profile: ProfileRow | null } | NextResponse> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return json({ error: "Server error" }, 500);
  }
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
  });
  if (!userRes.ok) return json({ error: "Invalid token" }, 401);
  const user = await userRes.json();
  if (!user?.id) return json({ error: "Invalid token" }, 401);
  return { profile: await loadProfile(user.id) };
}

async function createCheckoutSession(
  priceId: string,
  metadata: Record<string, string>,
  customerId: string
) {
  const mode = "subscription" as const;
  const bodyParts = [
    `mode=${mode}`,
    `line_items[0][price]=${priceId}`,
    "line_items[0][quantity]=1",
    "success_url=" + encodeURIComponent("https://app.creafy.ai?checkout=success&session_id={CHECKOUT_SESSION_ID}"),
    "cancel_url=" + encodeURIComponent("https://creafy.ai/pricing"),
    "allow_promotion_codes=true",
  ];
  if (customerId) bodyParts.push(`customer=${encodeURIComponent(customerId)}`);
  appendStripeMetadata(bodyParts, mode, metadata);

  const created = await stripeRequest("checkout/sessions", bodyParts.join("&"));
  if (!created.ok || !created.payload?.url) {
    console.error("Stripe create session error:", stripeErrorMessage(created.payload, "create failed"));
    return json({ error: "Failed to create checkout" }, 500);
  }
  return json({ url: created.payload.url });
}

export async function POST(req: NextRequest) {
  try {
    if (!STRIPE_SECRET_KEY) {
      console.error("Missing STRIPE_SECRET_KEY");
      return json({ error: "Server error" }, 500);
    }

    const raw: Record<string, unknown> = {};
    try {
      const body = await req.json();
      if (body && typeof body === "object") {
        if (body.utm && typeof body.utm === "object") Object.assign(raw, body.utm);
        for (const key of PROFILE_ATTRIBUTION_KEYS) {
          if (body[key]) raw[key] = body[key];
        }
        if (body.plan != null) raw.plan = body.plan;
        if (body.interval != null) raw.interval = body.interval;
      }
    } catch {
      // Checkout still works when the browser sends no body.
    }

    const selected = resolvePlanSelection(raw.plan, raw.interval);
    if (!selected.ok) return json({ error: selected.error }, 400);
    const plan = selected.plan;
    const priceId = priceIdFor(plan);
    if (!priceId || LEGACY_PRICE_IDS.has(priceId)) {
      console.error(`Refusing legacy or empty price for ${plan.id} ${plan.interval}`);
      return json({ error: "Checkout price is not available." }, 500);
    }

    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "";
    const metadata = {
      ...pickMetadata(
        {
          ...raw,
          client_ip: clientIp,
          user_agent: req.headers.get("user-agent") || "",
        },
        STRIPE_METADATA_KEYS
      ),
      plan_id: plan.id,
      billing_interval: plan.interval,
      price_id: priceId,
    };

    let customerId = "";
    const header = req.headers.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (token) {
      const signedIn = await signedInProfile(token);
      if (signedIn instanceof NextResponse) return signedIn;
      const profile = signedIn.profile;
      customerId = profile?.stripe_customer_id || "";
      if (profile?.stripe_subscription_id) {
        const changed = await updateSubscription(profile, plan, priceId, metadata);
        if (changed) return changed;
      }
    }

    return createCheckoutSession(priceId, metadata, customerId);
  } catch (error) {
    console.error("create-checkout error:", error);
    return json({ error: "Server error" }, 500);
  }
}
