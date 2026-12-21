import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  MAX_TALKING_PHOTO_CHARS,
  creditsToUsd,
  insufficientCreditsPayload,
  talkingPhotoCostUsd,
  talkingPhotoCreditsFromDuration,
  talkingPhotoCreditsFromScript,
  talkingPhotoSecondsFromScript,
  talkingPhotoUltraBilledSeconds,
} from "../../../lib/credits";
import { parseGenerationQuality } from "../../../lib/generation-quality";
import { isVoiceChangerVoiceId } from "../../../lib/voice-changer-voices";
import { submitWaveSpeedJob, wavespeedErrorMessage } from "../../../lib/wavespeed";

/*
  Generate Video — valida auth, debita créditos, chama HeyGen API, insere no Supabase.

  Fluxo:
  1. Valida auth (Bearer token → Supabase /auth/v1/user)
  2. Valida inputs (script ≤ 5000 chars, avatar, voice). Sem teto de 30s, 450 caracteres ou 85 palavras.
  3. Checa assinatura e debita créditos (5 por segundo) antes da HeyGen.
     Com duração de áudio: ceil(segundos) × 5. Sem ela: ceil(caracteres / 15) × 5.
  4. Busca HeyGen IDs (avatars.provider_avatar_id, voices.provider_voice_id)
  5. Chama HeyGen POST /v3/videos (avatar, 9:16, 720p); retry once if the look requires an engine.
     Avatar 6, e qualquer invalid_parameter em resolution pedindo 1080p, sobe para 1080p uma vez.
  6. Se a HeyGen não criar o job, devolve os créditos. Senão grava videos.credits_charged
  7. Retorna { video_id, status: 'processing', credits_charged, credits_remaining, credits_limit }

  Env vars: HEYGEN_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";
const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const AVATAR_IMAGE_HOSTS = ["heygen.ai", "heygen.com", "creafy.ai"];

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

async function callHeygenCreateVideo(body: object) {
  const heygenRes = await fetch("https://api.heygen.com/v3/videos", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": HEYGEN_API_KEY,
    },
    body: JSON.stringify(body),
  });
  const heygenData = await heygenRes.json();
  return { heygenRes, heygenData };
}

// First positive finite number wins. Objects (an uploaded audio file) are ignored.
function readAudioDurationSeconds(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function isAvatar6Engine(engineType: string | null): boolean {
  return engineType === "heygen-avatar-6" || engineType === "heygen-avatar-6-turbo";
}

// Avatar 6 accepts only 1080p or 2k. Match the structured HeyGen error so a 720p
// create can be retried once at 1080p, including after the default engine switches.
function encodedObjectPath(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function isOwnedPath(userId: string, path: unknown): path is string {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  const segments = path.split("/");
  if (segments.length < 2 || segments[0] !== userId) return false;
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function resolveStorageUrl(relativeOrAbsolute: string): string {
  const value = relativeOrAbsolute.replace(/\s+/g, "");
  if (/^https?:\/\//i.test(value)) return value;
  const base = `${SUPABASE_URL.trim().replace(/\/+$/, "")}/storage/v1`;
  if (value.startsWith("/")) return `${base}${value}`;
  return `${base}/${value}`;
}

function isHttpsUrl(value: string): boolean {
  if (!value || /\s/.test(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isAvatarImageUrl(value: string): boolean {
  if (!value || value.length > 4096 || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return AVATAR_IMAGE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

async function createSignedReadUrl(path: string): Promise<string | null> {
  const signRes = await fetch(
    `${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${encodedObjectPath(path)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({ expiresIn: SIGNED_READ_TTL_SECONDS }),
    },
  );
  const signData = await signRes.json().catch(() => null);
  const relative = signData?.signedURL || signData?.signedUrl;
  if (!signRes.ok || typeof relative !== "string" || !relative) return null;
  return resolveStorageUrl(relative);
}

function heygenRequires1080p(heygenData: any): boolean {
  const rawError = heygenData?.error;
  const message =
    typeof rawError?.message === "string"
      ? rawError.message
      : JSON.stringify(rawError ?? heygenData);
  return (
    rawError?.code === "invalid_parameter" &&
    rawError?.param === "resolution" &&
    message.includes("1080p")
  );
}

export async function POST(req: NextRequest) {
  let chargedUserId: string | null = null;
  let chargedAmount = 0;
  let jobCreated = false;

  // The video row is inserted only after HeyGen returns a job id, so a failed
  // create refunds the profile charge directly.
  const releaseUnstartedCharge = async () => {
    if (!chargedUserId || chargedAmount <= 0 || jobCreated) return;
    const userId = chargedUserId;
    const amount = chargedAmount;
    chargedAmount = 0;
    const refunded = await refundCredits(supabaseFetch, userId, amount);
    if (refunded !== "applied") {
      console.error(`CREDIT_REFUND_FAILED user=${userId} amount=${amount} result=${refunded}`);
    }
  };

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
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
    const payload = await req.json();
    const {
      script,
      avatar_name,
      voice_name,
      avatar_id: heygenAvatarId,
      voice_id: heygenVoiceId,
      duration,
      duration_seconds,
      audio_duration,
      audio,
    } = payload;
    const parsedQuality = parseGenerationQuality(payload?.quality, payload?.tier);
    if (parsedQuality.error) return jsonResponse({ error: parsedQuality.error }, 400);
    const quality = parsedQuality.quality;

    if (!script || typeof script !== "string" || script.trim().length === 0) {
      return jsonResponse({ error: "Script is required" }, 400);
    }
    const trimmedScript = script.trim();
    if (trimmedScript.length > MAX_TALKING_PHOTO_CHARS) {
      return jsonResponse({ error: `Script exceeds ${MAX_TALKING_PHOTO_CHARS} characters` }, 400);
    }
    if (quality === "standard") {
      if (!HEYGEN_API_KEY) {
        console.error("Missing HEYGEN_API_KEY for generate-video");
        return jsonResponse({ error: "Server error" }, 500);
      }
      if (!avatar_name && !heygenAvatarId) return jsonResponse({ error: "Avatar is required" }, 400);
      if (!voice_name && !heygenVoiceId) return jsonResponse({ error: "Voice is required" }, 400);
    } else if (!WAVESPEED_API_KEY) {
      console.error("Missing WAVESPEED_API_KEY for generate-video ultra");
      return jsonResponse({ error: "Server error" }, 500);
    }

    // 3. Checar assinatura. O débito acontece depois que avatar e voz existem.
    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_status`
    );
    const profiles = await profileRes.json();
    if (!profiles || profiles.length === 0) {
      return jsonResponse({ error: "Profile not found" }, 404);
    }
    const profile = profiles[0];

    // Block lapsed subscriptions before HeyGen or the credit deduction.
    // active, trialing, and null/undefined stay allowed for older profiles.
    const subscriptionStatus = profile.subscription_status;
    if (
      subscriptionStatus === "canceled" ||
      subscriptionStatus === "past_due" ||
      subscriptionStatus === "unpaid"
    ) {
      return jsonResponse({ error: "Subscription inactive" }, 403);
    }

    if (quality === "ultra") {
      const imagePath = typeof payload.person_image_path === "string" && payload.person_image_path.trim()
        ? payload.person_image_path.trim()
        : typeof payload.image_path === "string" ? payload.image_path.trim() : "";
      const avatarImageUrl = typeof payload.avatar_image_url === "string" ? payload.avatar_image_url.trim() : "";
      const audioPath = typeof payload.audio_path === "string" ? payload.audio_path.trim() : "";
      if (imagePath && avatarImageUrl) {
        return jsonResponse({ error: "Provide person_image_path or avatar_image_url, not both" }, 400);
      }
      if (!imagePath && !avatarImageUrl) {
        return jsonResponse({ error: "person_image_path or avatar_image_url is required" }, 400);
      }
      if (imagePath && !isOwnedPath(userId, imagePath)) return jsonResponse({ error: "Invalid file path" }, 403);
      if (avatarImageUrl && !isAvatarImageUrl(avatarImageUrl)) {
        return jsonResponse({ error: "avatar_image_url must be an https HeyGen or Creafy avatar image" }, 400);
      }
      if (audioPath && !isOwnedPath(userId, audioPath)) return jsonResponse({ error: "Invalid file path" }, 403);

      const ttsVoiceRaw = typeof payload.tts_voice_id === "string" && payload.tts_voice_id.trim()
        ? payload.tts_voice_id.trim()
        : typeof heygenVoiceId === "string" ? heygenVoiceId.trim() : "";
      if (!audioPath) {
        if (!ttsVoiceRaw || !isVoiceChangerVoiceId(ttsVoiceRaw)) {
          return jsonResponse({ error: "tts_voice_id must be a supported voice when audio_path is omitted" }, 400);
        }
      }

      const imageUrl = imagePath ? await createSignedReadUrl(imagePath) : avatarImageUrl;
      if (!imageUrl || !isHttpsUrl(imageUrl)) {
        return jsonResponse({ error: "Could not read uploaded files" }, 500);
      }
      const audioUrl = audioPath ? await createSignedReadUrl(audioPath) : null;
      if (audioPath && (!audioUrl || !isHttpsUrl(audioUrl))) {
        return jsonResponse({ error: "Could not read uploaded files" }, 500);
      }

      const audioSeconds = readAudioDurationSeconds(audio_duration, duration_seconds, duration, audio);
      const estimatedSeconds = audioSeconds != null ? audioSeconds : talkingPhotoSecondsFromScript(trimmedScript);
      const billedSeconds = talkingPhotoUltraBilledSeconds(estimatedSeconds);
      const ttsScript = audioPath ? "" : trimmedScript;
      const creditsRequired = talkingPhotoCreditsFromDuration(estimatedSeconds, "ultra", ttsScript);
      const estimatedCostUsd = talkingPhotoCostUsd(estimatedSeconds, "ultra", ttsScript);
      const deducted = await deductCredits(supabaseFetch, userId, creditsRequired);
      if (!deducted) return jsonResponse({ error: "Server error" }, 500);
      if (!deducted.success) {
        if (deducted.credits_used == null && deducted.credits_limit == null) {
          return jsonResponse({ error: "Profile not found" }, 404);
        }
        return jsonResponse(insufficientCreditsPayload(creditsRequired, deducted), 402);
      }
      chargedUserId = userId;
      chargedAmount = creditsRequired;

      const submitted = audioUrl
        ? await submitWaveSpeedJob(WAVESPEED_API_KEY, "bytedance/omni-human-2.0", {
            image: imageUrl,
            audio: audioUrl,
          })
        : await submitWaveSpeedJob(WAVESPEED_API_KEY, "elevenlabs/eleven-v4-turbo", {
            text: trimmedScript,
            voice_id: ttsVoiceRaw,
          });
      if (!submitted.ok) {
        console.error("WaveSpeed talking photo ultra failed:", wavespeedErrorMessage(submitted.body, submitted.status));
        await releaseUnstartedCharge();
        return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
      }
      jobCreated = true;

      const insertRes = await supabaseFetch("/rest/v1/videos", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          user_id: userId,
          type: "talking_photo",
          script: trimmedScript,
          status: "processing",
          provider: "wavespeed",
          pipeline_stage: audioUrl ? "generating_video" : "generating_tts",
          provider_job_id: submitted.jobId,
          provider_voice_id: ttsVoiceRaw || null,
          face_image_path: imagePath || null,
          duration_seconds: billedSeconds,
          credits_charged: creditsRequired,
          estimated_cost_usd: estimatedCostUsd,
          credits_refunded: false,
          quality: "ultra",
          thumbnail_url: avatarImageUrl || null,
        }),
      });
      const insertedVideos = await insertRes.json().catch(() => null);
      const videoId = insertedVideos?.[0]?.id;
      if (!insertRes.ok || !videoId) {
        console.error(`WaveSpeed job ${submitted.jobId} was created but the video row was not saved.`, insertRes.status);
        if (typeof videoId === "string" && videoId) {
          chargedAmount = 0;
          await failVideoAndRefundCredits(supabaseFetch, videoId, {
            status: "failed",
            pipeline_stage: "failed",
            error_message: "Failed to save video",
          });
        } else {
          chargedAmount = creditsRequired;
          jobCreated = false;
          await releaseUnstartedCharge();
        }
        return jsonResponse({ error: "Failed to save video" }, 500);
      }
      chargedAmount = 0;
      return jsonResponse({
        video_id: videoId,
        status: "processing",
        pipeline_stage: audioUrl ? "generating_video" : "generating_tts",
        quality: "ultra",
        credits_charged: creditsRequired,
        credits_remaining: deducted.credits_remaining ?? 0,
        credits_limit: deducted.credits_limit ?? 0,
      });
    }

    // 4. Resolver HeyGen avatar_id e voice_id. Falha aqui não debita créditos.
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

    // Credits are computed here. A client-supplied credit amount is never read.
    // An explicit audio duration bills ceil(seconds) × 5; otherwise the script does.
    const audioSeconds = readAudioDurationSeconds(audio_duration, duration_seconds, duration, audio);
    const billedSeconds = audioSeconds != null ? Math.ceil(audioSeconds) : talkingPhotoSecondsFromScript(trimmedScript);
    const creditsRequired = audioSeconds != null
      ? talkingPhotoCreditsFromDuration(audioSeconds)
      : talkingPhotoCreditsFromScript(trimmedScript);
    const deducted = await deductCredits(supabaseFetch, userId, creditsRequired);
    if (!deducted) return jsonResponse({ error: "Server error" }, 500);
    if (!deducted.success) {
      if (deducted.credits_used == null && deducted.credits_limit == null) {
        return jsonResponse({ error: "Profile not found" }, 404);
      }
      return jsonResponse(insufficientCreditsPayload(creditsRequired, deducted), 402);
    }
    chargedUserId = userId;
    chargedAmount = creditsRequired;

    // 5. Chamar HeyGen API. Retries abaixo reaproveitam o mesmo débito.
    const basePayload = {
      type: "avatar",
      avatar_id: avatarProviderIdToUse,
      script: trimmedScript,
      voice_id: voiceProviderIdToUse,
      aspect_ratio: "9:16",
      resolution: "720p",
    };

    console.log(`Generating video for user ${userId}: avatar=${heygenAvatarId || avatar_name}, voice=${voice_name}`);

    let { heygenRes, heygenData } = await callHeygenCreateVideo(basePayload);

    // Avatar 6 looks reject a create that omits engine. Retry once with the type HeyGen names.
    // That retry uses 1080p. A resolution error that mentions 1080p (any engine) also
    // retries once at 1080p. A create that already asked for 1080p is not retried again.
    if (!heygenRes.ok || heygenData?.error) {
      const rawError = heygenData?.error;
      const errorMessage =
        typeof rawError?.message === "string"
          ? rawError.message
          : JSON.stringify(rawError ?? heygenData);

      // "heygen-avatar-6" is a prefix of "heygen-avatar-6-turbo", so turbo is checked first.
      let engineType: string | null = null;
      if (errorMessage.includes("heygen-avatar-6-turbo")) {
        engineType = "heygen-avatar-6-turbo";
      } else if (errorMessage.includes("heygen-avatar-6")) {
        engineType = "heygen-avatar-6";
      } else {
        const match = errorMessage.match(/\b(avatar_iii|avatar_iv|avatar_v)\b/);
        if (match) engineType = match[1];
      }

      const needs1080p = isAvatar6Engine(engineType) || heygenRequires1080p(heygenData);

      if (engineType || needs1080p) {
        const retryPayload = {
          ...basePayload,
          ...(engineType ? { engine: { type: engineType } } : {}),
          ...(needs1080p ? { resolution: "1080p" } : {}),
        };
        console.log(
          `Retrying HeyGen create${engineType ? ` with engine ${engineType}` : ""}${needs1080p ? " at 1080p" : ""}`
        );
        const retry = await callHeygenCreateVideo(retryPayload);
        heygenRes = retry.heygenRes;
        heygenData = retry.heygenData;

        // Non-Avatar-6 engine retries stay at 720p unless this response requires 1080p.
        if (
          !needs1080p &&
          (!heygenRes.ok || heygenData?.error) &&
          heygenRequires1080p(heygenData)
        ) {
          console.log("Retrying HeyGen create at 1080p");
          const resolutionRetry = await callHeygenCreateVideo({
            ...retryPayload,
            resolution: "1080p",
          });
          heygenRes = resolutionRetry.heygenRes;
          heygenData = resolutionRetry.heygenData;
        }
      }
    }

    if (!heygenRes.ok || heygenData.error) {
      console.error("HeyGen error:", JSON.stringify(heygenData));
      await releaseUnstartedCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    const providerJobId = heygenData.data?.video_id;
    if (!providerJobId) {
      console.error("No video_id in HeyGen response:", JSON.stringify(heygenData));
      await releaseUnstartedCharge();
      return jsonResponse({ error: "Video generation failed" }, 502);
    }

    jobCreated = true;
    console.log(`HeyGen job created: ${providerJobId}`);

    // 6. Inserir video no Supabase. Avatar 6 Turbo 1080p is US$ 0.05/s = 5 credits/s.
    const videoRow: any = {
      user_id: userId,
      script: trimmedScript,
      status: "processing",
      provider: "heygen",
      provider_job_id: providerJobId,
      provider_avatar_id: avatarProviderIdToUse,
      provider_voice_id: voiceProviderIdToUse,
      type: "talking_photo",
      duration_seconds: billedSeconds,
      credits_charged: creditsRequired,
      estimated_cost_usd: creditsToUsd(creditsRequired),
      credits_refunded: false,
      quality: "standard",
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
      console.error(
        `HeyGen job ${providerJobId} was created but the video row was not saved.`,
        JSON.stringify(insertedVideos),
      );
      if (typeof videoId === "string" && videoId) {
        chargedAmount = 0;
        await failVideoAndRefundCredits(supabaseFetch, videoId, {
          status: "failed",
          error_message: "Failed to save video",
        });
      } else {
        jobCreated = false;
        await releaseUnstartedCharge();
      }
      return jsonResponse({ error: "Failed to save video" }, 500);
    }

    chargedAmount = 0;

    return jsonResponse({
      video_id: videoId,
      provider_job_id: providerJobId,
      status: "processing",
      quality: "standard",
      credits_charged: creditsRequired,
      credits_remaining: deducted.credits_remaining ?? 0,
      credits_limit: deducted.credits_limit ?? 0,
    });
  } catch (error) {
    console.error("generate-video error:", error);
    await releaseUnstartedCharge();
    return jsonResponse({ error: "Server error" }, 500);
  }
}
