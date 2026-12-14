"use client";

import { useState, useEffect } from "react";

/* ═══════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════ */

interface Sale {
  id: string;
  email: string;
  amount: number;
  currency: string;
  created: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
}

interface AdGroup {
  count: number;
  revenue: number;
  emails: string[];
}

interface SalesData {
  total_sales: number;
  with_utm: number;
  without_utm: number;
  period_days: number;
  by_ad: Record<string, AdGroup>;
  sales: Sale[];
}

/* ═══════════════════════════════════════════
   DASHBOARD PAGE
   ═══════════════════════════════════════════ */

export default function DashboardPage() {
  const [apiKey, setApiKey] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [data, setData] = useState<SalesData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [days, setDays] = useState(30);

  // Restore key from localStorage
  useEffect(() => {
    const saved = localStorage.getItem("creafy_dash_key");
    if (saved) {
      setApiKey(saved);
      setAuthenticated(true);
    }
  }, []);

  // Fetch data when authenticated or days change
  useEffect(() => {
    if (!authenticated || !apiKey) return;
    fetchData();
  }, [authenticated, days]);

  const fetchData = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/sales-by-ad?key=${encodeURIComponent(apiKey)}&days=${days}`);
      if (!res.ok) {
        if (res.status === 401) {
          setError("Invalid key");
          setAuthenticated(false);
          localStorage.removeItem("creafy_dash_key");
          return;
        }
        throw new Error(`Error ${res.status}`);
      }
      const json = await res.json();
      setData(json);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    localStorage.setItem("creafy_dash_key", apiKey.trim());
    setAuthenticated(true);
  };

  const handleLogout = () => {
    localStorage.removeItem("creafy_dash_key");
    setApiKey("");
    setAuthenticated(false);
    setData(null);
  };

  const totalRevenue = data ? data.sales.reduce((sum, s) => sum + s.amount, 0) : 0;

  // Sort ads by revenue descending
  const sortedAds = data
    ? Object.entries(data.by_ad).sort((a, b) => b[1].revenue - a[1].revenue)
    : [];

  /* ═══════════════════════════════════════════
     LOGIN SCREEN
     ═══════════════════════════════════════════ */

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#F6F6F8] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-8 w-full max-w-sm">
          <div className="flex items-center gap-2 mb-6">
            <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[16px] font-extrabold">C</span>
            <span className="text-[20px] font-extrabold text-[#1a1a1a] tracking-tight">creafy</span>
            <span className="text-[13px] text-[#999] ml-1">dashboard</span>
          </div>
          <form onSubmit={handleLogin}>
            <label className="block text-[13px] font-medium text-[#555] mb-2">API Key</label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste your service role key"
              className="w-full px-4 py-3 rounded-xl border border-gray-200 text-[14px] focus:outline-none focus:border-[#5C7DEE] focus:ring-1 focus:ring-[#5C7DEE] transition-colors"
            />
            {error && <p className="text-red-500 text-[13px] mt-2">{error}</p>}
            <button
              type="submit"
              className="w-full mt-4 bg-[#1a1a1a] text-white py-3 rounded-xl font-semibold text-[14px] hover:bg-[#333] transition-colors cursor-pointer"
            >
              Enter
            </button>
          </form>
        </div>
      </div>
    );
  }

  /* ═══════════════════════════════════════════
     DASHBOARD
     ═══════════════════════════════════════════ */

  return (
    <div className="min-h-screen bg-[#F6F6F8]">
      {/* Header */}
      <header className="bg-white border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[16px] font-extrabold">C</span>
            <span className="text-[20px] font-extrabold text-[#1a1a1a] tracking-tight">creafy</span>
            <span className="text-[13px] text-[#999] ml-1">dashboard</span>
          </div>
          <button
            onClick={handleLogout}
            className="text-[13px] text-[#999] hover:text-[#1a1a1a] transition-colors cursor-pointer"
          >
            Logout
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 py-8">
        {/* Period Filter */}
        <div className="flex items-center gap-2 mb-6">
          <span className="text-[13px] text-[#999] mr-2">Period:</span>
          {[
            { days: 1, label: "Today" },
            { days: 2, label: "Yesterday" },
            { days: 3, label: "3d" },
            { days: 7, label: "7d" },
            { days: 30, label: "30d" },
            { days: 90, label: "90d" },
          ].map((opt) => (
            <button
              key={opt.days}
              onClick={() => setDays(opt.days)}
              className={`px-4 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                days === opt.days
                  ? "bg-[#1a1a1a] text-white"
                  : "bg-white text-[#555] border border-gray-200 hover:border-[#999]"
              }`}
            >
              {opt.label}
            </button>
          ))}
          {loading && (
            <span className="ml-3 text-[13px] text-[#999]">Loading...</span>
          )}
        </div>

        {data && (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
              <SummaryCard label="Total Sales" value={String(data.total_sales)} />
              <SummaryCard label="With UTM" value={String(data.with_utm)} accent />
              <SummaryCard label="Without UTM" value={String(data.without_utm)} />
              <SummaryCard label="Revenue" value={`$${totalRevenue.toLocaleString()}`} accent />
            </div>

            {/* Sales by Ad */}
            {sortedAds.length > 0 && (
              <section className="mb-8">
                <h2 className="text-[18px] font-bold text-[#1a1a1a] mb-4">Sales by Ad</h2>
                <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-gray-100">
                        <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Ad (utm_content)</th>
                        <th className="text-center px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Sales</th>
                        <th className="text-right px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Revenue</th>
                        <th className="text-right px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">% of Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedAds.map(([adKey, ad]) => (
                        <tr key={adKey} className="border-b border-gray-50 hover:bg-[#FAFAFA] transition-colors">
                          <td className="px-5 py-3.5">
                            <span className="text-[14px] font-medium text-[#1a1a1a]">{adKey}</span>
                          </td>
                          <td className="text-center px-5 py-3.5">
                            <span className="inline-flex items-center justify-center min-w-[28px] h-[28px] bg-[#EEF2FF] text-[#5C7DEE] text-[13px] font-bold rounded-full">
                              {ad.count}
                            </span>
                          </td>
                          <td className="text-right px-5 py-3.5 text-[14px] font-semibold text-[#1a1a1a]">
                            ${ad.revenue.toLocaleString()}
                          </td>
                          <td className="text-right px-5 py-3.5">
                            <div className="flex items-center justify-end gap-2">
                              <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#5C7DEE] rounded-full"
                                  style={{ width: `${totalRevenue > 0 ? (ad.revenue / totalRevenue) * 100 : 0}%` }}
                                />
                              </div>
                              <span className="text-[13px] text-[#666] w-10 text-right">
                                {totalRevenue > 0 ? Math.round((ad.revenue / totalRevenue) * 100) : 0}%
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Recent Sales */}
            <section>
              <h2 className="text-[18px] font-bold text-[#1a1a1a] mb-4">Recent Sales</h2>
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto">
                <table className="w-full min-w-[700px]">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Date</th>
                      <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Email</th>
                      <th className="text-right px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Amount</th>
                      <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Source</th>
                      <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Campaign</th>
                      <th className="text-left px-5 py-3 text-[12px] font-semibold text-[#999] uppercase tracking-wider">Ad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sales.map((sale) => (
                      <tr key={sale.id} className="border-b border-gray-50 hover:bg-[#FAFAFA] transition-colors">
                        <td className="px-5 py-3.5 text-[13px] text-[#666]">
                          {new Date(sale.created).toLocaleString("en-US", {
                            timeZone: "America/New_York",
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="px-5 py-3.5 text-[14px] text-[#1a1a1a]">{sale.email}</td>
                        <td className="px-5 py-3.5 text-right text-[14px] font-semibold text-[#1a1a1a]">
                          ${sale.amount}
                        </td>
                        <td className="px-5 py-3.5">
                          {sale.utm_source ? (
                            <span className="inline-block px-2.5 py-1 bg-[#EEF2FF] text-[#5C7DEE] text-[12px] font-medium rounded-md">
                              {sale.utm_source}
                            </span>
                          ) : (
                            <span className="text-[12px] text-[#ccc]">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-[13px] text-[#666] max-w-[160px] truncate">
                          {sale.utm_campaign || <span className="text-[#ccc]">—</span>}
                        </td>
                        <td className="px-5 py-3.5 text-[13px] text-[#666] max-w-[160px] truncate">
                          {sale.utm_content || <span className="text-[#ccc]">—</span>}
                        </td>
                      </tr>
                    ))}
                    {data.sales.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-5 py-10 text-center text-[14px] text-[#999]">
                          No sales in the last {days} days
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

/* ═══════════════════════════════════════════
   COMPONENTS
   ═══════════════════════════════════════════ */

function SummaryCard({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-5">
      <p className="text-[12px] font-medium text-[#999] uppercase tracking-wider mb-1">{label}</p>
      <p className={`text-[28px] font-extrabold tracking-tight ${accent ? "text-[#5C7DEE]" : "text-[#1a1a1a]"}`}>
        {value}
      </p>
    </div>
  );
}
