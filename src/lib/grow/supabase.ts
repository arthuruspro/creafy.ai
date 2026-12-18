import { redactSecrets } from "./redact";

export class GrowError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "GrowError";
    this.status = status;
  }
}

export function supabaseEnv(): { url: string; key: string } {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) {
    throw new GrowError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY", 500);
  }
  return { url, key };
}

export async function supabaseFetch(
  path: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const { url, key } = supabaseEnv();
  return fetch(`${url}${path}`, {
    method: init.method,
    body: init.body,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      apikey: key,
      ...init.headers,
    },
  });
}

export async function readSupabaseError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const json = JSON.parse(text) as { message?: string; code?: string; details?: string };
    return redactSecrets([json.code, json.message, json.details].filter(Boolean).join(" ") || text);
  } catch {
    return redactSecrets(text);
  }
}

export async function supabaseSelectAll<T>(path: string): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const joiner = path.includes("?") ? "&" : "?";
    const res = await supabaseFetch(`${path}${joiner}limit=${pageSize}&offset=${offset}`);
    if (!res.ok) {
      throw new GrowError(await readSupabaseError(res), res.status >= 500 ? 502 : res.status);
    }
    const batch = (await res.json()) as T[];
    rows.push(...batch);
    if (!Array.isArray(batch) || batch.length < pageSize) break;
  }
  return rows;
}
