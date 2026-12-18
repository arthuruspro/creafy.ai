import { NextRequest } from "next/server";
import { listCampaignStatuses, parseCampaignStatusBody, setCampaignStatus } from "@/lib/grow/campaign-status";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";
import { redactSecrets } from "@/lib/grow/redact";
import { GrowError } from "@/lib/grow/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;

  try {
    const result = await listCampaignStatuses();
    return growJson({
      campaigns: result.campaigns,
      ...(result.errors.length ? { errors: result.errors } : {}),
    });
  } catch (error) {
    return growError(error);
  }
}

export async function POST(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return growJson({ ok: false, error: "JSON inválido." }, 400);
  }

  const parsed = parseCampaignStatusBody(body);
  if ("error" in parsed) return growJson({ ok: false, error: parsed.error }, 400);

  try {
    return growJson(await setCampaignStatus(parsed));
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "Erro interno");
    const status = error instanceof GrowError ? error.status : 500;
    console.error("grow campaign-status:", message);
    return growJson({ ok: false, error: message }, status);
  }
}
