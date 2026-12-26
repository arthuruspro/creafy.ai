export const ACQUISITION_TZ = "America/Sao_Paulo";
export const REQUIRED_AD_ACCOUNT_ID = "act_1674681317734389";
export const META_BUSINESS_ID = "1169735032308834";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type StripeInvoiceLike = {
  id?: unknown;
  amount_paid?: unknown;
  billing_reason?: unknown;
  currency?: unknown;
  status?: unknown;
};

export type InvoiceTotals = {
  new_subscriptions_count: number;
  new_subscriptions_revenue_usd: number;
  renewals_count: number;
  renewals_revenue_usd: number;
};

export type MetaAccountSpend = {
  name: string;
  spend_usd: number;
  currency: string;
};

export type MetaSpendByAccount = Record<string, MetaAccountSpend>;

export type AcquisitionMetrics = {
  cac_usd: number | null;
  roas_day0: number | null;
};

export type DailyAcquisitionRow = {
  date: string;
  meta_spend_usd: number;
  meta_spend_by_account: MetaSpendByAccount;
  new_subscriptions_count: number;
  new_subscriptions_revenue_usd: number;
  renewals_count: number;
  renewals_revenue_usd: number;
  cac_usd: number | null;
  roas_day0: number | null;
  meta_sync_status: string;
  stripe_sync_status: string;
  updated_at: string;
};

export function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ACQUISITION_TZ }).format(now);
}

export function isValidAcquisitionDate(value: string | null | undefined): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

export function resolveAcquisitionDate(
  dateParam: string | null,
  now = new Date(),
): { ok: true; date: string } | { ok: false; error: string } {
  if (dateParam == null || dateParam === "") {
    return { ok: true, date: todayInSaoPaulo(now) };
  }
  if (!isValidAcquisitionDate(dateParam)) {
    return { ok: false, error: "date must be YYYY-MM-DD" };
  }
  return { ok: true, date: dateParam };
}

export function brtDayBounds(date: string): { startTs: number; endTs: number; endTsExclusive: number } {
  const startTs = Math.floor(new Date(`${date}T00:00:00-03:00`).getTime() / 1000);
  const endTs = Math.floor(new Date(`${date}T23:59:59-03:00`).getTime() / 1000);
  return { startTs, endTs, endTsExclusive: startTs + 86400 };
}

function asNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function aggregatePaidInvoices(invoices: StripeInvoiceLike[]): InvoiceTotals {
  const totals: InvoiceTotals = {
    new_subscriptions_count: 0,
    new_subscriptions_revenue_usd: 0,
    renewals_count: 0,
    renewals_revenue_usd: 0,
  };

  for (const invoice of invoices) {
    const amountPaid = asNumber(invoice.amount_paid);
    if (amountPaid <= 0) continue;
    const dollars = amountPaid / 100;
    const reason = typeof invoice.billing_reason === "string" ? invoice.billing_reason : "";
    if (reason === "subscription_create") {
      totals.new_subscriptions_count += 1;
      totals.new_subscriptions_revenue_usd += dollars;
    } else if (reason === "subscription_cycle") {
      totals.renewals_count += 1;
      totals.renewals_revenue_usd += dollars;
    }
  }

  totals.new_subscriptions_revenue_usd = round2(totals.new_subscriptions_revenue_usd);
  totals.renewals_revenue_usd = round2(totals.renewals_revenue_usd);
  return totals;
}

export function computeAcquisitionMetrics(
  metaSpendUsd: number,
  newSubscriptionsCount: number,
  newSubscriptionsRevenueUsd: number,
): AcquisitionMetrics {
  const spend = round2(metaSpendUsd);
  return {
    cac_usd: newSubscriptionsCount > 0 ? round2(spend / newSubscriptionsCount) : null,
    roas_day0: spend > 0 ? round2(newSubscriptionsRevenueUsd / spend) : null,
  };
}

export function redactSecrets(value: unknown): string {
  const text = value instanceof Error ? value.message : typeof value === "string" ? value : JSON.stringify(value);
  return text
    .replace(/access_token=[^&\s"]+/gi, "access_token=[redacted]")
    .replace(/EAA[A-Za-z0-9]+/g, "[redacted]")
    .replace(/sk_(live|test)_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/("?(?:access_token|key|authorization)"?\s*:\s*")[^"]+/gi, "$1[redacted]")
    .slice(0, 180);
}

export function syncErrorStatus(error: unknown, fallback: string): string {
  const message = redactSecrets(error instanceof Error ? error.message : typeof error === "string" ? error : fallback).trim();
  return `error: ${message || fallback}`;
}

export function normalizeAdAccountId(raw: unknown): string | null {
  const trimmed = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  if (!trimmed) return null;
  const withoutPrefix = trimmed.replace(/^act_/i, "");
  if (!/^\d+$/.test(withoutPrefix)) return null;
  return `act_${withoutPrefix}`;
}

export function parseMetaAccount(raw: unknown): { id: string; name: string; currency: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const id = normalizeAdAccountId(row.id) || normalizeAdAccountId(row.account_id);
  if (!id) return null;
  const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : id;
  const currency = typeof row.currency === "string" && row.currency.trim() ? row.currency.trim().toUpperCase() : "USD";
  return { id, name, currency };
}

export function dedupeAdAccounts(
  accounts: Array<{ id: string; name: string; currency: string }>,
): Array<{ id: string; name: string; currency: string }> {
  const map = new Map<string, { id: string; name: string; currency: string }>();
  for (const account of accounts) {
    const existing = map.get(account.id);
    if (!existing) {
      map.set(account.id, account);
      continue;
    }
    map.set(account.id, {
      id: account.id,
      name: existing.name || account.name,
      currency: existing.currency || account.currency,
    });
  }
  return [...map.values()];
}

export function parseInsightSpend(body: unknown, fallbackCurrency: string): { spend: number; currency: string } {
  const data =
    body && typeof body === "object" && "data" in body && Array.isArray((body as { data: unknown }).data)
      ? ((body as { data: unknown[] }).data)
      : [];
  if (data.length === 0) {
    return { spend: 0, currency: fallbackCurrency || "USD" };
  }
  const first = data[0] && typeof data[0] === "object" ? (data[0] as Record<string, unknown>) : {};
  const spend = Math.max(0, asNumber(first.spend));
  const currency =
    typeof first.account_currency === "string" && first.account_currency.trim()
      ? first.account_currency.trim().toUpperCase()
      : fallbackCurrency || "USD";
  return { spend, currency };
}

export function sumMetaSpend(byAccount: MetaSpendByAccount): number {
  let total = 0;
  for (const row of Object.values(byAccount)) total += row.spend_usd;
  return round2(total);
}

export const DAILY_ACQUISITION_CSV_HEADER =
  "Data,Gasto Meta (USD),Novas Assinaturas,Receita Nova (USD),CAC (USD),ROAS Dia-0,Renovacoes (Qtd),Receita Renovacoes (USD),Status Meta,Status Stripe";

export type DailyAcquisitionCsvRow = {
  date?: unknown;
  meta_spend_usd?: unknown;
  new_subscriptions_count?: unknown;
  new_subscriptions_revenue_usd?: unknown;
  cac_usd?: unknown;
  roas_day0?: unknown;
  renewals_count?: unknown;
  renewals_revenue_usd?: unknown;
  meta_sync_status?: unknown;
  stripe_sync_status?: unknown;
};

export function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function csvNumber(value: unknown, digits: number): string {
  if (value == null || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "";
  return n.toFixed(digits);
}

function csvInteger(value: unknown): string {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  if (!Number.isFinite(n)) return "0";
  return String(Math.trunc(n));
}

function csvText(value: unknown): string {
  return csvEscape(typeof value === "string" ? value : value == null ? "" : String(value));
}

export function formatDailyAcquisitionCsv(rows: DailyAcquisitionCsvRow[]): string {
  const lines = [DAILY_ACQUISITION_CSV_HEADER];
  for (const row of rows) {
    lines.push(
      [
        csvText(typeof row.date === "string" ? row.date : ""),
        csvNumber(row.meta_spend_usd, 2) || "0.00",
        csvInteger(row.new_subscriptions_count),
        csvNumber(row.new_subscriptions_revenue_usd, 2) || "0.00",
        csvNumber(row.cac_usd, 2),
        csvNumber(row.roas_day0, 2),
        csvInteger(row.renewals_count),
        csvNumber(row.renewals_revenue_usd, 2) || "0.00",
        csvText(row.meta_sync_status),
        csvText(row.stripe_sync_status),
      ].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

export function buildDailyAcquisitionRow(input: {
  date: string;
  metaSpendUsd: number;
  metaSpendByAccount: MetaSpendByAccount;
  invoices: InvoiceTotals;
  metaSyncStatus: string;
  stripeSyncStatus: string;
  updatedAt?: string;
}): DailyAcquisitionRow {
  const metrics = computeAcquisitionMetrics(
    input.metaSpendUsd,
    input.invoices.new_subscriptions_count,
    input.invoices.new_subscriptions_revenue_usd,
  );
  return {
    date: input.date,
    meta_spend_usd: round2(input.metaSpendUsd),
    meta_spend_by_account: input.metaSpendByAccount,
    new_subscriptions_count: input.invoices.new_subscriptions_count,
    new_subscriptions_revenue_usd: round2(input.invoices.new_subscriptions_revenue_usd),
    renewals_count: input.invoices.renewals_count,
    renewals_revenue_usd: round2(input.invoices.renewals_revenue_usd),
    cac_usd: metrics.cac_usd,
    roas_day0: metrics.roas_day0,
    meta_sync_status: input.metaSyncStatus,
    stripe_sync_status: input.stripeSyncStatus,
    updated_at: input.updatedAt || new Date().toISOString(),
  };
}
