import { NextRequest, NextResponse } from "next/server";
import { quoteCredits } from "../../../lib/credits";
import { parseGenerationQuality } from "../../../lib/generation-quality";

/*
  Credit Quote — custo exato em créditos antes do Generate. Não debita.

  POST /api/credit-quote
  Authorization: Bearer <supabase_jwt>
  Body: {
    feature,              // talking_photo | product_ad | body_swap | native_ugc | face_swap | video_translate
    quality?,             // standard | ultra. `tier` também é aceito
    tier?,
    script?,
    duration_seconds?,
    voice_swap_enabled?,
    audio_uploaded?       // Talking Photo Ultra: true quando o usuário envia o áudio
  }

  Env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: unknown, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      return jsonResponse({ error: "Server error" }, 500);
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) return jsonResponse({ error: "Invalid token" }, 401);

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }

    if (typeof body.feature !== "string" || !body.feature.trim()) {
      return jsonResponse({ error: "feature is required" }, 400);
    }
    const parsedQuality = parseGenerationQuality(body.quality, body.tier);
    if (parsedQuality.error) return jsonResponse({ error: parsedQuality.error }, 400);

    const quote = quoteCredits({
      feature: body.feature,
      quality: parsedQuality.quality,
      script: typeof body.script === "string" ? body.script : undefined,
      duration_seconds: typeof body.duration_seconds === "number" ? body.duration_seconds : undefined,
      voice_swap_enabled: body.voice_swap_enabled === true,
      audio_uploaded: body.audio_uploaded === true,
    });
    if ("error" in quote) return jsonResponse({ error: quote.error }, 400);
    return jsonResponse(quote);
  } catch (error) {
    console.error("credit-quote error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
