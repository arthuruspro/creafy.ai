import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  insufficientCreditsPayload,
  museVideoDurationError,
  nativeUgcCostUsd,
  nativeUgcCredits,
} from "../../../lib/credits";
import { submitWaveSpeedJob, wavespeedErrorMessage } from "../../../lib/wavespeed";

/*
  Native AI UGC — Muse Video 2 na WaveSpeed, 720p, 4–30s, 8 créditos/s.

  POST /api/native-ugc
  Authorization: Bearer <supabase_jwt>
  Body: {
    prompt?,                    // cena; obrigatório se script estiver vazio
    script?,                    // falas; entram no prompt entre aspas
    duration_seconds,           // inteiro 4..30
    reference_image_paths?,     // 1..20 paths do próprio usuário
    person_image_path?,         // atalho para uma imagem
    image_path?,
    reference_audio_paths?,     // até 5 áudios
    aspect_ratio?               // 9:16 default
  }

  Uma imagem usa meta/muse-video-2/image-to-video. Duas ou mais usam
  meta/muse-video-2/reference-to-video. Falha no submit ou no insert devolve os créditos.

  Env vars: WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const MAX_PROMPT_CHARS = 9900;
const MAX_REFERENCE_IMAGES = 20;
const MAX_REFERENCE_AUDIOS = 5;
const ASPECT_RATIOS = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

function jsonResponse(data: unknown, status: number = 200) {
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
    },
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

function readPathList(value: unknown, max: number, label: string): { paths: string[]; error?: string } {
  if (value === undefined || value === null) return { paths: [] };
  if (!Array.isArray(value)) return { paths: [], error: `${label} must be an array` };
  if (value.length > max) return { paths: [], error: `${label} accepts at most ${max} files` };
  const paths: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) return { paths: [], error: `${label} must contain file paths` };
    paths.push(item.trim());
  }
  return { paths };
}

function nativeUgcPrompt(prompt: string, script: string, imageCount: number): string {
  const tags = Array.from({ length: imageCount }, (_, index) => `@Image${index + 1}`).join(", ");
  const scene = prompt || `Photorealistic UGC video of the person in ${tags || "the image"}, casual smartphone framing, natural lighting.`;
  if (!script) return scene;
  return `${scene} The person looks at the camera and says: "${script.replace(/"/g, "'")}"`;
}

export async function POST(req: NextRequest) {
  let chargedUserId: string | null = null;
  let chargedAmount = 0;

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
      console.error("Missing env vars for native-ugc");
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
    if (!userRes.ok) return jsonResponse({ error: "Invalid token" }, 401);
    const user = await userRes.json();
    const userId = user?.id;
    if (typeof userId !== "string" || !userId || userId.includes("/") || userId.includes("..")) {
      return jsonResponse({ error: "Invalid token" }, 401);
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON" }, 400);
    }

    const promptResult = optionalString(body.prompt);
    const scriptResult = optionalString(body.script);
    if (promptResult.error) return jsonResponse({ error: "prompt must be a string" }, 400);
    if (scriptResult.error) return jsonResponse({ error: "script must be a string" }, 400);
    if (!promptResult.text && !scriptResult.text) {
      return jsonResponse({ error: "prompt or script is required" }, 400);
    }

    const durationError = museVideoDurationError(body.duration_seconds);
    if (durationError) return jsonResponse({ error: durationError }, 400);
    const durationSeconds = body.duration_seconds as number;

    const listedImages = readPathList(body.reference_image_paths, MAX_REFERENCE_IMAGES, "reference_image_paths");
    if (listedImages.error) return jsonResponse({ error: listedImages.error }, 400);
    const imagePaths = [...listedImages.paths];
    for (const key of ["person_image_path", "image_path"] as const) {
      const extra = optionalString(body[key]);
      if (extra.error) return jsonResponse({ error: `${key} must be a string` }, 400);
      if (extra.text && !imagePaths.includes(extra.text)) imagePaths.push(extra.text);
    }
    if (imagePaths.length === 0) {
      return jsonResponse({ error: "reference_image_paths or person_image_path is required" }, 400);
    }
    if (imagePaths.length > MAX_REFERENCE_IMAGES) {
      return jsonResponse({ error: `reference_image_paths accepts at most ${MAX_REFERENCE_IMAGES} files` }, 400);
    }
    if (imagePaths.some((path) => !isOwnedPath(userId, path))) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    const listedAudios = readPathList(body.reference_audio_paths, MAX_REFERENCE_AUDIOS, "reference_audio_paths");
    if (listedAudios.error) return jsonResponse({ error: listedAudios.error }, 400);
    if (listedAudios.paths.some((path) => !isOwnedPath(userId, path))) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    let aspectRatio = "9:16";
    if (body.aspect_ratio !== undefined && body.aspect_ratio !== null && body.aspect_ratio !== "") {
      if (typeof body.aspect_ratio !== "string" || !ASPECT_RATIOS.has(body.aspect_ratio)) {
        return jsonResponse({ error: "aspect_ratio must be 16:9, 9:16, 1:1, 4:3, 3:4, or 21:9" }, 400);
      }
      aspectRatio = body.aspect_ratio;
    }

    const prompt = nativeUgcPrompt(promptResult.text, scriptResult.text, imagePaths.length);
    if (prompt.length > MAX_PROMPT_CHARS) {
      return jsonResponse({ error: `prompt must be ${MAX_PROMPT_CHARS} characters or fewer` }, 400);
    }

    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_status`,
    );
    const profiles = await profileRes.json();
    if (!profiles || profiles.length === 0) return jsonResponse({ error: "Profile not found" }, 404);
    const subscriptionStatus = profiles[0].subscription_status;
    if (
      subscriptionStatus === "canceled" ||
      subscriptionStatus === "past_due" ||
      subscriptionStatus === "unpaid"
    ) {
      return jsonResponse({ error: "Subscription inactive" }, 403);
    }

    const imageUrls: string[] = [];
    for (const path of imagePaths) {
      const signed = await createSignedReadUrl(path);
      if (!signed || !isHttpsUrl(signed)) return jsonResponse({ error: "Could not read uploaded files" }, 500);
      imageUrls.push(signed);
    }
    const audioUrls: string[] = [];
    for (const path of listedAudios.paths) {
      const signed = await createSignedReadUrl(path);
      if (!signed || !isHttpsUrl(signed)) return jsonResponse({ error: "Could not read uploaded files" }, 500);
      audioUrls.push(signed);
    }

    const creditsRequired = nativeUgcCredits(durationSeconds);
    const estimatedCostUsd = nativeUgcCostUsd(durationSeconds);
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

    const useImageToVideo = imageUrls.length === 1 && audioUrls.length === 0;
    const submitted = useImageToVideo
      ? await submitWaveSpeedJob(WAVESPEED_API_KEY, "meta/muse-video-2/image-to-video", {
          image: imageUrls[0],
          prompt,
          duration: durationSeconds,
          aspect_ratio: aspectRatio,
        })
      : await submitWaveSpeedJob(WAVESPEED_API_KEY, "meta/muse-video-2/reference-to-video", {
          prompt,
          reference_images: imageUrls,
          duration: durationSeconds,
          aspect_ratio: aspectRatio,
          ...(audioUrls.length > 0 ? { reference_audios: audioUrls } : {}),
        });

    if (!submitted.ok) {
      console.error("WaveSpeed native UGC failed:", wavespeedErrorMessage(submitted.body, submitted.status));
      await releaseCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        script: scriptResult.text || promptResult.text,
        type: "native_ugc",
        provider: "wavespeed",
        pipeline_stage: "native_ugc",
        status: "processing",
        provider_job_id: submitted.jobId,
        face_image_path: imagePaths[0],
        duration_seconds: durationSeconds,
        credits_charged: creditsRequired,
        credits_refunded: false,
        estimated_cost_usd: estimatedCostUsd,
        quality: "ultra",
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
        await releaseCharge();
      }
      return jsonResponse({ error: "Failed to save video" }, 500);
    }

    chargedAmount = 0;
    return jsonResponse({
      video_id: videoId,
      status: "processing",
      pipeline_stage: "native_ugc",
      quality: "ultra",
      credits_charged: creditsRequired,
      credits_remaining: deducted.credits_remaining ?? 0,
      credits_limit: deducted.credits_limit ?? 0,
    });
  } catch (error) {
    console.error("native-ugc error:", error);
    await releaseCharge();
    return jsonResponse({ error: "Server error" }, 500);
  }
}
