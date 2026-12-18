import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  bodySwapCredits,
  bodySwapDurationError,
  bodySwapWithVoiceCostUsd,
  bodySwapWithVoiceCredits,
  creditsToUsd,
  insufficientCreditsPayload,
} from "../../../lib/credits";
import { bodySwapProviderPrompt } from "../../../lib/body-swap-prompt";
import { isVoiceChangerVoiceId } from "../../../lib/voice-changer-voices";

/*
  Body Swap — troca o personagem de um vídeo via WaveSpeedAI
  pruna-ai/p-video-2-pro/replace (1080p, US$ 0.12/s).
  Voice Changer + LatentSync são opcionais. Sem eles, o fluxo não muda.

  POST /api/body-swap
  Authorization: Bearer <supabase_jwt>
  Body: {
    source_video_path,
    character_image_path,   // face_image_path também é aceito
    duration_seconds,       // 1..120
    prompt?,                // omitido quando vazio
    voice_swap_enabled?,    // true liga voice changer + lip sync
    target_voice_id?        // nome da voz, um dos 41 presets
  }

  Fluxo (igual ao face-swap):
  1. Valida auth
  2. Garante que os paths ficam na pasta do próprio usuário
  3. Aceita 1s..120s, com ou sem voz. O upload (upload-url) limita o vídeo a 100 MB.
  4. Com voz, target_voice_id tem que ser um dos 41 presets.
  5. Checa assinatura e debita antes da WaveSpeed.
     Sem voz: 12 créditos/s. Com voz: 12 créditos/s + ceil(segundos × 0,4) + max(3, segundos).
  6. Gera URLs de leitura de 1h e chama o replace uma vez.
     Sem prompt do cliente, manda a instrução padrão de identidade (rosto e cabelo
     da foto; movimento, câmera e fundo do vídeo). Um prompt enviado substitui essa instrução.
  7. Se a WaveSpeed ou o insert falhar, devolve os créditos. Senão grava videos.credits_charged.
     Com voz, pipeline_stage começa em body_swapping. video-status segue com o voice changer e o LatentSync.

  public.videos.type é text sem CHECK constraint; 'body_swap' cabe sem migration.

  Env vars: WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const WAVESPEED_BODY_SWAP_URL = "https://api.wavespeed.ai/api/v3/pruna-ai/p-video-2-pro/replace";
const MAX_PROMPT_CHARS = 2000;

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

function readCharacterImagePath(body: any): unknown {
  if (typeof body?.character_image_path === "string" && body.character_image_path) {
    return body.character_image_path;
  }
  return body?.face_image_path;
}

function readPrompt(body: any): { prompt?: string; error?: string } {
  const value = body?.prompt;
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string") return { error: "prompt must be a string" };
  const prompt = value.trim();
  if (!prompt) return {};
  if (prompt.length > MAX_PROMPT_CHARS) return { error: "prompt is too long" };
  return { prompt };
}

export async function POST(req: NextRequest) {
  let chargedUserId: string | null = null;
  let chargedAmount = 0;

  // Refund only while this request still owns the charge. After the video row is
  // saved, video-status claims credits_refunded before any later refund.
  const releaseCharge = async () => {
    if (!chargedUserId || chargedAmount <= 0) return;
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
      console.error("Missing env vars for body-swap");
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
    const characterImagePath = readCharacterImagePath(body);
    const durationSeconds = body?.duration_seconds;
    const promptResult = readPrompt(body);

    if (
      typeof sourceVideoPath !== "string" ||
      !sourceVideoPath ||
      typeof characterImagePath !== "string" ||
      !characterImagePath
    ) {
      return jsonResponse(
        { error: "source_video_path and character_image_path are required" },
        400,
      );
    }
    if (promptResult.error) {
      return jsonResponse({ error: promptResult.error }, 400);
    }

    if (!isOwnedPath(userId, sourceVideoPath) || !isOwnedPath(userId, characterImagePath)) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    const voiceSwapFlag = body?.voice_swap_enabled;
    if (voiceSwapFlag !== undefined && voiceSwapFlag !== null && typeof voiceSwapFlag !== "boolean") {
      return jsonResponse({ error: "voice_swap_enabled must be a boolean" }, 400);
    }
    const voiceSwapEnabled = voiceSwapFlag === true;

    const durationError = bodySwapDurationError(durationSeconds);
    if (durationError) {
      return jsonResponse({ error: durationError }, 400);
    }

    let targetVoiceId = "";
    if (voiceSwapEnabled) {
      targetVoiceId = typeof body?.target_voice_id === "string" ? body.target_voice_id.trim() : "";
      if (!isVoiceChangerVoiceId(targetVoiceId)) {
        return jsonResponse({ error: "target_voice_id is not a supported voice" }, 400);
      }
    }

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

    const signedVideoUrl = await createSignedReadUrl(sourceVideoPath);
    const signedImageUrl = await createSignedReadUrl(characterImagePath);
    if (!signedVideoUrl || !signedImageUrl) {
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }
    if (!isHttpsUrl(signedVideoUrl) || !isHttpsUrl(signedImageUrl)) {
      console.error("Signed read URL is not a valid https URL");
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }

    const creditsRequired = voiceSwapEnabled
      ? bodySwapWithVoiceCredits(durationSeconds)
      : bodySwapCredits(durationSeconds);
    const estimatedCostUsd = voiceSwapEnabled
      ? bodySwapWithVoiceCostUsd(durationSeconds)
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

    const wavespeedBody: Record<string, unknown> = {
      video: signedVideoUrl,
      images: [signedImageUrl],
      resolution: "1080p",
      save_audio: true,
      ignore_audio: false,
      prompt: bodySwapProviderPrompt(promptResult.prompt),
    };

    const wavespeedRes = await fetch(WAVESPEED_BODY_SWAP_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WAVESPEED_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(wavespeedBody),
    });
    const wavespeedData = await wavespeedRes.json().catch(() => null);
    const providerJobId = readPredictionId(wavespeedData);

    if (!wavespeedRes.ok || !providerJobId) {
      const wavespeedError =
        wavespeedData?.message || wavespeedData?.error || wavespeedData?.data?.error || wavespeedRes.status;
      console.error("WaveSpeed body swap failed:", wavespeedError);
      await releaseCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    console.log(`WaveSpeed body swap created: ${providerJobId}`);

    // script é NOT NULL; body swap não tem roteiro.
    // type não tem CHECK: 'body_swap' é só texto, como 'face_swap'.
    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        script: "",
        type: "body_swap",
        provider: "wavespeed",
        pipeline_stage: voiceSwapEnabled ? "body_swapping" : "body_swap",
        status: "processing",
        provider_job_id: providerJobId,
        source_video_path: sourceVideoPath,
        face_image_path: characterImagePath,
        duration_seconds: Math.ceil(durationSeconds),
        ...(voiceSwapEnabled ? { voice_swap_enabled: true, target_voice_id: targetVoiceId } : {}),
        credits_charged: creditsRequired,
        credits_refunded: false,
        estimated_cost_usd: estimatedCostUsd,
      }),
    });

    const insertedVideos = await insertRes.json().catch(() => null);
    const videoId = insertedVideos?.[0]?.id;

    if (!insertRes.ok || !videoId) {
      console.error(
        `WaveSpeed job ${providerJobId} was created but the video row was not saved.`,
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
        await releaseCharge();
      }
      return jsonResponse({ error: "Failed to save video" }, 500);
    }

    chargedAmount = 0;

    return jsonResponse({
      video_id: videoId,
      status: "processing",
      credits_charged: creditsRequired,
      credits_remaining: deducted.credits_remaining ?? 0,
      credits_limit: deducted.credits_limit ?? 0,
    });
  } catch (error) {
    console.error("body-swap error:", error);
    await releaseCharge();
    return jsonResponse({ error: "Server error" }, 500);
  }
}
