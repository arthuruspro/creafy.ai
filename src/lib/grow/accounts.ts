const STATUSES = new Set(["active", "paused", "banned", "archived"]);

export type AccountStatus = "active" | "paused" | "banned" | "archived";

export function normalizeAdAccountId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutPrefix = trimmed.replace(/^act_/i, "");
  if (!/^\d+$/.test(withoutPrefix)) return null;
  return `act_${withoutPrefix}`;
}

export function tokenPreview(token: string): string {
  const clean = token.trim();
  if (!clean) return "…";
  return `...${clean.slice(-4)}`;
}

export function parseAccountStatus(value: unknown): AccountStatus | null {
  if (typeof value !== "string") return null;
  const status = value.trim().toLowerCase();
  return STATUSES.has(status) ? (status as AccountStatus) : null;
}
