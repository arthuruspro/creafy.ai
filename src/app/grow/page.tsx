"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BODY_SWAP_CREDITS_PER_SECOND,
  BODY_SWAP_USD_PER_SECOND,
  bodySwapCostUsd,
  CREDIT_USD,
  FACE_SWAP_CREDITS_PER_SECOND,
  bodySwapWithVoiceCostUsd,
  bodySwapWithVoiceCredits,
  faceSwapWithVoiceCostUsd,
  faceSwapWithVoiceCredits,
  PRO_CREDITS_LIMIT,
  PRODUCT_AD_COMPOSITE_CREDITS,
  PRODUCT_AD_COMPOSITE_USD,
  TALKING_PHOTO_CREDITS_PER_SECOND,
  TALKING_PHOTO_ULTRA_CREDITS_PER_SECOND,
  MUSE_VIDEO_CREDITS_PER_SECOND,
  BODY_SWAP_ULTRA_CREDITS_PER_SECOND,
  productAdCostUsd,
  productAdCreditsFromSeconds,
  videoTranslateCostUsd,
  videoTranslateCredits,
} from "@/lib/credits";

type RangeKey = "today" | "yesterday" | "7d" | "30d" | "max";
type TabKey = "campaigns" | "adsets" | "ads" | "accounts" | "costs" | "feedback";
type FeedbackCategory = "bug" | "billing" | "complaint" | "suggestion";
type FeedbackStatus = "open" | "resolved";
type FeedbackStatusFilter = "all" | FeedbackStatus;
type FeedbackCategoryFilter = "all" | FeedbackCategory;
type AccountStatus = "active" | "paused" | "banned" | "archived";

type Money = {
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
};

type BreakdownRow = Money & {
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
  clicks: number;
  link_clicks: number;
  initiate_checkouts: number;
};

type Summary = {
  since: string;
  until: string;
  usd_brl_rate: number;
  usd_brl?: {
    rate: number;
    source: string;
    updatedAt: string;
    isFallback: boolean;
  };
  kpis: Money & {
    spend_by_currency: Record<string, number>;
    gross_by_currency: Record<string, number>;
    refunds_by_currency: Record<string, number>;
    clicks: number;
    initiate_checkouts: number;
  };
  attributed: Money;
  unattributed: Money & { payments: number };
  attribution: { payments: number; ad_id: number; fallback: number; none: number };
  warnings: string[];
  campaigns: BreakdownRow[];
  adsets: BreakdownRow[];
  ads: BreakdownRow[];
  accounts: BreakdownRow[];
};

type Account = {
  id: string;
  label: string;
  ad_account_id: string;
  currency: string;
  timezone: string;
  status: AccountStatus;
  token_preview: string;
};

type CampaignStatusValue = "ACTIVE" | "PAUSED";

type BudgetKind = "daily_budget" | "lifetime_budget";

type AdsetBudget = {
  id: string;
  name: string;
  status: string;
  daily_budget: number | null;
  lifetime_budget: number | null;
  budget_remaining: number | null;
};

type CampaignStatusEntry = {
  status: string;
  effective_status: string;
  ad_account_id: string;
  name: string;
  currency: string;
  daily_budget: number | null;
  lifetime_budget: number | null;
  budget_remaining: number | null;
  adsets: AdsetBudget[];
};

type SyncResult = {
  since: string;
  until: string;
  discovery?: {
    ok: boolean;
    skipped: boolean;
    upserted: number;
    banned: number;
    message: string | null;
  };
  accounts: {
    label: string;
    ad_account_id: string;
    status: string;
    ok: boolean;
    skipped: boolean;
    upserted: number;
    message: string | null;
  }[];
};

type CostProviderSlice = { videos: number; cost_brl: number; credits_charged: number };

type InternalCosts = {
  totals: {
    videos_count: number;
    credits_charged: number;
    total_cost_usd: number;
    total_cost_brl: number;
    avg_cost_per_user_brl: number;
    usd_brl_rate: number;
  };
  by_provider: {
    provider: string;
    label: string;
    videos_count: number;
    total_seconds: number;
    credits_charged: number;
    cost_usd: number;
    cost_brl: number;
  }[];
  by_user: {
    user_id: string;
    email: string | null;
    videos_count: number;
    credits_charged: number;
    providers: Record<string, CostProviderSlice>;
    total_cost_usd: number;
    total_cost_brl: number;
    revenue_brl: number;
    margin_brl: number;
  }[];
  warnings?: string[];
};

type BackfillResult = {
  paid_sessions: number;
  inserted: number;
  updated: number;
  skipped_no_profile: number;
  refunds_seen: number;
  refunds_applied: number;
  refunds_unmatched: number;
  errors: string[];
};

type FeedbackItem = {
  id: string;
  user_id: string | null;
  user_email: string | null;
  user_plan: string | null;
  category: string;
  message: string;
  page_context: string | null;
  user_agent: string | null;
  status: string;
  created_at: string;
};

type FeedbackCounts = { total: number; open: number; resolved: number };

const RANGES: { id: RangeKey; label: string }[] = [
  { id: "today", label: "Hoje" },
  { id: "yesterday", label: "Ontem" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "max", label: "Máximo" },
];

const TABS: { id: TabKey; label: string }[] = [
  { id: "campaigns", label: "Campanhas" },
  { id: "adsets", label: "Conjuntos" },
  { id: "ads", label: "Anúncios" },
  { id: "accounts", label: "Contas Meta" },
  { id: "costs", label: "Custos Internos (APIs)" },
  { id: "feedback", label: "Feedback & Bugs" },
];

const FEEDBACK_STATUS_FILTERS: { id: FeedbackStatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
];

const FEEDBACK_CATEGORY_FILTERS: { id: FeedbackCategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bug", label: "Bug" },
  { id: "billing", label: "Billing" },
  { id: "complaint", label: "Complaint" },
  { id: "suggestion", label: "Suggestion" },
];

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function formatDay(ymd: string): string {
  const [year, month, day] = ymd.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function money(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function formatUsdBrl(rate: number): string {
  return rate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function roas(value: number | null): string {
  return value === null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
}

function moneyOrDash(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "—";
  return money(value);
}

function usd(value: number): string {
  return `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatBudget(cents: number | null, currency: string, kind: BudgetKind | null): string {
  if (cents == null || !kind) return "—";
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(cents / 100);
  return kind === "daily_budget" ? `${amount}/day` : `${amount} lifetime`;
}

function budgetKindOf(daily: number | null, lifetime: number | null): BudgetKind | null {
  if (daily != null) return "daily_budget";
  if (lifetime != null) return "lifetime_budget";
  return null;
}

function budgetCentsOf(daily: number | null, lifetime: number | null): number | null {
  return daily ?? lifetime;
}

function budgetNeedsConfirm(kind: BudgetKind, currentCents: number | null, nextAmount: number): boolean {
  const ceiling = kind === "daily_budget" ? 500 : 5000;
  if (nextAmount > ceiling) return true;
  if (currentCents != null && currentCents > 0 && Math.round(nextAmount * 100) > currentCents * 2) return true;
  return false;
}

function credits(value: number): string {
  return `${value.toLocaleString("pt-BR")} cr`;
}

function statusClass(status: string | null): string {
  if (status === "active") return "bg-emerald-50 text-emerald-700";
  if (status === "paused") return "bg-amber-50 text-amber-700";
  if (status === "banned") return "bg-red-50 text-red-700";
  return "bg-gray-100 text-gray-500";
}

function feedbackCategoryClass(category: string): string {
  if (category === "bug") return "bg-red-50 text-red-700";
  if (category === "billing") return "bg-amber-50 text-amber-700";
  if (category === "complaint") return "bg-orange-50 text-orange-700";
  if (category === "suggestion") return "bg-[#EEF2FF] text-[#3b5bdb]";
  return "bg-gray-100 text-gray-500";
}

function feedbackStatusClass(status: string): string {
  if (status === "resolved") return "bg-emerald-50 text-emerald-700";
  return "bg-amber-50 text-amber-700";
}

function formatFeedbackTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function feedbackCounts(items: FeedbackItem[]): FeedbackCounts {
  let open = 0;
  let resolved = 0;
  for (const item of items) {
    if (item.status === "resolved") resolved += 1;
    else open += 1;
  }
  return { total: items.length, open, resolved };
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `Erro ${res.status}`;
}

export default function GrowPage() {
  const [gate, setGate] = useState<"checking" | "login" | "unavailable" | "app">("checking");
  const [key, setKey] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [range, setRange] = useState<RangeKey>("7d");
  const [tab, setTab] = useState<TabKey>("campaigns");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [costs, setCosts] = useState<InternalCosts | null>(null);
  const [costsError, setCostsError] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [backfillResult, setBackfillResult] = useState<BackfillResult | null>(null);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ label: "", ad_account_id: "", access_token: "", currency: "BRL", timezone: "America/Sao_Paulo" });
  const [savingAccount, setSavingAccount] = useState(false);
  const [tokenDrafts, setTokenDrafts] = useState<Record<string, string>>({});
  const [campaignStatus, setCampaignStatus] = useState<Record<string, CampaignStatusEntry>>({});
  const [statusReady, setStatusReady] = useState(false);
  const [statusHint, setStatusHint] = useState("");
  const [statusOverrides, setStatusOverrides] = useState<Record<string, CampaignStatusValue>>({});
  const [pendingStatus, setPendingStatus] = useState<Record<string, true>>({});
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});
  const [pendingBudget, setPendingBudget] = useState<Record<string, true>>({});
  const [budgetErrors, setBudgetErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [feedbackCountsState, setFeedbackCountsState] = useState<FeedbackCounts>({ total: 0, open: 0, resolved: 0 });
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackStatusFilter, setFeedbackStatusFilter] = useState<FeedbackStatusFilter>("all");
  const [feedbackCategoryFilter, setFeedbackCategoryFilter] = useState<FeedbackCategoryFilter>("all");
  const [pendingFeedback, setPendingFeedback] = useState<Record<string, true>>({});
  const statusRequest = useRef(0);
  const inflightStatus = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/grow/auth")
      .then((res) => {
        if (cancelled) return;
        if (res.status === 503) setGate("unavailable");
        else if (res.ok) setGate("app");
        else setGate("login");
      })
      .catch(() => {
        if (!cancelled) setGate("login");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [summaryRes, accountsRes, costsRes] = await Promise.all([
        fetch(`/api/grow/summary?range=${range}`),
        fetch("/api/grow/accounts"),
        fetch(`/api/grow/internal-costs?range=${range}`),
      ]);
      if (summaryRes.status === 401 || accountsRes.status === 401 || costsRes.status === 401) {
        setGate("login");
        return;
      }
      if (summaryRes.status === 503 || accountsRes.status === 503 || costsRes.status === 503) {
        setGate("unavailable");
        return;
      }
      if (!summaryRes.ok) throw new Error(await readError(summaryRes));
      if (!accountsRes.ok) throw new Error(await readError(accountsRes));
      const summaryJson = (await summaryRes.json()) as Summary;
      const accountsJson = (await accountsRes.json()) as { accounts: Account[] };
      setSummary(summaryJson);
      setAccounts(accountsJson.accounts);
      if (costsRes.ok) {
        setCosts((await costsRes.json()) as InternalCosts);
        setCostsError("");
      } else {
        setCosts(null);
        setCostsError(await readError(costsRes));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Falha ao carregar");
    } finally {
      setLoading(false);
    }
  }, [range]);

  const loadCampaignStatus = useCallback(async () => {
    const requestId = ++statusRequest.current;
    try {
      const res = await fetch("/api/grow/campaign-status", { cache: "no-store" });
      if (requestId !== statusRequest.current) return;
      if (res.status === 401) {
        setGate("login");
        return;
      }
      if (res.status === 503) {
        setGate("unavailable");
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        campaigns?: Record<string, CampaignStatusEntry>;
        error?: string;
        errors?: string[];
      } | null;
      if (requestId !== statusRequest.current) return;
      if (!res.ok || !body?.campaigns) {
        setStatusHint(body?.error || "Não foi possível ler o status das campanhas.");
        setStatusReady(true);
        return;
      }
      setCampaignStatus(body.campaigns);
      setStatusHint((body.errors || []).filter(Boolean).join(" · "));
      setStatusOverrides((current) => {
        const next = { ...current };
        for (const [id, value] of Object.entries(next)) {
          if (inflightStatus.current.has(id)) continue;
          if (body.campaigns?.[id]?.status === value) delete next[id];
        }
        return next;
      });
      setStatusReady(true);
    } catch {
      if (requestId !== statusRequest.current) return;
      setStatusHint("Não foi possível ler o status das campanhas.");
      setStatusReady(true);
    }
  }, []);

  const loadFeedback = useCallback(async () => {
    setFeedbackLoading(true);
    setFeedbackError("");
    try {
      const res = await fetch("/api/grow/feedback", { cache: "no-store" });
      if (res.status === 401) {
        setGate("login");
        return;
      }
      if (res.status === 503) {
        setGate("unavailable");
        return;
      }
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { items?: FeedbackItem[]; counts?: FeedbackCounts };
      const items = Array.isArray(body.items) ? body.items : [];
      setFeedback(items);
      setFeedbackCountsState(body.counts || feedbackCounts(items));
    } catch (loadError) {
      setFeedbackError(loadError instanceof Error ? loadError.message : "Falha ao carregar o feedback");
    } finally {
      setFeedbackLoading(false);
    }
  }, []);

  useEffect(() => {
    if (gate === "app") void load();
  }, [gate, load]);

  useEffect(() => {
    if (gate === "app" && tab === "feedback") void loadFeedback();
  }, [gate, tab, loadFeedback]);

  useEffect(() => {
    if (gate !== "app") return;
    void loadCampaignStatus();
    const timer = window.setInterval(() => void loadCampaignStatus(), 15_000);
    const onFocus = () => void loadCampaignStatus();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [gate, loadCampaignStatus]);

  async function onLogin(event: FormEvent) {
    event.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    try {
      const res = await fetch("/api/grow/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      if (res.status === 503) {
        setGate("unavailable");
        return;
      }
      if (!res.ok) {
        setLoginError("Chave incorreta.");
        return;
      }
      setKey("");
      setGate("app");
    } catch {
      setLoginError("Não foi possível entrar.");
    } finally {
      setLoggingIn(false);
    }
  }

  async function logout() {
    await fetch("/api/grow/auth", { method: "DELETE" });
    setSummary(null);
    setCosts(null);
    setCostsError("");
    setAccounts([]);
    setCampaignStatus({});
    setStatusReady(false);
    setStatusHint("");
    setStatusOverrides({});
    setPendingStatus({});
    setStatusErrors({});
    setBudgetDrafts({});
    setPendingBudget({});
    setBudgetErrors({});
    setFeedback([]);
    setFeedbackCountsState({ total: 0, open: 0, resolved: 0 });
    setFeedbackError("");
    setPendingFeedback({});
    setGate("login");
  }

  async function syncMeta() {
    setSyncing(true);
    setNotice("");
    try {
      const res = await fetch("/api/grow/sync", { method: "POST" });
      if (res.status === 401) {
        setGate("login");
        return;
      }
      const body = (await res.json()) as SyncResult & { error?: string };
      if (!res.ok) {
        setError("");
        setNotice(body.error || "Falha ao sincronizar a Meta");
        return;
      }
      setSyncResult(body);
      setNotice("Meta atualizada.");
      await load();
      await loadCampaignStatus();
    } catch (syncError) {
      setNotice(syncError instanceof Error ? syncError.message : "Falha ao sincronizar a Meta");
    } finally {
      setSyncing(false);
    }
  }

  async function syncStripe() {
    setBackfilling(true);
    setNotice("");
    try {
      const res = await fetch("/api/grow/backfill-stripe", { method: "POST" });
      if (res.status === 401) {
        setGate("login");
        return;
      }
      const body = (await res.json()) as BackfillResult & { error?: string };
      if (!res.ok) {
        setError("");
        setNotice(body.error || "Falha ao sincronizar o Stripe");
        return;
      }
      setBackfillResult(body);
      setNotice("Stripe sincronizado.");
      await load();
    } catch (stripeError) {
      setNotice(stripeError instanceof Error ? stripeError.message : "Falha ao sincronizar o Stripe");
    } finally {
      setBackfilling(false);
    }
  }

  async function addAccount(event: FormEvent) {
    event.preventDefault();
    setSavingAccount(true);
    setNotice("");
    try {
      const res = await fetch("/api/grow/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.status === 401) {
        setGate("login");
        return;
      }
      if (!res.ok) throw new Error(await readError(res));
      setForm({ label: "", ad_account_id: "", access_token: "", currency: "BRL", timezone: "America/Sao_Paulo" });
      setNotice("Conta adicionada. O histórico antigo não foi apagado.");
      await load();
    } catch (saveError) {
      setNotice(saveError instanceof Error ? saveError.message : "Falha ao salvar a conta");
    } finally {
      setSavingAccount(false);
    }
  }

  async function patchAccount(account: Account, patch: Record<string, string>) {
    setNotice("");
    const res = await fetch("/api/grow/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: account.id, ...patch }),
    });
    if (res.status === 401) {
      setGate("login");
      return;
    }
    if (!res.ok) {
      setNotice(await readError(res));
      return;
    }
    if (patch.access_token) setTokenDrafts((current) => ({ ...current, [account.id]: "" }));
    setNotice(patch.status ? `Status atualizado para ${patch.status}. O histórico de gasto foi mantido.` : "Token atualizado.");
    await load();
  }

  async function toggleCampaign(row: BreakdownRow) {
    const campaignId = row.campaign_id;
    const entry = campaignStatus[campaignId];
    const current = statusOverrides[campaignId] ?? entry?.status;
    if (!/^\d+$/.test(campaignId) || inflightStatus.current.has(campaignId)) return;
    if (current !== "ACTIVE" && current !== "PAUSED") return;
    inflightStatus.current.add(campaignId);
    const next: CampaignStatusValue = current === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const adAccountId = entry?.ad_account_id || row.ad_account_id;
    setStatusOverrides((prev) => ({ ...prev, [campaignId]: next }));
    setPendingStatus((prev) => ({ ...prev, [campaignId]: true }));
    setStatusErrors((prev) => {
      if (!prev[campaignId]) return prev;
      const copy = { ...prev };
      delete copy[campaignId];
      return copy;
    });

    const revert = () => {
      setStatusOverrides((prev) => {
        if (!(campaignId in prev)) return prev;
        const copy = { ...prev };
        delete copy[campaignId];
        return copy;
      });
    };

    try {
      const res = await fetch("/api/grow/campaign-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ad_account_id: adAccountId, campaign_id: campaignId, status: next }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; status?: string } | null;
      if (res.status === 401) {
        revert();
        setGate("login");
        return;
      }
      if (!res.ok || !body?.ok) {
        revert();
        setStatusErrors((prev) => ({ ...prev, [campaignId]: body?.error || "Não foi possível atualizar a campanha." }));
        return;
      }
      const confirmed: CampaignStatusValue = body.status === "ACTIVE" || body.status === "PAUSED" ? body.status : next;
      setCampaignStatus((prev) => ({
        ...prev,
        [campaignId]: {
          status: confirmed,
          effective_status: confirmed,
          ad_account_id: adAccountId,
          name: prev[campaignId]?.name || row.campaign_name,
          currency: prev[campaignId]?.currency || "USD",
          daily_budget: prev[campaignId]?.daily_budget ?? null,
          lifetime_budget: prev[campaignId]?.lifetime_budget ?? null,
          budget_remaining: prev[campaignId]?.budget_remaining ?? null,
          adsets: prev[campaignId]?.adsets || [],
        },
      }));
      setStatusOverrides((prev) => ({ ...prev, [campaignId]: confirmed }));
    } catch {
      revert();
      setStatusErrors((prev) => ({ ...prev, [campaignId]: "Não foi possível atualizar a campanha." }));
    } finally {
      inflightStatus.current.delete(campaignId);
      setPendingStatus((prev) => {
        if (!prev[campaignId]) return prev;
        const copy = { ...prev };
        delete copy[campaignId];
        return copy;
      });
    }
  }

  async function saveBudget(target: {
    key: string;
    campaignId: string;
    adAccountId: string;
    objectId: string;
    objectType: "campaign" | "adset";
    kind: BudgetKind;
    currentCents: number | null;
  }) {
    const raw = (budgetDrafts[target.key] || "").trim();
    const amount = Number(raw.replace(",", "."));
    if (!Number.isFinite(amount) || amount < 1) {
      setBudgetErrors((prev) => ({ ...prev, [target.key]: "O orçamento mínimo é 1,00." }));
      return;
    }
    const rounded = Math.round(amount * 100) / 100;
    const needsConfirm = budgetNeedsConfirm(target.kind, target.currentCents, rounded);
    if (needsConfirm) {
      const label = target.kind === "daily_budget" ? `${rounded.toFixed(2)}/day` : `${rounded.toFixed(2)} lifetime`;
      const ok = window.confirm(`Confirmar orçamento de ${label}? O valor é maior que o dobro do atual ou passa do teto de segurança.`);
      if (!ok) return;
    }

    setPendingBudget((prev) => ({ ...prev, [target.key]: true }));
    setBudgetErrors((prev) => {
      if (!prev[target.key]) return prev;
      const copy = { ...prev };
      delete copy[target.key];
      return copy;
    });

    try {
      const res = await fetch("/api/grow/campaign-budget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ad_account_id: target.adAccountId,
          object_id: target.objectId,
          object_type: target.objectType,
          budget_kind: target.kind,
          amount: rounded,
          confirm: needsConfirm,
        }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; cents?: number } | null;
      if (res.status === 401) {
        setGate("login");
        return;
      }
      if (!res.ok || !body?.ok || typeof body.cents !== "number") {
        setBudgetErrors((prev) => ({ ...prev, [target.key]: body?.error || "Não foi possível atualizar o orçamento." }));
        return;
      }
      const cents = body.cents;
      setCampaignStatus((prev) => {
        const current = prev[target.campaignId];
        if (!current) return prev;
        if (target.objectType === "campaign") {
          return {
            ...prev,
            [target.campaignId]: {
              ...current,
              daily_budget: target.kind === "daily_budget" ? cents : null,
              lifetime_budget: target.kind === "lifetime_budget" ? cents : null,
            },
          };
        }
        return {
          ...prev,
          [target.campaignId]: {
            ...current,
            adsets: current.adsets.map((adset) =>
              adset.id === target.objectId
                ? {
                    ...adset,
                    daily_budget: target.kind === "daily_budget" ? cents : null,
                    lifetime_budget: target.kind === "lifetime_budget" ? cents : null,
                  }
                : adset,
            ),
          },
        };
      });
      setBudgetDrafts((prev) => {
        if (!(target.key in prev)) return prev;
        const copy = { ...prev };
        delete copy[target.key];
        return copy;
      });
    } catch {
      setBudgetErrors((prev) => ({ ...prev, [target.key]: "Não foi possível atualizar o orçamento." }));
    } finally {
      setPendingBudget((prev) => {
        if (!prev[target.key]) return prev;
        const copy = { ...prev };
        delete copy[target.key];
        return copy;
      });
    }
  }

  async function toggleFeedbackStatus(item: FeedbackItem) {
    if (pendingFeedback[item.id]) return;
    const next: FeedbackStatus = item.status === "resolved" ? "open" : "resolved";
    setPendingFeedback((prev) => ({ ...prev, [item.id]: true }));
    setFeedbackError("");
    try {
      const res = await fetch("/api/grow/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, status: next }),
      });
      if (res.status === 401) {
        setGate("login");
        return;
      }
      if (!res.ok) throw new Error(await readError(res));
      const body = (await res.json()) as { item?: FeedbackItem };
      const updatedStatus = body.item?.status || next;
      setFeedback((current) => current.map((row) => (row.id === item.id ? { ...row, status: updatedStatus } : row)));
      setFeedbackCountsState((current) => {
        const wasResolved = item.status === "resolved";
        const nowResolved = updatedStatus === "resolved";
        if (wasResolved === nowResolved) return current;
        return {
          total: current.total,
          open: current.open + (nowResolved ? -1 : 1),
          resolved: current.resolved + (nowResolved ? 1 : -1),
        };
      });
    } catch (toggleError) {
      setFeedbackError(toggleError instanceof Error ? toggleError.message : "Não foi possível atualizar o feedback");
    } finally {
      setPendingFeedback((prev) => {
        if (!prev[item.id]) return prev;
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    }
  }

  const rows = useMemo(() => {
    if (!summary) return [];
    if (tab === "campaigns") return summary.campaigns;
    if (tab === "adsets") return summary.adsets;
    if (tab === "ads") return summary.ads;
    return summary.accounts;
  }, [summary, tab]);

  const visibleFeedback = useMemo(() => {
    return feedback.filter((item) => {
      if (feedbackStatusFilter !== "all" && item.status !== feedbackStatusFilter) return false;
      if (feedbackCategoryFilter !== "all" && item.category !== feedbackCategoryFilter) return false;
      return true;
    });
  }, [feedback, feedbackStatusFilter, feedbackCategoryFilter]);

  const statsByAccount = useMemo(() => {
    const map = new Map<string, BreakdownRow>();
    for (const row of summary?.accounts || []) map.set(row.ad_account_id, row);
    return map;
  }, [summary]);

  if (gate === "checking") {
    return (
      <main className="min-h-screen bg-[#F6F6F8] flex items-center justify-center text-[14px] text-[#999]">
        Carregando…
      </main>
    );
  }

  if (gate === "unavailable") {
    return (
      <main className="min-h-screen bg-[#F6F6F8] flex items-center justify-center p-6">
        <section className="bg-white border border-gray-100 rounded-2xl shadow-sm p-8 max-w-md text-center">
          <p className="text-[13px] font-semibold uppercase tracking-wider text-[#999]">Creafy Grow</p>
          <h1 className="mt-2 text-[22px] font-extrabold text-[#1a1a1a]">Indisponível</h1>
          <p className="mt-3 text-[14px] text-[#666]">GROW_ADMIN_KEY não está configurada. O painel fica fechado até essa variável existir.</p>
        </section>
      </main>
    );
  }

  if (gate === "login") {
    return (
      <main lang="pt-BR" className="min-h-screen bg-[#F6F6F8] flex items-center justify-center p-4">
        <form onSubmit={onLogin} className="bg-white rounded-2xl shadow-lg border border-gray-100 p-8 w-full max-w-sm">
          <div className="flex items-center gap-2 mb-6">
            <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[16px] font-extrabold">C</span>
            <span className="text-[20px] font-extrabold text-[#1a1a1a] tracking-tight">creafy</span>
            <span className="text-[13px] text-[#999]">grow</span>
          </div>
          <label htmlFor="grow-key" className="block text-[13px] font-medium text-[#555] mb-2">Chave de admin</label>
          <input
            id="grow-key"
            type="password"
            autoComplete="current-password"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            className="w-full px-4 py-3 rounded-xl border border-gray-200 text-[14px] focus:outline-none focus:border-[#5C7DEE] focus:ring-1 focus:ring-[#5C7DEE]"
          />
          {loginError && <p className="text-red-500 text-[13px] mt-2">{loginError}</p>}
          <button
            type="submit"
            disabled={loggingIn || !key.trim()}
            className="w-full mt-4 bg-[#1a1a1a] text-white py-3 rounded-xl font-semibold text-[14px] hover:bg-[#333] disabled:opacity-50 cursor-pointer"
          >
            {loggingIn ? "Entrando…" : "Entrar"}
          </button>
        </form>
      </main>
    );
  }

  const kpis = summary?.kpis;

  return (
    <div lang="pt-BR" className="min-h-screen overflow-x-hidden bg-[#F6F6F8]">
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[16px] font-extrabold">C</span>
            <span className="text-[20px] font-extrabold text-[#1a1a1a] tracking-tight">creafy</span>
            <span className="text-[13px] text-[#999]">grow</span>
          </div>
          <div className="flex items-center gap-3">
            {summary?.usd_brl && (
              <span
                className="whitespace-nowrap rounded-full border border-gray-200 bg-[#F6F6F8] px-3 py-1 text-[12px] font-medium text-[#555]"
                title={summary.usd_brl.isFallback ? "Cotações ao vivo indisponíveis. Taxa de reserva." : `Fonte: ${summary.usd_brl.source}`}
              >
                USD/BRL R$ {formatUsdBrl(summary.usd_brl.rate)} ({summary.usd_brl.isFallback ? "estimada" : "ao vivo"})
              </span>
            )}
            <button type="button" onClick={() => void logout()} className="text-[13px] text-[#999] hover:text-[#1a1a1a] cursor-pointer">
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-5">
        {tab !== "feedback" && (
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between mb-6">
            <div className="flex flex-wrap items-center gap-2">
              {RANGES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRange(item.id)}
                  className={`px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer ${range === item.id ? "bg-[#1a1a1a] text-white" : "bg-white text-[#555] border border-gray-200 hover:border-[#999]"}`}
                >
                  {item.label}
                </button>
              ))}
              <span className="text-[12px] text-[#999] ml-1">Brasília</span>
              {summary && (
                <span className="text-[12px] text-[#777]">
                  {formatDay(summary.since)} – {formatDay(summary.until)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void syncMeta()} disabled={syncing} className="px-4 py-2 rounded-lg bg-[#1a1a1a] text-white text-[13px] font-semibold disabled:opacity-50 cursor-pointer">
                {syncing ? "Atualizando…" : "Atualizar Meta agora"}
              </button>
              <button type="button" onClick={() => void syncStripe()} disabled={backfilling} className="px-4 py-2 rounded-lg bg-white border border-gray-200 text-[13px] font-semibold text-[#1a1a1a] disabled:opacity-50 cursor-pointer">
                {backfilling ? "Sincronizando…" : "Sincronizar Stripe"}
              </button>
            </div>
          </div>
        )}

        {tab !== "feedback" && loading && <p className="text-[13px] text-[#999] mb-4">Carregando…</p>}
        {tab !== "feedback" && error && <p className="mb-4 text-[13px] text-red-600">{error}</p>}
        {notice && notice !== error && <p className="mb-4 text-[13px] text-[#444]">{notice}</p>}
        {tab !== "feedback" && summary?.warnings.map((warning) => (
          <p key={warning} className="text-[13px] text-amber-700 mb-2">{warning}</p>
        ))}

        {tab !== "feedback" && kpis && (
          <>
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <Kpi label="Gasto" value={money(kpis.spend_brl)} detail={currencyDetail(kpis.spend_by_currency)} />
              <Kpi label="Faturamento Líquido" value={money(kpis.net_brl)} detail={`Bruto ${money(kpis.gross_brl)} · Reembolsos ${money(kpis.refunds_brl)}`} accent />
              <Kpi label="Lucro" value={money(kpis.profit_brl)} detail="Líquido − gasto" tone={kpis.profit_brl >= 0 ? "good" : "bad"} />
              <Kpi label="ROAS Real" value={roas(kpis.roas)} detail={`Atribuído ${roas(summary.attributed.roas)}`} />
              <Kpi label="CPA Real" value={kpis.cpa_brl === null ? "—" : money(kpis.cpa_brl)} detail={summary.attributed.cpa_brl === null ? "Sem venda atribuída" : `Atribuído ${money(summary.attributed.cpa_brl)}`} />
              <Kpi label="Vendas Reais" value={String(kpis.sales)} detail={`${summary.attribution.ad_id + summary.attribution.fallback} com anúncio · ${summary.attribution.none} sem`} />
              <Kpi label="CPC" value={moneyOrDash(kpis.cpc_brl)} detail={kpis.clicks > 0 ? `${kpis.clicks.toLocaleString("pt-BR")} cliques` : "Sem cliques no período"} />
              <Kpi label="CPI (Init. Checkout)" value={moneyOrDash(kpis.cpi_brl)} detail={kpis.initiate_checkouts > 0 ? `${kpis.initiate_checkouts.toLocaleString("pt-BR")} initiate checkouts` : "Sem initiate checkout"} />
            </section>
            <p className="text-[12px] text-[#999] mb-6">
              Valores em BRL, com USD convertido pela taxa {summary.usd_brl ? formatUsdBrl(summary.usd_brl.rate) : summary.usd_brl_rate.toLocaleString("pt-BR")}{summary.usd_brl?.isFallback ? " (estimada)" : " (ao vivo)"}. Reembolsos acompanham a data do pagamento. Junção principal por ad_id; vendas antigas usam utm_campaign, utm_content e utm_term.
              {summary.unattributed.net_brl !== 0 && ` ${money(summary.unattributed.net_brl)} ainda sem anúncio.`}
            </p>
          </>
        )}

        <div className="mb-4 flex max-w-full flex-wrap gap-2" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer ${tab === item.id ? "bg-[#EEF2FF] text-[#3b5bdb]" : "border border-gray-200 bg-white text-[#666]"}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === "campaigns" && statusHint && <p className="mb-3 text-[12px] text-amber-700">{statusHint}</p>}

        {tab === "feedback" ? (
          <FeedbackPanel
            items={visibleFeedback}
            counts={feedbackCountsState}
            error={feedbackError}
            loading={feedbackLoading}
            statusFilter={feedbackStatusFilter}
            categoryFilter={feedbackCategoryFilter}
            pending={pendingFeedback}
            onStatusFilter={setFeedbackStatusFilter}
            onCategoryFilter={setFeedbackCategoryFilter}
            onToggle={(item) => void toggleFeedbackStatus(item)}
            onRefresh={() => void loadFeedback()}
          />
        ) : tab === "costs" ? (
          <InternalCostsPanel data={costs} error={costsError} loading={loading} />
        ) : tab !== "accounts" ? (
          <section className="w-full max-w-full overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
            <table className={`w-full ${tab === "campaigns" ? "min-w-[1480px]" : "min-w-[1080px]"}`}>
              <thead>
                <tr className="border-b border-gray-100 text-left">
                  {tab === "campaigns" && (
                    <th className="w-[168px] px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">Status</th>
                  )}
                  {tab === "campaigns" && (
                    <th className="min-w-[220px] px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">Orçamento</th>
                  )}
                  {["Nome", "Gasto", "Líquido", "Lucro", "ROAS", "CPA", "Vendas", "Cliques", "CPC", "CPI (Init. Checkout)"].map((label) => (
                    <th key={label} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-b border-gray-50 hover:bg-[#FAFAFA]">
                    {tab === "campaigns" && (
                      <td className="w-[168px] px-4 py-3 align-top">
                        <CampaignStatusSwitch
                          campaignId={row.campaign_id}
                          entry={campaignStatus[row.campaign_id]}
                          override={statusOverrides[row.campaign_id]}
                          ready={statusReady}
                          pending={Boolean(pendingStatus[row.campaign_id])}
                          error={statusErrors[row.campaign_id] || ""}
                          onToggle={() => void toggleCampaign(row)}
                        />
                      </td>
                    )}
                    {tab === "campaigns" && (
                      <td className="min-w-[220px] px-4 py-3 align-top">
                        <CampaignBudgetCell
                          row={row}
                          entry={campaignStatus[row.campaign_id]}
                          ready={statusReady}
                          drafts={budgetDrafts}
                          pending={pendingBudget}
                          errors={budgetErrors}
                          onDraft={(key, value) => setBudgetDrafts((current) => ({ ...current, [key]: value }))}
                          onCancel={(key) => {
                            setBudgetDrafts((current) => {
                              if (!(key in current)) return current;
                              const copy = { ...current };
                              delete copy[key];
                              return copy;
                            });
                            setBudgetErrors((current) => {
                              if (!current[key]) return current;
                              const copy = { ...current };
                              delete copy[key];
                              return copy;
                            });
                          }}
                          onSave={(target) => void saveBudget(target)}
                        />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="text-[14px] font-medium text-[#1a1a1a]">{rowTitle(tab, row)}</div>
                      <div className="text-[12px] text-[#999] truncate max-w-[320px]">{rowSubtitle(tab, row)}</div>
                    </td>
                    <td className="px-4 py-3 text-[14px] text-[#1a1a1a]">{money(row.spend_brl)}</td>
                    <td className="px-4 py-3 text-[14px] font-semibold text-[#1a1a1a]">
                      {money(row.net_brl)}
                      {row.refunds_brl > 0 && <div className="text-[11px] text-[#c2410c] font-normal">−{money(row.refunds_brl)} reemb.</div>}
                    </td>
                    <td className={`px-4 py-3 text-[14px] font-semibold ${row.profit_brl >= 0 ? "text-emerald-700" : "text-red-600"}`}>{money(row.profit_brl)}</td>
                    <td className="px-4 py-3 text-[14px]">{roas(row.roas)}</td>
                    <td className="px-4 py-3 text-[14px]">{row.cpa_brl === null ? "—" : money(row.cpa_brl)}</td>
                    <td className="px-4 py-3 text-[14px]">{row.sales}</td>
                    <td className="px-4 py-3 text-[14px] text-[#555]">{row.link_clicks.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[14px]">{moneyOrDash(row.cpc_brl)}</td>
                    <td className="px-4 py-3 text-[14px]">{moneyOrDash(row.cpi_brl)}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={tab === "campaigns" ? 12 : 10} className="px-4 py-10 text-center text-[14px] text-[#999]">Nenhum gasto ou venda neste período.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        ) : (
          <section className="grid gap-4">
            <form onSubmit={addAccount} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 grid md:grid-cols-6 gap-3">
              <Field label="Nome" value={form.label} onChange={(value) => setForm({ ...form, label: value })} placeholder="BM principal" />
              <Field label="Conta de anúncios" value={form.ad_account_id} onChange={(value) => setForm({ ...form, ad_account_id: value })} placeholder="act_123 ou 123" />
              <Field label="Access token" value={form.access_token} onChange={(value) => setForm({ ...form, access_token: value })} placeholder="token com ads_read" secret />
              <Field label="Moeda" value={form.currency} onChange={(value) => setForm({ ...form, currency: value.toUpperCase() })} placeholder="BRL" />
              <Field label="Fuso" value={form.timezone} onChange={(value) => setForm({ ...form, timezone: value })} placeholder="America/Sao_Paulo" />
              <div className="flex items-end">
                <button type="submit" disabled={savingAccount} className="w-full bg-[#1a1a1a] text-white rounded-xl py-3 text-[13px] font-semibold disabled:opacity-50 cursor-pointer">
                  {savingAccount ? "Salvando…" : "Adicionar conta"}
                </button>
              </div>
            </form>

            <div className="w-full max-w-full overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
              <table className="w-full min-w-[980px]">
                <thead>
                  <tr className="border-b border-gray-100 text-left">
                    {["Conta", "Status", "Gasto", "Líquido", "ROAS", "Vendas", "Token"].map((label) => (
                      <th key={label} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((account) => {
                    const stats = statsByAccount.get(account.ad_account_id);
                    return (
                      <tr key={account.id} className="border-b border-gray-50 align-top">
                        <td className="px-4 py-3">
                          <div className="text-[14px] font-medium text-[#1a1a1a]">{account.label}</div>
                          <div className="text-[12px] text-[#999]">{account.ad_account_id} · {account.currency} · {account.timezone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-1 rounded-md text-[11px] font-semibold uppercase ${statusClass(account.status)}`}>{account.status}</span>
                            <select
                              aria-label={`Status de ${account.label}`}
                              value={account.status}
                              onChange={(event) => void patchAccount(account, { status: event.target.value })}
                              className="text-[12px] border border-gray-200 rounded-lg px-2 py-1"
                            >
                              <option value="active">active</option>
                              <option value="paused">paused</option>
                              <option value="banned">banned</option>
                              <option value="archived">archived</option>
                            </select>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[14px]">{money(stats?.spend_brl || 0)}</td>
                        <td className="px-4 py-3 text-[14px]">{money(stats?.net_brl || 0)}</td>
                        <td className="px-4 py-3 text-[14px]">{roas(stats?.roas ?? null)}</td>
                        <td className="px-4 py-3 text-[14px]">{stats?.sales || 0}</td>
                        <td className="px-4 py-3">
                          <div className="text-[12px] text-[#999] mb-1 font-mono">{account.token_preview}</div>
                          <div className="flex gap-2">
                            <input
                              type="password"
                              aria-label={`Novo token de ${account.label}`}
                              value={tokenDrafts[account.id] || ""}
                              placeholder="Girar token"
                              onChange={(event) => setTokenDrafts((current) => ({ ...current, [account.id]: event.target.value }))}
                              className="w-36 px-2 py-1 border border-gray-200 rounded-lg text-[12px]"
                            />
                            <button
                              type="button"
                              onClick={() => void patchAccount(account, { access_token: tokenDrafts[account.id] || "" })}
                              disabled={(tokenDrafts[account.id] || "").trim().length < 20}
                              className="text-[12px] font-semibold text-[#3b5bdb] disabled:text-[#ccc] cursor-pointer"
                            >
                              Salvar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {accounts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-[14px] text-[#999]">Nenhuma conta Meta cadastrada.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {syncResult && (
          <section className="mt-4 bg-white rounded-2xl border border-gray-100 p-4">
            <h2 className="text-[13px] font-semibold text-[#1a1a1a] mb-2">Sync Meta · {formatDay(syncResult.since)} – {formatDay(syncResult.until)}</h2>
            {syncResult.discovery?.message && (
              <p className={`mb-2 text-[13px] ${syncResult.discovery.ok ? "text-[#444]" : "text-amber-700"}`}>{syncResult.discovery.message}</p>
            )}
            <ul className="space-y-1">
              {syncResult.accounts.length === 0 && <li className="text-[13px] text-[#999]">Nenhuma conta cadastrada.</li>}
              {syncResult.accounts.map((account) => (
                <li key={account.ad_account_id} className={`text-[13px] ${account.ok ? "text-[#444]" : "text-red-600"}`}>
                  {account.label} · {account.ad_account_id} · {account.skipped ? account.message : account.ok ? `${account.upserted} linhas` : account.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        {backfillResult && (
          <section className="mt-4 bg-white rounded-2xl border border-gray-100 p-4 text-[13px] text-[#444]">
            Stripe: {backfillResult.paid_sessions} sessões pagas · {backfillResult.inserted} novas · {backfillResult.updated} atualizadas · {backfillResult.skipped_no_profile} sem perfil · {backfillResult.refunds_applied} reembolsos aplicados
            {backfillResult.refunds_unmatched > 0 && ` · ${backfillResult.refunds_unmatched} reembolsos sem pagamento correspondente`}
            {backfillResult.errors.length > 0 && <div className="mt-2 text-red-600">{backfillResult.errors.join(" · ")}</div>}
          </section>
        )}
      </main>
    </div>
  );
}

function CampaignBudgetCell({
  row,
  entry,
  ready,
  drafts,
  pending,
  errors,
  onDraft,
  onCancel,
  onSave,
}: {
  row: BreakdownRow;
  entry: CampaignStatusEntry | undefined;
  ready: boolean;
  drafts: Record<string, string>;
  pending: Record<string, true>;
  errors: Record<string, string>;
  onDraft: (key: string, value: string) => void;
  onCancel: (key: string) => void;
  onSave: (target: {
    key: string;
    campaignId: string;
    adAccountId: string;
    objectId: string;
    objectType: "campaign" | "adset";
    kind: BudgetKind;
    currentCents: number | null;
  }) => void;
}) {
  if (!/^\d+$/.test(row.campaign_id)) {
    return <span className="text-[14px] text-[#bbb]">—</span>;
  }
  if (!ready && !entry) {
    return <span className="inline-block h-[22px] w-[88px] animate-pulse rounded bg-[#ececef]" aria-hidden />;
  }
  if (!entry) return <span className="text-[14px] text-[#bbb]">—</span>;

  const campaignKind = budgetKindOf(entry.daily_budget, entry.lifetime_budget);
  if (campaignKind) {
    return (
      <BudgetEditor
        editorKey={`campaign:${row.campaign_id}`}
        label={formatBudget(budgetCentsOf(entry.daily_budget, entry.lifetime_budget), entry.currency, campaignKind)}
        status={entry.status}
        currency={entry.currency}
        kind={campaignKind}
        currentCents={budgetCentsOf(entry.daily_budget, entry.lifetime_budget)}
        draft={drafts[`campaign:${row.campaign_id}`]}
        pending={Boolean(pending[`campaign:${row.campaign_id}`])}
        error={errors[`campaign:${row.campaign_id}`] || ""}
        onDraft={onDraft}
        onCancel={onCancel}
        onSave={() =>
          onSave({
            key: `campaign:${row.campaign_id}`,
            campaignId: row.campaign_id,
            adAccountId: entry.ad_account_id || row.ad_account_id,
            objectId: row.campaign_id,
            objectType: "campaign",
            kind: campaignKind,
            currentCents: budgetCentsOf(entry.daily_budget, entry.lifetime_budget),
          })
        }
      />
    );
  }

  if (entry.adsets.length === 0) {
    return (
      <div>
        <div className="text-[12px] font-semibold uppercase tracking-wide text-[#999]">ABO</div>
        <div className="text-[13px] text-[#bbb]">Sem orçamento de conjunto</div>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#999]">ABO · conjuntos</div>
      {entry.adsets.map((adset) => {
        const kind = budgetKindOf(adset.daily_budget, adset.lifetime_budget) || "daily_budget";
        const key = `adset:${adset.id}`;
        return (
          <div key={adset.id}>
            <div className="truncate text-[11px] text-[#777]" title={adset.name || adset.id}>
              {adset.name || adset.id} · {adset.status || "—"}
            </div>
            <BudgetEditor
              editorKey={key}
              label={formatBudget(budgetCentsOf(adset.daily_budget, adset.lifetime_budget), entry.currency, budgetKindOf(adset.daily_budget, adset.lifetime_budget))}
              status={adset.status}
              currency={entry.currency}
              kind={kind}
              currentCents={budgetCentsOf(adset.daily_budget, adset.lifetime_budget)}
              draft={drafts[key]}
              pending={Boolean(pending[key])}
              error={errors[key] || ""}
              onDraft={onDraft}
              onCancel={onCancel}
              onSave={() =>
                onSave({
                  key,
                  campaignId: row.campaign_id,
                  adAccountId: entry.ad_account_id || row.ad_account_id,
                  objectId: adset.id,
                  objectType: "adset",
                  kind,
                  currentCents: budgetCentsOf(adset.daily_budget, adset.lifetime_budget),
                })
              }
            />
          </div>
        );
      })}
    </div>
  );
}

function BudgetEditor({
  editorKey,
  label,
  status,
  currency,
  kind,
  currentCents,
  draft,
  pending,
  error,
  onDraft,
  onCancel,
  onSave,
}: {
  editorKey: string;
  label: string;
  status: string;
  currency: string;
  kind: BudgetKind;
  currentCents: number | null;
  draft: string | undefined;
  pending: boolean;
  error: string;
  onDraft: (key: string, value: string) => void;
  onCancel: (key: string) => void;
  onSave: () => void;
}) {
  const editing = draft !== undefined;
  if (!editing) {
    return (
      <div>
        <button
          type="button"
          onClick={() => onDraft(editorKey, currentCents != null ? (currentCents / 100).toFixed(2) : "")}
          className="text-left text-[13px] font-semibold text-[#1a1a1a] underline decoration-dotted underline-offset-2 cursor-pointer"
          title="Editar orçamento"
        >
          {label}
        </button>
        <div className="text-[11px] uppercase tracking-wide text-[#999]">{status || "—"}</div>
        {error && <p className="mt-1 text-[11px] text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-1">
        <span className="text-[11px] text-[#999]">{currency}</span>
        <input
          type="text"
          inputMode="decimal"
          aria-label={`Novo orçamento ${kind === "daily_budget" ? "diário" : "vitalício"}`}
          value={draft}
          disabled={pending}
          onChange={(event) => onDraft(editorKey, event.target.value)}
          className="w-24 rounded-lg border border-gray-200 px-2 py-1 text-[12px]"
        />
        <button type="button" onClick={onSave} disabled={pending} className="text-[12px] font-semibold text-[#3b5bdb] disabled:text-[#ccc] cursor-pointer">
          {pending ? "…" : "Salvar"}
        </button>
        <button type="button" onClick={() => onCancel(editorKey)} disabled={pending} className="text-[12px] text-[#999] cursor-pointer">
          Cancelar
        </button>
      </div>
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  );
}

function CampaignStatusSwitch({
  campaignId,
  entry,
  override,
  ready,
  pending,
  error,
  onToggle,
}: {
  campaignId: string;
  entry: CampaignStatusEntry | undefined;
  override: CampaignStatusValue | undefined;
  ready: boolean;
  pending: boolean;
  error: string;
  onToggle: () => void;
}) {
  if (!/^\d+$/.test(campaignId)) {
    return <span className="text-[14px] text-[#bbb]">—</span>;
  }
  const status = override ?? entry?.status;
  if (!ready && !status) {
    return <span className="inline-block h-[26px] w-[46px] animate-pulse rounded-full bg-[#ececef]" aria-hidden />;
  }
  if (status !== "ACTIVE" && status !== "PAUSED") {
    if (!status) return <span className="text-[14px] text-[#bbb]">—</span>;
    return (
      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#999]" title={status}>
        {status}
      </span>
    );
  }
  const active = status === "ACTIVE";
  const label = active ? "Ativa" : "Desativada";
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={label}
        title={label}
        disabled={pending}
        aria-busy={pending}
        onClick={onToggle}
        className={`relative inline-flex h-[26px] w-[46px] shrink-0 cursor-pointer items-center rounded-full border p-[2px] transition-colors duration-200 disabled:cursor-wait ${pending ? "opacity-60" : ""}`}
        style={{
          backgroundColor: active ? "#22c55e" : "#6b7280",
          borderColor: active ? "#16a34a" : "#52525b",
        }}
      >
        <span
          className={`h-[20px] w-[20px] rounded-full bg-white shadow-sm transition-transform duration-200 ${pending ? "animate-pulse" : ""}`}
          style={{ transform: active ? "translateX(20px)" : "translateX(0)" }}
        />
      </button>
      {error && (
        <p role="alert" className="max-w-[148px] text-[11px] leading-snug text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

function FeedbackPanel({
  items,
  counts,
  error,
  loading,
  statusFilter,
  categoryFilter,
  pending,
  onStatusFilter,
  onCategoryFilter,
  onToggle,
  onRefresh,
}: {
  items: FeedbackItem[];
  counts: FeedbackCounts;
  error: string;
  loading: boolean;
  statusFilter: FeedbackStatusFilter;
  categoryFilter: FeedbackCategoryFilter;
  pending: Record<string, true>;
  onStatusFilter: (value: FeedbackStatusFilter) => void;
  onCategoryFilter: (value: FeedbackCategoryFilter) => void;
  onToggle: (item: FeedbackItem) => void;
  onRefresh: () => void;
}) {
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-extrabold text-[#1a1a1a]">Feedback & Bugs</h2>
          <p className="mt-1 text-[12px] text-[#888]">User bug reports, billing issues, complaints, and suggestions.</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-white border border-gray-200 text-[13px] font-semibold text-[#1a1a1a] disabled:opacity-50 cursor-pointer"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="Total" value={String(counts.total)} detail="Latest 200 reports" />
        <Kpi label="Open" value={String(counts.open)} detail="Waiting for review" tone={counts.open > 0 ? "bad" : undefined} />
        <Kpi label="Resolved" value={String(counts.resolved)} detail="Marked done" tone="good" />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex max-w-full flex-wrap gap-2">
          {FEEDBACK_STATUS_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onStatusFilter(item.id)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer ${statusFilter === item.id ? "bg-[#1a1a1a] text-white" : "border border-gray-200 bg-white text-[#666]"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          {FEEDBACK_CATEGORY_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onCategoryFilter(item.id)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer ${categoryFilter === item.id ? "bg-[#EEF2FF] text-[#3b5bdb]" : "border border-gray-200 bg-white text-[#666]"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading && items.length === 0 && <p className="text-[13px] text-[#999]">Loading feedback…</p>}
      {error && <p className="text-[13px] text-red-600">{error}</p>}

      <div className="grid gap-3">
        {items.map((item) => {
          const resolved = item.status === "resolved";
          return (
            <article key={item.id} className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`px-2 py-1 rounded-md text-[11px] font-semibold uppercase ${feedbackCategoryClass(item.category)}`}>
                    {item.category}
                  </span>
                  <span className={`px-2 py-1 rounded-md text-[11px] font-semibold uppercase ${feedbackStatusClass(item.status)}`}>
                    {item.status}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onToggle(item)}
                  disabled={Boolean(pending[item.id])}
                  className="px-3 py-2 rounded-lg bg-[#1a1a1a] text-white text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {pending[item.id] ? "Saving…" : resolved ? "Reopen" : "Mark resolved"}
                </button>
              </div>
              <p className="mt-3 whitespace-pre-wrap text-[14px] leading-relaxed text-[#1a1a1a]">{item.message}</p>
              <dl className="mt-3 grid gap-1 text-[12px] text-[#777] sm:grid-cols-2">
                <div>Email: {item.user_email || "—"}</div>
                <div>Plan: {item.user_plan || "—"}</div>
                <div>Page: {item.page_context || "—"}</div>
                <div>Time: {formatFeedbackTime(item.created_at)}</div>
              </dl>
            </article>
          );
        })}
        {!loading && !error && items.length === 0 && (
          <div className="rounded-2xl border border-gray-100 bg-white px-4 py-10 text-center text-[14px] text-[#999] shadow-sm">
            No feedback matches these filters.
          </div>
        )}
      </div>
    </section>
  );
}

function InternalCostsPanel({ data, error, loading }: { data: InternalCosts | null; error: string; loading: boolean }) {
  const labels = new Map((data?.by_provider || []).map((row) => [row.provider, row.label]));
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-[16px] font-extrabold text-[#1a1a1a]">Custos Internos (APIs)</h2>
        <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-[#888]">
          Pro é US$ 29/mês e inclui {PRO_CREDITS_LIMIT.toLocaleString("pt-BR")} créditos por mês, sem acumular. 1 crédito = {usd(CREDIT_USD)} (teto de {usd(PRO_CREDITS_LIMIT * CREDIT_USD)} por mês). O custo real de API do Body Swap é menor que o preço em créditos. Face Swap custa {FACE_SWAP_CREDITS_PER_SECOND} crédito/segundo (WaveSpeedAI {usd(FACE_SWAP_CREDITS_PER_SECOND * CREDIT_USD)}/s). Face & Voice Changer opcional usa WaveSpeed elevenlabs/voice-changer a US$ 0,004/s e LatentSync (wavespeed-ai/latentsync) a US$ 0,01/s, duração arredondada para cima e mínimo de 3s no lip-sync (total Face + Voice + Lip Sync = US$ 0,024/s a partir de 3s; créditos = segundos do Face Swap + ceil(segundos × 0,4) + max(3, segundos), no máximo 5 minutos; ex.: 10s = {faceSwapWithVoiceCredits(10).toLocaleString("pt-BR")} créditos / {usd(faceSwapWithVoiceCostUsd(10))}). Body Swap (WaveSpeed wavespeed-ai/flash-swap, 720p) continua {BODY_SWAP_CREDITS_PER_SECOND} créditos/segundo. O custo real da API é {usd(BODY_SWAP_USD_PER_SECOND)}/s, duração arredondada para cima e mínimo de 3s cobrados (10s = {usd(bodySwapCostUsd(10))}; 60s = {usd(bodySwapCostUsd(60))}). Com Voice Changer opcional, soma US$ 0,004/s de voice-changer e US$ 0,01/s de LatentSync (mínimo 3s); custo real US$ 0,054/s a partir de 3s (créditos do Body Swap + ceil(segundos × 0,4) + max(3, segundos); ex.: 10s = {bodySwapWithVoiceCredits(10).toLocaleString("pt-BR")} créditos / {usd(bodySwapWithVoiceCostUsd(10))}). Talking Photo Standard (HeyGen Avatar 6 Turbo 1080p) custa {TALKING_PHOTO_CREDITS_PER_SECOND} créditos/segundo ({usd(TALKING_PHOTO_CREDITS_PER_SECOND * CREDIT_USD)}/s). Talking Photo Ultra (bytedance/omni-human-2.0) custa {TALKING_PHOTO_ULTRA_CREDITS_PER_SECOND} créditos/segundo (US$ 0,10/s, mínimo 4s) mais TTS elevenlabs/eleven-v4-turbo a US$ 0,04/1.000 caracteres. Product Ad (google/nano-banana-3/edit US$ 0,036/imagem + US$ 0,0018/ref = US$ {PRODUCT_AD_COMPOSITE_USD.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} + HeyGen Avatar 6 Turbo 1080p {usd(TALKING_PHOTO_CREDITS_PER_SECOND * CREDIT_USD)}/s) custa {PRODUCT_AD_COMPOSITE_CREDITS} créditos fixos + {TALKING_PHOTO_CREDITS_PER_SECOND} créditos/s (ex.: 30s = {productAdCreditsFromSeconds(30).toLocaleString("pt-BR")} créditos / {usd(productAdCostUsd(30))}). Product Ad Ultra usa a mesma imagem e meta/muse-video-2 a US$ 0,08/s ({MUSE_VIDEO_CREDITS_PER_SECOND} créditos/s, 4–30s; 30s = {productAdCreditsFromSeconds(30, "ultra").toLocaleString("pt-BR")} créditos / {usd(productAdCostUsd(30, "ultra"))}). Native AI UGC (meta/muse-video-2) custa {MUSE_VIDEO_CREDITS_PER_SECOND} créditos/s (US$ 0,08/s, 4–30s). Body Swap Ultra (meta/muse-video-2/video-edit) custa {BODY_SWAP_ULTRA_CREDITS_PER_SECOND} créditos/s (US$ 0,16/s, 4–30s). Video Translator (HeyGen Video Translate v3 precision, lip-sync, 187 idiomas) custa US$ 0,025/s (US$ 1,50/min), cobrado em Math.max(1, Math.ceil(duração × 2,5)) créditos (ex.: 30s = {videoTranslateCredits(30).toLocaleString("pt-BR")} créditos / {usd(videoTranslateCostUsd(30))}; 60s = {videoTranslateCredits(60).toLocaleString("pt-BR")} créditos / {usd(videoTranslateCostUsd(60))}). Créditos debitados ficam ao lado do custo real: HeyGen com duração usa {usd(0.05)} × segundos; sem duração, o custo salvo ou ~10s = {usd(0.5)}. Face Swap usa o custo salvo ou a duração × {usd(0.01)} (30s se a duração não existir; com Voice Changer e LatentSync, US$ 0,024/s a partir de 3s, e o lip-sync cobra no mínimo 3s). Body Swap usa o custo salvo ou os segundos cobrados × {usd(BODY_SWAP_USD_PER_SECOND)} (mínimo 3s; com voz, US$ 0,054/s a partir de 3s, e o lip-sync cobra no mínimo 3s). Product Ad usa o custo salvo (imagem + segundos de HeyGen), inclusive depois que o provider vira HeyGen; sem ele, a duração com a imagem ou os créditos × {usd(CREDIT_USD)}. Video Translator usa o custo salvo ou a duração × US$ 0,025, e não entra na taxa de Talking Photo.
        </p>
      </div>
      {loading && !data && <p className="text-[13px] text-[#999]">Carregando custos…</p>}
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      {data && (
        <>
          {(data.warnings || []).map((warning) => (
            <p key={warning} className="text-[13px] text-amber-700">{warning}</p>
          ))}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Custo total de APIs" value={money(data.totals.total_cost_brl)} detail={usd(data.totals.total_cost_usd)} />
            <Kpi label="Créditos debitados" value={credits(data.totals.credits_charged)} detail={`${usd(data.totals.credits_charged * CREDIT_USD)} no valor do crédito`} />
            <Kpi label="Custo médio por usuário" value={money(data.totals.avg_cost_per_user_brl)} detail="Usuários com vídeo no período" />
            <Kpi label="Total de vídeos gerados" value={data.totals.videos_count.toLocaleString("pt-BR")} detail="No período selecionado" />
          </div>

          <div className="w-full max-w-full overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
            <table className="w-full min-w-[760px]">
              <caption className="px-4 py-3 text-left text-[13px] font-semibold text-[#1a1a1a]">Gastos por API</caption>
              <thead>
                <tr className="border-b border-gray-100 text-left">
                  {["API", "Vídeos", "Segundos", "Créditos", "Custo US$", "Custo R$"].map((label) => (
                    <th key={label} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.by_provider.map((row) => (
                  <tr key={row.provider} className="border-b border-gray-50">
                    <td className="px-4 py-3 text-[14px] font-medium text-[#1a1a1a]">{row.label}</td>
                    <td className="px-4 py-3 text-[14px]">{row.videos_count.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[14px]">{row.total_seconds.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[14px]">{row.credits_charged.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[14px]">{usd(row.cost_usd)}</td>
                    <td className="px-4 py-3 text-[14px] font-semibold">{money(row.cost_brl)}</td>
                  </tr>
                ))}
                {data.by_provider.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-[14px] text-[#999]">Nenhum vídeo gerado neste período.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="w-full max-w-full overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
            <table className="w-full min-w-[980px]">
              <caption className="px-4 py-3 text-left text-[13px] font-semibold text-[#1a1a1a]">Gastos por Usuário</caption>
              <thead>
                <tr className="border-b border-gray-100 text-left">
                  {["Usuário", "Vídeos", "Créditos", "Por API", "Total API R$", "Receita R$", "Margem R$"].map((label) => (
                    <th key={label} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.by_user.map((row) => (
                  <tr key={row.user_id} className="border-b border-gray-50 align-top">
                    <td className="px-4 py-3">
                      <div className="max-w-[240px] truncate text-[14px] font-medium text-[#1a1a1a]">{row.email || "Sem e-mail"}</div>
                      <div className="max-w-[240px] truncate text-[11px] text-[#999]">{row.user_id}</div>
                    </td>
                    <td className="px-4 py-3 text-[14px]">{row.videos_count.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[14px]">{row.credits_charged.toLocaleString("pt-BR")}</td>
                    <td className="px-4 py-3 text-[13px] text-[#555]">{providerCostBreakdown(row.providers, labels)}</td>
                    <td className="px-4 py-3 text-[14px] font-semibold">{money(row.total_cost_brl)}</td>
                    <td className="px-4 py-3 text-[14px]">{money(row.revenue_brl)}</td>
                    <td className={`px-4 py-3 text-[14px] font-semibold ${row.margin_brl >= 0 ? "text-emerald-700" : "text-red-600"}`}>{money(row.margin_brl)}</td>
                  </tr>
                ))}
                {data.by_user.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[14px] text-[#999]">Nenhum usuário com vídeo neste período.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function providerCostBreakdown(providers: Record<string, CostProviderSlice>, labels: Map<string, string>): string {
  const parts = Object.entries(providers)
    .sort((a, b) => b[1].cost_brl - a[1].cost_brl || a[0].localeCompare(b[0]))
    .map(([key, value]) => `${labels.get(key) || key} ${money(value.cost_brl)} · ${value.credits_charged.toLocaleString("pt-BR")} cr`);
  return parts.join(" · ") || "—";
}

function currencyDetail(values: Record<string, number>): string {
  const parts = Object.entries(values).filter(([, amount]) => amount > 0).map(([code, amount]) => `${code} ${amount.toLocaleString("pt-BR")}`);
  return parts.join(" · ") || "Sem gasto no período";
}

function rowTitle(tab: TabKey, row: BreakdownRow): string {
  if (tab === "adsets") return row.adset_name || row.adset_id || "Sem conjunto";
  if (tab === "ads") return row.ad_name || row.ad_id || "Sem anúncio";
  return row.campaign_name || row.campaign_id || "Sem campanha";
}

function rowSubtitle(tab: TabKey, row: BreakdownRow): string {
  const account = row.account_label || row.ad_account_id;
  if (tab === "ads") return [row.campaign_name, row.adset_name, row.ad_id, account].filter(Boolean).join(" · ");
  if (tab === "adsets") return [row.campaign_name, row.adset_id, account].filter(Boolean).join(" · ");
  return [row.campaign_id, account].filter(Boolean).join(" · ");
}

function Kpi({ label, value, detail, accent = false, tone }: { label: string; value: string; detail: string; accent?: boolean; tone?: "good" | "bad" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-red-600" : accent ? "text-[#3b5bdb]" : "text-[#1a1a1a]";
  return (
    <article className="bg-white rounded-2xl border border-gray-100 shadow-sm px-4 py-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</p>
      <p className={`mt-1 text-[24px] font-extrabold tracking-tight ${color}`}>{value}</p>
      <p className="mt-1 text-[11px] text-[#999] leading-snug">{detail}</p>
    </article>
  );
}

function Field({ label, value, onChange, placeholder, secret = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; secret?: boolean }) {
  return (
    <label className="block text-[12px] font-medium text-[#666]">
      {label}
      <input
        type={secret ? "password" : "text"}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full px-3 py-2.5 rounded-xl border border-gray-200 text-[13px] text-[#1a1a1a] focus:outline-none focus:border-[#5C7DEE]"
      />
    </label>
  );
}
