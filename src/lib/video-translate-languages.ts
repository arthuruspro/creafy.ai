/*
  HeyGen Video Translate v3 language names.
  GET /v3/video-translations/languages returns
  { data: { languages, available_on_current_plan } }.
  Names are display strings such as "English" or "Portuguese (Brazil)".
  available_on_current_plan is the list this API key can use. null means the
  plan could not be resolved.
*/

const HEYGEN_LANGUAGES_URL = "https://api.heygen.com/v3/video-translations/languages";
const CACHE_TTL_MS = 60 * 60 * 1000;

let cachedLanguages: string[] | null = null;
let cacheTimestamp = 0;

export function clearVideoTranslateLanguageCache() {
  cachedLanguages = null;
  cacheTimestamp = 0;
}

export function videoTranslateLanguageError(value: unknown): string | null {
  if (typeof value !== "string") return "target_language is required";
  const name = value.trim();
  if (!name) return "target_language is required";
  if (name.length > 200 || /[\u0000-\u001f]/.test(name)) return "target_language is invalid";
  return null;
}

// Trim, drop blanks, and dedupe. Order is alphabetical so the dropdown is stable.
export function planLanguagesFromBody(body: unknown): string[] | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  const available = (data as { available_on_current_plan?: unknown }).available_on_current_plan;
  if (!Array.isArray(available)) return null;

  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of available) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!name || name.length > 200 || /[\u0000-\u001f]/.test(name) || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

export async function listVideoTranslateLanguages(
  apiKey: string,
): Promise<{ ok: true; languages: string[] } | { ok: false }> {
  const now = Date.now();
  if (cachedLanguages && now - cacheTimestamp <= CACHE_TTL_MS) {
    return { ok: true, languages: cachedLanguages };
  }

  let res: Response;
  try {
    res = await fetch(HEYGEN_LANGUAGES_URL, {
      headers: { "x-api-key": apiKey },
      cache: "no-store",
    });
  } catch (error) {
    console.error("HeyGen languages threw:", error);
    return { ok: false };
  }

  if (!res.ok) {
    console.error("HeyGen languages error:", res.status);
    return { ok: false };
  }

  const body = await res.json().catch(() => null);
  const languages = planLanguagesFromBody(body);
  if (!languages) {
    console.error("HeyGen languages payload missing available_on_current_plan");
    return { ok: false };
  }

  cachedLanguages = languages;
  cacheTimestamp = now;
  return { ok: true, languages };
}
