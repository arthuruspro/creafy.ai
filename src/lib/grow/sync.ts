import { discoverMetaAdAccounts, type DiscoveryResult } from "./discover";
import { classifyMetaError, parseInsightRow, type MetaInsight } from "./meta";
import { redactSecrets } from "./redact";
import { GrowError, readSupabaseError, supabaseFetch, supabaseSelectAll } from "./supabase";

type AdAccount = {
  id: string;
  label: string;
  ad_account_id: string;
  access_token: string;
  currency: string | null;
  status: string;
};

export type SyncAccountResult = {
  id: string;
  label: string;
  ad_account_id: string;
  status: string;
  ok: boolean;
  skipped: boolean;
  upserted: number;
  error: string | null;
  message: string | null;
};

const INSIGHT_FIELDS = [
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "clicks",
  "actions",
  "video_thruplay_watched_actions",
].join(",");

function mergeInsights(rows: MetaInsight[]): MetaInsight[] {
  const map = new Map<string, MetaInsight>();
  for (const row of rows) {
    const key = `${row.date}:${row.ad_id}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...row });
      continue;
    }
    prev.spend = Math.round((prev.spend + row.spend) * 10000) / 10000;
    prev.impressions += row.impressions;
    prev.clicks += row.clicks;
    prev.link_clicks += row.link_clicks;
    prev.initiate_checkouts += row.initiate_checkouts;
    prev.video_3s_views += row.video_3s_views;
    prev.thruplays += row.thruplays;
    if (row.campaign_name) prev.campaign_name = row.campaign_name;
    if (row.adset_name) prev.adset_name = row.adset_name;
    if (row.ad_name) prev.ad_name = row.ad_name;
  }
  return [...map.values()];
}

async function fetchInsights(account: AdAccount, since: string, until: string): Promise<MetaInsight[]> {
  const params = new URLSearchParams({
    level: "ad",
    time_increment: "1",
    fields: INSIGHT_FIELDS,
    access_token: account.access_token,
    limit: "500",
  });
  params.set("time_range", JSON.stringify({ since, until }));
  let url: string | null = `https://graph.facebook.com/v21.0/${encodeURIComponent(account.ad_account_id)}/insights?${params}`;
  const rows: MetaInsight[] = [];

  for (let page = 0; page < 20 && url; page++) {
    let res: Response;
    try {
      res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(25_000) });
    } catch (error) {
      throw new GrowError(redactSecrets(error instanceof Error ? error.message : "Falha de rede ao chamar a Meta"), 502);
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok || (body && typeof body === "object" && "error" in body)) {
      const failure = classifyMetaError(body);
      throw new GrowError(`${failure.code}: ${failure.message}`, 502);
    }
    const data = body && typeof body === "object" && "data" in body && Array.isArray(body.data) ? body.data : [];
    for (const item of data) {
      const parsed = parseInsightRow(item);
      if (parsed) rows.push(parsed);
    }
    const next = body && typeof body === "object" && "paging" in body ? (body.paging as { next?: unknown }).next : null;
    url = typeof next === "string" && next.startsWith("https://graph.facebook.com/") ? next : null;
  }

  return mergeInsights(rows);
}

async function upsertInsights(account: AdAccount, insights: MetaInsight[]): Promise<number> {
  const updatedAt = new Date().toISOString();
  const rows = insights.map((insight) => ({
    date: insight.date,
    ad_account_id: account.ad_account_id,
    campaign_id: insight.campaign_id || null,
    campaign_name: insight.campaign_name || null,
    adset_id: insight.adset_id || null,
    adset_name: insight.adset_name || null,
    ad_id: insight.ad_id,
    ad_name: insight.ad_name || null,
    spend: insight.spend,
    currency: (account.currency || "BRL").toUpperCase(),
    impressions: insight.impressions,
    clicks: insight.clicks,
    link_clicks: insight.link_clicks,
    initiate_checkouts: insight.initiate_checkouts,
    video_3s_views: insight.video_3s_views,
    thruplays: insight.thruplays,
    updated_at: updatedAt,
  }));

  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const res = await supabaseFetch("/rest/v1/meta_ad_spend_daily?on_conflict=date,ad_account_id,ad_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
  }
  return rows.length;
}

export async function syncMetaSpend(since: string, until: string) {
  const discovery: DiscoveryResult = await discoverMetaAdAccounts();
  const accounts = await supabaseSelectAll<AdAccount>(
    "/rest/v1/meta_ad_accounts?select=id,label,ad_account_id,access_token,currency,status&order=label.asc",
  );
  const results: SyncAccountResult[] = [];

  for (const account of accounts) {
    if (account.status !== "active") {
      results.push({
        id: account.id,
        label: account.label,
        ad_account_id: account.ad_account_id,
        status: account.status,
        ok: true,
        skipped: true,
        upserted: 0,
        error: null,
        message: `Conta ${account.status} ignorada. Nenhuma linha histórica foi alterada.`,
      });
      continue;
    }

    try {
      const insights = await fetchInsights(account, since, until);
      const upserted = await upsertInsights(account, insights);
      results.push({
        id: account.id,
        label: account.label,
        ad_account_id: account.ad_account_id,
        status: account.status,
        ok: true,
        skipped: false,
        upserted,
        error: null,
        message: null,
      });
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : "Falha ao sincronizar");
      const code = message.split(":")[0] || "meta_error";
      results.push({
        id: account.id,
        label: account.label,
        ad_account_id: account.ad_account_id,
        status: account.status,
        ok: false,
        skipped: false,
        upserted: 0,
        error: code,
        message,
      });
    }
  }

  return { since, until, timezone: "America/Sao_Paulo", discovery, accounts: results };
}
