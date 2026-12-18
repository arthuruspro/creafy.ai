import { NextRequest, NextResponse } from "next/server";
import { deductCredits, failVideoAndRefundCredits, refundCredits } from "../../../lib/credit-ledger";
import {
  insufficientCreditsPayload,
  videoTranslateCostUsd,
  videoTranslateCredits,
  videoTranslateDurationError,
} from "../../../lib/credits";
import {
  listVideoTranslateLanguages,
  videoTranslateLanguageError,
} from "../../../lib/video-translate-languages";

/*
  Video Translator — HeyGen Video Translate API v3, mode precision.

  POST /api/video-translate
  Authorization: Bearer <supabase_jwt>
  Body: { video_path, duration_seconds, target_language, speaker_num? }

  duration_seconds is 1..120. Credits are Math.max(1, ceil(duration × 2.5)).
  estimated_cost_usd is the real API price, duration × US$ 0.025.
  HeyGen accepts a public video URL up to 32 MB (32 * 1024 * 1024 bytes).
  upload-url still allows 100 MB for Face Swap and Body Swap; this route
  reads the stored object size and rejects anything larger before charging.
  Re-uploading through POST /v3/assets is not used: a serverless download of
  a 50 MB file is slower and fails more often than refusing the extra 18 MB.

  target_language is a name from GET /api/video-translate-languages
  (HeyGen available_on_current_plan), for example "Portuguese (Brazil)".

  A failed HeyGen submit or video insert refunds the charge. public.videos.type
  has no CHECK constraint, so 'video_translate' needs no migration.

  Env vars: HEYGEN_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = (process.env.HEYGEN_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

const BUCKET = "creafy-uploads";
const SIGNED_READ_TTL_SECONDS = 3600;
const HEYGEN_TRANSLATE_URL = "https://api.heygen.com/v3/video-translations";
// HeyGen documents 32 MB for video URL input. Match the byte size used by upload-url.
export const MAX_VIDEO_TRANSLATE_BYTES = 32 * 1024 * 1024;
const MAX_SPEAKER_NUM = 20;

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

function readByteSize(body: any): number | null {
  const candidates = [body?.size, body?.metadata?.size, body?.metadata?.contentLength];
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  }
  return null;
}

async function readStoredVideoBytes(path: string): Promise<{ ok: true; bytes: number } | { ok: false; status: number; error: string }> {
  const infoRes = await fetch(
    `${SUPABASE_URL}/storage/v1/object/info/${BUCKET}/${encodedObjectPath(path)}`,
    {
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
    },
  );
  if (infoRes.status === 400 || infoRes.status === 404) {
    return { ok: false, status: 400, error: "Video file not found" };
  }
  const info = await infoRes.json().catch(() => null);
  if (!infoRes.ok) {
    console.error("Object info failed:", infoRes.status);
    return { ok: false, status: 500, error: "Could not read uploaded files" };
  }
  const bytes = readByteSize(info);
  if (bytes === null) {
    console.error("Object info missing size");
    return { ok: false, status: 500, error: "Could not read uploaded files" };
  }
  if (bytes <= 0) return { ok: false, status: 400, error: "Video file is empty" };
  if (bytes > MAX_VIDEO_TRANSLATE_BYTES) {
    return { ok: false, status: 400, error: "Video must be 32 MB or smaller" };
  }
  return { ok: true, bytes };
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

function readSpeakerNum(value: unknown): { speakerNum?: number; error?: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_SPEAKER_NUM) {
    return { error: "speaker_num must be an integer from 1 to 20" };
  }
  return { speakerNum: value };
}

function readTranslationId(body: any): string {
  const ids = body?.data?.video_translation_ids;
  if (!Array.isArray(ids)) return "";
  const id = ids.find((item) => typeof item === "string" && item.trim());
  return typeof id === "string" ? id.trim() : "";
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
    if (!HEYGEN_API_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
      console.error("Missing env vars for video-translate");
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

    const videoPath = body?.video_path;
    const durationSeconds = body?.duration_seconds;
    const languageError = videoTranslateLanguageError(body?.target_language);
    const speaker = readSpeakerNum(body?.speaker_num);

    if (typeof videoPath !== "string" || !videoPath) {
      return jsonResponse({ error: "video_path is required" }, 400);
    }
    if (!isOwnedPath(userId, videoPath)) {
      return jsonResponse({ error: "Invalid file path" }, 403);
    }

    const durationError = videoTranslateDurationError(durationSeconds);
    if (durationError) return jsonResponse({ error: durationError }, 400);
    if (languageError) return jsonResponse({ error: languageError }, 400);
    if (speaker.error) return jsonResponse({ error: speaker.error }, 400);
    const targetLanguage = (body.target_language as string).trim();

    const profileRes = await supabaseFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=subscription_status`,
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

    const stored = await readStoredVideoBytes(videoPath);
    if (!stored.ok) return jsonResponse({ error: stored.error }, stored.status);

    const signedVideoUrl = await createSignedReadUrl(videoPath);
    if (!signedVideoUrl || !isHttpsUrl(signedVideoUrl)) {
      console.error("Signed read URL is not a valid https URL");
      return jsonResponse({ error: "Could not read uploaded files" }, 500);
    }

    const languages = await listVideoTranslateLanguages(HEYGEN_API_KEY);
    if (!languages.ok) return jsonResponse({ error: "Failed to fetch languages" }, 502);
    if (!languages.languages.includes(targetLanguage)) {
      return jsonResponse({ error: "target_language is not available" }, 400);
    }

    const creditsRequired = videoTranslateCredits(durationSeconds);
    const estimatedCostUsd = videoTranslateCostUsd(durationSeconds);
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

    const heygenBody: Record<string, unknown> = {
      video: { type: "url", url: signedVideoUrl },
      output_languages: [targetLanguage],
      mode: "precision",
      title: "Creafy Video Translator",
    };
    if (speaker.speakerNum !== undefined) heygenBody.speaker_num = speaker.speakerNum;

    const heygenRes = await fetch(HEYGEN_TRANSLATE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": HEYGEN_API_KEY,
        "Idempotency-Key": crypto.randomUUID(),
      },
      cache: "no-store",
      body: JSON.stringify(heygenBody),
    });
    const heygenData = await heygenRes.json().catch(() => null);
    const providerJobId = readTranslationId(heygenData);

    if (!heygenRes.ok || !providerJobId) {
      const heygenError =
        heygenData?.error?.message || heygenData?.error || heygenData?.message || heygenRes.status;
      console.error("HeyGen video translate failed:", heygenError);
      await releaseCharge();
      return jsonResponse({ error: "Video generation failed. Please try again." }, 502);
    }

    const warnings = heygenData?.data?.warnings;
    if (Array.isArray(warnings) && warnings.length > 0) {
      console.log(
        "HeyGen video translate warnings:",
        warnings.map((item: unknown) => String(item)).join("; ").slice(0, 500),
      );
    }
    console.log(`HeyGen video translate created: ${providerJobId}`);

    // script is NOT NULL. duration_seconds is an integer column.
    const insertRes = await supabaseFetch("/rest/v1/videos", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: userId,
        script: "",
        type: "video_translate",
        provider: "heygen",
        pipeline_stage: "video_translate",
        status: "processing",
        provider_job_id: providerJobId,
        source_video_path: videoPath,
        duration_seconds: Math.ceil(durationSeconds),
        credits_charged: creditsRequired,
        credits_refunded: false,
        estimated_cost_usd: estimatedCostUsd,
      }),
    });

    const insertedVideos = await insertRes.json().catch(() => null);
    const videoId = insertedVideos?.[0]?.id;

    if (!insertRes.ok || !videoId) {
      console.error(
        `HeyGen job ${providerJobId} was created but the video row was not saved.`,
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
    console.error("video-translate error:", error);
    await releaseCharge();
    return jsonResponse({ error: "Server error" }, 500);
  }
}
