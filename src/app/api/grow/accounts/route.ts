import { NextRequest } from "next/server";
import { normalizeAdAccountId, parseAccountStatus, tokenPreview } from "@/lib/grow/accounts";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";
import { GrowError, readSupabaseError, supabaseFetch, supabaseSelectAll } from "@/lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AccountRow = {
  id: string;
  label: string;
  ad_account_id: string;
  access_token?: string;
  currency: string;
  timezone: string;
  status: string;
  created_at: string;
  updated_at: string;
};

function present(row: AccountRow) {
  const { access_token, ...rest } = row;
  return { ...rest, token_preview: tokenPreview(access_token || "") };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    const rows = await supabaseSelectAll<AccountRow>(
      "/rest/v1/meta_ad_accounts?select=id,label,ad_account_id,access_token,currency,timezone,status,created_at,updated_at&order=created_at.asc",
    );
    return growJson({ accounts: rows.map(present) });
  } catch (error) {
    return growError(error);
  }
}

export async function POST(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const label = text(body.label);
    const adAccountId = normalizeAdAccountId(text(body.ad_account_id));
    const accessToken = text(body.access_token);
    const currency = (text(body.currency) || "BRL").toUpperCase();
    const timezone = text(body.timezone) || "America/Sao_Paulo";
    if (!label) return growJson({ error: "Informe um nome para a conta." }, 400);
    if (!adAccountId) return growJson({ error: "Informe o ID da conta como act_123 ou só os números." }, 400);
    if (accessToken.length < 20) return growJson({ error: "Informe o access token da Meta." }, 400);
    if (!/^[A-Z]{3}$/.test(currency)) return growJson({ error: "Moeda inválida." }, 400);

    const res = await supabaseFetch("/rest/v1/meta_ad_accounts", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        label,
        ad_account_id: adAccountId,
        access_token: accessToken,
        currency,
        timezone,
        status: "active",
      }),
    });
    if (!res.ok) {
      const error = await readSupabaseError(res);
      if (res.status === 409 || error.includes("23505") || error.includes("meta_ad_accounts_ad_account_id_key")) {
        return growJson({ error: "Essa conta de anúncios já está cadastrada." }, 409);
      }
      throw new GrowError(error, 502);
    }
    const created = (await res.json()) as AccountRow[];
    return growJson({ account: present(created[0]) }, 201);
  } catch (error) {
    return growError(error);
  }
}

export async function PATCH(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const id = text(body.id);
    const adAccountId = text(body.ad_account_id) ? normalizeAdAccountId(text(body.ad_account_id)) : null;
    if (!id && !adAccountId) return growJson({ error: "Informe o id da conta." }, 400);
    if (text(body.ad_account_id) && !adAccountId) return growJson({ error: "ID da conta de anúncios inválido." }, 400);

    const patch: Record<string, string> = { updated_at: new Date().toISOString() };
    if ("label" in body) {
      const label = text(body.label);
      if (!label) return growJson({ error: "O nome não pode ficar vazio." }, 400);
      patch.label = label;
    }
    if ("status" in body) {
      const status = parseAccountStatus(body.status);
      if (!status) return growJson({ error: "Status deve ser active, paused, banned ou archived." }, 400);
      patch.status = status;
    }
    if ("access_token" in body) {
      const accessToken = text(body.access_token);
      if (accessToken.length < 20) return growJson({ error: "Token inválido." }, 400);
      patch.access_token = accessToken;
    }
    if ("currency" in body) {
      const currency = text(body.currency).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) return growJson({ error: "Moeda inválida." }, 400);
      patch.currency = currency;
    }
    if ("timezone" in body) {
      const timezone = text(body.timezone);
      if (!timezone) return growJson({ error: "Fuso inválido." }, 400);
      patch.timezone = timezone;
    }
    if (Object.keys(patch).length === 1) return growJson({ error: "Nada para atualizar." }, 400);

    const filter = id ? `id=eq.${encodeURIComponent(id)}` : `ad_account_id=eq.${encodeURIComponent(adAccountId || "")}`;
    const res = await supabaseFetch(`/rest/v1/meta_ad_accounts?${filter}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
    const rows = (await res.json()) as AccountRow[];
    if (!rows.length) return growJson({ error: "Conta não encontrada." }, 404);
    return growJson({ account: present(rows[0]) });
  } catch (error) {
    return growError(error);
  }
}
