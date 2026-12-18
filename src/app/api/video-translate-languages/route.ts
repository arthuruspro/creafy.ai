import { NextResponse } from "next/server";
import { listVideoTranslateLanguages } from "../../../lib/video-translate-languages";

/*
  Video Translate languages — proxy for HeyGen GET /v3/video-translations/languages.
  Returns the names on the current plan, cached for 1 hour like list-voices.
  No auth: the catalog is the same for every signed-in user of this API key.

  GET /api/video-translate-languages
  { languages: ["English", "Portuguese (Brazil)", ...] }

  target_language on POST /api/video-translate must be one of these names.

  Env vars: HEYGEN_API_KEY
*/

const HEYGEN_API_KEY = (process.env.HEYGEN_API_KEY || "").trim();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET() {
  try {
    if (!HEYGEN_API_KEY) {
      console.error("Missing HEYGEN_API_KEY for video-translate-languages");
      return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
    }

    const result = await listVideoTranslateLanguages(HEYGEN_API_KEY);
    if (!result.ok) {
      return NextResponse.json({ error: "Failed to fetch languages" }, { status: 502, headers: CORS_HEADERS });
    }

    return NextResponse.json({ languages: result.languages }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error("video-translate-languages error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
  }
}
