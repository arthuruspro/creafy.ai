import { NextRequest } from "next/server";
import { parseGrowRange, rangeWindow } from "@/lib/grow/dates";
import { getLiveUsdBrlRate } from "@/lib/grow/fx";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";
import { buildInternalCosts, type PaymentCostInput, type VideoCostInput } from "@/lib/grow/internal-costs";
import { supabaseEnv, supabaseSelectAll } from "@/lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIDEO_SELECT = "user_id,provider,type,duration_seconds,estimated_cost_usd,credits_charged,voice_swap_enabled,quality,created_at";
const PAYMENT_SELECT = "user_id,amount_cents,refunded_cents,currency";

function chunk<T>(items: T[], size: number): T[][] {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

async function loadEmails(userIds: Set<string>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (userIds.size === 0) return map;
  const { url, key } = supabaseEnv();
  for (let page = 1; page <= 20 && map.size < userIds.size; page++) {
    const res = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=200`, {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
      cache: "no-store",
    });
    if (!res.ok) break;
    const json = (await res.json()) as { users?: { id?: string; email?: string }[] } | { id?: string; email?: string }[];
    const users = Array.isArray(json) ? json : Array.isArray(json.users) ? json.users : [];
    for (const user of users) {
      const email = typeof user.email === "string" ? user.email.trim() : "";
      if (user.id && email && userIds.has(user.id)) map.set(user.id, email);
    }
    if (users.length < 200) break;
  }
  return map;
}

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;

  const range = parseGrowRange(req.nextUrl.searchParams.get("range"));

  try {
    const usdBrl = await getLiveUsdBrlRate();
    const window = rangeWindow(range);
    const start = encodeURIComponent(window.start.toISOString());
    const end = encodeURIComponent(window.end.toISOString());
    const videos = await supabaseSelectAll<VideoCostInput>(
      `/rest/v1/videos?select=${VIDEO_SELECT}&created_at=gte.${start}&created_at=lte.${end}&order=created_at.desc`,
    );
    const userIds = [...new Set(videos.map((video) => (video.user_id || "").trim()).filter(Boolean))];
    // public.profiles has no email column. Email lives on auth.users, keyed by the same id.
    const [payments, emails] = await Promise.all([
      loadPayments(userIds, start, end),
      loadEmails(new Set(userIds)),
    ]);

    return growJson(
      buildInternalCosts({
        videos,
        payments,
        emails,
        usdBrlRate: usdBrl.rate,
        range,
        since: window.since,
        until: window.until,
      }),
    );
  } catch (error) {
    return growError(error);
  }
}

async function loadPayments(userIds: string[], start: string, end: string): Promise<PaymentCostInput[]> {
  const rows: PaymentCostInput[] = [];
  for (const group of chunk(userIds, 80)) {
    const list = group.map((id) => encodeURIComponent(id)).join(",");
    const found = await supabaseSelectAll<PaymentCostInput>(
      `/rest/v1/payments?select=${PAYMENT_SELECT}&user_id=in.(${list})&paid_at=gte.${start}&paid_at=lte.${end}&status=not.in.(failed,canceled,cancelled,incomplete)`,
    );
    rows.push(...found);
  }
  return rows;
}
