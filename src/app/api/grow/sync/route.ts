import { NextRequest } from "next/server";
import { GROW_TZ, addDays, parseYmd, zonedYmd } from "@/lib/grow/dates";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";
import { syncMetaSpend } from "@/lib/grow/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function windowFrom(req: NextRequest): { since: string; until: string } | { error: string } {
  const sinceParam = req.nextUrl.searchParams.get("since");
  const untilParam = req.nextUrl.searchParams.get("until");
  if (!sinceParam && !untilParam) {
    const until = zonedYmd(GROW_TZ);
    return { since: addDays(until, -6), until };
  }
  const since = parseYmd(sinceParam);
  const until = parseYmd(untilParam);
  if (sinceParam && !since) return { error: "since deve ser YYYY-MM-DD." };
  if (untilParam && !until) return { error: "until deve ser YYYY-MM-DD." };
  const resolvedUntil = until || zonedYmd(GROW_TZ);
  const resolvedSince = since || addDays(resolvedUntil, -6);
  if (resolvedSince > resolvedUntil) return { error: "since não pode ser depois de until." };
  const days = (Date.parse(`${resolvedUntil}T00:00:00Z`) - Date.parse(`${resolvedSince}T00:00:00Z`)) / 86400000;
  if (days > 186) return { error: "Intervalo máximo de 186 dias." };
  return { since: resolvedSince, until: resolvedUntil };
}

async function handle(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  const range = windowFrom(req);
  if ("error" in range) return growJson({ error: range.error }, 400);
  try {
    return growJson(await syncMetaSpend(range.since, range.until));
  } catch (error) {
    return growError(error);
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
