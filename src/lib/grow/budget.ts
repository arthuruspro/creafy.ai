import { normalizeAdAccountId } from "./accounts";
import { classifyMetaError } from "./meta";
import { redactSecrets } from "./redact";
import { GrowError, readSupabaseError, supabaseFetch } from "./supabase";

const GRAPH = "https://graph.facebook.com/v21.0";
const MIN_BUDGET = 1;
const DAILY_CEILING = 500;
const LIFETIME_CEILING = 5000;

export type BudgetKind = "daily_budget" | "lifetime_budget";
export type BudgetObjectType = "campaign" | "adset";

export type BudgetSnapshot = {
  daily_budget: number | null;
  lifetime_budget: number | null;
  budget_remaining: number | null;
};

export type AdsetBudget = BudgetSnapshot & {
  id: string;
  name: string;
  status: string;
};

export function budgetCents(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function parseBudgetSnapshot(raw: Record<string, unknown>): BudgetSnapshot {
  return {
    daily_budget: budgetCents(raw.daily_budget),
    lifetime_budget: budgetCents(raw.lifetime_budget),
    budget_remaining: budgetCents(raw.budget_remaining),
  };
}

export function hasCampaignBudget(snapshot: BudgetSnapshot): boolean {
  return snapshot.daily_budget != null || snapshot.lifetime_budget != null;
}

export function activeBudget(snapshot: BudgetSnapshot): { kind: BudgetKind; cents: number } | null {
  if (snapshot.daily_budget != null) return { kind: "daily_budget", cents: snapshot.daily_budget };
  if (snapshot.lifetime_budget != null) return { kind: "lifetime_budget", cents: snapshot.lifetime_budget };
  return null;
}

export function dollarsToCents(amount: number): number {
  return Math.round(amount * 100);
}

export function parseBudgetAmount(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim().replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

export function budgetNeedsConfirm(input: {
  kind: BudgetKind;
  currentCents: number | null;
  nextCents: number;
}): boolean {
  const next = input.nextCents / 100;
  const ceiling = input.kind === "daily_budget" ? DAILY_CEILING : LIFETIME_CEILING;
  if (next > ceiling) return true;
  if (input.currentCents != null && input.currentCents > 0 && input.nextCents > input.currentCents * 2) return true;
  return false;
}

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

function metaFailure(body: unknown, upstream: number, write: boolean): GrowError {
  const failure = classifyMetaError(body);
  const message =
    failure.code === "permission"
      ? write
        ? "O token não tem permissão ads_management nesta conta."
        : "O token não tem permissão ads_read nesta conta."
      : failure.message;
  return new GrowError(redactSecrets(message), metaHttpStatus(failure.code, upstream));
}

async function readGraph(url: string, init?: RequestInit, write = false): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new GrowError(redactSecrets(error instanceof Error ? error.message : "Falha de rede ao chamar a Meta"), 502);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok || (body && typeof body === "object" && "error" in body)) {
    throw metaFailure(body, res.status, write);
  }
  return body;
}

export function parseBudgetUpdateBody(body: unknown):
  | {
      ad_account_id: string;
      object_id: string;
      object_type: BudgetObjectType;
      budget_kind: BudgetKind;
      amount: number;
      confirm: boolean;
    }
  | { error: string } {
  if (!body || typeof body !== "object") return { error: "JSON inválido." };
  const record = body as Record<string, unknown>;
  const adAccountId = normalizeAdAccountId(text(record.ad_account_id));
  const objectId = text(record.object_id);
  const objectType = record.object_type;
  const budgetKind = record.budget_kind;
  const amount = parseBudgetAmount(record.amount);
  if (!adAccountId) return { error: "Conta de anúncios inválida." };
  if (!/^\d{1,32}$/.test(objectId)) return { error: "ID da campanha ou do conjunto deve ser numérico." };
  if (objectType !== "campaign" && objectType !== "adset") return { error: "object_type deve ser campaign ou adset." };
  if (budgetKind !== "daily_budget" && budgetKind !== "lifetime_budget") {
    return { error: "budget_kind deve ser daily_budget ou lifetime_budget." };
  }
  if (amount == null) return { error: "Informe um orçamento válido." };
  if (amount < MIN_BUDGET) return { error: "O orçamento mínimo é 1,00." };
  return {
    ad_account_id: adAccountId,
    object_id: objectId,
    object_type: objectType,
    budget_kind: budgetKind,
    amount,
    confirm: record.confirm === true,
  };
}

async function accountToken(adAccountId: string): Promise<{ token: string; currency: string }> {
  const res = await supabaseFetch(
    `/rest/v1/meta_ad_accounts?select=access_token,currency,status&ad_account_id=eq.${encodeURIComponent(adAccountId)}&limit=1`,
  );
  if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
  const rows = (await res.json()) as { access_token?: string; currency?: string; status?: string }[];
  if (!rows.length) throw new GrowError("Conta de anúncios não encontrada.", 404);
  if (rows[0]?.status && rows[0].status !== "active") {
    throw new GrowError("A conta não está ativa. O orçamento não foi alterado.", 409);
  }
  const token = (rows[0]?.access_token || "").trim();
  if (!token) throw new GrowError("Conta sem access token.", 409);
  return { token, currency: (rows[0]?.currency || "USD").toUpperCase() };
}

async function writeAudit(row: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await supabaseFetch("/rest/v1/meta_budget_changes", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      console.error("grow budget audit:", await readSupabaseError(res));
      return false;
    }
    return true;
  } catch (error) {
    console.error("grow budget audit:", redactSecrets(error instanceof Error ? error.message : "falha ao gravar auditoria"));
    return false;
  }
}

export async function updateMetaBudget(input: {
  ad_account_id: string;
  object_id: string;
  object_type: BudgetObjectType;
  budget_kind: BudgetKind;
  amount: number;
  confirm: boolean;
}): Promise<{
  ok: true;
  object_id: string;
  object_type: BudgetObjectType;
  budget_kind: BudgetKind;
  amount: number;
  cents: number;
  currency: string;
  audit: boolean;
}> {
  const { token, currency } = await accountToken(input.ad_account_id);
  const currentBody = await readGraph(
    `${GRAPH}/${input.object_id}?fields=id,name,daily_budget,lifetime_budget,budget_remaining&access_token=${encodeURIComponent(token)}`,
  );
  if (!currentBody || typeof currentBody !== "object") throw new GrowError("Resposta inválida da Meta.", 502);
  const current = parseBudgetSnapshot(currentBody as Record<string, unknown>);
  const currentActive = activeBudget(current);
  if (currentActive && currentActive.kind !== input.budget_kind) {
    throw new GrowError(
      currentActive.kind === "daily_budget"
        ? "Este objeto usa orçamento diário."
        : "Este objeto usa orçamento vitalício.",
      409,
    );
  }
  if (!currentActive && input.object_type === "campaign") {
    throw new GrowError("Esta campanha usa orçamento no conjunto (ABO). Edite o conjunto.", 409);
  }

  const nextCents = dollarsToCents(input.amount);
  const currentCents = currentActive?.cents ?? current[input.budget_kind];
  if (budgetNeedsConfirm({ kind: input.budget_kind, currentCents, nextCents }) && !input.confirm) {
    throw new GrowError("Confirme o novo orçamento: ele é maior que o dobro do atual ou passa do teto de segurança.", 409);
  }

  const form = new URLSearchParams({
    [input.budget_kind]: String(nextCents),
    access_token: token,
  });
  await readGraph(
    `${GRAPH}/${input.object_id}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    },
    true,
  );

  const name = text((currentBody as Record<string, unknown>).name);
  const audit = await writeAudit({
    ad_account_id: input.ad_account_id,
    object_type: input.object_type,
    object_id: input.object_id,
    object_name: name || null,
    budget_kind: input.budget_kind,
    previous_cents: currentCents,
    new_cents: nextCents,
    currency,
    confirmed: input.confirm,
  });

  return {
    ok: true,
    object_id: input.object_id,
    object_type: input.object_type,
    budget_kind: input.budget_kind,
    amount: input.amount,
    cents: nextCents,
    currency,
    audit,
  };
}
