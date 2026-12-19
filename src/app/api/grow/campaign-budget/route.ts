import { NextRequest } from "next/server";
import { parseBudgetUpdateBody, updateMetaBudget } from "../../../../lib/grow/budget";
import { growJson, requireGrowAuth } from "../../../../lib/grow/guard";
import { redactSecrets } from "../../../../lib/grow/redact";
import { GrowError } from "../../../../lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return growJson({ ok: false, error: "JSON inválido." }, 400);
  }

  const parsed = parseBudgetUpdateBody(body);
  if ("error" in parsed) return growJson({ ok: false, error: parsed.error }, 400);

  try {
    return growJson(await updateMetaBudget(parsed));
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Erro interno");
    const status = error instanceof GrowError ? error.status : 500;
    console.error("grow campaign-budget:", message);
    return growJson({ ok: false, error: message }, status);
  }
}
