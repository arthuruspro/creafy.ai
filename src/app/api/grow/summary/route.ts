import { NextRequest } from "next/server";
import { addDays, parseGrowRange, rangeWindow } from "@/lib/grow/dates";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";
import { buildSummary, parseUsdBrlRate, type AccountInput, type PaymentInput, type SpendInput } from "@/lib/grow/summary";
import { supabaseSelectAll } from "@/lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;

  const range = parseGrowRange(req.nextUrl.searchParams.get("range"));
  const usdBrlRate = parseUsdBrlRate(req.nextUrl.searchParams.get("usd_brl"));
  if (usdBrlRate === null) return growJson({ error: "Taxa USD→BRL inválida." }, 400);

  try {
    const window = rangeWindow(range);
    const catalogSince = range === "max" ? window.since : addDays(window.since, -45);
    const spendSelect =
      "date,ad_account_id,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,currency,impressions,link_clicks,video_3s_views,thruplays";
    const [spendRows, payments, accounts] = await Promise.all([
      supabaseSelectAll<SpendInput & { date: string }>(
        `/rest/v1/meta_ad_spend_daily?select=${spendSelect}&date=gte.${catalogSince}&date=lte.${window.until}&order=date.desc`,
      ),
      supabaseSelectAll<PaymentInput>(
        `/rest/v1/payments?select=amount_cents,refunded_cents,currency,utm_campaign,utm_content,utm_term,campaign_id,adset_id,ad_id&paid_at=gte.${encodeURIComponent(window.start.toISOString())}&paid_at=lte.${encodeURIComponent(window.end.toISOString())}&status=not.in.(failed,canceled,cancelled,incomplete)&order=paid_at.desc`,
      ),
      supabaseSelectAll<AccountInput>(
        "/rest/v1/meta_ad_accounts?select=id,label,ad_account_id,currency,timezone,status&order=label.asc",
      ),
    ]);
    const spend = spendRows.filter((row) => row.date >= window.since && row.date <= window.until);
    return growJson(
      buildSummary({
        spend,
        catalog: spendRows,
        payments,
        accounts,
        usdBrlRate,
        range,
        since: window.since,
        until: window.until,
      }),
    );
  } catch (error) {
    return growError(error);
  }
}
