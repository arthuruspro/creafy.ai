import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { failVideoAndRefundCredits } from "../../../lib/credit-ledger";
import { TALKING_PHOTO_USD_PER_SECOND } from "../../../lib/credits";
import { downloadToFile, extractAudioMp3, muxVideoWithAudio } from "../../../lib/ffmpeg-media";
import { advanceVoiceSwap, type PolledJob } from "../../../lib/voice-swap-pipeline";

/*
  Video Status — polls o provider do vídeo e atualiza Supabase.
  Quando o job vira failed, devolve credits_charged uma única vez.

  GET /api/video-status?video_id=xxx
  Authorization: Bearer <user_token>

  HeyGen (provider diferente de wavespeed):
  1. Valida auth + ownership
  2. Se video ja ta ready/failed → retorna direto
  3. Se processing → chama HeyGen GET /v3/videos/{id}
  4. Se completed → atualiza Supabase (status: ready, video_url, thumbnail_url, duration_seconds, estimated_cost_usd)
  5. Se failed → atualiza Supabase (status: failed, error_message)

  WaveSpeed (provider wavespeed, status processing):
  Face swap and body swap both poll GET /api/v3/predictions/{id}/result.
  completed/succeeded → status completed, video_url, face_swapped_video_url
  failed (e cancelled/timeout/deleted) → status failed, refund único de credits_charged

  Face swap com voice_swap_enabled:
  face_swapping → extrai o áudio, envia ao elevenlabs/voice-changer, vira voice_swapping
  voice_swapping → muxa o vídeo com a voz nova (vídeo copiado, áudio aac) e completa
  Um poll concorrente perde o update condicional de pipeline_stage e não avança de novo.

  Env vars: HEYGEN_API_KEY, WAVESPEED_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
*/

const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY || "";
const WAVESPEED_API_KEY = (process.env.WAVESPEED_API_KEY || "").trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

export const runtime = "nodejs";
export const maxDuration = 300;

const BUCKET = "creafy-uploads";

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

function readWaveSpeedTask(body: any): any {
  if (body?.data && typeof body.data === "object" && !Array.isArray(body.data)) {
    return body.data;
  }
  return body && typeof body === "object" ? body : {};
}

function readOutputUrl(task: any, body: any): string {
  const pools = [task?.outputs, body?.data?.outputs, body?.outputs];
  for (const outputs of pools) {
    if (!Array.isArray(outputs) || outputs.length === 0) continue;
    const first = outputs[0];
    if (typeof first === "string" && first.trim()) return first.trim();
    if (first && typeof first === "object") {
      const url = first.url || first.video_url || first.video;
      if (typeof url === "string" && url.trim()) return url.trim();
    }
  }
  return "";
}

function readWaveSpeedError(task: any, status: string, product: string): string {
  const error = task?.error;
  if (typeof error === "string" && error.trim()) return error.trim().slice(0, 1000);
  if (error && typeof error === "object") {
    if (typeof error.message === "string" && error.message.trim()) {
      return error.message.trim().slice(0, 1000);
    }
    try {
      return JSON.stringify(error).slice(0, 1000);
    } catch {
      return status;
    }
  }
  if (status === "failed") return `${product} failed`;
  return `${product} ${status}`;
}

async function updateVideo(videoId: string, fields: Record<string, unknown>) {
  const patchRes = await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(fields),
  });
  if (!patchRes.ok) {
    console.error("Failed to update video:", videoId, patchRes.status);
  }
  return patchRes.ok;
}

function needsCreditRefund(video: any): boolean {
  const charged = Number(video?.credits_charged);
  return video?.credits_refunded !== true && Number.isFinite(charged) && charged > 0;
}

// Already-failed rows can still owe a refund if the previous attempt crashed after the status write.
async function refundSettledFailure(videoId: string, video: any) {
  if (video?.status !== "failed" || !needsCreditRefund(video)) return;
  const fields: Record<string, unknown> = { status: "failed" };
  if (typeof video.error_message === "string" && video.error_message) fields.error_message = video.error_message;
  if (typeof video.pipeline_stage === "string" && video.pipeline_stage) fields.pipeline_stage = video.pipeline_stage;
  await failVideoAndRefundCredits(supabaseFetch, videoId, fields);
}

// Terminal WaveSpeed failures besides `failed`. Stop polling; deletion and timeout do not recover.
const WAVESPEED_FAILURE_STATUSES = new Set(["failed", "cancelled", "canceled", "timeout", "deleted"]);

function encodedObjectPath(objectPath: string): string {
  return objectPath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function resolveStorageUrl(relativeOrAbsolute: string): string {
  const value = relativeOrAbsolute.replace(/\s+/g, "");
  if (/^https?:\/\//i.test(value)) return value;
  const base = `${SUPABASE_URL.trim().replace(/\/+$/, "")}/storage/v1`;
  if (value.startsWith("/")) return `${base}${value}`;
  return `${base}/${value}`;
}

async function createSignedReadUrl(objectPath: string, expiresIn: number): Promise<string | null> {
  const signRes = await fetch(
    `${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${encodedObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        apikey: SUPABASE_SERVICE_KEY,
      },
      body: JSON.stringify({ expiresIn }),
    },
  );
  const signData = await signRes.json().catch(() => null);
  const relative = signData?.signedURL || signData?.signedUrl;
  if (!signRes.ok || typeof relative !== "string" || !relative) return null;
  return resolveStorageUrl(relative);
}

async function uploadObject(localPath: string, objectPath: string, contentType: string): Promise<string> {
  const bytes = await readFile(localPath);
  const uploadRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodedObjectPath(objectPath)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      apikey: SUPABASE_SERVICE_KEY,
      "Content-Type": contentType,
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (!uploadRes.ok) {
    console.error("Storage upload failed:", uploadRes.status);
    throw new Error("Storage upload failed");
  }
  const ttl = contentType.startsWith("video/") ? 60 * 60 * 24 * 365 : 6 * 60 * 60;
  const signed = await createSignedReadUrl(objectPath, ttl);
  if (!signed) throw new Error("Could not sign uploaded file");
  return signed;
}

async function pollWaveSpeedJob(jobId: string, product: string): Promise<PolledJob> {
  const resultRes = await fetch(
    `https://api.wavespeed.ai/api/v3/predictions/${encodeURIComponent(jobId)}/result`,
    {
      headers: { Authorization: `Bearer ${WAVESPEED_API_KEY}` },
      cache: "no-store",
    },
  );
  if (!resultRes.ok) {
    console.error("WaveSpeed status check failed:", resultRes.status);
    return { ok: false, status: "", outputUrl: "", errorMessage: "" };
  }
  const body = await resultRes.json().catch(() => null);
  const task = readWaveSpeedTask(body);
  const status = typeof task?.status === "string" ? task.status.toLowerCase() : "";
  return {
    ok: true,
    status,
    outputUrl: readOutputUrl(task, body),
    errorMessage: readWaveSpeedError(task, status, product),
  };
}

function readPredictionId(body: any): string {
  const id = body?.data?.id ?? body?.id;
  return typeof id === "string" ? id.trim() : "";
}

async function submitVoiceChanger(audioUrl: string, voiceId: string): Promise<{ ok: boolean; jobId: string }> {
  const res = await fetch("https://api.wavespeed.ai/api/v3/elevenlabs/voice-changer", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WAVESPEED_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ audio: audioUrl, voice_id: voiceId }),
  });
  const data = await res.json().catch(() => null);
  const jobId = readPredictionId(data);
  if (!res.ok || !jobId) {
    console.error("WaveSpeed voice changer failed:", data?.message || data?.error || res.status);
    return { ok: false, jobId: "" };
  }
  return { ok: true, jobId };
}

async function handleFaceVoiceSwap(videoId: string, video: any) {
  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      video_url: video.video_url,
      pipeline_stage: video.pipeline_stage,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for video-status");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const result = await advanceVoiceSwap(videoId, video, {
    supabaseFetch,
    pollJob: pollWaveSpeedJob,
    signedReadUrl: (objectPath) => createSignedReadUrl(objectPath, 60 * 60),
    extractAudio: extractAudioMp3,
    uploadObject,
    submitVoiceChanger,
    download: downloadToFile,
    mux: muxVideoWithAudio,
    tmpPath: (name) => path.join(os.tmpdir(), name.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 120)),
    cleanup: async (paths) => {
      await Promise.all(paths.map((file) => unlink(file).catch(() => undefined)));
    },
  });
  return jsonResponse(result.body, result.statusCode);
}

async function handleWaveSpeedVideo(videoId: string, video: any) {
  if (video?.type === "face_swap" && video?.voice_swap_enabled === true) {
    return handleFaceVoiceSwap(videoId, video);
  }

  const product = video?.type === "body_swap" ? "Body swap" : "Face swap";

  if (video.status !== "processing") {
    await refundSettledFailure(videoId, video);
    return jsonResponse({
      status: video.status,
      video_url: video.video_url,
      face_swapped_video_url: video.face_swapped_video_url,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
      ...(video.status === "failed" ? { error_message: video.error_message } : {}),
    });
  }

  if (!video.provider_job_id) {
    return jsonResponse({ status: "processing" });
  }

  if (!WAVESPEED_API_KEY) {
    console.error("Missing WAVESPEED_API_KEY for video-status");
    return jsonResponse({ error: "Server error" }, 500);
  }

  const resultRes = await fetch(
    `https://api.wavespeed.ai/api/v3/predictions/${encodeURIComponent(video.provider_job_id)}/result`,
    {
      headers: { Authorization: `Bearer ${WAVESPEED_API_KEY}` },
      cache: "no-store",
    }
  );

  if (!resultRes.ok) {
    console.error("WaveSpeed status check failed:", resultRes.status);
    return jsonResponse({ status: "processing" });
  }

  const body = await resultRes.json().catch(() => null);
  const task = readWaveSpeedTask(body);
  const wavespeedStatus = typeof task?.status === "string" ? task.status.toLowerCase() : "";

  if (wavespeedStatus === "completed" || wavespeedStatus === "succeeded") {
    const videoUrl = readOutputUrl(task, body);
    if (!videoUrl) {
      console.error(`WaveSpeed job ${video.provider_job_id} completed without an output URL`);
      const errorMsg = `${product} completed without an output URL`;
      const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        pipeline_stage: "failed",
        error_message: errorMsg,
      });
      if (!saved) return jsonResponse({ status: "processing" });
      return jsonResponse({ status: "failed", error_message: errorMsg });
    }

    const saved = await updateVideo(videoId, {
      status: "completed",
      pipeline_stage: "completed",
      video_url: videoUrl,
      face_swapped_video_url: videoUrl,
      completed_at: new Date().toISOString(),
    });
    if (!saved) return jsonResponse({ status: "processing" });

    console.log(`${product} ${videoId} completed`);

    return jsonResponse({
      status: "completed",
      video_url: videoUrl,
      face_swapped_video_url: videoUrl,
      thumbnail_url: video.thumbnail_url,
      duration_seconds: video.duration_seconds,
    });
  }

  if (WAVESPEED_FAILURE_STATUSES.has(wavespeedStatus)) {
    const errorMsg = readWaveSpeedError(task, wavespeedStatus, product);
    const saved = await failVideoAndRefundCredits(supabaseFetch, videoId, {
      status: "failed",
      pipeline_stage: "failed",
      error_message: errorMsg,
    });
    if (!saved) return jsonResponse({ status: "processing" });

    console.log(`${product} ${videoId} failed: ${errorMsg}`);
    return jsonResponse({ status: "failed", error_message: errorMsg });
  }

  return jsonResponse({ status: "processing" });
}

export async function GET(req: NextRequest) {
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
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

    if (video.provider === "wavespeed") {
      return handleWaveSpeedVideo(videoId, video);
    }

    if (!HEYGEN_API_KEY) {
      return jsonResponse({ error: "Server error" }, 500);
    }

    // Se ja ta pronto ou falhou, retorna direto
    if (video.status === "ready" || video.status === "failed") {
      await refundSettledFailure(videoId, video);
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
      // Avatar 6 Turbo 1080p is $0.05/s. credits_charged stays at the quoted amount.
      const estimatedCostUsd =
        typeof durationSeconds === "number" && durationSeconds > 0
          ? Number((durationSeconds * TALKING_PHOTO_USD_PER_SECOND).toFixed(4))
          : null;

      await supabaseFetch(`/rest/v1/videos?id=eq.${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "ready",
          video_url: videoUrl,
          thumbnail_url: thumbnailUrl,
          duration_seconds: durationSeconds,
          ...(estimatedCostUsd !== null ? { estimated_cost_usd: estimatedCostUsd } : {}),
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

      await failVideoAndRefundCredits(supabaseFetch, videoId, {
        status: "failed",
        error_message: errorMsg,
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
