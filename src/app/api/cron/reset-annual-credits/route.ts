import { createHash, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { dueCreditPeriodStart } from "../../../../lib/plans";

/*
  Monthly credit reset for annual subscribers.

  Stripe sends the renewal invoice once a year. This job resets credits_used
  on each calendar month in between. It only selects billing_interval = year,
  so a monthly subscriber is not reset mid-cycle.

  Vercel Cron calls GET with Authorization: Bearer CRON_SECRET.
*/

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

type AnnualProfile = {
  id: string;
  credits_period_start: string | null;
};

function authorized(req: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) return false;
  const match = /^Bearer\s+(\S+)\s*$/i.exec((req.headers.get("authorization") || "").trim());
  const bearer = match?.[1] || "";
  if (!bearer) return false;
  const left = createHash("sha256").update(bearer).digest();
  const right = createHash("sha256").update(secret).digest();
  return timingSafeEqual(left, right);
}

async function supabaseFetch(path: string, options?: RequestInit) {
  return fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      ...(options?.headers || {}),
    },
  });
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }

  const now = new Date();
  const res = await supabaseFetch(
    "/rest/v1/profiles?billing_interval=eq.year&subscription_status=eq.active&select=id,credits_period_start&limit=1000"
  );
  if (!res.ok) {
    const err = await res.text();
    if (err.includes("billing_interval") || err.includes("credits_period_start")) {
      console.error("Annual credit reset needs the subscription plans migration.");
      return NextResponse.json({ error: "Apply the subscription plans migration before resetting annual credits." }, { status: 500 });
    }
    console.error("Annual credit reset lookup failed:", err);
    return NextResponse.json({ error: "Failed to load annual subscribers" }, { status: 502 });
  }

  const rows = (await res.json()) as AnnualProfile[];
  let reset = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const nextStart = dueCreditPeriodStart(row.credits_period_start, now);
    if (!row.id || !nextStart) continue;
    const patch = await supabaseFetch(`/rest/v1/profiles?id=eq.${encodeURIComponent(row.id)}&billing_interval=eq.year`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        credits_used: 0,
        videos_used: 0,
        credits_period_start: nextStart,
      }),
    });
    if (patch.ok) reset += 1;
    else console.error(`Annual credit reset failed for ${row.id}:`, await patch.text());
  }

  return NextResponse.json({ reset, checked: Array.isArray(rows) ? rows.length : 0 });
}
