import { NextRequest, NextResponse } from "next/server";

/*
  Generate Video — valida auth, checa quota, chama HeyGen API, insere no Supabase.

  Fluxo:
  1. Valida auth (Bearer token → Supabase /auth/v1/user)
  2. Valida inputs (script ≤ 2000 chars, avatar_name, voice_name)
  3. Checa quota (videos_used < videos_limit)
  4. Busca HeyGen IDs (avatars.provider_avatar_id, voices.provider_voice_id)
  5. Chama HeyGen POST /v2/video/generate (720x1280 vertical)
  6. Insere row em videos (status: processing, provider_job_id)
  7. Incrementa profiles.videos_used via RPC
  8. Retorna { video_id, status: 'processing' }

  Env vars: HEYGEN_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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

export async function POST(req: NextRequest) {
  try {
    if (!HEYGEN_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for generate-video");
      return jsonResponse({ error: "Server error" }, 500);
    }

    // 1. Validar auth
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const token = authHeader.split(" ")[1];

    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY },
    });
    if (!userRes.ok) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }
    const user = await userRes.json();
    const userId = user.id;

    // 2. Validar inputs
    const { script, avatar_name, voice_name, avatar_id: heygenAvatarId, voice_id: heygenVoiceId } = await req.json();

    if (!script || typeof script !== "string" || script.trim().length === 0) {
      return jsonResponse({ error: "Script is required" }, 400);
    }
    if (script.length > 2000) {
      return jsonResponse({ error: "Script exceeds 2000 characters" }, 400);
    }
    if (!avatar_name && !heygenAvatarId) return jsonResponse({ error: "Avatar is required" }, 400);
    if (!voice_name && !heygenVoiceId) return jsonResponse({ error: "Voice is required" }, 400);

    // 3. Checar quota
    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=videos_used,videos_limit,subscription_status`
    );
    const profiles = await profileRes.json();
    if (!profiles || profiles.length === 0) {
      return jsonResponse({ error: "Profile not found" }, 404);
    }
    const profile = profiles[0];

    // Block lapsed subscriptions before HeyGen or quota increment.
    // active, trialing, and null/undefined stay allowed for older profiles.
    const subscriptionStatus = profile.subscription_status;
    if (
      subscriptionStatus === "canceled" ||
      subscriptionStatus === "past_due" ||
      subscriptionStatus === "unpaid"
    ) {
      return jsonResponse({ error: "Subscription inactive" }, 403);
    }

    if (profile.videos_used >= profile.videos_limit) {
      return jsonResponse({ error: "Video limit reached. Upgrade your plan for more videos." }, 403);
    }

    // 4. Resolver HeyGen avatar_id e voice_id
    let avatarProviderIdToUse: string;
    let avatarDbId: string | null = null;

    if (heygenAvatarId) {
      // Novo: avatar_id direto do HeyGen (sistema de 1287 avatares)
      avatarProviderIdToUse = heygenAvatarId;
    } else {
      // Legacy: lookup por nome no Supabase (24 avatares originais)
      const avatarRes = await supabaseFetch(
        `/rest/v1/avatars?name=eq.${encodeURIComponent(avatar_name)}&select=id,provider_avatar_id`
      );
      const avatarsData = await avatarRes.json();
      if (!avatarsData || avatarsData.length === 0 || !avatarsData[0].provider_avatar_id) {
        return jsonResponse({ error: "Avatar not configured for video generation" }, 400);
      }
      avatarProviderIdToUse = avatarsData[0].provider_avatar_id;
      avatarDbId = avatarsData[0].id;
    }

    let voiceProviderIdToUse: string;
    let voiceDbId: string | null = null;

    if (heygenVoiceId) {
      // Novo: voice_id direto do HeyGen
      voiceProviderIdToUse = heygenVoiceId;
    } else {
      // Legacy: lookup por nome no Supabase
      const voiceRes = await supabaseFetch(
        `/rest/v1/voices?name=eq.${encodeURIComponent(voice_name)}&select=id,provider_voice_id`
      );
      const voicesData = await voiceRes.json();
      if (!voicesData || voicesData.length === 0 || !voicesData[0].provider_voice_id) {
        return jsonResponse({ error: "Voice not configured for video generation" }, 400);
      }
      voiceProviderIdToUse = voicesData[0].provider_voice_id;
      voiceDbId = voicesData[0].id;
    }

    // 5. Chamar HeyGen API
    const heygenPayload = {
      video_inputs: [
        {
          character: {
            type: "avatar",
            avatar_id: avatarProviderIdToUse,
            avatar_style: "normal",
          },
          voice: {
            type: "text",
            input_text: script.trim(),
            voice_id: voiceProviderIdToUse,
          },
        },
      ],
      dimension: {
        width: 720,
        height: 1280,
      },
    };

    console.log(`Generating video for user ${userId}: avatar=${heygenAvatarId || avatar_name}, voice=${voice_name}`);

    const heygenRes = await fetch("https://api.heygen.com/v2/video/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": HEYGEN_API_KEY,
      },
      body: JSON.stringify(heygenPayload),
    });

    const heygenData = await heygenRes.json();

    if (!heygenRes.ok || heygenData.error) {
      console.error("HeyGen error:", JSON.stringify(heygenData));
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    const providerJobId = heygenData.data?.video_id;
    if (!providerJobId) {
      console.error("No video_id in HeyGen response:", JSON.stringify(heygenData));
      return jsonResponse({ error: "Video generation failed" }, 502);
    }

    console.log(`HeyGen job created: ${providerJobId}`);

    // 6. Inserir video no Supabase
    const videoRow: any = {
      user_id: userId,
      script: script.trim(),
      status: "processing",
      provider_job_id: providerJobId,
      provider_avatar_id: avatarProviderIdToUse,
      provider_voice_id: voiceProviderIdToUse,
    };
    if (avatarDbId) videoRow.avatar_id = avatarDbId;
    if (voiceDbId) videoRow.voice_id = voiceDbId;

    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(videoRow),
    });

    const insertedVideos = await insertRes.json();
    const videoId = insertedVideos?.[0]?.id;

    if (!insertRes.ok || !videoId) {
      console.error("Failed to insert video:", JSON.stringify(insertedVideos));
      return jsonResponse({ error: "Failed to save video" }, 500);
    }

    // 7. Incrementar videos_used
    await supabaseFetch("/rest/v1/rpc/increment_videos_used", {
      method: "POST",
      body: JSON.stringify({ user_id_param: userId }),
    });

    return jsonResponse({
      video_id: videoId,
      provider_job_id: providerJobId,
      status: "processing",
    });
  } catch (error) {
    console.error("generate-video error:", error);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
