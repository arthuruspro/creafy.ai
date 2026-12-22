/*
  First-touch ad attribution.

  Campaign params lock for 30 days the first time any of ad_id, campaign_id,
  utm_campaign, or utm_source is present. Later clicks do not overwrite that
  lock. _fbp and _fbc still update when the browser receives them later.

  The same payload is stored in a first-party cookie and in localStorage.
*/

export const ATTRIBUTION_PARAM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "campaign_id",
  "adset_id",
  "ad_id",
  "fbclid",
  "gclid",
] as const;

export const PROFILE_ATTRIBUTION_KEYS = [
  ...ATTRIBUTION_PARAM_KEYS,
  "fbp",
  "fbc",
] as const;

export const PAYMENT_ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "campaign_id",
  "adset_id",
  "ad_id",
] as const;

export const STRIPE_METADATA_KEYS = [
  ...PROFILE_ATTRIBUTION_KEYS,
  "client_ip",
  "user_agent",
] as const;

const CAMPAIGN_LOCK_KEYS = ["ad_id", "campaign_id", "utm_campaign", "utm_source"] as const;
const LEGACY_SESSION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

const COOKIE_NAME = "creafy_attr";
const LOCAL_KEY = "creafy_attribution";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const COOKIE_LIMIT = 3500;

export type AttributionRecord = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  fbclid?: string;
  gclid?: string;
  fbp?: string;
  fbc?: string;
  locked?: boolean;
  capturedAt?: number;
  exp?: number;
};

type AttributionParamKey = (typeof ATTRIBUTION_PARAM_KEYS)[number];

export function sanitizeMetadataValue(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 500);
}

export function pickMetadata(
  source: object | null | undefined,
  keys: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!source) return out;
  const bag = source as Record<string, unknown>;
  for (const key of keys) {
    const value = sanitizeMetadataValue(bag[key]);
    if (value) out[key] = value;
  }
  return out;
}

export function hasCampaignLock(record: object | null | undefined): boolean {
  if (!record) return false;
  const bag = record as Record<string, unknown>;
  return CAMPAIGN_LOCK_KEYS.some((key) => sanitizeMetadataValue(bag[key]) !== "");
}

export function isFreshAttribution(
  record: AttributionRecord | null | undefined,
  now: number
): record is AttributionRecord {
  return !!record && typeof record.exp === "number" && record.exp > now;
}

export function mergeCapturedAttribution(
  existing: AttributionRecord | null,
  incoming: AttributionRecord,
  cookies: { fbp?: string; fbc?: string },
  now: number
): AttributionRecord | null {
  const fresh = isFreshAttribution(existing, now) ? existing : null;
  const params = pickMetadata(incoming, ATTRIBUTION_PARAM_KEYS);
  const fbp = sanitizeMetadataValue(cookies.fbp);
  const fbcCookie = sanitizeMetadataValue(cookies.fbc);
  const incomingLocks = hasCampaignLock(params);

  let next: AttributionRecord | null = null;

  if (fresh?.locked) {
    next = { ...fresh };
  } else if (incomingLocks) {
    next = {
      ...(fresh ?? {}),
      ...params,
      locked: true,
      capturedAt: now,
      exp: now + TTL_MS,
    };
  } else if (fresh) {
    next = { ...fresh };
    for (const key of ATTRIBUTION_PARAM_KEYS) {
      if (!next[key] && params[key]) next[key] = params[key];
    }
  } else if (Object.keys(params).length > 0 || fbp || fbcCookie) {
    next = {
      ...params,
      locked: false,
      capturedAt: now,
      exp: now + TTL_MS,
    };
  }

  if (!next) return null;

  if (fbp) next.fbp = fbp;
  if (fbcCookie) next.fbc = fbcCookie;
  else if (!next.fbc) {
    const fbclid = next.fbclid || params.fbclid;
    if (fbclid) next.fbc = `fb.1.${now}.${fbclid}`.slice(0, 500);
  }

  next.locked = hasCampaignLock(next);
  return next;
}

export function captureAttribution(): AttributionRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const now = Date.now();
    const existing = readStored(now) || readLegacySession(now);
    const incoming = readUrlParams();
    const merged = mergeCapturedAttribution(
      existing,
      incoming,
      {
        fbp: readBrowserCookie("_fbp"),
        fbc: readBrowserCookie("_fbc"),
      },
      now
    );
    if (!merged) return null;
    writeStored(merged, now);
    clearLegacySession();
    return merged;
  } catch {
    return null;
  }
}

export function buildPricingUrl(refTag: string, base = "https://creafy.ai/pricing"): string {
  if (typeof window === "undefined") return base;
  const record = captureAttribution();
  const params = new URLSearchParams();
  if (record) {
    for (const key of ATTRIBUTION_PARAM_KEYS) {
      const value = record[key];
      if (value) params.set(key, value);
    }
  }
  const currentRef = sanitizeMetadataValue(new URLSearchParams(window.location.search).get("ref"));
  const nextRef = currentRef || sanitizeMetadataValue(refTag);
  if (nextRef) params.set("ref", nextRef);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function readUrlParams(): AttributionRecord {
  const current = new URLSearchParams(window.location.search);
  const incoming: AttributionRecord = {};
  for (const key of ATTRIBUTION_PARAM_KEYS) {
    const value = sanitizeMetadataValue(current.get(key));
    if (value) incoming[key as AttributionParamKey] = value;
  }
  return incoming;
}

function readStored(now: number): AttributionRecord | null {
  const local = readJsonStore(readLocalRaw());
  const cookie = readJsonStore(readBrowserCookie(COOKIE_NAME));
  const freshLocal = isFreshAttribution(local, now) ? local : null;
  const freshCookie = isFreshAttribution(cookie, now) ? cookie : null;
  if (freshLocal && freshCookie) return preferStored(freshLocal, freshCookie);
  return freshLocal || freshCookie;
}

function preferStored(local: AttributionRecord, cookie: AttributionRecord): AttributionRecord {
  const localLocks = Boolean(local.locked);
  const cookieLocks = Boolean(cookie.locked);
  let primary = local;
  let extra = cookie;
  if (cookieLocks && !localLocks) {
    primary = cookie;
    extra = local;
  } else if (localLocks === cookieLocks && (cookie.capturedAt || 0) < (local.capturedAt || 0)) {
    primary = cookie;
    extra = local;
  }
  return {
    ...primary,
    fbp: primary.fbp || extra.fbp,
    fbc: primary.fbc || extra.fbc,
  };
}

function readJsonStore(raw: string): AttributionRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const params = pickMetadata(parsed, [...ATTRIBUTION_PARAM_KEYS, "fbp", "fbc"]);
    return {
      ...params,
      locked: hasCampaignLock(params),
      capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : undefined,
      exp: typeof parsed.exp === "number" ? parsed.exp : undefined,
    };
  } catch {
    return null;
  }
}

function readLocalRaw(): string {
  try {
    return localStorage.getItem(LOCAL_KEY) || "";
  } catch {
    return "";
  }
}

function readLegacySession(now: number): AttributionRecord | null {
  try {
    const params: AttributionRecord = {};
    for (const key of LEGACY_SESSION_KEYS) {
      const value = sanitizeMetadataValue(sessionStorage.getItem(`creafy_${key}`));
      if (value) params[key] = value;
    }
    if (!Object.keys(params).length) return null;
    return {
      ...params,
      locked: hasCampaignLock(params),
      capturedAt: now,
      exp: now + TTL_MS,
    };
  } catch {
    return null;
  }
}

function clearLegacySession() {
  try {
    for (const key of LEGACY_SESSION_KEYS) sessionStorage.removeItem(`creafy_${key}`);
  } catch {
    // sessionStorage can be blocked; the 30-day stores are the source of truth.
  }
}

function writeStored(record: AttributionRecord, now: number) {
  const json = JSON.stringify(record);
  try {
    localStorage.setItem(LOCAL_KEY, json);
  } catch {
    // localStorage can be blocked; the cookie write below still persists attribution.
  }
  try {
    const maxAge = Math.max(0, Math.floor(((record.exp || now + TTL_MS) - now) / 1000));
    const cookieJson = fitCookieJson(record);
    document.cookie = `${COOKIE_NAME}=${encodeURIComponent(cookieJson)}; Max-Age=${maxAge}; Path=/; SameSite=Lax`;
  } catch {
    // Cookie writes can fail in locked-down browsers. localStorage still holds the record.
  }
}

function fitCookieJson(record: AttributionRecord): string {
  const full = JSON.stringify(record);
  if (encodeURIComponent(full).length <= COOKIE_LIMIT) return full;

  const reduced: AttributionRecord = {
    locked: record.locked,
    capturedAt: record.capturedAt,
    exp: record.exp,
  };
  const order = [
    "utm_source",
    "campaign_id",
    "ad_id",
    "utm_campaign",
    "adset_id",
    "utm_medium",
    "utm_content",
    "utm_term",
    "fbclid",
    "gclid",
    "fbp",
    "fbc",
  ] as const;
  for (const key of order) {
    if (!record[key]) continue;
    reduced[key] = record[key];
    if (encodeURIComponent(JSON.stringify(reduced)).length > COOKIE_LIMIT) {
      delete reduced[key];
      break;
    }
  }
  return JSON.stringify(reduced);
}

function readBrowserCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    const raw = trimmed.slice(eq + 1);
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return "";
}
