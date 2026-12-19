import { normalizeAdAccountId } from "./accounts";
import { classifyMetaError } from "./meta";
import { redactSecrets } from "./redact";
import { GrowError, readSupabaseError, supabaseFetch, supabaseSelectAll } from "./supabase";

const GRAPH = "https://graph.facebook.com/v21.0";
const ACCOUNT_NAME = /mini ecom|creafy/i;
const ACCOUNT_FIELDS = "id,name,account_status,currency,timezone_name";

export type DiscoveryResult = {
  ok: boolean;
  skipped: boolean;
  upserted: number;
  banned: number;
  error: string | null;
  message: string | null;
};

type StoredAccount = {
  id: string;
  ad_account_id: string;
  status: string;
};

type MetaAdAccount = {
  ad_account_id: string;
  name: string;
  account_status: number;
  currency: string;
  timezone: string;
};

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function accountStatus(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function isProjectAdAccountName(name: string): boolean {
  return ACCOUNT_NAME.test(name);
}

export function parseMetaAdAccount(raw: unknown): MetaAdAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const adAccountId = normalizeAdAccountId(text(row.id) || text(row.account_id));
  const name = text(row.name);
  if (!adAccountId || !name) return null;
  return {
    ad_account_id: adAccountId,
    name,
    account_status: accountStatus(row.account_status),
    currency: (text(row.currency) || "USD").toUpperCase(),
    timezone: text(row.timezone_name) || "America/Sao_Paulo",
  };
}

async function discoveryToken(): Promise<string> {
  const fromEnv = (process.env.META_ACCESS_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  const rows = await supabaseSelectAll<{ access_token?: string }>(
    "/rest/v1/meta_ad_accounts?select=access_token&status=eq.active&order=updated_at.desc",
  );
  for (const row of rows) {
    const token = (row.access_token || "").trim();
    if (token) return token;
  }
  return "";
}

async function fetchAdAccounts(token: string): Promise<MetaAdAccount[]> {
  const params = new URLSearchParams({
    fields: ACCOUNT_FIELDS,
    limit: "100",
    access_token: token,
  });
  let url: string | null = `${GRAPH}/me/adaccounts?${params}`;
  const accounts: MetaAdAccount[] = [];

  for (let page = 0; page < 20 && url; page++) {
    let res: Response;
    try {
      res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      throw new GrowError(redactSecrets(error instanceof Error ? error.message : "Falha de rede ao listar contas da Meta"), 502);
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok || (body && typeof body === "object" && "error" in body)) {
      const failure = classifyMetaError(body);
      throw new GrowError(`${failure.code}: ${failure.message}`, 502);
    }
    const data = body && typeof body === "object" && "data" in body && Array.isArray(body.data) ? body.data : [];
    for (const item of data) {
      const parsed = parseMetaAdAccount(item);
      if (parsed) accounts.push(parsed);
    }
    const next = body && typeof body === "object" && "paging" in body ? (body.paging as { next?: unknown }).next : null;
    url = typeof next === "string" && next.startsWith("https://graph.facebook.com/") ? next : null;
  }

  return accounts;
}

async function upsertActiveAccount(account: MetaAdAccount, token: string): Promise<void> {
  const res = await supabaseFetch("/rest/v1/meta_ad_accounts?on_conflict=ad_account_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      label: account.name,
      ad_account_id: account.ad_account_id,
      access_token: token,
      currency: account.currency,
      timezone: account.timezone,
      status: "active",
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
}

async function markBanned(adAccountId: string): Promise<void> {
  const res = await supabaseFetch(`/rest/v1/meta_ad_accounts?ad_account_id=eq.${encodeURIComponent(adAccountId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ status: "banned", updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
}

export async function discoverMetaAdAccounts(): Promise<DiscoveryResult> {
  try {
    const token = await discoveryToken();
    if (!token) {
      const message = "Nenhum token Meta ativo para descobrir contas. O sync segue com as contas já cadastradas.";
      console.error("grow discovery:", message);
      return { ok: false, skipped: true, upserted: 0, banned: 0, error: "missing_token", message };
    }

    const remote = await fetchAdAccounts(token);
    const stored = await supabaseSelectAll<StoredAccount>(
      "/rest/v1/meta_ad_accounts?select=id,ad_account_id,status&order=ad_account_id.asc",
    );
    const known = new Map(stored.map((row) => [row.ad_account_id, row]));

    let upserted = 0;
    let banned = 0;
    for (const account of remote) {
      if (!isProjectAdAccountName(account.name)) continue;
      const existing = known.get(account.ad_account_id);
      if (account.account_status === 1) {
        await upsertActiveAccount(account, token);
        upserted += 1;
        continue;
      }
      if (existing && existing.status !== "banned") {
        await markBanned(account.ad_account_id);
        banned += 1;
      }
    }

    return {
      ok: true,
      skipped: false,
      upserted,
      banned,
      error: null,
      message: `Descoberta: ${upserted} conta(s) ativa(s) atualizada(s), ${banned} marcada(s) como banned.`,
    };
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Falha ao descobrir contas da Meta");
    console.error("grow discovery:", message);
    return { ok: false, skipped: false, upserted: 0, banned: 0, error: "discovery_failed", message };
  }
}
