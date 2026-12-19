import { NextRequest, NextResponse } from "next/server";

/*
  Subscription retention — Disney+-style pause or 50% off the next cycle
  for a signed-in subscriber who is about to cancel.

  GET  /api/subscription-retention
  POST /api/subscription-retention  { action: "pause", weeks: 2 | 4 | 8 }
  POST /api/subscription-retention  { action: "apply_discount" }

  Env vars: STRIPE_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || "").trim();
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const PAUSE_WEEKS = new Set([2, 4, 8]);
const WEEK_SECONDS = 7 * 24 * 60 * 60;
const RETENTION_COUPON_ID = "creafy_retention_50_once";
const RETENTION_COUPON_NAME = "Creafy 50% Off Retention";
const ACTIVE_STATUSES = new Set(["active", "trialing"]);

type StripeSubscription = {
  id?: string;
  status?: string;
  current_period_end?: number;
  pause_collection?: { behavior?: string; resumes_at?: number | null } | null;
  metadata?: Record<string, string> | null;
  items?: {
    data?: {
      current_period_end?: number;
      price?: { recurring?: { interval?: string } | null } | string | null;
    }[];
  };
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: unknown, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

function stripeAuthHeader() {
  return `Basic ${btoa(STRIPE_SECRET_KEY + ":")}`;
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

function stripeErrorCode(payload: unknown): string {
  const code = (payload as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : "";
}

function isMissingResource(status: number, payload: unknown): boolean {
  return status === 404 || stripeErrorCode(payload) === "resource_missing";
}

function unixSeconds(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function periodEndUnix(subscription: StripeSubscription): number {
  return (
    unixSeconds(subscription.current_period_end) ||
    unixSeconds(subscription.items?.data?.[0]?.current_period_end)
  );
}

function periodEndIso(subscription: StripeSubscription): string | null {
  const unix = periodEndUnix(subscription);
  return unix ? new Date(unix * 1000).toISOString() : null;
}

function planInterval(subscription: StripeSubscription): string {
  const price = subscription.items?.data?.[0]?.price;
  if (price && typeof price === "object") {
    const interval = price.recurring?.interval;
    if (typeof interval === "string" && interval) return interval;
  }
  return "month";
}

function isUsableSubscription(subscription: StripeSubscription | null | undefined): subscription is StripeSubscription {
  return !!subscription?.id && ACTIVE_STATUSES.has(subscription.status || "");
}

function retentionSnapshot(subscription: StripeSubscription) {
  return {
    hasSubscription: true,
    status: subscription.status || null,
    currentPeriodEnd: periodEndIso(subscription),
    isPaused: Boolean(subscription.pause_collection),
    resumesAt: subscription.pause_collection?.resumes_at ?? null,
    canOfferDiscount: subscription.metadata?.retention_50_used !== "true",
    planInterval: planInterval(subscription),
  };
}

function emptySnapshot() {
  return {
    hasSubscription: false,
    status: null,
    currentPeriodEnd: null,
    isPaused: false,
    resumesAt: null,
    canOfferDiscount: false,
    planInterval: "month",
  };
}

async function authenticate(req: NextRequest): Promise<{ userId: string } | NextResponse> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const token = authHeader.split(" ")[1];
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
  });
  if (!userRes.ok) {
    return jsonResponse({ error: "Invalid token" }, 401);
  }
  const user = await userRes.json();
  if (!user?.id) return jsonResponse({ error: "Invalid token" }, 401);
  return { userId: user.id };
}

async function loadProfile(userId: string): Promise<{
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
} | null> {
  const profileRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id,stripe_subscription_id`,
    {
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
    }
  );
  if (!profileRes.ok) {
    console.error("Failed to load profile:", await profileRes.text());
    return null;
  }
  const profiles = await profileRes.json();
  return profiles?.[0] || null;
}

async function retrieveSubscription(subscriptionId: string): Promise<StripeSubscription | null> {
  const loaded = await stripeRequest(`subscriptions/${encodeURIComponent(subscriptionId)}`);
  if (loaded.status === 404) return null;
  if (!loaded.ok) {
    console.error("Stripe subscription lookup failed:", loaded.status);
    throw new Error("subscription lookup failed");
  }
  return (loaded.payload || null) as StripeSubscription | null;
}

async function listCustomerSubscription(customerId: string): Promise<StripeSubscription | null> {
  for (const status of ["active", "trialing"] as const) {
    const listed = await stripeRequest(
      `subscriptions?customer=${encodeURIComponent(customerId)}&status=${status}&limit=1`
    );
    if (!listed.ok) {
      console.error("Stripe subscription list failed:", listed.status);
      throw new Error("subscription list failed");
    }
    const first = (listed.payload as { data?: StripeSubscription[] } | null)?.data?.[0];
    if (isUsableSubscription(first)) return first;
  }
  return null;
}

async function loadActiveSubscription(profile: {
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
}): Promise<StripeSubscription | null> {
  const subscriptionId = (profile.stripe_subscription_id || "").trim();
  if (subscriptionId) {
    const stored = await retrieveSubscription(subscriptionId);
    if (isUsableSubscription(stored)) return stored;
  }
  const customerId = (profile.stripe_customer_id || "").trim();
  if (!customerId) return null;
  return listCustomerSubscription(customerId);
}

async function resolveSubscriber(req: NextRequest): Promise<
  | { subscription: StripeSubscription | null }
  | NextResponse
> {
  if (!STRIPE_SECRET_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing env vars for subscription-retention");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const auth = await authenticate(req);
  if (auth instanceof NextResponse) return auth;

  const profile = await loadProfile(auth.userId);
  if (!profile) return jsonResponse({ error: "Server error" }, 500);

  try {
    return { subscription: await loadActiveSubscription(profile) };
  } catch (error) {
    console.error("subscription-retention lookup error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}

async function ensureRetentionCoupon(): Promise<boolean> {
  const existing = await stripeRequest(`coupons/${encodeURIComponent(RETENTION_COUPON_ID)}`);
  if (existing.ok) return true;
  if (!isMissingResource(existing.status, existing.payload)) {
    console.error("Stripe coupon lookup failed:", existing.status);
    return false;
  }

  const created = await stripeRequest(
    "coupons",
    [
      `id=${encodeURIComponent(RETENTION_COUPON_ID)}`,
      "percent_off=50",
      "duration=once",
      `name=${encodeURIComponent(RETENTION_COUPON_NAME)}`,
    ].join("&")
  );
  if (created.ok) return true;

  // Another request may have created the same deterministic coupon first.
  const again = await stripeRequest(`coupons/${encodeURIComponent(RETENTION_COUPON_ID)}`);
  if (again.ok) return true;
  console.error("Stripe coupon create failed:", created.status);
  return false;
}

function metadataBody(metadata: Record<string, string> | null | undefined, extra: Record<string, string>): string[] {
  const merged = { ...(metadata || {}), ...extra };
  const parts: string[] = [];
  for (const [key, value] of Object.entries(merged)) {
    if (typeof value !== "string") continue;
    parts.push(`metadata[${encodeURIComponent(key)}]=${encodeURIComponent(value)}`);
  }
  return parts;
}

export async function GET(req: NextRequest) {
  try {
    const resolved = await resolveSubscriber(req);
    if (resolved instanceof NextResponse) return resolved;
    if (!resolved.subscription) return jsonResponse(emptySnapshot());
    return jsonResponse(retentionSnapshot(resolved.subscription));
  } catch (error) {
    console.error("subscription-retention GET error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await resolveSubscriber(req);
    if (resolved instanceof NextResponse) return resolved;
    const subscription = resolved.subscription;
    if (!subscription?.id) {
      return jsonResponse({ error: "No active subscription found" }, 400);
    }

    let body: Record<string, unknown> = {};
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid request" }, 400);
    }

    if (body.action === "pause") {
      const weeks = body.weeks;
      if (typeof weeks !== "number" || !PAUSE_WEEKS.has(weeks)) {
        return jsonResponse({ error: "weeks must be 2, 4, or 8" }, 400);
      }

      const now = Math.floor(Date.now() / 1000);
      const baseTs = Math.max(now, periodEndUnix(subscription));
      const resumesAt = baseTs + weeks * WEEK_SECONDS;
      const updated = await stripeRequest(
        `subscriptions/${encodeURIComponent(subscription.id)}`,
        [
          "pause_collection[behavior]=void",
          `pause_collection[resumes_at]=${resumesAt}`,
        ].join("&")
      );
      if (!updated.ok) {
        console.error("Stripe pause failed:", updated.status);
        return jsonResponse({ error: "Failed to pause subscription" }, 500);
      }
      return jsonResponse({
        ok: true,
        action: "pause",
        weeks,
        resumesAt,
        resumeDate: new Date(resumesAt * 1000).toISOString(),
      });
    }

    if (body.action === "apply_discount") {
      if (subscription.metadata?.retention_50_used === "true") {
        return jsonResponse({ error: "Retention discount already used on this subscription" }, 409);
      }
      if (!(await ensureRetentionCoupon())) {
        return jsonResponse({ error: "Failed to apply retention discount" }, 500);
      }

      const updated = await stripeRequest(
        `subscriptions/${encodeURIComponent(subscription.id)}`,
        [
          `discounts[0][coupon]=${encodeURIComponent(RETENTION_COUPON_ID)}`,
          ...metadataBody(subscription.metadata, { retention_50_used: "true" }),
        ].join("&")
      );
      if (!updated.ok) {
        console.error("Stripe retention discount failed:", updated.status);
        return jsonResponse({ error: "Failed to apply retention discount" }, 500);
      }
      return jsonResponse({ ok: true, action: "apply_discount", percentOff: 50 });
    }

    return jsonResponse({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("subscription-retention POST error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
