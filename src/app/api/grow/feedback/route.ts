import { NextRequest } from "next/server";
import { growError, growJson, requireGrowAuth } from "../../../../lib/grow/guard";
import { GrowError, readSupabaseError, supabaseFetch } from "../../../../lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEEDBACK_SELECT =
  "id,user_id,user_email,user_plan,category,message,page_context,user_agent,status,created_at";
const STATUSES = new Set(["open", "resolved"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type FeedbackRow = {
  id: string;
  user_id: string | null;
  user_email: string | null;
  user_plan: string | null;
  category: string;
  message: string;
  page_context: string | null;
  user_agent: string | null;
  status: string;
  created_at: string;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function countsFor(items: FeedbackRow[]) {
  let open = 0;
  let resolved = 0;
  for (const item of items) {
    if (item.status === "resolved") resolved += 1;
    else open += 1;
  }
  return { total: items.length, open, resolved };
}

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    const res = await supabaseFetch(
      `/rest/v1/user_feedback?select=${FEEDBACK_SELECT}&order=created_at.desc&limit=200`,
    );
    if (!res.ok) throw new GrowError(await readSupabaseError(res), res.status >= 500 ? 502 : res.status);
    const items = (await res.json()) as FeedbackRow[];
    const list = Array.isArray(items) ? items : [];
    return growJson({ items: list, counts: countsFor(list) });
  } catch (error) {
    return growError(error);
  }
}

export async function PATCH(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return growJson({ error: "JSON inválido." }, 400);
    }
    const payload = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const id = text(payload.id);
    const status = text(payload.status);
    if (!UUID_RE.test(id)) return growJson({ error: "Informe o id do feedback." }, 400);
    if (!STATUSES.has(status)) return growJson({ error: "Status deve ser open ou resolved." }, 400);

    const res = await supabaseFetch(`/rest/v1/user_feedback?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new GrowError(await readSupabaseError(res), 502);
    const rows = (await res.json()) as FeedbackRow[];
    if (!Array.isArray(rows) || !rows.length) return growJson({ error: "Feedback não encontrado." }, 404);
    return growJson({ item: rows[0] });
  } catch (error) {
    return growError(error);
  }
}
