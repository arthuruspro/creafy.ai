import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  creditsToUsd,
  faceSwapCredits,
  faceSwapDurationError,
  faceSwapWithVoiceCostUsd,
  faceSwapWithVoiceCredits,
  faceSwapWithVoiceDurationError,
  insufficientCreditsPayload,
} from "../../../lib/credits";
import { isVoiceChangerVoiceId } from "../../../lib/voice-changer-voices";

/*
  Face Swap — troca o rosto de um vídeo via WaveSpeedAI.
  Voice Changer + LatentSync são opcionais. Sem eles, o fluxo não muda.

  POST /api/face-swap
  Authorization: Bearer <supabase_jwt>
  Body: {
    source_video_path,
    face_image_path,
    duration_seconds,
    voice_swap_enabled?,   // true liga voice changer + lip sync
    target_voice_id?       // nome da voz, um dos 41 presets
  }

  Fluxo:
  1. Valida auth
  2. Garante que os dois paths ficam na pasta do próprio usuário
  3. Sem voice: 3s..600s, 1 crédito/s. Com voice: 3s..300s, target_voice_id válido,
     créditos = face + ceil(segundos × 0,4) + max(3, segundos).
  4. Checa assinatura e debita os créditos antes da WaveSpeed
  5. Gera URLs de leitura de 1h e chama WaveSpeed video-face-swap uma vez
  6. Se a WaveSpeed não criar o job, devolve os créditos. Com voice, o insert também devolve.
     Senão grava videos.credits_charged. Com voice, pipeline_stage começa em face_swapping.

  Env vars: WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const WAVESPEED_FACE_SWAP_URL = "https://api.wavespeed.ai/api/v3/wavespeed-ai/video-face-swap";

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

function encodedObjectPath(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

// Paths have to stay inside `${userId}/`. Reject traversal (`..`, empty segments).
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
    }
  );
  const signData = await signRes.json().catch(() => null);
  const relative = signData?.signedURL || signData?.signedUrl;
  if (!signRes.ok || typeof relative !== "string" || !relative) {
    console.error("Signed read URL failed:", signRes.status);
    return null;
  }
  return resolveStorageUrl(relative);
}

function readPredictionId(body: any): string {
  const id = body?.data?.id ?? body?.id;
  return typeof id === "string" ? id.trim() : "";
}

export async function POST(req: NextRequest) {
  let chargedUserId: string | null = null;
  let chargedAmount = 0;
  let jobCreated = false;
  let voiceSwapEnabled = false;
  let targetVoiceId = "";

  // No video row exists until WaveSpeed returns a job id. Refund the profile charge
  // directly; video-status claims credits_refunded before any later refund.
  // Voice swap also refunds when the insert fails after the job exists, because the
  // row that would track that refund was not saved.
  const releaseCharge = async (evenIfJobCreated = false) => {
    if (!chargedUserId || chargedAmount <= 0) return;
    if (jobCreated && !evenIfJobCreated) return;
    const userId = chargedUserId;
    const amount = chargedAmount;
    chargedAmount = 0;
    const refunded = await refundCredits(supabaseFetch, userId, amount);
    if (refunded !== "applied") {
      console.error(`CREDIT_REFUND_FAILED user=${userId} amount=${amount} result=${refunded}`);
    }
  };

  try {
    if (!WAVESPEED_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for face-swap");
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
    const userId = user?.id;
    if (typeof userId !== "string" || !userId || userId.includes("/") || userId.includes("..")) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }

    const sourceVideoPath = body?.source_video_path;
    const faceImagePath = body?.face_image_path;
    const durationSeconds = body?.duration_seconds;

    if (
      typeof sourceVideoPath !== "string" ||
      !sourceVideoPath ||
      typeof faceImagePath !== "string" ||
      !faceImagePath
    ) {
      return jsonResponse({ error: "source_video_path and face_image_path are required" }, 400);
    }

    // 2. Os arquivos têm que ser do próprio usuário.
    if (!isOwnedPath(userId, sourceVideoPath) || !isOwnedPath(userId, faceImagePath)) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    // 3. Sem voice: 3s..600s. Com voice: 3s..300s e uma das 41 vozes.
    const voiceSwapFlag = body?.voice_swap_enabled;
    if (voiceSwapFlag !== undefined && voiceSwapFlag !== null && typeof voiceSwapFlag !== "boolean") {
      return jsonResponse({ error: "voice_swap_enabled must be a boolean" }, 400);
    }
    voiceSwapEnabled = voiceSwapFlag === true;

    if (voiceSwapEnabled) {
      const durationError = faceSwapWithVoiceDurationError(durationSeconds);
      if (durationError) return jsonResponse({ error: durationError }, 400);
      targetVoiceId = typeof body?.target_voice_id === "string" ? body.target_voice_id.trim() : "";
      if (!isVoiceChangerVoiceId(targetVoiceId)) {
        return jsonResponse({ error: "target_voice_id is not a supported voice" }, 400);
      }
    } else {
      const durationError = faceSwapDurationError(durationSeconds);
      if (durationError) return jsonResponse({ error: durationError }, 400);
    }

    // 4. Checar assinatura. O débito acontece depois, na RPC atômica.
    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_status`
    );
    const profiles = await profileRes.json();
    if (!profiles || profiles.length === 0) {
      return jsonResponse({ error: "Profile not found" }, 404);
    }
    const profile = profiles[0];

    // Block lapsed subscriptions before WaveSpeed or the credit deduction.
    // active, trialing, and null/undefined stay allowed for older profiles.
    const subscriptionStatus = profile.subscription_status;
    if (
      subscriptionStatus === "canceled" ||
      subscriptionStatus === "past_due" ||
      subscriptionStatus === "unpaid"
    ) {
      return jsonResponse({ error: "Subscription inactive" }, 403);
    }

    // 5. URLs de leitura (1h). Não repetir o POST da WaveSpeed: um retry cobra de novo.
    const signedVideoUrl = await createSignedReadUrl(sourceVideoPath);
    const signedFaceUrl = await createSignedReadUrl(faceImagePath);
    if (!signedVideoUrl || !signedFaceUrl) {
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }
    if (!isHttpsUrl(signedVideoUrl) || !isHttpsUrl(signedFaceUrl)) {
      console.error("Signed read URL is not a valid https URL");
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }

    const creditsRequired = voiceSwapEnabled
      ? faceSwapWithVoiceCredits(durationSeconds)
      : faceSwapCredits(durationSeconds);
    const estimatedCostUsd = voiceSwapEnabled
      ? faceSwapWithVoiceCostUsd(durationSeconds)
      : creditsToUsd(creditsRequired);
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

    const wavespeedRes = await fetch(WAVESPEED_FACE_SWAP_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WAVESPEED_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        video: signedVideoUrl,
        face_image: signedFaceUrl,
      }),
    });
    const wavespeedData = await wavespeedRes.json().catch(() => null);
    const providerJobId = readPredictionId(wavespeedData);

    if (!wavespeedRes.ok || !providerJobId) {
      const wavespeedError =
        wavespeedData?.message || wavespeedData?.error || wavespeedData?.data?.error || wavespeedRes.status;
      console.error("WaveSpeed face swap failed:", wavespeedError);
      await releaseCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    jobCreated = true;
    console.log(`WaveSpeed face swap created: ${providerJobId}`);

    // 6. Inserir video. script é NOT NULL; face swap não tem roteiro.
    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        script: "",
        type: "face_swap",
        provider: "wavespeed",
        pipeline_stage: voiceSwapEnabled ? "face_swapping" : "face_swap",
        status: "processing",
        provider_job_id: providerJobId,
        source_video_path: sourceVideoPath,
        face_image_path: faceImagePath,
        duration_seconds: Math.ceil(durationSeconds),
        ...(voiceSwapEnabled ? { voice_swap_enabled: true, target_voice_id: targetVoiceId } : {}),
        credits_charged: creditsRequired,
        estimated_cost_usd: estimatedCostUsd,
      }),
    });

    const insertedVideos = await insertRes.json();
    const videoId = insertedVideos?.[0]?.id;

    if (!insertRes.ok || !videoId) {
      if (voiceSwapEnabled) {
        console.error(
          `WaveSpeed job ${providerJobId} was created but the video row was not saved. Refunding credits.`,
          insertRes.status,
        );
        if (typeof videoId === "string" && videoId) {
          chargedAmount = 0;
          await failVideoAndRefundCredits(supabaseFetch, videoId, {
            status: "failed",
            pipeline_stage: "failed",
            error_message: "Failed to save video",
          });
        } else {
          await releaseCharge(true);
        }
      } else {
        console.error(
          `WaveSpeed job ${providerJobId} was created but the video row was not saved. Credits remain charged.`,
          insertRes.status,
        );
      }
      return jsonResponse({ error: "Failed to save video" }, 500);
    }

    return jsonResponse({
      video_id: videoId,
      status: "processing",
      credits_charged: creditsRequired,
      credits_remaining: deducted.credits_remaining ?? 0,
      credits_limit: deducted.credits_limit ?? 0,
    });
  } catch (error) {
    console.error("face-swap error:", error);
    await releaseCharge(voiceSwapEnabled);
    return jsonResponse({ error: "Server error" }, 500);
  }
}
