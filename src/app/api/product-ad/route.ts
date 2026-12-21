import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  MAX_TALKING_PHOTO_CHARS,
  insufficientCreditsPayload,
  productAdBilledSeconds,
  productAdCostUsd,
  productAdCreditsFromScript,
  productAdDurationError,
  productAdSecondsFromScript,
} from "../../../lib/credits";
import { parseGenerationQuality } from "../../../lib/generation-quality";
import { submitWaveSpeedJob, wavespeedErrorMessage } from "../../../lib/wavespeed";

/*
  Product Ad — imagem composta na WaveSpeed, vídeo falado na HeyGen ou Muse Video 2.

  POST /api/product-ad
  Authorization: Bearer <supabase_jwt>
  Body: {
    person_image_path?,   // path privado em creafy-uploads, do próprio usuário
    avatar_image_url?,    // https de avatar Creafy/HeyGen, no lugar do path
    product_image_path,   // path privado em creafy-uploads
    script,               // 1..5000 (Ultra: até ~450, 30s)
    voice_id,             // HeyGen voice_id no Standard; ignorado no Ultra
    scene_preset?,        // holding (default) | desk | selfie | custom
    custom_prompt?,       // até 500, acrescentado ao prompt da cena
    quality?,             // standard (default) | ultra. `tier` também é aceito
    tier?
  }

  Débito antes da WaveSpeed: 4 créditos da imagem (US$ 0.0396) + 5 por segundo
  estimado no Standard, ou 8 por segundo no Ultra (mínimo 4s, máximo 30s).
  Falha no submit ou no insert devolve os créditos. O vídeo fica em
  pipeline_stage generating_composite até o video-status mandar a imagem
  pra HeyGen (Standard) ou Muse Video 2 (Ultra).

  Env vars: WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const WAVESPEED_PRODUCT_AD_SLUG = "google/nano-banana-3/edit";
const MAX_CUSTOM_PROMPT_CHARS = 500;
const SCENE_PRESETS = new Set(["holding", "desk", "selfie", "custom"]);
const AVATAR_IMAGE_HOSTS = ["heygen.ai", "heygen.com", "creafy.ai"];

const PRESERVE_SUBJECT =
  "Photorealistic UGC photo, vertical 9:16. The first image is the person and the second image is the product. Preserve the exact person's face, identity, skin, and features. Preserve the exact product label, logo, packaging, shape, and colors. Do not invent text, warp the label, or replace the product.";

const SCENE_PROMPTS: Record<string, string> = {
  holding: "The person is naturally holding the product toward the camera, casual smartphone UGC, realistic lighting.",
  desk: "The product sits on a desk in front of the person, who presents it to the camera, casual smartphone UGC, realistic lighting.",
  selfie: "The person takes a casual selfie while showing the product close to the camera, authentic smartphone UGC, realistic lighting.",
  custom: "Place the person and the product in the scene described next, casual smartphone UGC, realistic lighting.",
};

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

function isAvatarImageUrl(value: string): boolean {
  if (!value || value.length > 4096 || /\s/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (!url.pathname || url.pathname === "/") return false;
  const host = url.hostname.toLowerCase();
  return AVATAR_IMAGE_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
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

function optionalString(value: unknown): { text: string; error?: string } {
  if (value === undefined || value === null) return { text: "" };
  if (typeof value !== "string") return { text: "", error: "must be a string" };
  return { text: value.trim() };
}

function productAdPrompt(preset: string, customPrompt: string): string {
  const scene = SCENE_PROMPTS[preset] || SCENE_PROMPTS.holding;
  const base = `${PRESERVE_SUBJECT} ${scene}`;
  return customPrompt ? `${base} ${customPrompt}` : base;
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
      console.error("Missing env vars for product-ad");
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

    const personResult = optionalString(body?.person_image_path);
    const avatarResult = optionalString(body?.avatar_image_url);
    const productResult = optionalString(body?.product_image_path);
    if (personResult.error) return jsonResponse({ error: "person_image_path must be a string" }, 400);
    if (avatarResult.error) return jsonResponse({ error: "avatar_image_url must be a string" }, 400);
    if (productResult.error || !productResult.text) {
      return jsonResponse({ error: "product_image_path is required" }, 400);
    }

    const personImagePath = personResult.text;
    const avatarImageUrl = avatarResult.text;
    const productImagePath = productResult.text;
    if (personImagePath && avatarImageUrl) {
      return jsonResponse({ error: "Provide person_image_path or avatar_image_url, not both" }, 400);
    }
    if (!personImagePath && !avatarImageUrl) {
      return jsonResponse({ error: "person_image_path or avatar_image_url is required" }, 400);
    }
    if (personImagePath && !isOwnedPath(userId, personImagePath)) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }
    if (avatarImageUrl && !isAvatarImageUrl(avatarImageUrl)) {
      return jsonResponse({ error: "avatar_image_url must be an https HeyGen or Creafy avatar image" }, 400);
    }
    if (!isOwnedPath(userId, productImagePath)) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    const scriptResult = optionalString(body?.script);
    if (scriptResult.error || !scriptResult.text) {
      return jsonResponse({ error: "Script is required" }, 400);
    }
    const trimmedScript = scriptResult.text;
    if (trimmedScript.length > MAX_TALKING_PHOTO_CHARS) {
      return jsonResponse({ error: `Script exceeds ${MAX_TALKING_PHOTO_CHARS} characters` }, 400);
    }

    const parsedQuality = parseGenerationQuality(body?.quality, body?.tier);
    if (parsedQuality.error) return jsonResponse({ error: parsedQuality.error }, 400);
    const quality = parsedQuality.quality;
    const ultraDurationError = productAdDurationError(trimmedScript, quality);
    if (ultraDurationError) return jsonResponse({ error: ultraDurationError }, 400);

    const voiceResult = optionalString(body?.voice_id);
    if (quality === "standard" && (voiceResult.error || !voiceResult.text || voiceResult.text.length > 128 || /\s/.test(voiceResult.text))) {
      return jsonResponse({ error: "voice_id is required" }, 400);
    }
    if (voiceResult.error) return jsonResponse({ error: "voice_id must be a string" }, 400);
    const voiceId = voiceResult.text;

    const sceneRaw = body?.scene_preset;
    let scenePreset = "holding";
    if (sceneRaw !== undefined && sceneRaw !== null && sceneRaw !== "") {
      if (typeof sceneRaw !== "string" || !SCENE_PRESETS.has(sceneRaw)) {
        return jsonResponse({ error: "scene_preset must be holding, desk, selfie, or custom" }, 400);
      }
      scenePreset = sceneRaw;
    }

    const customResult = optionalString(body?.custom_prompt);
    if (customResult.error) return jsonResponse({ error: "custom_prompt must be a string" }, 400);
    if (customResult.text.length > MAX_CUSTOM_PROMPT_CHARS) {
      return jsonResponse({ error: "custom_prompt must be 500 characters or fewer" }, 400);
    }

    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_status`
    );
    const profiles = await profileRes.json();
    if (!profiles || profiles.length === 0) {
      return jsonResponse({ error: "Profile not found" }, 404);
    }
    const subscriptionStatus = profiles[0].subscription_status;
    if (
      subscriptionStatus === "canceled" ||
      subscriptionStatus === "past_due" ||
      subscriptionStatus === "unpaid"
    ) {
      return jsonResponse({ error: "Subscription inactive" }, 403);
    }

    const personUrl = personImagePath
      ? await createSignedReadUrl(personImagePath)
      : avatarImageUrl;
    const productUrl = await createSignedReadUrl(productImagePath);
    if (!personUrl || !productUrl || !isHttpsUrl(personUrl) || !isHttpsUrl(productUrl)) {
      console.error("Product ad image URL is not a valid https URL");
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }

    const estSeconds = productAdBilledSeconds(productAdSecondsFromScript(trimmedScript), quality);
    const creditsRequired = productAdCreditsFromScript(trimmedScript, quality);
    const estimatedCostUsd = productAdCostUsd(estSeconds, quality);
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

    const submitted = await submitWaveSpeedJob(WAVESPEED_API_KEY, WAVESPEED_PRODUCT_AD_SLUG, {
      images: [personUrl, productUrl],
      prompt: productAdPrompt(scenePreset, customResult.text),
      aspect_ratio: "9:16",
      resolution: "1k",
    });
    const providerJobId = submitted.jobId;

    if (!submitted.ok || !providerJobId) {
      console.error("WaveSpeed product ad failed:", wavespeedErrorMessage(submitted.body, submitted.status));
      await releaseCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    console.log(`WaveSpeed product ad created: ${providerJobId}`);

    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        type: "product_ad",
        provider: "wavespeed",
        pipeline_stage: "generating_composite",
        status: "processing",
        provider_job_id: providerJobId,
        script: trimmedScript,
        provider_voice_id: voiceId,
        face_image_path: personImagePath || null,
        duration_seconds: estSeconds,
        credits_charged: creditsRequired,
        estimated_cost_usd: estimatedCostUsd,
        credits_refunded: false,
        quality,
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
      pipeline_stage: "generating_composite",
      quality,
      credits_charged: creditsRequired,
      credits_remaining: deducted.credits_remaining ?? 0,
      credits_limit: deducted.credits_limit ?? 0,
    });
  } catch (error) {
    console.error("product-ad error:", error);
    await releaseCharge();
    return jsonResponse({ error: "Server error" }, 500);
  }
}
