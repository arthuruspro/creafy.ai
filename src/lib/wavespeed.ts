export const WAVESPEED_API_BASE = "https://api.wavespeed.ai/api/v3";

export function wavespeedModelUrl(slug: string): string {
  return `${WAVESPEED_API_BASE}/${slug}`;
}

export function readPredictionId(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as { data?: { id?: unknown }; id?: unknown };
  const id = record.data?.id ?? record.id;
  return typeof id === "string" ? id.trim() : "";
}

export async function submitWaveSpeedJob(
  apiKey: string,
  slug: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; jobId: string; status: number; body: unknown }> {
  const res = await fetch(wavespeedModelUrl(slug), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  const jobId = readPredictionId(body);
  return { ok: res.ok && Boolean(jobId), jobId, status: res.status, body };
}

export function wavespeedErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as { message?: unknown; error?: unknown; data?: { error?: unknown } };
    const raw = record.message || record.error || record.data?.error || status;
    return String(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 1000);
  }
  return String(status);
}
