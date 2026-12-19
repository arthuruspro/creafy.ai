import { normalizeAdAccountId } from "./accounts";
import { hasCampaignBudget, parseBudgetSnapshot, type AdsetBudget, type BudgetSnapshot } from "./budget";
import { classifyMetaError } from "./meta";
import { redactSecrets } from "./redact";
import { GrowError, readSupabaseError, supabaseFetch, supabaseSelectAll } from "./supabase";

export type CampaignStatusValue = "ACTIVE" | "PAUSED";

export type CampaignStatusEntry = BudgetSnapshot & {
  status: string;
  effective_status: string;
  ad_account_id: string;
  name: string;
  currency: string;
  adsets: AdsetBudget[];
};

type AccountToken = {
  ad_account_id: string;
  access_token: string;
  currency: string | null;
};

const GRAPH = "https://graph.facebook.com/v21.0";

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function metaHttpStatus(code: string, upstream: number): number {
  if (code === "token_expired") return 401;
  if (code === "permission" || code === "account_banned") return 403;
  if (code === "rate_limited") return 429;
  if (upstream >= 400 && upstream < 500) return upstream;
  return 502;
}

function metaFailure(body: unknown, upstream: number): GrowError {
  const failure = classifyMetaError(body);
  const message =
    failure.code === "permission"
      ? "O token não tem permissão ads_management nesta conta."
      : failure.message;
  return new GrowError(redactSecrets(message), metaHttpStatus(failure.code, upstream));
}

async function readGraph(url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new GrowError(redactSecrets(error instanceof Error ? error.message : "Falha de rede ao chamar a Meta"), 502);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok || (body && typeof body === "object" && "error" in body)) {
    throw metaFailure(body, res.status);
  }
  return body;
}

async function fetchAccountCampaigns(
  account: AccountToken,
): Promise<{ entries: [string, CampaignStatusEntry][]; error: string | null }> {
  const token = account.access_token.trim();
  const adAccountId = normalizeAdAccountId(account.ad_account_id) || account.ad_account_id;
  if (!token) return { entries: [], error: `${adAccountId}: conta sem access token.` };

  const currency = (account.currency || "USD").toUpperCase();
  const params = new URLSearchParams({
    fields: "id,name,status,effective_status,daily_budget,lifetime_budget,budget_remaining",
    limit: "200",
    access_token: token,
  });
  let url: string | null = `${GRAPH}/${encodeURIComponent(adAccountId)}/campaigns?${params}`;
  const entries: [string, CampaignStatusEntry][] = [];

  try {
    for (let page = 0; page < 5 && url; page++) {
      const body = await readGraph(url);
      const data = body && typeof body === "object" && "data" in body && Array.isArray(body.data) ? body.data : [];
      for (const item of data) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const id = text(row.id);
        if (!/^\d+$/.test(id)) continue;
        entries.push([
          id,
          {
            status: text(row.status),
            effective_status: text(row.effective_status),
            ad_account_id: adAccountId,
            name: text(row.name),
            currency,
            adsets: [],
            ...parseBudgetSnapshot(row),
          },
        ]);
      }
      const next = body && typeof body === "object" && "paging" in body ? (body.paging as { next?: unknown }).next : null;
      url = typeof next === "string" && next.startsWith("https://graph.facebook.com/") ? next : null;
    }

    if (entries.some(([, entry]) => !hasCampaignBudget(entry))) {
      const adsets = await fetchAccountAdsets(adAccountId, token);
      const byCampaign = new Map<string, AdsetBudget[]>();
      for (const adset of adsets) {
        const list = byCampaign.get(adset.campaign_id) || [];
        list.push({
          id: adset.id,
          name: adset.name,
          status: adset.status,
          daily_budget: adset.daily_budget,
          lifetime_budget: adset.lifetime_budget,
          budget_remaining: adset.budget_remaining,
        });
        byCampaign.set(adset.campaign_id, list);
      }
      for (const [id, entry] of entries) {
        if (!hasCampaignBudget(entry)) entry.adsets = byCampaign.get(id) || [];
      }
    }

    return { entries, error: null };
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Falha ao ler campanhas");
    return { entries, error: `${adAccountId}: ${message}` };
  }
}

async function fetchAccountAdsets(
  adAccountId: string,
  token: string,
): Promise<(AdsetBudget & { campaign_id: string })[]> {
  const params = new URLSearchParams({
    fields: "id,name,status,campaign_id,daily_budget,lifetime_budget,budget_remaining",
    limit: "200",
    access_token: token,
  });
  let url: string | null = `${GRAPH}/${encodeURIComponent(adAccountId)}/adsets?${params}`;
  const adsets: (AdsetBudget & { campaign_id: string })[] = [];

  for (let page = 0; page < 5 && url; page++) {
    const body = await readGraph(url);
    const data = body && typeof body === "object" && "data" in body && Array.isArray(body.data) ? body.data : [];
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const id = text(row.id);
      const campaignId = text(row.campaign_id);
      if (!/^\d+$/.test(id) || !/^\d+$/.test(campaignId)) continue;
      adsets.push({
        id,
        name: text(row.name),
        status: text(row.status),
        campaign_id: campaignId,
        ...parseBudgetSnapshot(row),
      });
    }
    const next = body && typeof body === "object" && "paging" in body ? (body.paging as { next?: unknown }).next : null;
    url = typeof next === "string" && next.startsWith("https://graph.facebook.com/") ? next : null;
  }

  return adsets;
}

export async function listCampaignStatuses(): Promise<{ campaigns: Record<string, CampaignStatusEntry>; errors: string[] }> {
  const accounts = await supabaseSelectAll<AccountToken>(
    "/rest/v1/meta_ad_accounts?select=ad_account_id,access_token,currency&status=eq.active&order=label.asc",
  );
  const pages = await Promise.all(accounts.map((account) => fetchAccountCampaigns(account)));
  const campaigns: Record<string, CampaignStatusEntry> = {};
  const errors: string[] = [];
  for (const page of pages) {
    for (const [id, entry] of page.entries) campaigns[id] = entry;
    if (page.error) errors.push(page.error);
  }
  return { campaigns, errors };
}

export function parseCampaignStatusBody(
  body: unknown,
): { ad_account_id: string; campaign_id: string; status: CampaignStatusValue } | { error: string } {
  if (!body || typeof body !== "object") return { error: "JSON inválido." };
  const record = body as Record<string, unknown>;
  const adAccountId = normalizeAdAccountId(text(record.ad_account_id));
  const campaignId = text(record.campaign_id);
  const status = record.status;
  if (!adAccountId) return { error: "Conta de anúncios inválida." };
  if (!/^\d{1,32}$/.test(campaignId)) return { error: "campaign_id deve ser numérico." };
  if (status !== "ACTIVE" && status !== "PAUSED") return { error: "Status deve ser ACTIVE ou PAUSED." };
  return { ad_account_id: adAccountId, campaign_id: campaignId, status };
}

export async function setCampaignStatus(input: {
  ad_account_id: string;
  campaign_id: string;
  status: CampaignStatusValue;
}): Promise<{ ok: true; campaign_id: string; status: CampaignStatusValue }> {
  const res = await supabaseFetch(
    `/rest/v1/meta_ad_accounts?select=access_token&ad_account_id=eq.${encodeURIComponent(input.ad_account_id)}&limit=1`,
  );
  if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
  const rows = (await res.json()) as { access_token?: string }[];
  if (!rows.length) throw new GrowError("Conta de anúncios não encontrada.", 404);
  const token = (rows[0]?.access_token || "").trim();
  if (!token) throw new GrowError("Conta sem access token.", 409);

  const form = new URLSearchParams({ status: input.status, access_token: token });
  await readGraph(`${GRAPH}/${input.campaign_id}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });

  return { ok: true, campaign_id: input.campaign_id, status: input.status };
}
