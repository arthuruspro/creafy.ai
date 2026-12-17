import { NextRequest, NextResponse } from "next/server";

/*
  List Voices — proxy pro HeyGen GET /v3/models/audio/voices com cache de 1h.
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
      const rawVoices: any[] = [];
      let nextToken: string | null = null;

      for (let page = 0; page < 10; page++) {
        const tokenQuery: string = nextToken ? `&token=${encodeURIComponent(nextToken)}` : "";
        const res: Response = await fetch(
          `https://api.heygen.com/v3/models/audio/voices?type=public&language=en&limit=50${tokenQuery}`,
          { headers: { "X-Api-Key": HEYGEN_API_KEY } }
        );

        if (!res.ok) {
          console.error("HeyGen voices error:", await res.text());
          return NextResponse.json({ error: "Failed to fetch voices" }, { status: 502, headers: CORS_HEADERS });
        }

        const json: { data?: any[]; has_more?: boolean; next_token?: unknown } = await res.json();
        if (Array.isArray(json.data)) rawVoices.push(...json.data);

        if (json.has_more && json.next_token) {
          nextToken = String(json.next_token);
        } else {
          break;
        }
      }

      // Filtra English + preview audio. Output key stays preview_audio for app.creafy.ai.
      cachedVoices = rawVoices
        .filter((item: any) => {
          const language = typeof item.language === "string" ? item.language.toLowerCase() : "";
          const gender = typeof item.gender === "string" ? item.gender.toLowerCase() : "";
          return (
            item.voice_id &&
            typeof item.name === "string" &&
            item.name.trim().length > 0 &&
            item.preview_audio_url &&
            (!item.status || item.status === "ACTIVE") &&
            (language === "en" || language.startsWith("en-") || language.startsWith("english")) &&
            (gender === "male" || gender === "female")
          );
        })
        .map((item: any) => ({
          voice_id: item.voice_id,
          name: item.name,
          gender: item.gender.toLowerCase(),
          preview_audio: item.preview_audio_url,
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
