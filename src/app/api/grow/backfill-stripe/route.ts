import { NextRequest } from "next/server";
import { backfillStripePayments } from "@/lib/grow/backfill";
import { growError, growJson, requireGrowAuth } from "@/lib/grow/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = requireGrowAuth(req);
  if (denied) return denied;
  try {
    return growJson(await backfillStripePayments());
  } catch (error) {
    return growError(error);
  }
}
