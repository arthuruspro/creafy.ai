export type SpendInput = {
  date: string;
  ad_account_id: string;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string;
  ad_name: string | null;
  spend: number | string | null;
  currency: string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  link_clicks: number | string | null;
  initiate_checkouts: number | string | null;
  video_3s_views: number | string | null;
  thruplays: number | string | null;
};

export type PaymentInput = {
  amount_cents: number | null;
  refunded_cents: number | null;
  currency: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  campaign_id: string | null;
  adset_id: string | null;
  ad_id: string | null;
};

export type AccountInput = {
  id: string;
  label: string;
  ad_account_id: string;
  currency: string | null;
  timezone: string | null;
  status: string | null;
};

export type BreakdownRow = {
  key: string;
  ad_account_id: string;
  account_label: string;
  account_status: string | null;
  campaign_id: string;
  campaign_name: string;
  adset_id: string;
  adset_name: string;
  ad_id: string;
  ad_name: string;
  spend_brl: number;
  gross_brl: number;
  refunds_brl: number;
  net_brl: number;
  profit_brl: number;
  roas: number | null;
  cpa_brl: number | null;
  cpc_brl: number | null;
  cpi_brl: number | null;
  sales: number;
  impressions: number;
  clicks: number;
  link_clicks: number;
  initiate_checkouts: number;
  video_3s_views: number;
  thruplays: number;
};

type AdDim = {
  ad_account_id: string;
  campaign_id: string;
  campaign_name: string;
  adset_id: string;
  adset_name: string;
  ad_id: string;
  ad_name: string;
};

type Totals = {
  spendCents: number;
  grossCents: number;
  refundCents: number;
  sales: number;
  impressions: number;
  clicks: number;
  linkClicks: number;
  initiateCheckouts: number;
  video3s: number;
  thruplays: number;
};

type Bucket = Totals & AdDim & { level: "ad" | "adset" | "campaign" };

function n(value: number | string | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: string | null | undefined): string {
  return (value || "").trim();
}

function norm(value: string | null | undefined): string {
  return text(value).toLowerCase();
}

function isLongNumeric(value: string): boolean {
  return /^\d{6,}$/.test(value.trim());
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptyTotals(): Totals {
  return {
    spendCents: 0,
    grossCents: 0,
    refundCents: 0,
    sales: 0,
    impressions: 0,
    clicks: 0,
    linkClicks: 0,
    initiateCheckouts: 0,
    video3s: 0,
    thruplays: 0,
  };
}

function addTotals(target: Totals, extra: Totals) {
  target.spendCents += extra.spendCents;
  target.grossCents += extra.grossCents;
  target.refundCents += extra.refundCents;
  target.sales += extra.sales;
  target.impressions += extra.impressions;
  target.clicks += extra.clicks;
  target.linkClicks += extra.linkClicks;
  target.initiateCheckouts += extra.initiateCheckouts;
  target.video3s += extra.video3s;
  target.thruplays += extra.thruplays;
}

function currencyCode(value: string | null | undefined): string {
  const code = text(value).toUpperCase();
  return code || "BRL";
}

function toBrlCents(amountCents: number, currency: string, rate: number, unknown: Set<string>): number {
  const code = currencyCode(currency);
  if (code === "BRL") return amountCents;
  if (code === "USD") return Math.round(amountCents * rate);
  unknown.add(code);
  return amountCents;
}

function indexAds(rows: SpendInput[]): { ads: AdDim[]; byId: Map<string, AdDim> } {
  const byId = new Map<string, AdDim>();
  for (const row of rows) {
    const adId = text(row.ad_id);
    if (!adId || byId.has(adId)) continue;
    byId.set(adId, {
      ad_account_id: text(row.ad_account_id),
      campaign_id: text(row.campaign_id),
      campaign_name: text(row.campaign_name) || text(row.campaign_id) || "Sem campanha",
      adset_id: text(row.adset_id),
      adset_name: text(row.adset_name) || text(row.adset_id) || "Sem conjunto",
      ad_id: adId,
      ad_name: text(row.ad_name) || adId,
    });
  }
  return { ads: [...byId.values()], byId };
}

function sameCampaign(ad: AdDim, campaignKey: string, campaignId: string): boolean {
  if (campaignId) return ad.campaign_id === campaignId;
  if (campaignKey) return norm(ad.campaign_name) === campaignKey || ad.campaign_id === campaignKey;
  return true;
}

function fallbackAd(payment: PaymentInput, ads: AdDim[], byId: Map<string, AdDim>): AdDim | null {
  const campaignKey = norm(payment.utm_campaign);
  const contentRaw = text(payment.utm_content);
  const contentKey = contentRaw.toLowerCase();
  const termRaw = text(payment.utm_term);
  const campaignId = text(payment.campaign_id);
  const adsetFromPayment = text(payment.adset_id);
  const adsetId = adsetFromPayment || (isLongNumeric(termRaw) ? termRaw : "");
  const hasCampaign = Boolean(campaignKey || campaignId);
  const hasContent = Boolean(contentKey);
  const hasTerm = Boolean(termRaw || adsetFromPayment);

  if (hasContent && isLongNumeric(contentRaw) && byId.has(contentRaw)) {
    const ad = byId.get(contentRaw)!;
    const adsetOk = !adsetId || ad.adset_id === adsetId;
    const campaignOk = sameCampaign(ad, campaignKey, campaignId);
    if (adsetOk && campaignOk) return ad;
  }

  if (!hasContent && !hasCampaign && !hasTerm) return null;

  const matches = ads.filter((ad) => {
    if (adsetId && ad.adset_id !== adsetId) return false;
    if (termRaw && !isLongNumeric(termRaw) && !adsetFromPayment) {
      if (norm(ad.adset_name) !== termRaw.toLowerCase() && ad.adset_id !== termRaw) return false;
    }
    if (hasContent) {
      const contentOk = norm(ad.ad_name) === contentKey || ad.ad_id === contentRaw;
      if (!contentOk) return false;
    }
    if (hasCampaign && !sameCampaign(ad, campaignKey, campaignId)) return false;
    return hasContent || hasTerm;
  });

  const ids = new Set(matches.map((ad) => ad.ad_id));
  if (ids.size !== 1) return null;
  return matches[0];
}

function uniqueAdset(payment: PaymentInput, ads: AdDim[]): AdDim | null {
  const termRaw = text(payment.utm_term);
  const adsetId = text(payment.adset_id) || (isLongNumeric(termRaw) ? termRaw : "");
  if (!adsetId && !termRaw) return null;
  const matches = ads.filter((ad) => {
    if (adsetId) return ad.adset_id === adsetId;
    return norm(ad.adset_name) === termRaw.toLowerCase();
  });
  const ids = new Set(matches.map((ad) => `${ad.ad_account_id}:${ad.campaign_id}:${ad.adset_id}`));
  if (ids.size !== 1) return null;
  return matches[0];
}

function uniqueCampaign(payment: PaymentInput, ads: AdDim[]): AdDim | null {
  const campaignKey = norm(payment.utm_campaign);
  const campaignId = text(payment.campaign_id);
  if (!campaignKey && !campaignId) return null;
  const matches = ads.filter((ad) => sameCampaign(ad, campaignKey, campaignId));
  const ids = new Set(matches.map((ad) => `${ad.ad_account_id}:${ad.campaign_id}`));
  if (ids.size !== 1 || matches.length === 0) return null;
  return matches[0];
}

export type Attribution =
  | { level: "ad"; method: "ad_id" | "fallback"; ad: AdDim }
  | { level: "adset"; method: "fallback"; ad: AdDim }
  | { level: "campaign"; method: "fallback"; ad: AdDim }
  | { level: "none"; method: "none" };

export function attributePayment(payment: PaymentInput, ads: AdDim[], byId: Map<string, AdDim>): Attribution {
  const explicitAd = text(payment.ad_id);
  if (explicitAd) {
    const known = byId.get(explicitAd);
    return {
      level: "ad",
      method: "ad_id",
      ad: known || {
        ad_account_id: "",
        campaign_id: text(payment.campaign_id),
        campaign_name: text(payment.utm_campaign) || text(payment.campaign_id) || "Sem campanha",
        adset_id: text(payment.adset_id),
        adset_name: text(payment.utm_term) || text(payment.adset_id) || "Sem conjunto",
        ad_id: explicitAd,
        ad_name: text(payment.utm_content) || explicitAd,
      },
    };
  }

  const campaignKey = norm(payment.utm_campaign);
  const campaignId = text(payment.campaign_id);
  const hasContent = Boolean(text(payment.utm_content));
  const hasCampaign = Boolean(campaignKey || campaignId);
  const ad = fallbackAd(payment, ads, byId);
  if (ad) return { level: "ad", method: "fallback", ad };

  if (hasContent) return { level: "none", method: "none" };

  const adset = uniqueAdset(payment, ads);
  if (adset && (!hasCampaign || sameCampaign(adset, campaignKey, campaignId))) {
    return { level: "adset", method: "fallback", ad: adset };
  }

  const campaign = uniqueCampaign(payment, ads);
  if (campaign) return { level: "campaign", method: "fallback", ad: campaign };

  return { level: "none", method: "none" };
}

function accountKey(adAccountId: string): string {
  return adAccountId || "unknown";
}

function campaignKey(ad: AdDim): string {
  return `${accountKey(ad.ad_account_id)}:${ad.campaign_id || ad.campaign_name}`;
}

function adsetKey(ad: AdDim): string {
  return `${campaignKey(ad)}:${ad.adset_id || ad.adset_name}`;
}

function adKey(ad: AdDim): string {
  return `${accountKey(ad.ad_account_id)}:${ad.ad_id}`;
}

function unitCost(spendBrl: number, count: number): number | null {
  if (count <= 0) return null;
  return round2(spendBrl / count);
}

function toRow(key: string, dim: AdDim, totals: Totals, accounts: Map<string, AccountInput>): BreakdownRow {
  const account = accounts.get(dim.ad_account_id);
  const net = totals.grossCents - totals.refundCents;
  const spendBrl = round2(totals.spendCents / 100);
  return {
    key,
    ad_account_id: dim.ad_account_id,
    account_label: account?.label || (dim.ad_account_id ? dim.ad_account_id : "Sem conta Meta"),
    account_status: account?.status || null,
    campaign_id: dim.campaign_id,
    campaign_name: dim.campaign_name,
    adset_id: dim.adset_id,
    adset_name: dim.adset_name,
    ad_id: dim.ad_id,
    ad_name: dim.ad_name,
    spend_brl: spendBrl,
    gross_brl: round2(totals.grossCents / 100),
    refunds_brl: round2(totals.refundCents / 100),
    net_brl: round2(net / 100),
    profit_brl: round2((net - totals.spendCents) / 100),
    roas: totals.spendCents > 0 ? round2(net / totals.spendCents) : null,
    cpa_brl: totals.sales > 0 ? round2(totals.spendCents / 100 / totals.sales) : null,
    cpc_brl: unitCost(spendBrl, totals.clicks),
    cpi_brl: unitCost(spendBrl, totals.initiateCheckouts),
    sales: totals.sales,
    impressions: totals.impressions,
    clicks: totals.clicks,
    link_clicks: totals.linkClicks,
    initiate_checkouts: totals.initiateCheckouts,
    video_3s_views: totals.video3s,
    thruplays: totals.thruplays,
  };
}

function compareRows(a: BreakdownRow, b: BreakdownRow): number {
  return b.spend_brl - a.spend_brl || b.net_brl - a.net_brl || a.campaign_name.localeCompare(b.campaign_name);
}

function kpisFrom(totals: Totals) {
  const net = totals.grossCents - totals.refundCents;
  const spendBrl = round2(totals.spendCents / 100);
  return {
    spend_brl: spendBrl,
    gross_brl: round2(totals.grossCents / 100),
    refunds_brl: round2(totals.refundCents / 100),
    net_brl: round2(net / 100),
    profit_brl: round2((net - totals.spendCents) / 100),
    roas: totals.spendCents > 0 ? round2(net / totals.spendCents) : null,
    cpa_brl: totals.sales > 0 ? round2(totals.spendCents / 100 / totals.sales) : null,
    cpc_brl: unitCost(spendBrl, totals.clicks),
    cpi_brl: unitCost(spendBrl, totals.initiateCheckouts),
    sales: totals.sales,
    clicks: totals.clicks,
    initiate_checkouts: totals.initiateCheckouts,
  };
}

export function buildSummary(input: {
  spend: SpendInput[];
  catalog: SpendInput[];
  payments: PaymentInput[];
  accounts: AccountInput[];
  usdBrlRate: number;
  range: string;
  since: string;
  until: string;
}) {
  const unknown = new Set<string>();
  const accountDirectory = new Map<string, AccountInput>();
  for (const account of input.accounts) accountDirectory.set(account.ad_account_id, account);

  const orderedCatalog = [...input.catalog].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const { ads, byId } = indexAds(orderedCatalog);
  for (const row of [...input.spend].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))) {
    if (!byId.has(text(row.ad_id))) {
      const indexed = indexAds([row]);
      for (const [id, dim] of indexed.byId) {
        byId.set(id, dim);
        ads.push(dim);
      }
    }
  }

  const buckets = new Map<string, Bucket>();

  function ensure(level: Bucket["level"], ad: AdDim, key: string): Bucket {
    const found = buckets.get(key);
    if (found) return found;
    const created: Bucket = { ...emptyTotals(), ...ad, level };
    buckets.set(key, created);
    return created;
  }

  const spendByCurrency: Record<string, number> = {};
  const grossByCurrency: Record<string, number> = {};
  const refundsByCurrency: Record<string, number> = {};

  for (const row of input.spend) {
    const adId = text(row.ad_id);
    if (!adId) continue;
    const dim = byId.get(adId) || {
      ad_account_id: text(row.ad_account_id),
      campaign_id: text(row.campaign_id),
      campaign_name: text(row.campaign_name) || text(row.campaign_id) || "Sem campanha",
      adset_id: text(row.adset_id),
      adset_name: text(row.adset_name) || text(row.adset_id) || "Sem conjunto",
      ad_id: adId,
      ad_name: text(row.ad_name) || adId,
    };
    const bucket = ensure("ad", { ...dim, ad_account_id: text(row.ad_account_id) || dim.ad_account_id }, adKey({ ...dim, ad_account_id: text(row.ad_account_id) || dim.ad_account_id }));
    const currency = currencyCode(row.currency || accountDirectory.get(bucket.ad_account_id)?.currency);
    const spend = Math.max(0, n(row.spend));
    spendByCurrency[currency] = round2((spendByCurrency[currency] || 0) + spend);
    const fx = currency === "USD" ? input.usdBrlRate : 1;
    if (currency !== "BRL" && currency !== "USD") unknown.add(currency);
    bucket.spendCents += Math.round(spend * 100 * fx);
    bucket.impressions += Math.max(0, Math.round(n(row.impressions)));
    bucket.clicks += Math.max(0, Math.round(n(row.clicks)));
    bucket.linkClicks += Math.max(0, Math.round(n(row.link_clicks)));
    bucket.initiateCheckouts += Math.max(0, Math.round(n(row.initiate_checkouts)));
    bucket.video3s += Math.max(0, Math.round(n(row.video_3s_views)));
    bucket.thruplays += Math.max(0, Math.round(n(row.thruplays)));
    if (text(row.campaign_name)) bucket.campaign_name = text(row.campaign_name);
    if (text(row.adset_name)) bucket.adset_name = text(row.adset_name);
    if (text(row.ad_name)) bucket.ad_name = text(row.ad_name);
  }

  const attribution = { ad_id: 0, fallback: 0, none: 0 };
  const unattributed = emptyTotals();
  let paymentsCount = 0;

  for (const payment of input.payments) {
    const amountCents = Math.max(0, Math.round(n(payment.amount_cents)));
    const refundedCents = Math.max(0, Math.round(n(payment.refunded_cents)));
    const currency = currencyCode(payment.currency || "usd");
    grossByCurrency[currency] = round2((grossByCurrency[currency] || 0) + amountCents / 100);
    refundsByCurrency[currency] = round2((refundsByCurrency[currency] || 0) + refundedCents / 100);
    const gross = toBrlCents(amountCents, currency, input.usdBrlRate, unknown);
    const refunds = toBrlCents(refundedCents, currency, input.usdBrlRate, unknown);
    const sale = gross - refunds > 0 ? 1 : 0;
    paymentsCount += 1;

    const match = attributePayment(payment, ads, byId);
    if (match.level === "none") {
      attribution.none += 1;
      unattributed.grossCents += gross;
      unattributed.refundCents += refunds;
      unattributed.sales += sale;
      continue;
    }

    if (match.method === "ad_id") attribution.ad_id += 1;
    else attribution.fallback += 1;

    const key = match.level === "ad" ? adKey(match.ad) : match.level === "adset" ? `extra:${adsetKey(match.ad)}` : `extra:${campaignKey(match.ad)}`;
    const dim: AdDim =
      match.level === "ad"
        ? match.ad
        : match.level === "adset"
          ? { ...match.ad, ad_id: "", ad_name: "Vendas do conjunto (sem criativo)" }
          : { ...match.ad, adset_id: "", adset_name: "Vendas da campanha (sem conjunto)", ad_id: "", ad_name: "Vendas da campanha (sem criativo)" };
    const bucket = ensure(match.level, dim, key);
    bucket.grossCents += gross;
    bucket.refundCents += refunds;
    bucket.sales += sale;
  }

  const adRows: BreakdownRow[] = [];
  const adsetTotals = new Map<string, { dim: AdDim; totals: Totals }>();
  const campaignTotals = new Map<string, { dim: AdDim; totals: Totals }>();
  const accountTotals = new Map<string, Totals>();

  function touch(map: Map<string, { dim: AdDim; totals: Totals }>, key: string, dim: AdDim, totals: Totals) {
    const found = map.get(key);
    if (!found) {
      map.set(key, { dim, totals: { ...totals } });
      return;
    }
    addTotals(found.totals, totals);
  }

  for (const bucket of buckets.values()) {
    const piece: Totals = {
      spendCents: bucket.spendCents,
      grossCents: bucket.grossCents,
      refundCents: bucket.refundCents,
      sales: bucket.sales,
      impressions: bucket.impressions,
      clicks: bucket.clicks,
      linkClicks: bucket.linkClicks,
      initiateCheckouts: bucket.initiateCheckouts,
      video3s: bucket.video3s,
      thruplays: bucket.thruplays,
    };
    const rowKey = bucket.level === "ad" ? adKey(bucket) : bucket.level === "adset" ? `extra:${adsetKey(bucket)}` : `extra:${campaignKey(bucket)}`;
    adRows.push(toRow(rowKey, bucket, piece, accountDirectory));

    const adsetDim: AdDim = { ...bucket, ad_id: "", ad_name: "" };
    const campaignDim: AdDim = { ...bucket, adset_id: "", adset_name: "", ad_id: "", ad_name: "" };
    const adsetMapKey = bucket.level === "campaign" ? `campaign-only:${campaignKey(bucket)}` : adsetKey(bucket);
    touch(adsetTotals, adsetMapKey, adsetDim, piece);
    touch(campaignTotals, campaignKey(bucket), campaignDim, piece);

    const accountId = accountKey(bucket.ad_account_id);
    const account = accountTotals.get(accountId) || emptyTotals();
    addTotals(account, piece);
    accountTotals.set(accountId, account);
  }

  for (const account of input.accounts) {
    if (!accountTotals.has(account.ad_account_id)) accountTotals.set(account.ad_account_id, emptyTotals());
  }

  const hasActivity = (row: BreakdownRow) =>
    row.spend_brl > 0 ||
    row.gross_brl > 0 ||
    row.refunds_brl > 0 ||
    row.sales > 0 ||
    row.impressions > 0 ||
    row.link_clicks > 0 ||
    row.clicks > 0 ||
    row.initiate_checkouts > 0;
  const adsets = [...adsetTotals.entries()]
    .map(([key, value]) => toRow(key, value.dim, value.totals, accountDirectory))
    .filter(hasActivity);
  const campaigns = [...campaignTotals.entries()]
    .map(([key, value]) => toRow(key, value.dim, value.totals, accountDirectory))
    .filter(hasActivity);
  const accounts = [...accountTotals.entries()].map(([id, totals]) => {
    const directory = id === "unknown" ? undefined : accountDirectory.get(id);
    return toRow(
      id,
      {
        ad_account_id: id === "unknown" ? "" : id,
        campaign_id: "",
        campaign_name: directory?.label || (id === "unknown" ? "Sem conta Meta" : id),
        adset_id: "",
        adset_name: "",
        ad_id: "",
        ad_name: "",
      },
      totals,
      accountDirectory,
    );
  });

  const grand = emptyTotals();
  for (const totals of accountTotals.values()) addTotals(grand, totals);
  addTotals(grand, unattributed);

  const attributed = { ...grand };
  attributed.grossCents -= unattributed.grossCents;
  attributed.refundCents -= unattributed.refundCents;
  attributed.sales -= unattributed.sales;

  const warnings = [...unknown].map((code) => `Moeda ${code} sem taxa de conversão; os valores foram somados como se fossem BRL.`);

  return {
    range: input.range,
    timezone: "America/Sao_Paulo",
    since: input.since,
    until: input.until,
    usd_brl_rate: input.usdBrlRate,
    display_currency: "BRL",
    kpis: {
      ...kpisFrom(grand),
      spend_by_currency: spendByCurrency,
      gross_by_currency: grossByCurrency,
      refunds_by_currency: refundsByCurrency,
    },
    attributed: kpisFrom(attributed),
    unattributed: {
      ...kpisFrom(unattributed),
      payments: attribution.none,
    },
    attribution: {
      payments: paymentsCount,
      ...attribution,
    },
    warnings,
    campaigns: campaigns.sort(compareRows),
    adsets: adsets.sort(compareRows),
    ads: adRows.filter(hasActivity).sort(compareRows),
    accounts: accounts.sort(compareRows),
  };
}
