import { NextRequest, NextResponse } from "next/server";

/*
  List Voices — proxy pro HeyGen GET /v2/voices com cache de 1h.
  Filtra apenas vozes em English. Retorna voice_id, name, gender, preview_audio.
  Sem auth (catalogo e publico).
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

let cachedVoices: any[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 60 * 60 * 1000;

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  try {
    if (!HEYGEN_API_KEY) {
      return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
    }

    const now = Date.now();

    if (!cachedVoices || now - cacheTimestamp > CACHE_TTL) {
      const res = await fetch("https://api.heygen.com/v2/voices", {
        headers: { "X-Api-Key": HEYGEN_API_KEY },
      });

      if (!res.ok) {
        console.error("HeyGen voices error:", await res.text());
        return NextResponse.json({ error: "Failed to fetch voices" }, { status: 502, headers: CORS_HEADERS });
      }

      const data = await res.json();
      const rawVoices = data.data?.voices || [];

      // Filtra apenas English + com preview audio
      cachedVoices = rawVoices
        .filter((v: any) =>
          v.language?.toLowerCase() === "english" &&
          v.preview_audio &&
          (v.name || "").trim().length > 0 &&
          (v.gender === "male" || v.gender === "female")
        )
        .map((v: any) => ({
          voice_id: v.voice_id,
          name: (v.name || "").trim(),
          gender: (v.gender || "unknown").toLowerCase(),
          preview_audio: v.preview_audio,
        }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name));

      cacheTimestamp = now;
      console.log(`Cached ${cachedVoices!.length} English voices from HeyGen`);
    }

    return NextResponse.json({ voices: cachedVoices }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error("list-voices error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
  }
}
