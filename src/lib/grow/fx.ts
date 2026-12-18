const AWESOME_URL = "https://economia.awesomeapi.com.br/json/last/USD-BRL";
const FRANKFURTER_URL = "https://api.frankfurter.app/latest?from=USD&to=BRL";
const TIMEOUT_MS = 4_000;
const CACHE_MS = 15 * 60 * 1000;
const FALLBACK_RATE = 5.8;

export type LiveUsdBrlRate = {
  rate: number;
  source: "awesomeapi" | "frankfurter" | "fallback";
  updatedAt: string;
  isFallback: boolean;
};

let cached: { quote: LiveUsdBrlRate; expiresAt: number } | null = null;
let inflight: Promise<LiveUsdBrlRate> | null = null;

function positiveRate(value: unknown): number | null {
  const rate = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

function fallbackQuote(): LiveUsdBrlRate {
  const parsed = Number(process.env.GROW_USD_BRL_RATE || FALLBACK_RATE);
  const rate = Number.isFinite(parsed) && parsed > 0 ? parsed : FALLBACK_RATE;
  return {
    rate,
    source: "fallback",
    updatedAt: new Date().toISOString(),
    isFallback: true,
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function awesomeRate(): Promise<number | null> {
  try {
    const body = await fetchJson(AWESOME_URL);
    if (!body || typeof body !== "object") return null;
    return positiveRate((body as { USDBRL?: { bid?: unknown } }).USDBRL?.bid);
  } catch {
    return null;
  }
}

async function frankfurterRate(): Promise<number | null> {
  try {
    const body = await fetchJson(FRANKFURTER_URL);
    if (!body || typeof body !== "object") return null;
    return positiveRate((body as { rates?: { BRL?: unknown } }).rates?.BRL);
  } catch {
    return null;
  }
}

async function loadQuote(): Promise<LiveUsdBrlRate> {
  const awesome = await awesomeRate();
  if (awesome !== null) {
    return { rate: awesome, source: "awesomeapi", updatedAt: new Date().toISOString(), isFallback: false };
  }
  const frankfurter = await frankfurterRate();
  if (frankfurter !== null) {
    return { rate: frankfurter, source: "frankfurter", updatedAt: new Date().toISOString(), isFallback: false };
  }
  return fallbackQuote();
}

export async function getLiveUsdBrlRate(): Promise<LiveUsdBrlRate> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.quote;
  if (inflight) return inflight;

  inflight = loadQuote()
    .then((quote) => {
      cached = { quote, expiresAt: Date.now() + CACHE_MS };
      return quote;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}
