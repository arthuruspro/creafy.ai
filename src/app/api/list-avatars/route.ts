import { NextRequest, NextResponse } from "next/server";

/*
  List Avatars — proxy pro HeyGen GET /v3/avatars/looks com cache de 1h.

  Sem auth (catalogo de avatares e publico).
  Retorna array flat: { avatar_id, avatar_name, gender, preview_image_url }

  Env vars: HEYGEN_API_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// Cache em memoria (1h TTL)
let cachedAvatars: any[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 60 * 60 * 1000; // 1 hora

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  try {
    if (!HEYGEN_API_KEY) {
      return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
    }

    const now = Date.now();

    if (!cachedAvatars || now - cacheTimestamp > CACHE_TTL) {
      console.log("Fetching avatars from HeyGen API...");

      const rawAvatars: any[] = [];
      let nextToken: string | null = null;

      for (let page = 0; page < 15; page++) {
        const tokenQuery: string = nextToken ? `&token=${encodeURIComponent(nextToken)}` : "";
        const res: Response = await fetch(
          `https://api.heygen.com/v3/avatars/looks?limit=50${tokenQuery}`,
          { headers: { "X-Api-Key": HEYGEN_API_KEY } }
        );

        if (!res.ok) {
          console.error("HeyGen avatars error:", await res.text());
          return NextResponse.json({ error: "Failed to fetch avatars" }, { status: 502, headers: CORS_HEADERS });
        }

        const json: { data?: any[]; has_more?: boolean; next_token?: unknown } = await res.json();
        if (Array.isArray(json.data)) rawAvatars.push(...json.data);

        if (json.has_more && json.next_token) {
          nextToken = String(json.next_token);
        } else {
          break;
        }
      }

      cachedAvatars = rawAvatars
        .filter((item: any) =>
          item.id &&
          item.name &&
          item.preview_image_url &&
          (!item.status || item.status === "completed") &&
          typeof item.gender === "string" &&
          (item.gender.toLowerCase() === "male" || item.gender.toLowerCase() === "female")
        )
        .map((item: any) => ({
          avatar_id: item.id,
          avatar_name: item.name,
          gender: item.gender.toLowerCase(),
          preview_image_url: item.preview_image_url,
        }));

      cacheTimestamp = now;
      console.log(`Cached ${cachedAvatars!.length} avatars from HeyGen`);
    }

    return NextResponse.json({ avatars: cachedAvatars }, { headers: CORS_HEADERS });
  } catch (error) {
    console.error("list-avatars error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500, headers: CORS_HEADERS });
  }
}
