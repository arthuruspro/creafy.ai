export const GROW_TZ = "America/Sao_Paulo";

export type GrowRange = "today" | "yesterday" | "7d" | "30d" | "max";

const RANGES = new Set<GrowRange>(["today", "yesterday", "7d", "30d", "max"]);

export function parseGrowRange(value: string | null): GrowRange {
  if (value && RANGES.has(value as GrowRange)) return value as GrowRange;
  return "7d";
}

export function zonedYmd(timeZone: string, date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function parseYmd(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return value;
}

function tzOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), hour, Number(map.minute), Number(map.second));
  return asUTC - instant.getTime();
}

export function zonedDayStart(ymd: string, timeZone = GROW_TZ): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const offset = tzOffsetMs(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)), timeZone);
  return new Date(Date.UTC(y, m - 1, d) - offset);
}

export function rangeWindow(range: GrowRange, now = new Date(), timeZone = GROW_TZ) {
  const today = zonedYmd(timeZone, now);
  let since = today;
  let until = today;
  if (range === "yesterday") {
    since = addDays(today, -1);
    until = since;
  } else if (range === "7d") {
    since = addDays(today, -6);
  } else if (range === "30d") {
    since = addDays(today, -29);
  } else if (range === "max") {
    since = "2000-01-01";
  }
  const start = zonedDayStart(since, timeZone);
  const end = new Date(zonedDayStart(addDays(until, 1), timeZone).getTime() - 1);
  return { since, until, start, end };
}

export function lastNDays(n: number, now = new Date(), timeZone = GROW_TZ) {
  const until = zonedYmd(timeZone, now);
  const since = addDays(until, -(Math.max(1, n) - 1));
  return { since, until };
}
