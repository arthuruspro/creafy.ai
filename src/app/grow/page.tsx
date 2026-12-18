"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type RangeKey = "today" | "yesterday" | "7d" | "30d" | "max";
type TabKey = "campaigns" | "adsets" | "ads" | "accounts";
type AccountStatus = "active" | "paused" | "banned" | "archived";

type Money = {
  spend_brl: number;
  gross_brl: number;
  refunds_brl: number;
  net_brl: number;
  profit_brl: number;
  roas: number | null;
  cpa_brl: number | null;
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
  link_clicks: number;
};

type Summary = {
  since: string;
  until: string;
  usd_brl_rate: number;
  kpis: Money & {
    spend_by_currency: Record<string, number>;
    gross_by_currency: Record<string, number>;
    refunds_by_currency: Record<string, number>;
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

type SyncResult = {
  since: string;
  until: string;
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
];

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function formatDay(ymd: string): string {
  const [year, month, day] = ymd.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function money(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function roas(value: number | null): string {
  return value === null ? "—" : `${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
}

function statusClass(status: string | null): string {
  if (status === "active") return "bg-emerald-50 text-emerald-700";
  if (status === "paused") return "bg-amber-50 text-amber-700";
  if (status === "banned") return "bg-red-50 text-red-700";
  return "bg-gray-100 text-gray-500";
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
  const [rateInput, setRateInput] = useState("5.80");
  const [rate, setRate] = useState(5.8);
  const [rateReady, setRateReady] = useState(false);
  const [tab, setTab] = useState<TabKey>("campaigns");
  const [summary, setSummary] = useState<Summary | null>(null);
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

  useEffect(() => {
    const saved = localStorage.getItem("creafy_grow_usd_brl");
    const parsed = Number(saved);
    if (saved && parsed > 0 && parsed <= 100) {
      setRate(parsed);
      setRateInput(parsed.toLocaleString("en-US", { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    }
    setRateReady(true);
  }, []);

  useEffect(() => {
    if (!rateReady) return;
    const parsed = Number(rateInput.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) return;
    const timer = window.setTimeout(() => {
      setRate(parsed);
      localStorage.setItem("creafy_grow_usd_brl", String(parsed));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [rateInput, rateReady]);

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
      const [summaryRes, accountsRes] = await Promise.all([
        fetch(`/api/grow/summary?range=${range}&usd_brl=${rate}`),
        fetch("/api/grow/accounts"),
      ]);
      if (summaryRes.status === 401 || accountsRes.status === 401) {
        setGate("login");
        return;
      }
      if (summaryRes.status === 503 || accountsRes.status === 503) {
        setGate("unavailable");
        return;
      }
      if (!summaryRes.ok) throw new Error(await readError(summaryRes));
      if (!accountsRes.ok) throw new Error(await readError(accountsRes));
      const summaryJson = (await summaryRes.json()) as Summary;
      const accountsJson = (await accountsRes.json()) as { accounts: Account[] };
      setSummary(summaryJson);
      setAccounts(accountsJson.accounts);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Falha ao carregar");
    } finally {
      setLoading(false);
    }
  }, [range, rate]);

  useEffect(() => {
    if (gate === "app") void load();
  }, [gate, load]);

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
    setAccounts([]);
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

  const rows = useMemo(() => {
    if (!summary) return [];
    if (tab === "campaigns") return summary.campaigns;
    if (tab === "adsets") return summary.adsets;
    if (tab === "ads") return summary.ads;
    return summary.accounts;
  }, [summary, tab]);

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
        <div className="max-w-7xl mx-auto px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[16px] font-extrabold">C</span>
            <span className="text-[20px] font-extrabold text-[#1a1a1a] tracking-tight">creafy</span>
            <span className="text-[13px] text-[#999]">grow</span>
          </div>
          <button type="button" onClick={() => void logout()} className="text-[13px] text-[#999] hover:text-[#1a1a1a] cursor-pointer">
            Sair
          </button>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-7xl px-4 py-6 sm:px-5">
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
            <label className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-3 py-2 text-[13px] text-[#555]">
              USD → BRL
              <input
                aria-label="Taxa USD para BRL"
                inputMode="decimal"
                value={rateInput}
                onChange={(event) => setRateInput(event.target.value)}
                className="w-16 text-right focus:outline-none text-[#1a1a1a] font-semibold"
              />
            </label>
            <button type="button" onClick={() => void syncMeta()} disabled={syncing} className="px-4 py-2 rounded-lg bg-[#1a1a1a] text-white text-[13px] font-semibold disabled:opacity-50 cursor-pointer">
              {syncing ? "Atualizando…" : "Atualizar Meta agora"}
            </button>
            <button type="button" onClick={() => void syncStripe()} disabled={backfilling} className="px-4 py-2 rounded-lg bg-white border border-gray-200 text-[13px] font-semibold text-[#1a1a1a] disabled:opacity-50 cursor-pointer">
              {backfilling ? "Sincronizando…" : "Sincronizar Stripe"}
            </button>
          </div>
        </div>

        {loading && <p className="text-[13px] text-[#999] mb-4">Carregando…</p>}
        {error && <p className="mb-4 text-[13px] text-red-600">{error}</p>}
        {notice && notice !== error && <p className="mb-4 text-[13px] text-[#444]">{notice}</p>}
        {summary?.warnings.map((warning) => (
          <p key={warning} className="text-[13px] text-amber-700 mb-2">{warning}</p>
        ))}

        {kpis && (
          <>
            <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-4">
              <Kpi label="Gasto" value={money(kpis.spend_brl)} detail={currencyDetail(kpis.spend_by_currency)} />
              <Kpi label="Faturamento Líquido" value={money(kpis.net_brl)} detail={`Bruto ${money(kpis.gross_brl)} · Reembolsos ${money(kpis.refunds_brl)}`} accent />
              <Kpi label="Lucro" value={money(kpis.profit_brl)} detail="Líquido − gasto" tone={kpis.profit_brl >= 0 ? "good" : "bad"} />
              <Kpi label="ROAS Real" value={roas(kpis.roas)} detail={`Atribuído ${roas(summary.attributed.roas)}`} />
              <Kpi label="CPA Real" value={kpis.cpa_brl === null ? "—" : money(kpis.cpa_brl)} detail={summary.attributed.cpa_brl === null ? "Sem venda atribuída" : `Atribuído ${money(summary.attributed.cpa_brl)}`} />
              <Kpi label="Vendas Reais" value={String(kpis.sales)} detail={`${summary.attribution.ad_id + summary.attribution.fallback} com anúncio · ${summary.attribution.none} sem`} />
            </section>
            <p className="text-[12px] text-[#999] mb-6">
              Valores em BRL, com USD convertido pela taxa {summary.usd_brl_rate.toLocaleString("pt-BR")}. Reembolsos acompanham a data do pagamento. Junção principal por ad_id; vendas antigas usam utm_campaign, utm_content e utm_term.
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

        {tab !== "accounts" ? (
          <section className="w-full max-w-full overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
            <table className="w-full min-w-[860px]">
              <thead>
                <tr className="border-b border-gray-100 text-left">
                  {["Nome", "Gasto", "Líquido", "Lucro", "ROAS", "CPA", "Vendas", "Cliques"].map((label) => (
                    <th key={label} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[#999]">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-b border-gray-50 hover:bg-[#FAFAFA]">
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
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-[14px] text-[#999]">Nenhum gasto ou venda neste período.</td>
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
