import { createHash, timingSafeEqual } from "crypto";
import { NextRequest } from "next/server";
import { formatDailyAcquisitionCsv, type DailyAcquisitionCsvRow } from "@/lib/daily-acquisition";

/*
  Read-only CSV export of Livro 1 daily acquisition rows for Google Sheets IMPORTDATA.
  Auth: ?token=SHEETS_EXPORT_TOKEN or Authorization: Bearer SHEETS_EXPORT_TOKEN.
*/

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CSV_HEADERS = {
  "Content-Type": "text/csv; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
};

function unauthorized() {
  return new Response("Unauthorized", {
    status: 401,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
  });
}

function safeEqual(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

function authorized(req: NextRequest): boolean {
  const secret = (process.env.SHEETS_EXPORT_TOKEN || "").trim();
  if (!secret) return false;
  const queryToken = (req.nextUrl.searchParams.get("token") || "").trim();
  if (queryToken) return safeEqual(queryToken, secret);
  const match = /^Bearer\s+(\S+)\s*$/i.exec((req.headers.get("authorization") || "").trim());
  const bearer = match?.[1] || "";
  return Boolean(bearer) && safeEqual(bearer, secret);
}

async function loadRows(): Promise<DailyAcquisitionCsvRow[]> {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");

  const rows: DailyAcquisitionCsvRow[] = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const res = await fetch(
      `${url}/rest/v1/creafy_daily_acquisition?select=date,meta_spend_usd,new_subscriptions_count,new_subscriptions_revenue_usd,cac_usd,roas_day0,renewals_count,renewals_revenue_usd,meta_sync_status,stripe_sync_status&order=date.desc&limit=${pageSize}&offset=${offset}`,
      {
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${key}`,
          apikey: key,
        },
      },
    );
    if (!res.ok) throw new Error("Failed to load daily acquisition rows");
    const batch = (await res.json()) as DailyAcquisitionCsvRow[];
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return unauthorized();

  try {
    const csv = formatDailyAcquisitionCsv(await loadRows());
    return new Response(csv, { status: 200, headers: CSV_HEADERS });
  } catch (error) {
    console.error("daily-acquisition csv:", error instanceof Error ? error.message : "export failed");
    return new Response("Failed to export daily acquisition", {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, max-age=0" },
    });
  }
}
