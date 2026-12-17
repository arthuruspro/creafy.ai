import { NextRequest, NextResponse } from "next/server";

/*
  Video Status — polls HeyGen pra status do video e atualiza Supabase.

  GET /api/video-status?video_id=xxx
  Authorization: Bearer <user_token>

  Fluxo:
  1. Valida auth + ownership
  2. Se video ja ta ready/failed → retorna direto
  3. Se processing → chama HeyGen GET /v3/videos/{id}
  4. Se completed → atualiza Supabase (status: ready, video_url, thumbnail_url)
  5. Se failed → atualiza Supabase (status: failed, error_message)

  Env vars: HEYGEN_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: any, status: number = 200) {
  return NextResponse.json(data, { status, headers: CORS_HEADERS });
}

async function supabaseFetch(path: string, options: RequestInit = {}) {
  return fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      ...(options.headers as Record<string, string> || {}),
    },
  });
}

export async function GET(req: NextRequest) {
  try {
    if (!HEYGEN_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      return jsonResponse({ error: "Server error" }, 500);
    }

    // 1. Auth
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) return jsonResponse({ error: "Invalid token" }, 401);
    const user = await userRes.json();

    // 2. Get video_id
    const videoId = req.nextUrl.searchParams.get("video_id");
    if (!videoId) return jsonResponse({ error: "video_id required" }, 400);

    // 3. Fetch video (verify ownership)
    const videoRes = await supabaseFetch(
      `/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}&user_id=eq.${encodeURIComponent(user.id)}&select=*`
    );
    const videos = await videoRes.json();
    if (!videos || videos.length === 0) {
      return jsonResponse({ error: "Video not found" }, 404);
    }
    const video = videos[0];

    // Se ja ta pronto ou falhou, retorna direto
    if (video.status === "ready" || video.status === "failed") {
      return jsonResponse({
        status: video.status,
        video_url: video.video_url,
        thumbnail_url: video.thumbnail_url,
        duration_seconds: video.duration_seconds,
      });
    }

    // 4. Poll HeyGen
    if (!video.provider_job_id) {
      return jsonResponse({ status: video.status });
    }

    const heygenRes = await fetch(
      `https://api.heygen.com/v3/videos/${encodeURIComponent(video.provider_job_id)}`,
      { headers: { "X-Api-Key": HEYGEN_API_KEY } }
    );

    if (!heygenRes.ok) {
      console.error("HeyGen status check failed:", await heygenRes.text());
      return jsonResponse({ status: "processing" });
    }

    const heygenData = await heygenRes.json();
    const data = heygenData.data;
    const heygenStatus = data?.status;

    if (heygenStatus === "completed") {
      const videoUrl = data.video_url || "";
      const thumbnailUrl = data.thumbnail_url || "";
      const durationSeconds = data.duration ? Math.round(data.duration) : null;

      // Atualiza Supabase
      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "ready",
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl,
          duration_seconds: durationSeconds,
          completed_at: new Date().toISOString(),
        }),
      });

      console.log(`Video ${videoId} completed: ${videoUrl}`);

      return jsonResponse({
        status: "ready",
        video_url: videoUrl,
        thumbnail_url: thumbnailUrl,
        duration_seconds: durationSeconds,
      });
    }

    if (heygenStatus === "failed") {
      const errorMsg =
        data.failure_message ||
        data.failure_code ||
        (typeof data.error === "string"
          ? data.error
          : data.error
            ? JSON.stringify(data.error)
            : "Video generation failed");

      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "failed",
          error_message: errorMsg,
        }),
      });

      console.log(`Video ${videoId} failed: ${errorMsg}`);

      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    // Ainda processando
    return jsonResponse({ status: "processing" });
  } catch (error) {
    console.error("video-status error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
