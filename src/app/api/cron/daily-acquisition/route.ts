import { createHash, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  META_BUSINESS_ID,
  REQUIRED_AD_ACCOUNT_ID,
  aggregatePaidInvoices,
  brtDayBounds,
  buildDailyAcquisitionRow,
  dedupeAdAccounts,
  parseInsightSpend,
  parseMetaAccount,
  redactSecrets,
  resolveAcquisitionDate,
  sumMetaSpend,
  syncErrorStatus,
  type MetaSpendByAccount,
  type StripeInvoiceLike,
} from "@/lib/daily-acquisition";

/*
  Livro 1 — daily BRT snapshot of Meta ads spend vs Stripe new subscriptions.

  Vercel Cron calls GET with Authorization: Bearer CRON_SECRET.
  POST is accepted for a manual backfill of ?date=YYYY-MM-DD.
*/

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GRAPH = "https://graph.facebook.com/v21.0";
const ACCOUNT_FIELDS = "id,name,currency,account_status";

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

function supabaseEnv(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) return null;
  return { url, key };
}

async function stripeListPaidInvoices(startTs: number, endTsExclusive: number): Promise<StripeInvoiceLike[]> {
  const secret = (process.env.STRIPE_SECRET_KEY || "").trim();
  if (!secret) throw new Error("Missing STRIPE_SECRET_KEY");

  const invoices: StripeInvoiceLike[] = [];
  let startingAfter = "";
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({
      status: "paid",
      "created[gte]": String(startTs),
      "created[lt]": String(endTsExclusive),
      limit: "100",
    });
    if (startingAfter) params.set("starting_after", startingAfter);

    const res = await fetch(`https://api.stripe.com/v1/invoices?${params.toString()}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${secret}:`).toString("base64")}` },
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const json = (await res.json().catch(() => null)) as {
      error?: { message?: string };
      data?: StripeInvoiceLike[];
      has_more?: boolean;
    } | null;
    if (!res.ok) {
      throw new Error(redactSecrets(json?.error?.message || `Stripe API error ${res.status}`));
    }
    const batch = Array.isArray(json?.data) ? json.data : [];
    invoices.push(...batch);
    const last = batch[batch.length - 1];
    const lastId = last && typeof last.id === "string" ? last.id : "";
    if (!json?.has_more || !lastId) break;
    startingAfter = lastId;
  }
  return invoices;
}

async function graphGet(pathAndQuery: string, token: string): Promise<unknown> {
  const joiner = pathAndQuery.includes("?") ? "&" : "?";
  const url = `${GRAPH}${pathAndQuery}${joiner}access_token=${encodeURIComponent(token)}`;
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new Error(redactSecrets(error instanceof Error ? error.message : "Meta network error"));
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok || (body && typeof body === "object" && "error" in body)) {
    const record =
      body && typeof body === "object" && "error" in body
        ? ((body as { error?: { message?: unknown } }).error ?? {})
        : {};
    const message = typeof record.message === "string" && record.message.trim() ? record.message.trim() : `Meta API error ${res.status}`;
    throw new Error(redactSecrets(message));
  }
  return body;
}

async function paginateMetaAccounts(path: string, token: string): Promise<Array<{ id: string; name: string; currency: string }>> {
  const accounts: Array<{ id: string; name: string; currency: string }> = [];
  let nextPath: string | null = `${path}?fields=${ACCOUNT_FIELDS}&limit=100`;
  for (let page = 0; page < 20 && nextPath; page++) {
    const body = await graphGet(nextPath, token);
    const data = body && typeof body === "object" && "data" in body && Array.isArray(body.data) ? body.data : [];
    for (const item of data) {
      const parsed = parseMetaAccount(item);
      if (parsed) accounts.push(parsed);
    }
    const next =
      body && typeof body === "object" && "paging" in body ? (body.paging as { next?: unknown }).next : null;
    if (typeof next === "string" && next.startsWith("https://graph.facebook.com/")) {
      const parsedUrl = new URL(next);
      parsedUrl.searchParams.delete("access_token");
      nextPath = `${parsedUrl.pathname.replace(/^\/v21\.0/, "")}${parsedUrl.search}`;
    } else {
      nextPath = null;
    }
  }
  return accounts;
}

async function fetchMetaSpend(date: string): Promise<{
  meta_spend_usd: number;
  meta_spend_by_account: MetaSpendByAccount;
  meta_sync_status: string;
}> {
  const token = (process.env.META_ADS_ACCESS_TOKEN || "").trim();
  if (!token) {
    return {
      meta_spend_usd: 0,
      meta_spend_by_account: {},
      meta_sync_status: "error: Missing META_ADS_ACCESS_TOKEN",
    };
  }

  try {
    const discovered: Array<{ id: string; name: string; currency: string }> = [];
    const discoveryErrors: string[] = [];

    try {
      discovered.push(...(await paginateMetaAccounts(`/${META_BUSINESS_ID}/owned_ad_accounts`, token)));
    } catch (error) {
      discoveryErrors.push(redactSecrets(error instanceof Error ? error.message : "owned_ad_accounts failed"));
    }

    try {
      discovered.push(...(await paginateMetaAccounts("/me/adaccounts", token)));
    } catch (error) {
      discoveryErrors.push(redactSecrets(error instanceof Error ? error.message : "me/adaccounts failed"));
    }

    let accounts = dedupeAdAccounts(discovered);
    if (!accounts.some((account) => account.id === REQUIRED_AD_ACCOUNT_ID)) {
      try {
        const body = await graphGet(`/${REQUIRED_AD_ACCOUNT_ID}?fields=${ACCOUNT_FIELDS}`, token);
        const parsed = parseMetaAccount(body);
        if (parsed) accounts = dedupeAdAccounts([...accounts, parsed]);
      } catch {
        // Required account is checked only when the token can access it.
      }
    }

    if (accounts.length === 0) {
      throw new Error(discoveryErrors[0] || "No accessible Meta ad accounts");
    }

    const byAccount: MetaSpendByAccount = {};
    const timeRange = encodeURIComponent(JSON.stringify({ since: date, until: date }));
    for (const account of accounts) {
      const body = await graphGet(
        `/${account.id}/insights?fields=spend,account_currency&time_range=${timeRange}&level=account`,
        token,
      );
      const parsed = parseInsightSpend(body, account.currency);
      byAccount[account.id] = {
        name: account.name,
        spend_usd: parsed.spend,
        currency: parsed.currency,
      };
    }

    return {
      meta_spend_usd: sumMetaSpend(byAccount),
      meta_spend_by_account: byAccount,
      meta_sync_status: "ok",
    };
  } catch (error) {
    return {
      meta_spend_usd: 0,
      meta_spend_by_account: {},
      meta_sync_status: syncErrorStatus(error, "Meta API failed"),
    };
  }
}

async function upsertDailyAcquisition(row: ReturnType<typeof buildDailyAcquisitionRow>) {
  const env = supabaseEnv();
  if (!env) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");

  const res = await fetch(`${env.url}/rest/v1/creafy_daily_acquisition?on_conflict=date`, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${env.key}`,
      apikey: env.key,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const err = redactSecrets(await res.text());
    throw new Error(err || `Supabase upsert failed ${res.status}`);
  }
  const payload = (await res.json()) as unknown;
  if (Array.isArray(payload)) return payload[0] ?? row;
  return payload ?? row;
}

async function handle(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const resolved = resolveAcquisitionDate(req.nextUrl.searchParams.get("date"));
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }

  if (!supabaseEnv()) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }

  const { startTs, endTsExclusive } = brtDayBounds(resolved.date);

  let stripeStatus = "ok";
  let invoices = aggregatePaidInvoices([]);
  try {
    invoices = aggregatePaidInvoices(await stripeListPaidInvoices(startTs, endTsExclusive));
  } catch (error) {
    stripeStatus = syncErrorStatus(error, "Stripe API failed");
    console.error("daily-acquisition stripe:", redactSecrets(error instanceof Error ? error.message : "Stripe API failed"));
  }

  const meta = await fetchMetaSpend(resolved.date);
  if (meta.meta_sync_status !== "ok") {
    console.error("daily-acquisition meta:", meta.meta_sync_status);
  }

  const row = buildDailyAcquisitionRow({
    date: resolved.date,
    metaSpendUsd: meta.meta_spend_usd,
    metaSpendByAccount: meta.meta_spend_by_account,
    invoices,
    metaSyncStatus: meta.meta_sync_status,
    stripeSyncStatus: stripeStatus,
  });

  try {
    const saved = await upsertDailyAcquisition(row);
    return NextResponse.json({ ok: true, row: saved });
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Failed to upsert daily acquisition");
    console.error("daily-acquisition supabase:", message);
    return NextResponse.json({ error: "Failed to upsert daily acquisition" }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
