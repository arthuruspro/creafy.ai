export type MetaInsight = {
  date: string;
  campaign_id: string;
  campaign_name: string;
  adset_id: string;
  adset_name: string;
  ad_id: string;
  ad_name: string;
  spend: number;
  impressions: number;
  clicks: number;
  link_clicks: number;
  initiate_checkouts: number;
  video_3s_views: number;
  thruplays: number;
};

export type MetaFailure = {
  code: "token_expired" | "account_banned" | "permission" | "rate_limited" | "meta_error";
  message: string;
};

function asText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function asNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function actionValue(raw: unknown, actionType?: string): number {
  if (!Array.isArray(raw)) return 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { action_type?: unknown; value?: unknown };
    if (actionType && row.action_type !== actionType) continue;
    return Math.max(0, Math.round(asNumber(row.value)));
  }
  return 0;
}

function integerCount(value: unknown): number {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

const INITIATE_CHECKOUT_ACTIONS = [
  "omni_initiated_checkout",
  "offsite_conversion.fb_pixel_initiate_checkout",
  "initiate_checkout",
] as const;

// Meta often returns the same checkout in several action types. Keep one, in this order.
export function initiateCheckoutsFromActions(raw: unknown): number {
  if (!Array.isArray(raw)) return 0;
  const found = new Map<string, number>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { action_type?: unknown; value?: unknown };
    const type = typeof row.action_type === "string" ? row.action_type : "";
    if (!type || found.has(type)) continue;
    found.set(type, integerCount(row.value));
  }
  for (const type of INITIATE_CHECKOUT_ACTIONS) {
    const value = found.get(type);
    if (value !== undefined) return value;
  }
  return 0;
}

export function parseInsightRow(raw: unknown): MetaInsight | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const adId = asText(row.ad_id);
  const date = asText(row.date_start);
  if (!adId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    date,
    campaign_id: asText(row.campaign_id),
    campaign_name: asText(row.campaign_name),
    adset_id: asText(row.adset_id),
    adset_name: asText(row.adset_name),
    ad_id: adId,
    ad_name: asText(row.ad_name),
    spend: Math.round(Math.max(0, asNumber(row.spend)) * 10000) / 10000,
    impressions: Math.max(0, Math.round(asNumber(row.impressions))),
    clicks: integerCount(row.clicks),
    link_clicks: actionValue(row.actions, "link_click"),
    initiate_checkouts: initiateCheckoutsFromActions(row.actions),
    video_3s_views: actionValue(row.actions, "video_view"),
    thruplays: actionValue(row.video_thruplay_watched_actions),
  };
}

export function classifyMetaError(body: unknown): MetaFailure {
  const error =
    body && typeof body === "object" && "error" in body
      ? (body as { error?: unknown }).error
      : body;
  const record = error && typeof error === "object" ? (error as { code?: unknown; message?: unknown }) : {};
  const message = typeof record.message === "string" && record.message.trim() ? record.message.trim() : "Erro desconhecido da Meta";
  const code = typeof record.code === "number" ? record.code : Number(record.code);

  if (code === 190) {
    return { code: "token_expired", message: "Token expirado ou invalidado. Gere um novo token e atualize a conta." };
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) {
    return { code: "rate_limited", message: "Limite de taxa da Meta. Tente de novo em alguns minutos." };
  }
  if (/disabled|banned|restricted|not accessible|account is not active|has been disabled/i.test(message)) {
    return {
      code: "account_banned",
      message: "A conta parece desativada ou banida na Meta. O histórico de gasto não foi alterado.",
    };
  }
  if (code === 200 || code === 10 || /permission/i.test(message)) {
    return { code: "permission", message: "O token não tem permissão ads_read nesta conta." };
  }
  return { code: "meta_error", message: message.slice(0, 300) };
}
